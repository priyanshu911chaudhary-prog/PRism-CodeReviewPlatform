import { expect, test } from "vitest";
import { profilePatch } from "../src/modules/settings/lib/profile";
test("profile edits allow only name and image", () => {
  expect(profilePatch.safeParse({ email: "new@example.test" }).success).toBe(
    false,
  );
  expect(
    profilePatch.parse({ name: " Name ", image: "https://example.test/p.png" }),
  ).toEqual({ name: "Name", image: "https://example.test/p.png" });
});

import { randomUUID } from "node:crypto";
import { polarHarness, subscriptionBody } from "./helpers/polar";
const hook = polarHarness();
test("synthetic signed customer.created links by external ID even when the email belongs to another user", async () => {
  const owner = await hook.user(),
    peer = await hook.user();
  await hook.db.user.update({
    where: { id: owner.id },
    data: { polarCustomerId: null },
  });
  const data = subscriptionBody(randomUUID()).data.customer;
  data.external_id = owner.id;
  data.email = peer.email;
  const res = await hook.send(
    JSON.stringify({
      type: "customer.created",
      timestamp: new Date().toISOString(),
      data,
    }),
  );
  expect(res.status).toBe(200);
  expect(
    (await hook.db.user.findUniqueOrThrow({ where: { id: owner.id } }))
      .polarCustomerId,
  ).toBe(data.id);
  expect(
    (await hook.db.user.findUniqueOrThrow({ where: { id: peer.id } }))
      .polarCustomerId,
  ).toBe(peer.polarCustomerId);
});
