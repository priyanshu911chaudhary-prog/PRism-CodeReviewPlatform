import { expect, test, vi } from "vitest";
import { payloadSchema, type Queue } from "../src/lib/queue/contracts";
import { handlers, type Providers } from "../src/worker/handlers";
import type { PrismaClient } from "../src/generated/prisma/client";
vi.mock("server-only", () => ({}));
vi.mock(import("../src/modules/ai/lib/publish"), async (original) => ({
  ...(await original()),
  publishReview: vi.fn(async () => "DONE" as const),
}));
test("queue contract accepts only an ID", async () => {
  expect(payloadSchema.safeParse({ id: "job", token: "private" }).success).toBe(
    false,
  );
  const queue: Queue = { publish: vi.fn(), registerHandler: vi.fn() };
  await queue.publish("index-repo", { id: "r" });
  expect(queue.publish).toHaveBeenCalledWith("index-repo", { id: "r" });
});
test("index and review handlers resolve dependencies only for their stage", async () => {
  const repository = {
    id: "r",
    name: "r",
    owner: "o",
    fullName: "o/r",
    userId: "u",
    indexedAt: null,
  };
  const job = {
    id: "j",
    headSha: "sha",
    prNumber: 2,
    status: "QUEUED",
    repository,
    inputTokens: 0,
    outputTokens: 0,
    embeddingTokens: 0,
    changedFileCount: null,
  };
  const tx = {
    $queryRaw: vi.fn(),
    queueOutbox: { findUnique: () => ({ id: "intent" }) },
    review: {
      findUnique: () => job,
      update: ({ data }: { data: Record<string, unknown> }) =>
        Object.assign(
          job,
          Object.fromEntries(
            Object.entries(data).map(([k, v]) => [
              k,
              v && typeof v === "object" && "increment" in v
                ? Number(job[k as keyof typeof job] ?? 0) + Number(v.increment)
                : v,
            ]),
          ),
        ),
    },
    repository: {
      findUnique: () => repository,
      update: ({ data }: { data: object }) => Object.assign(repository, data),
    },
  };
  const db = {
    $transaction: (fn: (arg: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  const api = {
    index: vi.fn(),
    cleanup: vi.fn(),
    fetch: vi.fn(async () => ({
      headSha: "sha",
      title: "Title",
      description: "Body",
      diff: "+++ b/a.py\n@@ -0,0 +1 @@\n+return 1",
    })),
    search: vi.fn(async () => ({ context: ["ctx"], capped: false, tokens: 1 })),
    model: vi.fn(async () => ({ text: "[]", input: 1, output: 1 })),
    comments: vi.fn(),
  } satisfies Providers;
  const legacy = {
    retrieve: vi.fn(async () => ["legacy context"]),
    generate: vi.fn(async () => "legacy text"),
    generateBrief: vi.fn(async () => ({
      markdown: "legacy text",
      coverage: {
        version: 1,
        mode: "legacy",
        changedFiles: null,
        input: "supplied",
        context: "included",
      } as const,
    })),
  };
  const registered = handlers(db, api, "graph");
  await registered["index-repo"].run({ id: "r" });
  await registered["index-repo"].run({ id: "r" });
  expect(api.index).toHaveBeenCalledOnce();
  api.model.mockRejectedValue(Error("transient"));
  await expect(registered["generate-review"].run({ id: "j" })).rejects.toThrow(
    "All review specialists failed",
  );
  expect(job.status).toBe("GENERATING");
  api.model.mockResolvedValue({ text: "[]", input: 1, output: 1 });
  await registered["generate-review"].run({ id: "j" });
  expect(api.fetch).toHaveBeenCalledOnce();
  expect(api.search).toHaveBeenCalledOnce();
  expect(api.model).toHaveBeenCalledTimes(10);
  expect(api.comments).toHaveBeenCalledOnce();
  Object.assign(job, { status: "QUEUED", graphState: null, pipeline: null });
  await handlers(db, api, "legacy", legacy)["generate-review"].run({ id: "j" });
  expect(legacy.retrieve).toHaveBeenCalledOnce();
  expect(legacy.generateBrief).toHaveBeenCalledWith(
    "Title",
    "Body",
    expect.any(String),
    ["legacy context"],
    null,
    false,
  );
  expect(api.model).toHaveBeenCalledTimes(10);
});
