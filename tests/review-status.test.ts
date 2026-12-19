import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { TIER_LIMITS } from "../src/modules/payment/lib/limits";
import { compareFindings } from "../src/modules/review/lib/findings";
import {
  createRepository,
  createUser,
  startDatabase,
} from "./helpers/postgres";

let database: Awaited<ReturnType<typeof startDatabase>>;
let userId: string | null;
const githubPull = vi.fn();
const githubViewer = vi.fn();
beforeAll(async () => {
  database = await startDatabase();
  vi.doMock("server-only", () => ({}));
  vi.doMock("@/env", () => ({ env: {} }));
  vi.doMock("@/lib/db", () => ({ default: database.db }));
  vi.doMock("@/lib/auth", () => ({
    auth: {
      api: { getSession: () => (userId ? { user: { id: userId } } : null) },
    },
  }));
  vi.doMock("next/headers", () => ({ headers: async () => new Headers() }));
  vi.doMock("@/modules/github/lib/credential", () => ({
    githubCredential: vi.fn(async () => "test-token"),
  }));
  vi.doMock("@/modules/github/lib/worker-github", () => ({
    githubClient: vi.fn(async () => ({
      rest: { users: { getAuthenticated: githubViewer } },
    })),
    repositoryPull: githubPull,
  }));
});

test.each(["legacy", "graph"] as const)(
  "private pre-review is author-only and never opens the GitHub write client (%s)",
  async (mode) => {
    const { db } = database;
    const own = await createUser(db);
    const other = await createUser(db);
    userId = own.id;
    const repo = await createRepository(db, own.id);
    const { requestReview } =
      await import("../src/modules/review/actions/request-review");
    const { getReviewDetail } = await import("../src/modules/review/actions");
    const { handlers } = await import("../src/worker/handlers");
    const headSha = "c".repeat(40);
    githubPull.mockResolvedValue({
      pull: {
        state: "open",
        draft: true,
        user: { id: 31 },
        head: { sha: headSha },
      },
    });
    const input = { repositoryId: repo.id, prNumber: 1, privateReview: true };
    githubViewer.mockResolvedValue({ data: { id: 32 } });
    await expect(requestReview(input)).resolves.toEqual({
      status: "author-only",
    });
    expect(await db.review.count({ where: { repositoryId: repo.id } })).toBe(0);
    githubViewer.mockResolvedValue({ data: { id: 31 } });
    const privateRequest = await requestReview(input);
    expect(privateRequest.status).toBe("queued");
    if (!("reviewId" in privateRequest) || !privateRequest.reviewId)
      throw Error("Missing private review");
    const id = privateRequest.reviewId;
    await expect(requestReview(input)).resolves.toEqual({
      status: "existing",
      reviewId: id,
    });
    await expect(
      requestReview({ ...input, privateReview: false }),
    ).resolves.toMatchObject({ status: "queued" });
    expect(
      await db.repositoryReviewUsage.findUnique({
        where: { repositoryId: repo.id },
      }),
    ).toMatchObject({ count: 2 });
    expect(
      await db.queueOutbox.findMany({ where: { targetId: id } }),
    ).toMatchObject([{ job: "generate-private-review" }]);
    const api = {
      index: vi.fn(),
      cleanup: vi.fn(),
      fetch: vi.fn(async () => ({
        headSha,
        title: "Private test",
        description: "",
        changedFileCount: 1,
        diff: "diff --git a/app.ts b/app.ts\n+++ b/app.ts\n@@ -0,0 +1 @@\n+export const value = 1;",
      })),
      search: vi.fn(async () => ({ context: null, capped: false, tokens: 0 })),
      model: vi.fn(async () => ({ text: "[]", input: 1, output: 1 })),
      comments: vi.fn(() => {
        throw Error("Private job called GitHub publication");
      }),
    };
    const worker = handlers(db, api, mode, {
      retrieve: async () => null,
      generate: async () => "Private feedback",
      generateBrief: async () => ({
        markdown: "Private feedback",
        findings: [],
        coverage: {
          version: 1,
          mode: "legacy",
          changedFiles: 1,
          input: "supplied",
          context: "no-index",
        },
      }),
    });
    await worker["generate-review"].run({ id });
    expect(api.fetch).not.toHaveBeenCalled();
    await worker["generate-private-review"].run({ id });
    await worker["generate-private-review"].run({ id });
    expect(api.fetch).toHaveBeenCalledOnce();
    expect(api.comments).not.toHaveBeenCalled();
    expect(await db.review.findUnique({ where: { id } })).toMatchObject({
      privateReview: true,
      status: "DONE",
      findings: [],
      publishedAt: null,
      githubPostUrl: null,
      githubCommentId: null,
      githubReviewId: null,
      graphState: null,
      diff: null,
    });
    expect(await getReviewDetail(id)).toMatchObject({
      privateReview: true,
      markdown: expect.stringContaining("Reviewer brief"),
    });
    userId = other.id;
    expect(await getReviewDetail(id)).toBeNull();
  },
);

