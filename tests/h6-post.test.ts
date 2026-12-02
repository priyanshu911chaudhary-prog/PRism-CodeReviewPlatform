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
test("H6 supersedes stale work and recovers a remote comment after a lost response", async () => {
  const { publishReview } = await import("../src/modules/ai/lib/publish");
  const { reserveReview } = await import("../src/modules/ai/lib/jobs");
  const db = database.db;
  const repo = await createRepository(db, (await createUser(db)).id);
  const stale = (await reserveReview(db, repo.id, 1, "old"))!;
  const current = (await reserveReview(db, repo.id, 1, "current"))!;
  const remote = {
    head: async () => "current",
    find: vi.fn(async () => stored),
    create: vi.fn(async () => {
      stored = 42;
      throw new Error("lost response");
    }),
    update: vi.fn(async () => {}),
  };
  let stored: number | null = null;
  await publishReview(db, stale.id, "Title", "Text", remote);
  expect(
    (await db.review.findUniqueOrThrow({ where: { id: stale.id } })).status,
  ).toBe("SUPERSEDED");
  await expect(
    publishReview(db, current.id, "Title", "Text", remote),
  ).rejects.toThrow("lost response");
  await publishReview(db, current.id, "Title", "Text", remote);
  expect(remote.create).toHaveBeenCalledTimes(1);
  expect(remote.update).toHaveBeenCalledTimes(1);
  expect(
    await db.review.findUniqueOrThrow({ where: { id: current.id } }),
  ).toMatchObject({ status: "POSTED", githubCommentId: BigInt(42) });
});
