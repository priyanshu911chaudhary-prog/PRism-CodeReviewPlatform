import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { polarHarness, subscriptionBody } from "./helpers/polar";
const hook = polarHarness();
test("synthetic signed deliveries ignore other products, duplicates and stale changes", async () => {
  const user = await hook.user(),
    body = subscriptionBody(user.polarCustomerId!);
  const current = () =>
    hook.db.user.findUniqueOrThrow({ where: { id: user.id } });
  const wrong = structuredClone(body);
  wrong.data.product_id = wrong.data.product.id = randomUUID();
  expect((await hook.send(JSON.stringify(wrong))).status).toBe(200);
  expect((await current()).subscriptionTier).not.toBe("PRO");
  const delivery = randomUUID(),
    raw = JSON.stringify(body);
  await hook.send(raw, delivery);
  await hook.send(raw, delivery);
  expect(
    await hook.db.polarWebhookEvent.count({ where: { id: delivery } }),
  ).toBe(1);
  const revoke = structuredClone(body);
  revoke.type = "subscription.revoked";
  revoke.data.status = "canceled";
  revoke.timestamp = new Date(Date.parse(body.timestamp) - 1000).toISOString();
  await hook.send(JSON.stringify(revoke));
  expect((await current()).subscriptionTier).toBe("PRO");
  revoke.data.id = randomUUID();
  revoke.timestamp = new Date(Date.parse(body.timestamp) + 1000).toISOString();
  await hook.send(JSON.stringify(revoke));
  expect((await current()).subscriptionTier).toBe("PRO");
});

test("synthetic revoke arriving before the first activation prevents stale access", async () => {
  const user = await hook.user();
  const active = subscriptionBody(user.polarCustomerId!);
  const revoked = structuredClone(active);
  revoked.type = "subscription.revoked";
  revoked.data.status = "canceled";
  revoked.timestamp = new Date(
    Date.parse(active.timestamp) + 1000,
  ).toISOString();
  expect((await hook.send(JSON.stringify(revoked))).status).toBe(200);
  expect((await hook.send(JSON.stringify(active))).status).toBe(200);
  expect(
    (await hook.db.user.findUniqueOrThrow({ where: { id: user.id } }))
      .subscriptionTier,
  ).not.toBe("PRO");
});

test("synthetic revoke cannot clear a grant with no matching subscription ID", async () => {
  const user = await hook.user();
  await hook.db.user.update({
    where: { id: user.id },
    data: { subscriptionTier: "PRO" },
  });
  const body = subscriptionBody(user.polarCustomerId!);
  body.type = "subscription.revoked";
  body.data.status = "canceled";
  expect((await hook.send(JSON.stringify(body))).status).toBe(200);
  expect(
    (await hook.db.user.findUniqueOrThrow({ where: { id: user.id } }))
      .subscriptionTier,
  ).toBe("PRO");
});
