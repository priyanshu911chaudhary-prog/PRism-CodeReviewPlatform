import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, test, expect, vi } from "vitest";
import {
  startDatabase,
  createUser,
  createRepository,
} from "./helpers/postgres";
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
  vi.doMock("server-only", () => ({}));
  vi.doMock("@/lib/db", () => ({ prisma: database.db }));
});
afterAll(async () => database?.stop());
test("one reservation and outbox intent per connection, including concurrent duplicate deliveries", async () => {
  const { db } = database;
  const u = await createUser(db);
  const other = await createUser(db);
  const r = await createRepository(db, u.id);
  const { name, fullName, url, owner } = r;
  const githubId = 321;
  await db.repository.update({ where: { id: r.id }, data: { githubId } });
  await db.repository.create({
    data: { name, fullName, url, owner, userId: other.id, githubId },
  });
  const { acceptDelivery } = await import("../src/modules/github/lib/delivery");
  const id = randomUUID();
  await Promise.all(
    [id, id, randomUUID()].map((delivery) =>
      acceptDelivery(delivery, githubId, 1, "sha"),
    ),
  );
  expect(await db.githubDelivery.count()).toBe(2);
  expect(await db.review.count()).toBe(2);
  expect(await db.queueOutbox.count()).toBe(2);
  expect(
    (await db.repositoryReviewUsage.findMany()).map((r) => r.count),
  ).toEqual([1, 1]);
});

test("failure to create an outbox row rolls back delivery, reservation and connection writes", async () => {
  const { db } = database;
  const user = await createUser(db);
  const repo = await createRepository(db, user.id);
  await db.repository.update({
    where: { id: repo.id },
    data: { githubId: 322 },
  });
  const id = randomUUID();
  await db.$executeRawUnsafe(
    `CREATE FUNCTION reject_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'cannot enqueue'; END $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER fail_enqueue BEFORE INSERT ON "QueueOutbox" FOR EACH ROW EXECUTE FUNCTION reject_outbox()`,
  );
  try {
    const { acceptDelivery } =
      await import("../src/modules/github/lib/delivery");
    await expect(acceptDelivery(id, 322, 1, "head")).rejects.toThrow();
    expect(await db.githubDelivery.findUnique({ where: { id } })).toBeNull();
    expect(await db.review.count({ where: { repositoryId: repo.id } })).toBe(0);
    expect(
      await db.repositoryReviewUsage.findUnique({
        where: { repositoryId: repo.id },
      }),
    ).toBeNull();
    const { connect } =
      await import("../src/modules/repository/lib/connections");
    await expect(
      connect(db, user.id, "org", "project", 323, {
        repository: async () => ({
          id: 323,
          name: "project",
          owner: { login: "org" },
          html_url: "url",
        }),
        hook: async () => 123,
      }),
    ).rejects.toThrow();
    expect(await db.repository.count({ where: { githubId: 323 } })).toBe(0);
  } finally {
    await db.$executeRawUnsafe('DROP TRIGGER fail_enqueue ON "QueueOutbox"');
  }
});
