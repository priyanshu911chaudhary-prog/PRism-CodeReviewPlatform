import "server-only";
import { prisma } from "@/lib/db";
import { inngest } from "@/inngest/client";

export async function acceptDelivery(
  id: string,
  owner: string,
  repo: string,
  prNumber: number,
  headSha?: string,
) {
  await prisma.$transaction(
    async (tx) => {
      const receipt = await tx.githubDelivery.createMany({
        data: { id },
        skipDuplicates: true,
      });
      if (!receipt.count) return;
      // Use the same event ID if the remote enqueue succeeds but local commit fails.
      await inngest.send({
        id: "github-" + id,
        name: "github.pull-request.received",
        data: { owner, repo, prNumber, headSha },
      });
    },
    { timeout: 15000 },
  );
}
