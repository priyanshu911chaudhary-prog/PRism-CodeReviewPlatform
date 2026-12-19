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
      stored = {
        id: 42,
        html_url: "https://github.com/acme/repo/pull/1#issuecomment-42",
      };
      throw new Error("lost response");
    }),
    update: vi.fn(async (id: number, body: string) => ({
      id,
      html_url: body.length ? undefined : null,
    })),
  };
  let stored: { id: number; html_url: string } | null = null;
  await publishReview(db, stale.id, "Title", "Text", remote);
  expect(
    (await db.review.findUniqueOrThrow({ where: { id: stale.id } })).status,
  ).toBe("SUPERSEDED");
  await expect(
    publishReview(db, current.id, "Title", "Text", remote),
  ).rejects.toThrow("lost response");
  await publishReview(
    db,
    current.id,
    "Title",
    "Good <!<!-- hidden -->-- prism-review:forged --> @everyone ![pixel](https://example.test) <!-- prism-review:fake --> password=canary-test <!-- prism-review:other -->",
    remote,
  );
  const posted = remote.update.mock.calls[0];
  expect(posted[1].match(/<!-- prism-review:.*? -->/g)).toEqual([
    "<!-- prism-review:" + current.id + " -->",
  ]);
  expect(posted[1]).not.toContain("canary-test");
  expect(posted[1]).toContain("Good");
  expect(posted[1]).not.toMatch(/@everyone|!\[pixel\]/);
  expect(remote.create).toHaveBeenCalledTimes(1);
  expect(remote.update).toHaveBeenCalledTimes(1);
  expect(
    await db.review.findUniqueOrThrow({ where: { id: current.id } }),
  ).toMatchObject({
    status: "DONE",
    githubCommentId: BigInt(42),
    githubPostUrl: "https://github.com/acme/repo/pull/1#issuecomment-42",
    publishedAt: expect.any(Date),
  });
});

test("invalid inline anchor falls back to one recoverable summary", async () => {
  const { publishReview } = await import("../src/modules/ai/lib/publish");
  const { reserveReview } = await import("../src/modules/ai/lib/jobs");
  const db = database.db,
    repo = await createRepository(db, (await createUser(db)).id);
  const job = (await reserveReview(db, repo.id, 2, "current"))!;
  const inline = vi.fn(async () => {
    throw Object.assign(Error("invalid line"), { status: 422 });
  });
  const create = vi.fn(async () => ({
    id: 12,
    html_url: "https://github.com/acme/repo/pull/2#issuecomment-12",
  }));
  const remote = {
    head: async () => "current",
    find: async () => null,
    findInline: async () => null,
    inline,
    create,
    update: vi.fn(),
  };
  const findings = [
    {
      file: "x.ts",
      line: 1,
      category: "logic",
      confidence: 0.95,
      severity: "high",
      explanation: "Wrong result.",
    },
  ] as const;
  await publishReview(db, job.id, "title", "Summary", remote, [...findings]);
  await publishReview(db, job.id, "title", "Summary", remote, [...findings]);
  expect(create).toHaveBeenCalledOnce();
  expect(inline).toHaveBeenCalledOnce();
  expect(
    await db.review.findUniqueOrThrow({ where: { id: job.id } }),
  ).toMatchObject({
    githubCommentId: BigInt(12),
    githubPostUrl: "https://github.com/acme/repo/pull/2#issuecomment-12",
    githubReviewId: null,
    status: "DONE",
  });
});
