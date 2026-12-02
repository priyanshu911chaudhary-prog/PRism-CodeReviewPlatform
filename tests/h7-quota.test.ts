import { beforeAll, afterAll, expect, test, vi } from "vitest";
import {
  createRepository,
  createUser,
  startDatabase,
} from "./helpers/postgres";
vi.mock("server-only", () => ({}));
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => {
  await database?.stop();
});
test("H7 reserves five of twenty distinct jobs and refunds a terminal failure once", async () => {
  const { reserveReview, finishUnposted } =
    await import("../src/modules/ai/lib/jobs");
  const db = database.db;
  const repo = await createRepository(db, (await createUser(db)).id);
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      reserveReview(db, repo.id, 1, String(i)),
    ),
  );
  const jobs = results.filter((job) => job !== null);
  expect(jobs).toHaveLength(5);
  const job = jobs[0]!;
  const retry = await reserveReview(db, repo.id, 1, job.headSha);
  expect(retry?.id).toBe(job.id);
  await Promise.all(
    [1, 2].map(() => finishUnposted(db, job.id, "FAILED", "provider failed")),
  );
  expect(
    await db.review.findUniqueOrThrow({ where: { id: job.id } }),
  ).toMatchObject({ status: "FAILED", error: "provider failed" });
  expect(
    await db.repositoryReviewUsage.findUniqueOrThrow({
      where: { repositoryId: repo.id },
    }),
  ).toMatchObject({ count: 4 });
});

test("H7 releases a reservation after dispatch exhausts its retries", async () => {
  const db = database.db;
  const repo = await createRepository(db, (await createUser(db)).id);
  vi.doMock("@/lib/db", () => ({ default: db }));
  vi.doMock("@/inngest/client", () => ({
    inngest: {
      send: async () => {
        throw Error("queue unavailable");
      },
    },
  }));
  const { reviewPullRequest } = await import("../src/modules/ai/lib/dispatch");
  await expect(
    reviewPullRequest(repo.owner, repo.name, 1, "head", true),
  ).rejects.toThrow();
  expect(
    await db.review.findFirstOrThrow({ where: { repositoryId: repo.id } }),
  ).toMatchObject({ status: "FAILED", error: "queue unavailable" });
  expect(
    (
      await db.repositoryReviewUsage.findUniqueOrThrow({
        where: { repositoryId: repo.id },
      })
    ).count,
  ).toBe(0);
});
