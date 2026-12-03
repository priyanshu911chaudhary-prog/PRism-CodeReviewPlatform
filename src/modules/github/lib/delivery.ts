import "server-only";
import { prisma } from "@/lib/db";
import { reserveInTransaction } from "@/modules/ai/lib/jobs";
export async function acceptDelivery(
  id: string,
  githubId: number,
  prNumber: number,
  headSha: string,
) {
  return prisma.$transaction(
    async (tx) => {
      const receipt = await tx.githubDelivery.createMany({
        data: { id },
        skipDuplicates: true,
      });
      if (!receipt.count) return;
      const connections = await tx.repository.findMany({
        where: { githubId: BigInt(githubId) },
        select: { id: true },
        orderBy: { id: "asc" },
      });
      for (const connection of connections)
        await reserveInTransaction(tx, connection.id, prNumber, headSha);
    },
    { timeout: 30000 },
  );
}
