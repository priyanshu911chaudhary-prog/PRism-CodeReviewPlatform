import { afterAll, beforeAll, it, expect, vi } from "vitest";
import {
  startDatabase,
  createRepository,
  createUser,
} from "./helpers/postgres";
import { nodes } from "../src/modules/ai/graph/review";
import { processReview } from "../src/worker/review-graph";
import type { PrismaClient } from "../src/generated/prisma/client";
vi.mock("server-only", () => ({}));
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => database?.stop());
it("resumes a committed database checkpoint after each of seven crashes", async () => {
  const db = database.db,
    r = await createRepository(db, (await createUser(db)).id);
  const job = await db.review.create({
    data: {
      repositoryId: r.id,
      prNumber: 1,
      headSha: "s",
      prTitle: "t",
      prUrl: "url",
      review: "",
    },
  });
  const fetch = vi.fn(async () => ({
    title: "t",
    description: "",
    headSha: "s",
    diff: "+++ b/a.py\n@@ -0,0 +1 @@\n+return 1",
  }));
  const search = vi.fn(async () => ({ context: [], tokens: 1, capped: false })),
    model = vi.fn(async () => ({ text: "[]", input: 2, output: 1 }));
  const create = vi.fn(async () => ({ id: 9 }));
  const api = {
    fetch,
    search,
    model,
    index: vi.fn(),
    cleanup: vi.fn(),
    comments: async () => ({
      head: async () => "s",
      find: async () => null,
      create,
      update: vi.fn(),
    }),
  };
  for (const boundary of nodes) {
    const interrupted = new Proxy(db, {
      get(target, key) {
        if (key !== "$transaction") return Reflect.get(target, key);
        return async (...args: Parameters<typeof db.$transaction>) => {
          const result = await db.$transaction(...args);
          const stored = await db.review.findUniqueOrThrow({
            where: { id: job.id },
          });
          if (
            (stored.graphState as { last?: string } | null)?.last ===
              boundary ||
            (boundary === "post" && stored.status === "DONE")
          )
            throw Error("simulated crash");
          return result;
        };
      },
    }) as PrismaClient;
    await expect(processReview(interrupted, api, job.id)).rejects.toThrow(
      "simulated crash",
    );
  }
  await processReview(db, api, job.id);
  expect(fetch).toHaveBeenCalledOnce();
  expect(search).toHaveBeenCalledOnce();
  expect(model).toHaveBeenCalledTimes(5);
  expect(create).toHaveBeenCalledOnce();
  const done = await db.review.findUniqueOrThrow({ where: { id: job.id } });
  expect(done.coverage).toMatchObject({
    version: 1,
    filesWithEvidence: 1,
    context: "no-matches",
  });
  expect(done.graphState).toBeNull();
});
