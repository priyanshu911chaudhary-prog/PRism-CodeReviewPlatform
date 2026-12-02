import type { PrismaClient } from "@/generated/prisma/client";

export async function purgeExpired(
  db: PrismaClient,
  days: number,
  now = new Date(),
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
      const expired = await tx.$executeRaw`
      WITH stale AS (
        UPDATE review SET status='FETCHING', diff=NULL, description=NULL, context='{}', review='', "updatedAt"=${now}
        WHERE status IN ('RETRIEVING','GENERATING','POSTING') AND "updatedAt"<${cutoff}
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
        checkpoints: expired + terminal.count,
      };
    },
    { timeout: 60000 },
  );
}
