import { expect, test, vi } from "vitest";
import type { Octokit } from "octokit";
import { rotateReviewHooks } from "../src/modules/github/lib/signing";
import { reconcileUser } from "../scripts/billing-plan";
import { applyChanges } from "../scripts/migration-options";

const legacy = {
  id: "local",
  polarCustomerId: "customer",
  paidThrough: null,
  subscriptionTier: "PRO",
  subscriptionStatus: "ACTIVE",
  polarSubscriptionId: "old",
} as const;
test("migration flags default to read-only and reject ambiguity", () => {
  expect(applyChanges([])).toBe(false);
  expect(applyChanges(["--dry-run"])).toBe(false);
  expect(applyChanges(["--apply"])).toBe(true);
  expect(() => applyChanges(["--apply", "--dry-run"])).toThrow();
  expect(() => applyChanges(["--aply"])).toThrow();
});
test("a legacy customer without external ID is left for ownership review", async () => {
  const ops = {
    customer: vi.fn(async () => ({ id: "customer", externalId: null })),
    pages: vi.fn(),
    write: vi.fn(),
  };
  expect(await reconcileUser(legacy, "product", true, ops)).toMatch(
    /verify ownership/,
  );
  expect(ops.pages).not.toHaveBeenCalled();
  expect(ops.write).not.toHaveBeenCalled();
});
test("preview and apply compute the same empty-provider downgrade", async () => {
  const ops = {
    customer: async () => ({ id: "customer", externalId: "local" }),
    pages: async () =>
      (async function* () {
        yield { result: { items: [] } };
      })(),
    write: vi.fn(async () => true),
  };
  expect(await reconcileUser(legacy, "product", false, ops)).toContain("FREE");
  expect(ops.write).not.toHaveBeenCalled();
  expect(await reconcileUser(legacy, "product", true, ops)).toContain("FREE");
  expect(ops.write).toHaveBeenCalledOnce();
});
test("hook preview lists matching hooks without writing; apply rotates only those hooks", async () => {
  const updateWebhook = vi.fn();
  const client = {
    paginate: async () => [
      { id: 1, config: { url: "ours" } },
      { id: 2, config: { url: "other" } },
    ],
    rest: { repos: { listWebhooks: vi.fn(), updateWebhook } },
  } as unknown as Octokit;
  expect(
    await rotateReviewHooks(client, "org", "repo", "ours", "secret", false),
  ).toHaveLength(1);
  expect(updateWebhook).not.toHaveBeenCalled();
  await rotateReviewHooks(client, "org", "repo", "ours", "secret", true);
  expect(updateWebhook).toHaveBeenCalledOnce();
  expect(updateWebhook.mock.calls[0][0].hook_id).toBe(1);
});
