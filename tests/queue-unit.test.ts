import { expect, test, vi } from "vitest";
import { payloadSchema, type Queue } from "../src/lib/queue/contracts";
import { handlers, type Providers } from "../src/worker/handlers";
import type { PrismaClient } from "../src/generated/prisma/client";
vi.mock("server-only", () => ({}));
vi.mock("@/modules/ai/lib/publish", () => ({
  publishReview: vi.fn(async () => "DONE"),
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
  };
  const tx = {
    $queryRaw: vi.fn(),
    queueOutbox: { findUnique: () => ({ id: "intent" }) },
    review: {
      findUnique: () => job,
      update: ({ data }: { data: object }) => Object.assign(job, data),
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
      diff: "Diff",
    })),
    retrieve: vi.fn(async () => ["ctx"]),
    generate: vi.fn(async () => "review"),
    comments: vi.fn(),
  } satisfies Providers;
  const registered = handlers(db, api);
  await registered["index-repo"].run({ id: "r" });
  await registered["index-repo"].run({ id: "r" });
  expect(api.index).toHaveBeenCalledOnce();
  api.generate.mockRejectedValueOnce(Error("transient"));
  await expect(registered["generate-review"].run({ id: "j" })).rejects.toThrow(
    "transient",
  );
  expect(job.status).toBe("GENERATING");
  await registered["generate-review"].run({ id: "j" });
  expect(api.fetch).toHaveBeenCalledOnce();
  expect(api.retrieve).toHaveBeenCalledOnce();
  expect(api.generate).toHaveBeenCalledWith("Title", "Body", "Diff", ["ctx"]);
  expect(api.comments).toHaveBeenCalledOnce();
});
