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
test("paused and draft decisions use no quota and a ready event can review the same revision once", async () => {
  const { db } = database;
  const repo = await createRepository(db, (await createUser(db)).id);
  const githubId = 325;
  const { acceptDelivery } = await import("../src/modules/github/lib/delivery");
  const { dispatchReview } =
    await import("../src/modules/github/lib/dispatch-review");
  async function deliver(draft: boolean) {
    const id = randomUUID();
    await acceptDelivery(id, githubId, 1, "same-head", draft);
    await dispatchReview(db, id);
  }
  await db.repository.update({
    where: { id: repo.id },
    data: { githubId, reviewsPaused: true, skipDraftReviews: true },
  });
  await deliver(true);
  await db.repository.update({
    where: { id: repo.id },
    data: { reviewsPaused: false },
  });
  await deliver(true);
  await deliver(true);
  expect(
    await db.reviewSkip.findMany({
      where: { repositoryId: repo.id },
      orderBy: { reason: "asc" },
      select: { reason: true },
    }),
  ).toEqual([{ reason: "PAUSED" }, { reason: "DRAFT" }]);
  expect(
    await db.repositoryReviewUsage.findUnique({
      where: { repositoryId: repo.id },
    }),
  ).toBeNull();
  expect(await db.review.count({ where: { repositoryId: repo.id } })).toBe(0);
  await Promise.all([deliver(false), deliver(false)]);
  expect(
    await db.repositoryReviewUsage.findUnique({
      where: { repositoryId: repo.id },
    }),
  ).toMatchObject({ count: 1 });
  expect(
    await db.review.count({
      where: { repositoryId: repo.id, headSha: "same-head" },
    }),
  ).toBe(1);
});

test("one reservation and outbox intent per connection, including concurrent duplicate deliveries", async () => {
  const { db } = database;
  const u = await createUser(db);
  const other = await createUser(db);
  const r = await createRepository(db, u.id);
  const { name, fullName, url, owner } = r;
  const githubId = 321;
  await db.repository.update({ where: { id: r.id }, data: { githubId } });
  const otherConnection = await db.repository.create({
    data: { name, fullName, url, owner, userId: other.id, githubId },
  });
  const { acceptDelivery } = await import("../src/modules/github/lib/delivery");
  const { dispatchReview } =
    await import("../src/modules/github/lib/dispatch-review");
  const id = randomUUID();
  const second = randomUUID();
  await Promise.all(
    [id, id, second].map((delivery) =>
      acceptDelivery(delivery, githubId, 1, "sha"),
    ),
  );
  const deliveryIds = [id, second];
  const reviewScope = { repositoryId: { in: [r.id, otherConnection.id] } };
  expect(
    await db.githubDelivery.count({ where: { id: { in: deliveryIds } } }),
  ).toBe(2);
  expect(await db.review.count({ where: reviewScope })).toBe(0);
  expect(
    await db.queueOutbox.count({
      where: { job: "dispatch-review", targetId: { in: deliveryIds } },
    }),
  ).toBe(2);
  await Promise.all(
    [id, id, second].map((delivery) => dispatchReview(db, delivery)),
  );
  const reviews = await db.review.findMany({
    where: reviewScope,
    select: { id: true },
  });
  expect(reviews).toHaveLength(2);
  expect(
    await db.queueOutbox.count({
      where: {
        job: "generate-review",
        targetId: { in: reviews.map(({ id }) => id) },
      },
    }),
  ).toBe(2);
  expect(
    (await db.repositoryReviewUsage.findMany({ where: reviewScope })).map(
      (r) => r.count,
    ),
  ).toEqual([1, 1]);
});

test("accepts and dispatches a delivery while indexing holds the repository lock", async () => {
  const { db } = database;
  const repo = await createRepository(db, (await createUser(db)).id);
  const githubId = 324;
  await db.repository.update({ where: { id: repo.id }, data: { githubId } });
  const { acceptDelivery } = await import("../src/modules/github/lib/delivery");
  const { dispatchReview } =
    await import("../src/modules/github/lib/dispatch-review");
  const id = randomUUID();
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM repository WHERE id=${repo.id} FOR NO KEY UPDATE`;
      await acceptDelivery(id, githubId, 1, "sha");
      expect(await db.review.count({ where: { repositoryId: repo.id } })).toBe(
        0,
      );
      await dispatchReview(db, id);
      expect(await db.review.count({ where: { repositoryId: repo.id } })).toBe(
        1,
      );
    },
    { timeout: 6000 },
  );
}, 8000);

test("failure to create an outbox row rolls back the delivery or connection", async () => {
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
