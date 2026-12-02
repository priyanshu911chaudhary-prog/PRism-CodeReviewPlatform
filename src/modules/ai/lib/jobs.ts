import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { TIER_LIMITS } from "@/modules/payment/lib/limits";

export function reserveReview(
  db: PrismaClient,
  repositoryId: string,
  prNumber: number,
  headSha: string,
) {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM repository WHERE id = ${repositoryId} FOR UPDATE`;
      const repository = await tx.repository.findUnique({
        where: { id: repositoryId },
        include: {
          user: { select: { subscriptionTier: true, paidThrough: true } },
        },
      });
      if (!repository) return null;
      const key = { repositoryId, prNumber, headSha };
      const existing = await tx.review.findUnique({
        where: { repositoryId_prNumber_headSha: key },
      });
      if (existing) return existing;
      await tx.repositoryReviewUsage.upsert({
        where: { repositoryId },
        create: { repositoryId },
        update: {},
      });
      const paid =
        repository.user.subscriptionTier === "PRO" &&
        (!repository.user.paidThrough ||
          repository.user.paidThrough > new Date());
      const charge = await tx.repositoryReviewUsage.updateMany({
        where: {
          repositoryId,
          ...(paid ? {} : { count: { lt: TIER_LIMITS.FREE.reviewsPerRepo } }),
        },
        data: { count: { increment: 1 } },
      });
      if (!charge.count) return null;
      return tx.review.create({
        data: {
          ...key,
          prTitle: "PR #" + prNumber,
          prUrl: repository.url + "/pull/" + prNumber,
          review: "",
        },
      });
    },
    { maxWait: 30000 },
  );
}

export function finishUnposted(
  db: PrismaClient,
  id: string,
  status: "SUPERSEDED" | "FAILED",
  error: string | null = null,
  queuedOnly = false,
) {
  return db.$transaction(async (tx) => {
    const updated = await tx.review.updateManyAndReturn({
      where: {
        id,
        status: { in: queuedOnly ? ["QUEUED"] : ["RUNNING", "QUEUED"] },
      },
      data: { status, error },
      select: { repositoryId: true },
    });
    if (updated.length)
      await tx.repositoryReviewUsage.update({
        where: { repositoryId: updated[0].repositoryId },
        data: { count: { decrement: 1 } },
      });
  });
}
