import { expect, test } from "vitest";
import { reconcilePages } from "../src/modules/payment/lib/entitlement";
const now = new Date("2026-01-01");
const paid = {
  id: "paid",
  productId: "expected",
  status: "active" as const,
  currentPeriodEnd: new Date("2026-02-01"),
  cancelAtPeriodEnd: true,
};
test("paid-through subscriptions survive cancellation, wrong products and pagination", async () => {
  async function* pages() {
    yield { result: { items: [{ ...paid, productId: "other" }] } };
    yield { result: { items: [paid] } };
  }
  expect(await reconcilePages(pages(), "expected", now)).toMatchObject({
    subscriptionTier: "PRO",
    subscriptionStatus: "CANCELED",
    polarSubscriptionId: "paid",
  });
  expect(
    await reconcilePages(pages(), "expected", paid.currentPeriodEnd),
  ).toMatchObject({ subscriptionTier: "FREE" });
  async function* empty() {
    yield { result: { items: [] } };
  }
  expect(await reconcilePages(empty(), "expected", now)).toMatchObject({
    subscriptionTier: "FREE",
    polarSubscriptionId: null,
  });
});
