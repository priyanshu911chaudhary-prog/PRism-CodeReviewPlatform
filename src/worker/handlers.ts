import type {
  PrismaClient,
  Repository,
  Prisma,
} from "@/generated/prisma/client";
import type { Handler, Job } from "@/lib/queue/contracts";
import { failIndex } from "@/lib/queue/index-recovery";
import { finishInTransaction } from "@/modules/ai/lib/jobs";
import { publishReview, type CommentTarget } from "@/modules/ai/lib/publish";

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
  retrieve(
    r: Connection,
    title: string,
    description: string,
  ): Promise<string[] | null>;
  generate(
    title: string,
    description: string,
    diff: string,
    context: string[],
  ): Promise<string>;
  comments(r: Connection, pr: number): Promise<CommentTarget>;
}

export function handlers(
  db: PrismaClient,
  api: Providers,
): Record<Job, Handler> {
  async function advance(id: string) {
    return db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM review WHERE id=${id} FOR UPDATE`;
        const job = await tx.review.findUnique({
          where: { id },
          include: { repository: true },
        });
        if (!job) return false;
        const where = { id };
        switch (job.status) {
          case "RUNNING":
          case "QUEUED":
            await tx.review.update({ where, data: { status: "FETCHING" } });
            return true;
          case "FETCHING": {
            const data = await api.fetch(job.repository, job.prNumber, tx);
            if (data.headSha !== job.headSha) {
              await finishInTransaction(tx, id, "SUPERSEDED", null);
              return false;
            }
            await tx.review.update({
              where,
              data: {
                status: "RETRIEVING",
                prTitle: data.title,
                description: data.description,
                diff: data.diff,
              },
            });
            return true;
          }
          case "RETRIEVING": {
            const context = await api.retrieve(
              job.repository,
              job.prTitle,
              job.description ?? "",
            );
            await tx.review.update({
              where,
              data: {
                context: context ?? [],
                diffOnly: context === null,
                status: "GENERATING",
              },
            });
            return true;
          }
          case "GENERATING": {
            const review = await api.generate(
              job.prTitle,
              job.description ?? "",
              job.diff ?? "",
              job.context,
            );
            await tx.review.update({
              where,
              data: {
                review: job.diffOnly
                  ? "Diff-only review: no repository index snapshot was ready.\n\n" +
                    review
                  : review,
                status: "POSTING",
              },
            });
            return true;
          }
          case "POSTING":
            return job;
          default:
            return false;
        }
      },
      { timeout: 300000, maxWait: 30000 },
    );
  }
  return {
    "generate-review": {
      async run({ id }) {
        for (;;) {
          const next = await advance(id);
          if (!next) return;
          if (next !== true) {
            await publishReview(
              db,
              id,
              next.prTitle,
              next.review,
              await api.comments(next.repository, next.prNumber),
            );
            return;
          }
        }
      },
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
