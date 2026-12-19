import type { PrismaClient } from "@/generated/prisma/client";

import { recoverStaleIndexes } from "./index-recovery";
import { finishInTransaction } from "@/modules/ai/lib/jobs";

export async function purgeExpired(
  db: PrismaClient,
  days: number,
  now = new Date(),
  restartLimit = 3,
) {
  const cutoff = new Date(now.getTime() - days * 86400000);
  return db.$transaction(
    async (tx) => {
      const outbox =
        await tx.$executeRaw`DELETE FROM "QueueOutbox" o WHERE o."publishedAt"<${cutoff}
       AND NOT EXISTS (SELECT 1 FROM repository r WHERE o.job='index-repo' AND r.id=o."targetId"
       AND r."indexError" IS NULL AND r."lastIndexIntent" IS DISTINCT FROM o.id)
       AND NOT EXISTS (SELECT 1 FROM "GithubDelivery" d WHERE o.job='dispatch-review'
       AND d.id=o."targetId" AND d."githubId" IS NOT NULL)`;
      const receipts = await tx.githubDelivery.deleteMany({
        where: { githubId: null, receivedAt: { lt: cutoff } },
      });
      // A delayed delivery must refetch its inputs instead of generating from an empty diff.
      const exhausted = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM review
        WHERE status IN ('FETCHING','RETRIEVING','GENERATING','POSTING')
          AND "updatedAt"<${cutoff} AND "restartCount">=${restartLimit}
        ORDER BY id FOR UPDATE SKIP LOCKED
      `;
      for (const { id } of exhausted) {
        await finishInTransaction(
          tx,
          id,
          "FAILED",
          "Stale review reached its restart limit",
        );
      }
      const expired = await tx.$executeRaw`
      WITH stale AS (
        UPDATE review SET "restartCount"="restartCount"+1, status='FETCHING', "graphState"=NULL, coverage=NULL, findings=NULL, diff=NULL, description=NULL, context='{}', review='', "updatedAt"=${now}
        WHERE status IN ('FETCHING','RETRIEVING','GENERATING','POSTING') AND "restartCount"<${restartLimit} AND "updatedAt"<${cutoff}
        RETURNING id, "privateReview"
      )
      INSERT INTO "QueueOutbox" (id,job,"targetId","availableAt")
      SELECT gen_random_uuid()::text,
        CASE WHEN "privateReview" THEN 'generate-private-review' ELSE 'generate-review' END,
        id,${now} FROM stale
      ON CONFLICT (job,"targetId") DO UPDATE SET "availableAt"=EXCLUDED."availableAt",
        "publishedAt"=NULL,error=NULL,attempts=0
    `;
      await recoverStaleIndexes(tx, cutoff, now, restartLimit);
      const terminal = await tx.review.updateMany({
        where: {
          updatedAt: { lt: cutoff },
          status: { in: ["DONE", "POSTED", "FAILED", "SUPERSEDED"] },
          OR: [
            { diff: { not: null } },
            { description: { not: null } },
            { context: { isEmpty: false } },
          ],
        },
        data: { diff: null, description: null, context: [] },
      });
      return {
        outbox,
        receipts: receipts.count,
        checkpoints: expired + terminal.count + exhausted.length,
      };
    },
    { timeout: 60000 },
  );
}