test("on-demand reviews resolve the live head and reuse the same reservation and outbox", async () => {
  const { db } = database;
  const own = await createUser(db);
  const other = await createUser(db);
  userId = own.id;
  const repo = await createRepository(db, own.id);
  const foreign = await createRepository(db, other.id);
  await db.repository.update({
    where: { id: repo.id },
    data: { reviewsPaused: true, skipDraftReviews: true },
  });
  const { requestReview, reviewRequestOptions } =
    await import("../src/modules/review/actions/request-review");
  const head = "a".repeat(40);
  githubPull.mockReset().mockResolvedValue({
    pull: { state: "open", draft: true, head: { sha: head } },
  });
  expect((await reviewRequestOptions()).repositories).toMatchObject([
    { id: repo.id },
  ]);
  await expect(
    requestReview({ repositoryId: foreign.id, prNumber: 1 }),
  ).resolves.toEqual({ status: "missing" });
  await expect(
    requestReview({
      repositoryId: repo.id,
      prNumber: 1,
      headSha: "client-head",
    }),
  ).resolves.toEqual({ status: "invalid" });
  expect(githubPull).not.toHaveBeenCalled();
  const input = { repositoryId: repo.id, prNumber: 12 };
  const results = await Promise.all([
    requestReview(input),
    requestReview(input),
  ]);
  expect(results.map((result) => result.status).sort()).toEqual([
    "existing",
    "queued",
  ]);
  const reviews = await db.review.findMany({
    where: { repositoryId: repo.id },
  });
  expect(reviews).toHaveLength(1);
  expect(reviews[0]).toMatchObject({
    prNumber: 12,
    headSha: head,
    status: "QUEUED",
  });
  expect(
    await db.queueOutbox.count({
      where: { job: "generate-review", targetId: reviews[0].id },
    }),
  ).toBe(1);
  expect(
    await db.repositoryReviewUsage.findUnique({
      where: { repositoryId: repo.id },
    }),
  ).toMatchObject({ count: 1 });
  await db.repositoryReviewUsage.update({
    where: { repositoryId: repo.id },
    data: { count: TIER_LIMITS.FREE.reviewsPerRepo },
  });
  await expect(requestReview(input)).resolves.toEqual({
    status: "existing",
    reviewId: reviews[0].id,
  });
  githubPull.mockResolvedValue({
    pull: { state: "open", head: { sha: "b".repeat(40) } },
  });
  await expect(requestReview(input)).resolves.toEqual({ status: "quota" });
  expect(await db.review.count({ where: { repositoryId: repo.id } })).toBe(1);
  expect(
    await db.repositoryReviewUsage.findUnique({
      where: { repositoryId: repo.id },
    }),
  ).toMatchObject({ count: TIER_LIMITS.FREE.reviewsPerRepo });
  githubPull.mockResolvedValue({
    pull: { state: "closed", head: { sha: head } },
  });
  await expect(requestReview(input)).resolves.toEqual({ status: "closed" });
  userId = null;
  await expect(requestReview(input)).rejects.toThrow("User not authenticated");
});
afterAll(async () => database?.stop());

test("identifies a rephrased runtime failure at the same code anchor", () => {
  const before = {
    file: "app.py",
    line: 2,
    category: "logic",
    severity: "high",
    anchor: "line-code",
    explanation:
      "Executing `10 // 0` will unconditionally raise a `ZeroDivisionError` when `average()` is called.",
  };
  const rephrased = {
    ...before,
    line: 4,
    explanation:
      "Dividing by zero (`10 // 0`) raises a `ZeroDivisionError` in `average()`.",
  };
  expect(compareFindings([rephrased], [before])).toMatchObject([
    { line: 4, status: "Still present" },
  ]);
  const differentFailure = {
    ...rephrased,
    explanation:
      "The expression `10 // 0` raises a `TypeError` in `average()`.",
  };
  expect(compareFindings([differentFailure], [before])).toMatchObject([
    { status: "Needs another look" },
  ]);
});

test("repository review settings and skipped history are scoped to the signed-in owner", async () => {
  const { db } = database;
  const own = await createUser(db);
  const other = await createUser(db);
  const repo = await createRepository(db, own.id);
  const foreign = await createRepository(db, other.id);
  userId = own.id;
  const { updateReviewControl } =
    await import("../src/modules/repository/actions");
  const { listReviewSkips } = await import("../src/modules/review/actions");
  await expect(
    updateReviewControl({
      id: foreign.id,
      control: "reviewsPaused",
      enabled: true,
    }),
  ).rejects.toThrow("Repository not found");
  await expect(
    updateReviewControl({
      id: repo.id,
      control: "skipDraftReviews",
      enabled: true,
    }),
  ).resolves.toEqual({ success: true });
  await db.reviewSkip.createMany({
    data: [
      { repositoryId: repo.id, prNumber: 1, headSha: "draft", reason: "DRAFT" },
      {
        repositoryId: foreign.id,
        prNumber: 2,
        headSha: "private",
        reason: "PAUSED",
      },
    ],
  });
  expect(await listReviewSkips()).toMatchObject([
    { prNumber: 1, reason: "DRAFT" },
  ]);
  expect(
    await db.repository.findUnique({ where: { id: repo.id } }),
  ).toMatchObject({ skipDraftReviews: true, reviewsPaused: false });
  userId = null;
  await expect(
    updateReviewControl({
      id: repo.id,
      control: "skipDraftReviews",
      enabled: false,
    }),
  ).rejects.toThrow("Unauthorized");
  await expect(listReviewSkips()).rejects.toThrow("User not authenticated");
});

