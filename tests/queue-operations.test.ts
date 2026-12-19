import { beforeAll, afterAll, test, expect, vi } from "vitest";
import {
  startDatabase,
  createUser,
  createRepository,
} from "./helpers/postgres";
import { purgeExpired } from "../src/lib/queue/retention";
import { backfillIndex } from "../scripts/index-backfill";
import { storeLetter, replayLetter } from "../src/lib/queue/dead-letters";
vi.mock("server-only", () => ({}));
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => database?.stop());
test("index backfill previews estimates and enqueues exactly once on apply", async () => {
  const db = database.db;
  const r = await createRepository(db, (await createUser(db)).id);
  const report = vi.fn();
  const estimate = async () => "at least 73";
  await backfillIndex(db, false, estimate, report);
  expect(report.mock.calls.flat().join(" ")).toContain("at least 73");
  expect(await db.queueOutbox.count()).toBe(0);
  await Promise.all(
    [1, 2].map(() => backfillIndex(db, true, estimate, report)),
  );
  expect(await db.queueOutbox.findMany()).toMatchObject([
    { targetId: r.id, job: "index-repo" },
  ]);
  await db.repository.update({
    where: { id: r.id },
    data: { indexError: "failed" },
  });
  await storeLetter(db, {
    id: "index-letter",
    targetId: r.id,
    job: "index-repo",
    attempt: 5,
  });
  expect(await replayLetter(db, "index-letter")).toBe("Queued for replay");
  expect(
    (await db.repository.findUniqueOrThrow({ where: { id: r.id } })).indexError,
  ).toBeNull();
});
test("retention preserves pending intents, fresh receipts and completed reviews; expired checkpoints restart", async () => {
  const db = database.db;
  const r = await createRepository(db, (await createUser(db)).id);
  const now = new Date("2030-01-15"),
    old = new Date("2029-12-31"),
    boundary = new Date("2030-01-01");
  await db.githubDelivery.createMany({
    data: [
      { id: "old", receivedAt: old },
      { id: "boundary", receivedAt: boundary },
    ],
  });
  await db.queueOutbox.createMany({
    data: [
      { job: "index-repo", targetId: "old", publishedAt: old },
      { job: "index-repo", targetId: "pending", availableAt: old },
      { job: "index-repo", targetId: "boundary", publishedAt: boundary },
    ],
  });
  const data = {
    repositoryId: r.id,
    prNumber: 1,
    prTitle: "Title",
    prUrl: "url",
    diff: "patch",
    context: ["snippet"],
    description: "private",
    review: "published",
    coverage: {
      version: 1,
      mode: "legacy",
      input: "supplied",
      context: "no-index",
      changedFiles: null,
    },
    updatedAt: old,
  };
  const done = await db.review.create({
    data: { ...data, status: "DONE", headSha: "done" },
  });
  const stale = await db.review.create({
    data: { ...data, status: "GENERATING", headSha: "stale" },
  });
  const fresh = await db.review.create({
    data: {
      ...data,
      status: "GENERATING",
      headSha: "fresh",
      updatedAt: boundary,
    },
  });
  expect(await purgeExpired(db, 14, now)).toEqual({
    outbox: 1,
    receipts: 1,
    checkpoints: 2,
  });
  expect(
    await db.review.findUniqueOrThrow({ where: { id: done.id } }),
  ).toMatchObject({
    status: "DONE",
    review: "published",
    coverage: data.coverage,
    context: [],
    description: null,
    diff: null,
  });
  expect(
    await db.review.findUniqueOrThrow({ where: { id: stale.id } }),
  ).toMatchObject({
    status: "FETCHING",
    review: "",
    context: [],
    diff: null,
    coverage: null,
  });
  expect(
    await db.review.findUniqueOrThrow({ where: { id: fresh.id } }),
  ).toMatchObject({ status: "GENERATING", diff: "patch" });
  expect(
    await db.queueOutbox.findFirstOrThrow({ where: { targetId: stale.id } }),
  ).toMatchObject({ publishedAt: null });
  expect(await db.githubDelivery.findMany()).toMatchObject([
    { id: "boundary" },
  ]);
  expect(
    await db.queueOutbox.count({
      where: { targetId: { in: ["pending", "boundary"] } },
    }),
  ).toBe(2);
});

test("concurrent sweeps stop restarting a stale review at the configured cap and refund once", async () => {
  const db = database.db;
  const repo = await createRepository(db, (await createUser(db)).id);
  await db.repositoryReviewUsage.create({
    data: { repositoryId: repo.id, count: 2 },
  });
  const job = await db.review.create({
    data: {
      repositoryId: repo.id,
      prNumber: 1,
      prTitle: "title",
      prUrl: "url",
      review: "",
      headSha: "restart",
      status: "POSTING",
      updatedAt: new Date(0),
    },
  });
  const where = { id: job.id };
  const sweep = () => purgeExpired(db, 14, new Date(), 1);
  await sweep();
  expect(await db.review.findUniqueOrThrow({ where })).toMatchObject({
    status: "FETCHING",
    restartCount: 1,
  });
  const intent = { job_targetId: { job: "generate-review", targetId: job.id } };
  await db.queueOutbox.update({
    where: intent,
    data: { publishedAt: new Date() },
  });
  await db.review.update({ where, data: { updatedAt: new Date(0) } });
  await Promise.all([sweep(), sweep()]);
  expect(await db.review.findUniqueOrThrow({ where })).toMatchObject({
    status: "FAILED",
    quotaRefunded: true,
    restartCount: 1,
    error: expect.stringMatching(/restart limit/i),
  });
  expect(
    (
      await db.repositoryReviewUsage.findUniqueOrThrow({
        where: { repositoryId: repo.id },
      })
    ).count,
  ).toBe(1);
  expect(
    (await db.queueOutbox.findUniqueOrThrow({ where: intent })).publishedAt,
  ).not.toBeNull();
});
