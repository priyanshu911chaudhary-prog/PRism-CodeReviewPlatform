import type { PrismaClient } from "@/generated/prisma/client";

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
      const outbox = await tx.queueOutbox.deleteMany({
        where: { publishedAt: { lt: cutoff } },
      });
      const receipts = await tx.githubDelivery.deleteMany({
        where: { receivedAt: { lt: cutoff } },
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
        UPDATE review SET "restartCount"="restartCount"+1, status='FETCHING', diff=NULL, description=NULL, context='{}', review='', "updatedAt"=${now}
        WHERE status IN ('FETCHING','RETRIEVING','GENERATING','POSTING') AND "restartCount"<${restartLimit} AND "updatedAt"<${cutoff}
        RETURNING id
      )
      INSERT INTO "QueueOutbox" (id,job,"targetId","availableAt")
      SELECT gen_random_uuid()::text,'generate-review',id,${now} FROM stale
      ON CONFLICT (job,"targetId") DO UPDATE SET "availableAt"=EXCLUDED."availableAt",
        "publishedAt"=NULL,error=NULL,attempts=0
    `;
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
        outbox: outbox.count,
        receipts: receipts.count,
        checkpoints: expired + terminal.count + exhausted.length,
      };
    },
    { timeout: 60000 },
  );
}
