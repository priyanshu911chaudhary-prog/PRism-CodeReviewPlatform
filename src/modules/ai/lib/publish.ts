import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";

export interface CommentTarget {
  head(): Promise<string>;
  find(marker: string): Promise<number | null>;
  create(body: string): Promise<number>;
  update(id: number, body: string): Promise<void>;
}

export async function publishReview(
  db: PrismaClient,
  id: string,
  prTitle: string,
  review: string,
  remote: CommentTarget,
) {
  return db.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT r.id FROM repository r JOIN review j ON j."repositoryId"=r.id WHERE j.id=${id} FOR UPDATE OF r,j`;
      if (!locked.length) return "SUPERSEDED";
      const job = await tx.review.findUniqueOrThrow({ where: { id } });
      if (
        job.status !== "QUEUED" &&
        job.status !== "RUNNING" &&
        job.status !== "POSTING"
      )
        return job.status;
      const marker = "<!-- prism-review:" + id + " -->";
      const existing =
        job.githubCommentId === null
          ? await remote.find(marker)
          : Number(job.githubCommentId);
      if ((await remote.head()) !== job.headSha) {
        await tx.review.update({
          where: { id },
          data: {
            status: "SUPERSEDED",
            diff: null,
            description: null,
            context: [],
          },
        });
        await tx.repositoryReviewUsage.update({
          where: { repositoryId: job.repositoryId },
          data: { count: { decrement: 1 } },
        });
        return "SUPERSEDED";
      }
      const body = "PRism Code Review\n\n" + review + "\n\n" + marker;
      const commentId = existing ?? (await remote.create(body));
      if (existing !== null) await remote.update(existing, body);
      await tx.review.update({
        where: { id },
        data: {
          githubCommentId: BigInt(commentId),
          prTitle,
          review,
          status: "DONE",
          diff: null,
          description: null,
          context: [],
        },
      });
      return "DONE";
    },
    { timeout: 60000, maxWait: 30000 },
  );
}
