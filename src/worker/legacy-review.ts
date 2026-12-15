import type { PrismaClient } from "@/generated/prisma/client";
import type { Providers } from "./handlers";
import type { baseline } from "@/modules/ai/lib/single-prompt";
import { finishInTransaction } from "@/modules/ai/lib/jobs";
import { publishReview, reviewText } from "@/modules/ai/lib/publish";
export async function processLegacyReview(
  db: PrismaClient,
  api: Providers,
  legacy: ReturnType<typeof baseline>,
  id: string,
) {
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
            const context = await legacy.retrieve(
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
            const review = await reviewText(
              await legacy.generate(
                job.prTitle,
                job.description ?? "",
                job.diff ?? "",
                job.context,
              ),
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
}
