import type { PrismaClient } from "@/generated/prisma/client";
import { jobs, type Queue } from "./contracts";
export async function relayOne(
  db: PrismaClient,
  queue: Pick<Queue, "publish">,
) {
  return db.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<
        { id: string; job: string; targetId: string; attempts: number }[]
      >`SELECT id,job,"targetId",attempts FROM "QueueOutbox" WHERE "publishedAt" IS NULL AND "availableAt" <= CURRENT_TIMESTAMP ORDER BY "availableAt",id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!row) return false;
      try {
        const job = jobs.find((name) => name === row.job);
        if (!job) throw Error("Unknown job");
        await queue.publish(job, { id: row.targetId });
      } catch {
        await tx.queueOutbox.update({
          where: { id: row.id },
          data: {
            attempts: { increment: 1 },
            error: "Broker publication unconfirmed",
            availableAt: new Date(
              Date.now() +
                Math.min(60000, 1000 * 2 ** Math.min(row.attempts, 6)),
            ),
          },
        });
        return true;
      }
      await tx.queueOutbox.update({
        where: { id: row.id },
        data: {
          attempts: { increment: 1 },
          publishedAt: new Date(),
          error: null,
        },
      });
      return true;
    },
    { timeout: 30000 },
  );
}
