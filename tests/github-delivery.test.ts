import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { startDatabase } from "./helpers/postgres";
let db: Awaited<ReturnType<typeof startDatabase>>;
const send = vi.fn(async () => {});
beforeAll(async () => {
  db = await startDatabase();
  vi.doMock("server-only", () => ({}));
  vi.doMock("@/lib/db", () => ({ prisma: db.db }));
  vi.doMock("@/inngest/client", () => ({ inngest: { send } }));
});
afterAll(async () => {
  await db?.stop();
});
test("one durable enqueue for concurrent duplicate GitHub deliveries", async () => {
  const { acceptDelivery } = await import("../src/modules/github/lib/delivery");
  const id = randomUUID();
  await Promise.all([
    acceptDelivery(id, "owner", "repo", 1),
    acceptDelivery(id, "owner", "repo", 1),
  ]);
  expect(send).toHaveBeenCalledTimes(1);
});
