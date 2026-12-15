import { safeText } from "../graph/review";
import type { Finding } from "../graph/review";
import "server-only";
import { finishInTransaction } from "./jobs";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";

// Apply at publication, including retries of older checkpoints.
export async function reviewText(text: string, limit = 48000) {
  const scanned = await safeText(text, limit);
  // Removing comments can join fragments into another marker.
  return scanned
    .replace(/<(?=[!/?a-z])/gi, "&lt;")
    .replace(/@(?=[a-z0-9])/gi, "@\u200b")
    .replace(/!(?=\[)/g, "&#33;")
    .slice(0, limit);
}
export interface CommentTarget {
  inline?(
    body: string,
    sha: string,
    comments: { path: string; line: number; side: "RIGHT"; body: string }[],
  ): Promise<number>;
  findInline?(marker: string): Promise<number | null>;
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
  findings: Finding[] = [],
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
      const start = Date.now();
      const marker = "<!-- prism-review:" + id + " -->";
      let reviewId =
        job.githubReviewId ??
        (findings.length && remote.findInline
          ? await remote.findInline(marker)
          : null);
      const existing =
        job.githubCommentId === null
          ? await remote.find(marker)
          : Number(job.githubCommentId);
      if ((await remote.head()) !== job.headSha) {
        await finishInTransaction(tx, id, "SUPERSEDED", null);
        return "SUPERSEDED";
      }
      const cleanReview =
        (await reviewText(review)) ||
        "Review text withheld by output validation.";
      const body = "PRism Code Review\n\n" + cleanReview + "\n\n" + marker;
      if (!reviewId && existing === null && findings.length && remote.inline) {
        try {
          reviewId = await remote.inline(
            body,
            job.headSha,
            await Promise.all(
              findings.map(async (f) => ({
                path: f.file,
                line: f.line,
                side: "RIGHT",
                body:
                  (await reviewText(f.explanation, 600)) +
                  (f.suggestedFix &&
                  (await reviewText(f.suggestedFix, 180)) === f.suggestedFix
                    ? "\n\n```suggestion\n" + f.suggestedFix + "\n```"
                    : ""),
              })),
            ),
          );
        } catch (error) {
          if ((error as { status?: number }).status !== 422) throw error;
        }
      }
      const commentId =
        existing ?? (reviewId ? null : await remote.create(body));
      if (existing !== null) await remote.update(existing, body);
      await tx.review.update({
        where: { id },
        data: {
          githubCommentId: commentId === null ? null : BigInt(commentId),
          githubReviewId: reviewId ? BigInt(reviewId) : null,
          graphState: Prisma.DbNull,
          nodeMs: {
            ...(job.nodeMs as Record<string, number>),
            post: Date.now() - start,
          },
          prTitle,
          review: cleanReview,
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
