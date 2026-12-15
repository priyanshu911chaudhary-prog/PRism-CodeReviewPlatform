import { randomUUID } from "node:crypto";
import {
  GenericContainer,
  Wait,
  type StartedTestContainer,
} from "testcontainers";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { startDatabase } from "./helpers/postgres";

type Message = { to: string; text: string };
const inbox: Message[] = [];
let smtp = false;
let smtpAccount: Awaited<ReturnType<typeof register>>;
let database: Awaited<ReturnType<typeof startDatabase>>;
let mailpit: StartedTestContainer;
let auth: typeof import("../src/lib/auth").auth;
const origin = "http://localhost:3000";

beforeAll(async () => {
  database = await startDatabase();
  mailpit = await new GenericContainer("axllent/mailpit:v1.27.8")
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp("/livez", 8025))
    .start();
  vi.doMock("server-only", () => ({}));
  vi.doMock("@/lib/db", () => ({ prisma: database.db, default: database.db }));
  vi.doMock("@/env", () => ({
    env: {
      ...process.env,
      NEXT_PUBLIC_APP_BASE_URL: origin,
      NEXT_PUBLIC_DEMO_MODE: "true",
      SMTP_URL:
        "smtp://" + mailpit.getHost() + ":" + mailpit.getMappedPort(1025),
      SMTP_FROM: "prism@example.test",
    },
  }));
  vi.doMock("@/modules/payment/config/polar", () => ({
    polarClient: { customers: { create: vi.fn(), updateExternal: vi.fn() } },
  }));
  vi.doMock("nodemailer", async () => {
    const real =
      await vi.importActual<typeof import("nodemailer")>("nodemailer");
    return {
      createTransport: (url: string) => {
        const actual = real.createTransport(url);
        return {
          sendMail: async (message: Message) => {
            if (smtp) await actual.sendMail(message);
            else inbox.push(message);
          },
        };
      },
    };
  });
  ({ auth } = await import("../src/lib/auth"));
  smtpAccount = await register(true);
});
afterEach(() => {
  vi.useRealTimers();
  inbox.length = 0;
  smtp = false;
});
afterAll(async () => {
  try {
    await mailpit?.stop();
  } finally {
    await database?.stop();
  }
});

async function register(verified = false) {
  const email = randomUUID() + "@example.test",
    newEmail = randomUUID() + "@example.test";
  const signup = await auth.api.signUpEmail({
    body: { name: "Test", email, password: randomUUID() },
    asResponse: true,
  });
  expect(signup.status).toBe(200);
  const cookie = signup.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  if (verified)
    await database.db.user.update({
      where: { email },
      data: { emailVerified: true },
    });
  return { email, newEmail, cookie };
}
async function requestChange(account?: Awaited<ReturnType<typeof register>>) {
  const { email, newEmail, cookie } = account ?? (await register());
  const response = await auth.handler(
    new Request(origin + "/api/auth/change-email", {
      method: "POST",
      headers: { cookie, origin, "content-type": "application/json" },
      body: JSON.stringify({ newEmail, callbackURL: "/dashboard/settings" }),
    }),
  );
  expect(response.status).toBe(200);
  return {
    email,
    newEmail,
    read: () => database.db.user.findUnique({ where: { email: newEmail } }),
  };
}
function link(text: string) {
  const value = text.match(/https?:\/\/[^\s]+/)?.[0];
  if (!value) throw new Error("Missing verification link");
  return value;
}
function follow(url: string) {
  return auth.handler(new Request(url));
}
test("one verification email applies an unverified account's change; replay is rejected", async () => {
  const { newEmail, read } = await requestChange();
  expect(inbox).toHaveLength(1);
  expect(inbox[0].to).toBe(newEmail);
  expect(await read()).toBeNull();
  const url = link(inbox[0].text);
  expect((await follow(url)).headers.get("location")).toMatch(
    /\/dashboard\/settings$/,
  );
  // Better Auth preserves the account's prior verification state. Proving
  // control of a replacement address must not upgrade an unverified account.
  expect(await read()).toMatchObject({ email: newEmail, emailVerified: false });
  expect(await database.db.user.count({ where: { email: newEmail } })).toBe(1);
  expect((await follow(url)).headers.get("location")).toContain("error=");
  expect(inbox).toHaveLength(1);
});
test("an expired email-change link leaves the original account untouched", async () => {
  const { email, read } = await requestChange();
  expect(inbox).toHaveLength(1);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 86400000);
  expect((await follow(link(inbox[0].text))).headers.get("location")).toContain(
    "TOKEN_EXPIRED",
  );
  expect(await read()).toBeNull();
  expect(await database.db.user.count({ where: { email } })).toBe(1);
});
test("Mailpit receives current-address confirmation then new-address verification", async () => {
  smtp = true;
  const { email, newEmail, read } = await requestChange(smtpAccount);
  const api =
    "http://" +
    mailpit.getHost() +
    ":" +
    mailpit.getMappedPort(8025) +
    "/api/v1";
  async function message(address: string) {
    const matches = await vi.waitFor(
      async () => {
        const list = (await (await fetch(api + "/messages")).json()) as {
          messages: { ID: string; To: { Address: string }[] }[];
        };
        const matches = list.messages.filter((m) =>
          m.To.some((to) => to.Address === address),
        );
        expect(matches).toHaveLength(1);
        return matches;
      },
      { interval: 50, timeout: 2500 },
    );
    const body = (await (
      await fetch(api + "/message/" + matches[0].ID)
    ).json()) as { Text: string };
    return link(body.Text);
  }
  expect((await follow(await message(email))).headers.get("location")).toMatch(
    /\/dashboard\/settings$/,
  );
  expect(await read()).toBeNull();
  expect(
    (await follow(await message(newEmail))).headers.get("location"),
  ).toMatch(/\/dashboard\/settings$/);
  expect(await read()).toMatchObject({ emailVerified: true });
});
