import { processReview } from "./review-graph";
import type { Model, Hunk, Limits } from "@/modules/ai/graph/review";
import type { Search } from "@/modules/ai/graph/retrieve";
import type {
  PrismaClient,
  Repository,
  Prisma,
} from "@/generated/prisma/client";
import type { Handler, Job } from "@/lib/queue/contracts";
import { failIndex } from "@/lib/queue/index-recovery";
import { finishInTransaction } from "@/modules/ai/lib/jobs";
import { type CommentTarget } from "@/modules/ai/lib/publish";

type Connection = Pick<
  Repository,
  "id" | "githubId" | "owner" | "name" | "fullName" | "userId"
>;
export interface Providers {
  index(r: Connection, tx: Prisma.TransactionClient): Promise<void | boolean>;
  cleanup(id: string, tx: Prisma.TransactionClient): Promise<void>;
  fetch(
    r: Connection,
    pr: number,
    tx: Prisma.TransactionClient,
  ): Promise<{
    headSha: string;
    diff: string;
    title: string;
    description: string;
  }>;
  search(r: Connection, hunks: Hunk[], budget: number): Promise<Search>;
  model: Model;
  limits?: Limits;
  comments(r: Connection, pr: number): Promise<CommentTarget>;
}

export function handlers(
  db: PrismaClient,
  api: Providers,
): Record<Job, Handler> {
  return {
    "generate-review": {
      run: ({ id }) => processReview(db, api, id),
      async failed({ id }, reason) {
        await db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM review WHERE id=${id} FOR UPDATE`;
          const job = await tx.review.findUnique({
            where: { id },
            select: { status: true },
          });
          if (job)
            await finishInTransaction(
              tx,
              id,
              "FAILED",
              reason + " during " + job.status + " after final attempt",
            );
        });
      },
    },
    "index-repo": {
      async run({ id }) {
        await db.$transaction(
          async (tx) => {
            if (id.startsWith("cleanup:")) return api.cleanup(id.slice(8), tx);
            await tx.$queryRaw`SELECT id FROM repository WHERE id=${id} FOR UPDATE`;
            const r = await tx.repository.findUnique({ where: { id } });
            if (!r || r.indexError) return;
            const intent = await tx.queueOutbox.findUnique({
              where: { job_targetId: { job: "index-repo", targetId: id } },
              select: { id: true },
            });
            if (r.indexedAt && (!intent || intent.id === r.lastIndexIntent))
              return;
            if ((await api.index(r, tx)) === false) return;
            await tx.repository.update({
              where: { id },
              data: { indexedAt: new Date(), lastIndexIntent: intent?.id },
            });
          },
          { timeout: 900000, maxWait: 30000 },
        );
      },
      async failed({ id }, reason) {
        await db.$transaction((tx) => failIndex(tx, id, reason));
      },
    },
  };
}
