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
  return (await reserveReviewOutcome(tx, repositoryId, prNumber, headSha))
    .review;
}

export async function reserveReviewOutcome(
  tx: Prisma.TransactionClient,
  repositoryId: string,
  prNumber: number,
  headSha: string,
  userId?: string,
  privateReview = false,
) {
  await tx.$queryRaw`SELECT id FROM repository WHERE id = ${repositoryId} FOR KEY SHARE`;
  const repository = await tx.repository.findUnique({
    where: { id: repositoryId, userId },
    include: {
      user: { select: { subscriptionTier: true, paidThrough: true } },
    },
  });
  if (!repository) return { status: "missing", review: null } as const;
  // Serialize reservations without competing with index metadata updates.
  await tx.repositoryReviewUsage.createMany({
    data: { repositoryId },
    skipDuplicates: true,
  });
  await tx.$queryRaw`SELECT "repositoryId" FROM "RepositoryReviewUsage" WHERE "repositoryId"=${repositoryId} FOR UPDATE`;
  const key = { repositoryId, prNumber, headSha, privateReview };
  const existing = await tx.review.findUnique({
    where: { repositoryId_prNumber_headSha_privateReview: key },
  });
  if (existing) return { status: "existing", review: existing } as const;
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
  if (!charge.count) return { status: "quota", review: null } as const;
  const job = await tx.review.create({
    data: {
      ...key,
      prTitle: "PR #" + prNumber,
      prUrl: repository.url + "/pull/" + prNumber,
      review: "",
    },
  });
  await tx.queueOutbox.create({
    data: {
      job: privateReview ? "generate-private-review" : "generate-review",
      targetId: job.id,
    },
  });
  return { status: "queued", review: job } as const;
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
      coverage: Prisma.DbNull,
      findings: Prisma.DbNull,
      review: "",
    },
  });
  if (!job.quotaRefunded)
    await tx.repositoryReviewUsage.update({
      where: { repositoryId: job.repositoryId },
      data: { count: { decrement: 1 } },
    });
}
