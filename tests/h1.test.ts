import { createHmac, randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { POST } from "../src/app/api/webhooks/github/route";
import { NextRequest } from "next/server";
vi.mock("@/env", () => ({ env: { GITHUB_WEBHOOK_SECRET: "test-secret" } }));
const accept = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/modules/github/lib/delivery", () => ({ acceptDelivery: accept }));
vi.mock("@/modules/ai/lib/dispatch", () => ({ reviewPullRequest: vi.fn() }));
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
          repository: { full_name: "owner/repo" },
        }),
        true,
      )
    ).status,
  ).toBe(200);
  expect(accept).toHaveBeenCalledWith(id, "owner", "repo", 1);
});
