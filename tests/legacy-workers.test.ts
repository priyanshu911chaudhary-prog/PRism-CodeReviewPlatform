import { expect, test, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  files: vi.fn(async () => [{ path: "a", content: "text" }]),
  index: vi.fn(),
  diff: vi.fn(async () => ({
    title: "title",
    description: "body",
    diff: "diff",
    headSha: "head",
  })),
  context: vi.fn(async () => ["snippet"]),
  generate: vi.fn(async () => ({ text: "review" })),
  publish: vi.fn(async () => "POSTED"),
}));
vi.mock("@/inngest/client", () => ({
  inngest: { createFunction: (_: unknown, handler: unknown) => handler },
}));
vi.mock("@/modules/github/lib/github", () => ({
  getRepoFileContents: mocks.files,
  getDiff: mocks.diff,
}));
vi.mock("@/modules/ai/lib/rag", () => ({
  retrieveContext: mocks.context,
  indexCodebase: mocks.index,
}));
vi.mock("@/lib/ai", () => ({ google: vi.fn() }));
vi.mock("ai", () => ({ generateText: mocks.generate }));
vi.mock("@/modules/ai/lib/publish", () => ({ publishReview: mocks.publish }));
vi.mock("@/modules/ai/lib/jobs", () => ({ finishUnposted: vi.fn() }));
vi.mock("@/lib/db", () => ({
  default: {
    account: { findFirst: async () => ({ accessToken: "credential" }) },
    review: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => ({
        headSha: "head",
        prNumber: 1,
        repository: { userId: "u", owner: "org", name: "repo" },
      }),
    },
  },
}));
const step = { run: async (_: string, fn: () => Promise<unknown>) => fn() };
type Run = (input: {
  event: { data: object };
  step: typeof step;
}) => Promise<unknown>;
test("index fetches repository files and sends them to the repository namespace", async () => {
  const { indexRepo } = await import("../src/app/api/inngest/functions/index");
  await (indexRepo as unknown as Run)({
    step,
    event: { data: { owner: "org", repo: "repo", userId: "u" } },
  });
  expect(mocks.index).toHaveBeenCalledWith("org/repo", [
    { path: "a", content: "text" },
  ]);
});
test("review fetches its revision, retrieves context, generates text and posts", async () => {
  const { generateReview } =
    await import("../src/app/api/inngest/functions/review");
  await (generateReview as unknown as Run)({
    step,
    event: { data: { jobId: "j" } },
  });
  expect(mocks.diff).toHaveBeenCalledOnce();
  expect(mocks.context).toHaveBeenCalledWith(
    "PR Title: title\nPR Description: body",
    "org/repo",
    3,
  );
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(mocks.publish).toHaveBeenCalledOnce();
});
