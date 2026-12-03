import type { Prisma } from "@/generated/prisma/client";
import { rearmIndex } from "@/modules/github/lib/push";
export async function failIndex(
  tx: Prisma.TransactionClient,
  id: string,
  reason: string,
) {
  if (id.startsWith("cleanup:")) {
    await tx.indexSnapshot.updateMany({
      where: { id: id.slice(8), status: "SUPERSEDED", error: null },
      data: { error: reason },
    });
    return;
  }
  const [active] = await tx.$queryRaw<{ id: string }[]>`
   SELECT r.id FROM repository r LEFT JOIN "QueueOutbox" o ON o.job='index-repo' AND o."targetId"=r.id
   WHERE r.id=${id} AND r."indexError" IS NULL AND (r."indexedAt" IS NULL OR (o.id IS NOT NULL AND r."lastIndexIntent" IS DISTINCT FROM o.id))
   FOR UPDATE OF r`;
  if (!active) return;
  const failed = await tx.repository.updateMany({
    where: { id, indexError: null },
    data: { indexError: reason, indexedAt: null },
  });
  if (failed.count)
    await tx.indexSnapshot.updateMany({
      where: { repositoryId: id, status: "BUILDING" },
      data: { status: "SUPERSEDED", restartCount: 0, error: null },
    });
}
export async function recoverStaleIndexes(
  tx: Prisma.TransactionClient,
  cutoff: Date,
  now: Date,
  cap: number,
) {
  const builds = await tx.$queryRaw<
    { id: string; target: string; restartCount: number }[]
  >`
 SELECT s.id,r.id AS target,s."restartCount" FROM repository r JOIN index_snapshot s ON s."repositoryId"=r.id
 WHERE s.status='BUILDING' AND r."indexError" IS NULL AND s."updatedAt"<${cutoff} ORDER BY r.id FOR UPDATE OF r SKIP LOCKED`;
  const deletes = await tx.$queryRaw<typeof builds>`
 SELECT id,'cleanup:'||id AS target,"restartCount" FROM index_snapshot WHERE status='SUPERSEDED' AND error IS NULL AND "updatedAt"<${cutoff} ORDER BY id FOR UPDATE SKIP LOCKED`;
  for (const s of [...builds, ...deletes]) {
    if (s.restartCount >= cap) {
      await failIndex(tx, s.target, "Index job reached its restart limit");
      await tx.queueDeadLetter.create({
        data: {
          id: crypto.randomUUID(),
          targetId: s.target,
          job: "index-repo",
          attempt: s.restartCount + 1,
        },
      });
    } else {
      await tx.indexSnapshot.update({
        where: { id: s.id },
        data: { updatedAt: now, restartCount: { increment: 1 } },
      });
      await rearmIndex(tx, s.target);
    }
  }
}
