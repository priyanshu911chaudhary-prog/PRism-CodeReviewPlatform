import "server-only";
import prisma from "@/lib/db";
import { Octokit } from "octokit";
import { inngest } from "@/inngest/client";
import { reserveReview, finishUnposted } from "./jobs";

export async function reviewPullRequest(
  owner: string,
  repo: string,
  prNumber: number,
  deliveredHead?: string,
  lastAttempt = false,
) {
  const repositories = await prisma.repository.findMany({
    where: { fullName: { equals: owner + "/" + repo, mode: "insensitive" } },
    select: { id: true, userId: true },
  });
  const jobIds: string[] = [];
  for (const repository of repositories) {
    let head = deliveredHead;
    if (!head) {
      const account = await prisma.account.findFirstOrThrow({
        where: { userId: repository.userId, providerId: "github" },
      });
      if (!account.accessToken) throw new Error("Missing GitHub credential");
      const client = new Octokit({ auth: account.accessToken });
      head = (
        await client.rest.pulls.get({ owner, repo, pull_number: prNumber })
      ).data.head.sha;
    }
    const job = await reserveReview(prisma, repository.id, prNumber, head);
    if (!job) continue;
    if (job.status === "QUEUED") {
      try {
        await inngest.send({
          id: "review-" + job.id,
          name: "pr.review.requested",
          data: { jobId: job.id },
        });
      } catch (error) {
        if (lastAttempt)
          await finishUnposted(
            prisma,
            job.id,
            "FAILED",
            error instanceof Error ? error.message : "Queue unavailable",
            true,
          );
        throw error;
      }
    }
    jobIds.push(job.id);
  }
  return { jobIds };
}