test("review dashboard reads only the owner's projected rows and safely paginates ties", async () => {
  const { db } = database;
  const { listReviews, getReviewDetail } =
    await import("../src/modules/review/actions");
  userId = (await createUser(db)).id;
  const other = await createUser(db);
  const repo = await createRepository(db, userId);
  const otherRepo = await createRepository(db, other.id);
  const fields = {
    prNumber: 1,
    prTitle: "Test review",
    prUrl: "https://github.com/acme/repo/pull/1",
    review: "Checkpoint draft",
    diff: "Private diff",
    context: ["Private snippet"],
    graphState: { checkpoint: true },
    error: "Private error",
    headSha: "abcdef123456",
    createdAt: new Date("2026-12-18T00:00:00Z"),
  };
  await db.review.createMany({
    data: [
      { ...fields, id: "status-a", repositoryId: repo.id, status: "POSTING" },
      {
        ...fields,
        id: "status-b",
        repositoryId: repo.id,
        status: "POSTED",
        review: "Historical result",
        headSha: "published",
        githubPostUrl: "https://github.com.example.net/stale",
      },
      {
        ...fields,
        id: "status-private",
        repositoryId: otherRepo.id,
        status: "DONE",
      },
    ],
  });
  const first = await listReviews({ limit: 1 });
  expect(first.next).toBe("status-b");
  expect(first.reviews).toMatchObject([
    { id: "status-b", status: "POSTED", githubPostUrl: null },
  ]);
  expect(JSON.stringify(first)).not.toMatch(
    /Checkpoint draft|Private diff|Private snippet|Private error/,
  );
  const second = await listReviews({ after: first.next });
  expect(second.reviews).toMatchObject([
    { id: "status-a", status: "POSTING", headSha: "abcdef12" },
  ]);
  expect(await getReviewDetail("status-b")).toMatchObject({
    markdown: "Historical result",
    coverage: null,
  });
  expect(await getReviewDetail("status-a")).toMatchObject({
    markdown: null,
    coverage: null,
  });
  expect(await getReviewDetail("status-private")).toBeNull();
  expect(await listReviews({ after: "status-private" })).toEqual({
    reviews: [],
    next: null,
  });
  await expect(listReviews({ limit: 51 })).rejects.toThrow();
  userId = null;
  await expect(listReviews()).rejects.toThrow("User not authenticated");
});

test("follow-up compares same-mode revisions and keeps missing findings open for another look", async () => {
  const { db } = database;
  const { getReviewDetail } = await import("../src/modules/review/actions");
  userId = (await createUser(db)).id;
  const repo = await createRepository(db, userId);
  const old = {
    file: "app.ts",
    line: 2,
    category: "logic",
    severity: "high",
    explanation: "Blank inputs fail.",
    anchor: "same-line",
  };
  const missing = {
    ...old,
    line: 8,
    explanation: "The result omits zero.",
    anchor: "missing-line",
  };
  const added = {
    ...old,
    line: 10,
    explanation: "Negative values pass.",
    anchor: "new-line",
  };
  const common = {
    repositoryId: repo.id,
    prNumber: 18,
    prTitle: "Follow-up",
    prUrl: "https://github.com/acme/repo/pull/18",
    status: "DONE" as const,
    review: "Brief",
  };
  const previous = await db.review.create({
    data: {
      ...common,
      createdAt: new Date(1),
      headSha: "previous",
      findings: [old, missing],
    },
  });
  await db.review.create({
    data: {
      ...common,
      createdAt: new Date(2),
      headSha: "private",
      privateReview: true,
      findings: [added],
    },
  });
  const current = await db.review.create({
    data: {
      ...common,
      createdAt: new Date(3),
      headSha: "current",
      findings: [{ ...old, line: 5 }, added],
    },
  });
  expect((await getReviewDetail(current.id))?.findingFollowUp).toMatchObject({
    previous: { id: previous.id },
    compared: true,
    entries: [
      { line: 5, status: "Still present", earlier: false },
      { line: 10, status: "New", earlier: false },
      { line: 8, status: "Needs another look", earlier: true },
    ],
  });
});
