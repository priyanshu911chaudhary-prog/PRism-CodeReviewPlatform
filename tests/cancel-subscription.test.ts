import { expect, test, vi } from "vitest";
import { cancelSubscription } from "../src/modules/payment/action";

const provider = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
const write = vi.hoisted(() => vi.fn(async () => ({ count: 1 })));
vi.mock("@/modules/payment/config/polar", () => ({
  polarClient: { subscriptions: provider },
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "owner" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/env", () => ({ env: { POLAR_PRODUCT_ID: "expected" } }));
vi.mock("@/modules/payment/lib/subscription", () => ({}));
vi.mock("@/lib/db", () => ({
  default: {
    user: {
      findUnique: async () => ({
        id: "owner",
        polarSubscriptionId: "sub",
        polarCustomerId: "customer",
      }),
      updateMany: write,
    },
  },
}));
test("checks ownership before canceling, then preserves access through the provider period", async () => {
  const sub = {
    id: "sub",
    productId: "expected",
    customerId: "customer",
    status: "active",
    currentPeriodEnd: new Date(Date.now() + 86400000),
  };
  provider.get.mockResolvedValueOnce({ ...sub, productId: "other" });
  expect((await cancelSubscription()).success).toBe(false);
  expect(provider.update).not.toHaveBeenCalled();
  provider.get.mockResolvedValue(sub);
  provider.update.mockResolvedValue({ ...sub, cancelAtPeriodEnd: true });
  expect((await cancelSubscription()).success).toBe(true);
  expect(provider.update).toHaveBeenCalledWith({
    id: "sub",
    subscriptionUpdate: { cancelAtPeriodEnd: true },
  });
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        subscriptionTier: "PRO",
        paidThrough: sub.currentPeriodEnd,
      }),
    }),
  );
});
