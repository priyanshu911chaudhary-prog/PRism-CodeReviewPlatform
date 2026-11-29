import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { captures } from "./helpers/polar-captures";
import { polarHarness } from "./helpers/polar";

if (captures.length) {
  const hook = polarHarness();
  for (const { file, raw, payload } of captures) {
    test("signed sandbox capture: " + file, async () => {
      const sub = [
        "subscription.active",
        "subscription.canceled",
        "subscription.revoked",
      ].includes(payload.type);
      const customer = payload.type === "customer.created";
      const localId = customer ? payload.data.external_id : randomUUID();
      if (
        (customer && !localId) ||
        (sub && (!payload.data.customer_id || !payload.data.product_id))
      )
        throw new Error("Missing captured billing identity");
      const user = await hook.db.user.create({
        data: {
          id: localId!,
          email: randomUUID() + "@example.test",
          name: "Fixture",
          emailVerified: true,
          polarCustomerId: sub ? payload.data.customer_id : null,
          polarSubscriptionId: sub ? payload.data.id : null,
        },
      });
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(new Date(payload.timestamp));
        if (payload.data.product_id) hook.useProduct(payload.data.product_id);
        expect((await hook.send(raw)).status).toBe(200);
        const updated = await hook.db.user.findUniqueOrThrow({
          where: { id: user.id },
        });
        if (customer) expect(updated.polarCustomerId).toBe(payload.data.id);
        if (sub)
          expect(updated.billingUpdatedAt?.toISOString()).toBe(
            new Date(payload.timestamp).toISOString(),
          );
        if (payload.type === "subscription.active")
          expect(updated.subscriptionTier).toBe("PRO");
        if (payload.type === "subscription.revoked")
          expect(updated.subscriptionTier).toBe("FREE");
      } finally {
        vi.useRealTimers();
        await hook.db.user.delete({ where: { id: user.id } });
        await hook.db.polarWebhookEvent.deleteMany();
      }
    });
  }
} else {
  test.skip("sandbox capture replay awaits JSON bodies in src/__fixtures__/polar", () => {});
}
