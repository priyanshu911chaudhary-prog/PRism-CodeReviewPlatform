import type { PrismaClient } from "@/generated/prisma/client";
import { finishInTransaction } from "@/modules/ai/lib/jobs";
import { failIndex } from "./index-recovery";
import { isReviewJob, jobs, type Job } from "./contracts";
export interface DeadLetter {
  id: string;
  job: Job;
  targetId: string;
  attempt: number;
  deliveryLimitExceeded?: boolean;
}

export async function storeLetter(db: PrismaClient, letter: DeadLetter) {
  const { deliveryLimitExceeded, ...record } = letter;
  await db.$transaction(async (tx) => {
    const inserted = await tx.queueDeadLetter.createMany({
      data: record,
      skipDuplicates: true,
    });
    if (!inserted.count || !deliveryLimitExceeded) return;
    // Broker-side failures never reached the handler's terminal callback.
    const reason = "Broker delivery limit exceeded";
    if (isReviewJob(record.job)) {
      await finishInTransaction(tx, record.targetId, "FAILED", reason);
    } else if (record.job === "index-repo") {
      await failIndex(tx, record.targetId, reason);
    }
  });
}
export async function replayLetter(db: PrismaClient, id: string) {
  return db.$transaction(async (tx) => {
    const [letter] = await tx.$queryRaw<
      { job: string; targetId: string; replayedAt: Date | null }[]
    >`SELECT job,"targetId","replayedAt" FROM "QueueDeadLetter" WHERE id=${id} FOR UPDATE`;
    if (!letter) throw Error("Unknown dead letter");
    if (letter.replayedAt) return "Already replayed";
    const job = jobs.find((j) => j === letter.job);
    if (!job) throw Error("Unknown job");
    // Only the failed target may transition. A replay keeps the original refund.
    const { count } = isReviewJob(job)
      ? await tx.review.updateMany({
          where: { id: letter.targetId, status: "FAILED" },
          data: { status: "QUEUED", error: null, quotaRefunded: true },
        })
      : job === "dispatch-review"
        ? {
            count: await tx.githubDelivery.count({
              where: { id: letter.targetId, githubId: { not: null } },
            }),
          }
        : letter.targetId.startsWith("cleanup:")
          ? await tx.indexSnapshot.updateMany({
              where: {
                id: letter.targetId.slice(8),
                status: "SUPERSEDED",
                error: { not: null },
              },
              data: { error: null, restartCount: 0 },
            })
          : await tx.repository.updateMany({
              where: {
                id: letter.targetId,
                indexedAt: null,
                indexError: { not: null },
              },
              data: { indexError: null },
            });
    if (!count) throw Error("Target is missing or is not in a failed state");
    const key = { job, targetId: letter.targetId };
    await tx.queueOutbox.upsert({
      where: { job_targetId: key },
      create: key,
      update: {
        availableAt: new Date(),
        publishedAt: null,
        error: null,
        attempts: 0,
      },
    });
    await tx.queueDeadLetter.update({
      where: { id },
      data: { replayedAt: new Date() },
    });
    return "Queued for replay";
  });
}
