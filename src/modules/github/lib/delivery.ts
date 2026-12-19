import "server-only";
import { prisma } from "@/lib/db";

export async function acceptDelivery(
  id: string,
  githubId: number,
  prNumber: number,
  headSha: string,
  draft?: boolean,
) {
  return prisma.$transaction(
    async (tx) => {
      const receipt = await tx.githubDelivery.createMany({
        data: { id, githubId: BigInt(githubId), prNumber, headSha, draft },
        skipDuplicates: true,
      });
      if (!receipt.count) return;
      await tx.queueOutbox.create({
        data: { job: "dispatch-review", targetId: id },
      });
    },
    { maxWait: 2000, timeout: 4000 },
  );
}
