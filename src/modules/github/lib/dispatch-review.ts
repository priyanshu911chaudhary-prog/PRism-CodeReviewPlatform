import "server-only";
import type { PrismaClient, ReviewSkipReason } from "@/generated/prisma/client";
import { reserveInTransaction } from "@/modules/ai/lib/jobs";

export async function dispatchReview(db: PrismaClient, id: string) {
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "GithubDelivery" WHERE id=${id} FOR UPDATE`;
      const delivery = await tx.githubDelivery.findUnique({ where: { id } });
      if (!delivery?.githubId || !delivery.prNumber || !delivery.headSha)
        return;
      const connections = await tx.repository.findMany({
        where: {
          githubId: delivery.githubId,
          createdAt: { lte: delivery.receivedAt },
        },
        select: { id: true },
        orderBy: { id: "asc" },
      });
      for (const { id: repositoryId } of connections) {
        await tx.$queryRaw`SELECT id FROM repository WHERE id = ${repositoryId} FOR KEY SHARE`;
        const controls = await tx.repository.findUnique({
          where: { id: repositoryId },
          select: { reviewsPaused: true, skipDraftReviews: true },
        });
        if (!controls) continue;
        const key = {
          repositoryId,
          prNumber: delivery.prNumber,
          headSha: delivery.headSha,
        };
        const reason: ReviewSkipReason | null = controls.reviewsPaused
          ? "PAUSED"
          : controls.skipDraftReviews && delivery.draft
            ? "DRAFT"
            : null;
        if (
          reason &&
          (await tx.review.findUnique({
            where: {
              repositoryId_prNumber_headSha_privateReview: {
                ...key,
                privateReview: false,
              },
            },
            select: { id: true },
          }))
        )
          continue;
        if (
          !reason &&
          (await reserveInTransaction(
            tx,
            repositoryId,
            key.prNumber,
            key.headSha,
          ))
        )
          continue;
        await tx.reviewSkip.createMany({
          data: { ...key, reason: reason ?? "QUOTA" },
          skipDuplicates: true,
        });
      }
      await tx.githubDelivery.update({
        where: { id },
        data: { githubId: null, prNumber: null, headSha: null, draft: null },
      });
    },
    { timeout: 30000 },
  );
}
