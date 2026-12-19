import { createHmac, randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { env } from "@/env";
import { POST } from "../src/app/api/webhooks/github/route";
import { NextRequest } from "next/server";
vi.mock("@/env", () => ({ env: { GITHUB_WEBHOOK_SECRET: "test-secret" } }));
const accept = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/modules/github/lib/delivery", () => ({ acceptDelivery: accept }));
test("authenticates exact body before parsing and validates PR fields", async () => {
  const id = randomUUID();
  async function send(body: string, signed: boolean) {
    const signature =
      "sha256=" +
      createHmac("sha256", "test-secret").update(body).digest("hex");
    return POST(
      new NextRequest("http://localhost/api/webhooks/github", {
        method: "POST",
        body,
        headers: {
          "x-github-event": "pull_request",
          "x-github-delivery": id,
          "x-hub-signature-256": signed ? signature : "invalid",
        },
      }),
    );
  }
  expect((await send("{", false)).status).toBe(401);
  expect((await send("{}", true)).status).toBe(400);
  expect(
    (
      await send(
        JSON.stringify({
          action: "opened",
          number: 1,
          pull_request: { head: { sha: "a".repeat(40) } },
          repository: { id: 123, full_name: "owner/repo" },
        }),
        true,
      )
    ).status,
  ).toBe(202);
  expect(accept).toHaveBeenCalledWith(id, 123, 1, "a".repeat(40), undefined);
  expect(
    (
      await send(
        JSON.stringify({
          action: "ready_for_review",
          number: 1,
          pull_request: { head: { sha: "a".repeat(40) }, draft: false },
          repository: { id: 123, full_name: "owner/repo" },
        }),
        true,
      )
    ).status,
  ).toBe(202);
  expect(accept).toHaveBeenLastCalledWith(id, 123, 1, "a".repeat(40), false);
  Object.assign(env, { REVIEW_DISABLED: true });
  const disabled = await send(
    JSON.stringify({
      action: "opened",
      number: 2,
      pull_request: { head: { sha: "b".repeat(40) } },
      repository: { id: 123, full_name: "owner/repo" },
    }),
    true,
  );
  expect(await disabled.json()).toEqual({
    message: "Reviews are disabled in this demo.",
  });
  expect(accept).toHaveBeenCalledTimes(2);
});
