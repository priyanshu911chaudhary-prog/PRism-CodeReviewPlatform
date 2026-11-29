import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { polarHarness, subscriptionBody } from "./helpers/polar";
import { captures } from "./helpers/polar-captures";
const hook = polarHarness();
test.skipIf(captures.some((c) => c.payload.type === "subscription.active"))(
  "synthetic signed subscription updates only the exact customer",
  async () => {
    const other = await hook.user(),
      user = await hook.user();
    const body = subscriptionBody(user.polarCustomerId!);
    expect(body.data.customer_id).toBe(body.data.customer.id);
    expect((await hook.send(JSON.stringify(body))).status).toBe(200);
    expect(
      (await hook.db.user.findUniqueOrThrow({ where: { id: user.id } }))
        .subscriptionTier,
    ).toBe("PRO");
    expect(
      (await hook.db.user.findUniqueOrThrow({ where: { id: other.id } }))
        .subscriptionTier,
    ).not.toBe("PRO");
  },
);
test("synthetic invalid signature, malformed body, missing ID and unknown customer", async () => {
  const body = subscriptionBody(randomUUID());
  expect(
    (await hook.send(JSON.stringify(body), randomUUID(), false)).status,
  ).toBe(400);
  expect((await hook.send("{")).status).toBe(400);
  expect((await hook.send(JSON.stringify(body))).status).toBeGreaterThanOrEqual(
    400,
  );
  delete body.data.customer_id;
  expect((await hook.send(JSON.stringify(body))).status).toBe(400);
});
