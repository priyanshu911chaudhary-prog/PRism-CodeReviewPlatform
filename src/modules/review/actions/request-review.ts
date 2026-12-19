"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { env } from "@/env";
import { auth } from "@/lib/auth";
import prisma from "@/lib/db";
import { reserveReviewOutcome } from "@/modules/ai/lib/jobs";
import { githubCredential } from "@/modules/github/lib/credential";
import {
  githubClient,
  repositoryPull,
} from "@/modules/github/lib/worker-github";
import { repositoryId } from "@/modules/repository/lib/inputs";

const inputSchema = z.strictObject({
  repositoryId,
  prNumber: z.int().positive().max(2147483647),
  privateReview: z.boolean().default(false),
});
const revision = z.string().regex(/^[0-9a-f]{40}$/i);

async function signedInUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user.id) throw Error("User not authenticated");
  return session.user.id;
}

export async function reviewRequestOptions() {
  const userId = await signedInUser();
  const repositories = await prisma.repository.findMany({
    where: { userId },
    orderBy: [{ fullName: "asc" }, { id: "asc" }],
    select: { id: true, fullName: true },
  });
  return { repositories, disabled: env.REVIEW_DISABLED };
}

export async function requestReview(input: unknown) {
  const userId = await signedInUser();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { status: "invalid" } as const;
  if (env.REVIEW_DISABLED) return { status: "disabled" } as const;
  const { repositoryId, prNumber, privateReview } = parsed.data;
  const repo = await prisma.repository.findFirst({
    where: { id: repositoryId, userId },
    select: { id: true, githubId: true },
  });
  if (!repo) return { status: "missing" } as const;

  let pull;
  try {
    const token = await githubCredential(prisma, userId);
    const client = await githubClient(token);
    ({ pull } = await repositoryPull(client, repo.githubId, prNumber));
    if (privateReview) {
      const { data: viewer } = await client.rest.users.getAuthenticated();
      if (pull.user?.id !== viewer.id)
        return { status: "author-only" } as const;
    }
  } catch (error) {
    if ((error as { status?: number })?.status === 404)
      return { status: "not-found" } as const;
    return { status: "github-error" } as const;
  }
  if (pull.state !== "open") return { status: "closed" } as const;
  const head = revision.safeParse(pull.head.sha);
  if (!head.success) return { status: "github-error" } as const;

  const outcome = await prisma.$transaction(
    (tx) =>
      reserveReviewOutcome(
        tx,
        repo.id,
        prNumber,
        head.data,
        userId,
        privateReview,
      ),
    { maxWait: 30000 },
  );
  if (!outcome.review) return { status: outcome.status };
  return { status: outcome.status, reviewId: outcome.review.id };
}
