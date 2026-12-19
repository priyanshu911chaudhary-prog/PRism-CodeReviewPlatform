import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { githubCredential } from "../src/modules/github/lib/credential";
import { createUser, startDatabase } from "./helpers/postgres";

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({
  env: { GITHUB_CLIENT_ID: "client", GITHUB_CLIENT_SECRET: "secret" },
}));
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => database?.stop());
afterEach(() => vi.unstubAllGlobals());

async function account() {
  const user = await createUser(database.db);
  return database.db.account.create({
    data: {
      id: user.id,
      userId: user.id,
      accountId: user.id,
      providerId: "github",
      accessToken: "expired",
      accessTokenExpiresAt: new Date(0),
      refreshToken: "original-refresh",
    },
  });
}

test("refreshes an expired credential once across concurrent jobs and commits rotation independently", async () => {
  const { db } = database;
  const a = await account();
  const exchange = vi.fn(async (_url: string, options: RequestInit) => {
    expect(String(options.body)).toContain("refresh_token=original-refresh");
    return Response.json({
      access_token: "fresh",
      refresh_token: "rotated",
      expires_in: 3600,
      refresh_token_expires_in: 86400,
    });
  });
  vi.stubGlobal("fetch", exchange);
  const aborted = db.$transaction(async (tx) => {
    expect(await githubCredential(db, a.userId, tx)).toBe("fresh");
    throw Error("Indexing failed later");
  });
  const other = githubCredential(db, a.userId);
  await Promise.all([
    expect(aborted).rejects.toThrow("Indexing failed later"),
    expect(other).resolves.toBe("fresh"),
  ]);
  expect(exchange).toHaveBeenCalledOnce();
  expect(await githubCredential(db, a.userId)).toBe("fresh");
  expect(exchange).toHaveBeenCalledOnce();
  expect(await db.account.findUnique({ where: { id: a.id } })).toMatchObject({
    accessToken: "fresh",
    refreshToken: "rotated",
    accessTokenExpiresAt: expect.any(Date),
    refreshTokenExpiresAt: expect.any(Date),
  });
});

test("reports refresh failure without exposing provider details or changing storage", async () => {
  const { db } = database;
  const a = await account();
  const exchange = vi.fn(async () =>
    Response.json({ error: "provider-private-detail" }),
  );
  vi.stubGlobal("fetch", exchange);
  await expect(githubCredential(db, a.userId)).rejects.toThrow(
    /^Unable to refresh GitHub authorization\.$/,
  );
  expect(await db.account.findUnique({ where: { id: a.id } })).toMatchObject({
    accessToken: "expired",
    refreshToken: "original-refresh",
  });
  await db.account.update({
    where: { id: a.id },
    data: { refreshTokenExpiresAt: new Date(0) },
  });
  await expect(githubCredential(db, a.userId)).rejects.toThrow(
    "Sign in with GitHub again",
  );
  expect(exchange).toHaveBeenCalledOnce();
});
