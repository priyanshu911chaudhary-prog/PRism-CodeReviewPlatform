import "server-only";
import { type PrismaClient, Prisma } from "@/generated/prisma/client";
import { TIER_LIMITS } from "@/modules/payment/lib/limits";

export function reserveReview(
  db: PrismaClient,
  repositoryId: string,
  prNumber: number,
  headSha: string,
) {
  return db.$transaction(
    (tx) => reserveInTransaction(tx, repositoryId, prNumber, headSha),
    { maxWait: 30000 },
  );
}
export async function reserveInTransaction(
  tx: Prisma.TransactionClient,
  repositoryId: string,
  prNumber: number,
  headSha: string,
) {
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
    (!repository.user.paidThrough || repository.user.paidThrough > new Date());
  const charge = await tx.repositoryReviewUsage.updateMany({
    where: {
      repositoryId,
      ...(paid ? {} : { count: { lt: TIER_LIMITS.FREE.reviewsPerRepo } }),
    },
    data: { count: { increment: 1 } },
  });
  if (!charge.count) return null;
  const job = await tx.review.create({
    data: {
      ...key,
      prTitle: "PR #" + prNumber,
      prUrl: repository.url + "/pull/" + prNumber,
      review: "",
    },
  });
  await tx.queueOutbox.create({
    data: { job: "generate-review", targetId: job.id },
  });
  return job;
}

export function finishUnposted(
  db: PrismaClient,
  id: string,
  status: "SUPERSEDED" | "FAILED",
  error: string | null = null,
) {
  return db.$transaction((tx) => finishInTransaction(tx, id, status, error));
}
export async function finishInTransaction(
  tx: Prisma.TransactionClient,
  id: string,
  status: "SUPERSEDED" | "FAILED",
  error: string | null,
) {
  const [job] = await tx.$queryRaw<
    { repositoryId: string; quotaRefunded: boolean }[]
  >`SELECT "repositoryId","quotaRefunded" FROM review WHERE id=${id} AND status IN ('QUEUED','RUNNING','FETCHING','RETRIEVING','GENERATING','POSTING') FOR UPDATE`;
  if (!job) return;
  await tx.review.update({
    where: { id },
    data: {
      status,
      error,
      quotaRefunded: true,
      diff: null,
      description: null,
      context: [],
      graphState: Prisma.DbNull,
      review: "",
    },
  });
  if (!job.quotaRefunded)
    await tx.repositoryReviewUsage.update({
      where: { repositoryId: job.repositoryId },
      data: { count: { decrement: 1 } },
    });
}
