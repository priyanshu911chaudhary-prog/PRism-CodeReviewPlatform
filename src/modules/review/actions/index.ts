"use server";

import prisma from "@/lib/db";
import { auth } from "@/lib/auth";
import { safeGitHubLink } from "@/modules/github/lib/links";
import { repositoryId as reviewId } from "@/modules/repository/lib/inputs";
import { isPublished } from "../lib/status";
import { coverageSchema } from "../lib/coverage";
import { compareFindings, findingSnapshot } from "../lib/findings";
import type { Prisma } from "@/generated/prisma/client";
import { headers } from "next/headers";
import { z } from "zod";

const listInput = z.strictObject({
  after: reviewId.optional(),
  limit: z.int().min(1).max(50).default(20),
});
const summaryFields = {
  id: true,
  repository: { select: { name: true } },
  prTitle: true,
  prNumber: true,
  prUrl: true,
  githubPostUrl: true,
  status: true,
  headSha: true,
  pipeline: true,
  privateReview: true,
  createdAt: true,
  updatedAt: true,
  publishedAt: true,
} satisfies Prisma.ReviewSelect;

async function owner() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user.id) throw Error("User not authenticated");
  return { repository: { userId: session.user.id } } as const;
}

export async function listReviews(input: unknown = {}) {
  const scope = await owner();
  const { after, limit } = listInput.parse(input);
  const cursor = after
    ? await prisma.review.findFirst({
        where: { ...scope, id: after },
        select: { id: true, createdAt: true },
      })
    : null;
  if (after && !cursor) return { reviews: [], next: null };
  const rows = await prisma.review.findMany({
    where: {
      ...scope,
      ...(cursor && {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      }),
    },
    select: summaryFields,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });
  const reviews = rows.slice(0, limit).map((row) => ({
    ...row,
    headSha: row.headSha.slice(0, 8),
    prUrl: safeGitHubLink(row.prUrl),
    githubPostUrl:
      !row.privateReview && isPublished(row.status)
        ? safeGitHubLink(row.githubPostUrl)
        : null,
  }));
  return {
    reviews,
    next: rows.length > limit ? (reviews.at(-1)?.id ?? null) : null,
  };
}

export async function getReviewDetail(id: unknown) {
  const scope = await owner();
  const row = await prisma.review.findFirst({
    where: { ...scope, id: reviewId.parse(id) },
    select: {
      ...summaryFields,
      review: true,
      coverage: true,
      findings: true,
      repositoryId: true,
      prNumber: true,
      createdAt: true,
      id: true,
    },
  });
  if (!row) return null;
  const newer =
    row.status === "SUPERSEDED"
      ? await prisma.review.findFirst({
          where: {
            ...scope,
            repositoryId: row.repositoryId,
            prNumber: row.prNumber,
            privateReview: row.privateReview,
            OR: [
              { createdAt: { gt: row.createdAt } },
              { createdAt: row.createdAt, id: { gt: row.id } },
            ],
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        })
      : null;
  const current = isPublished(row.status)
    ? findingSnapshot.safeParse(row.findings).data
    : undefined;
  const previous = current
    ? await prisma.review.findFirst({
        where: {
          ...scope,
          repositoryId: row.repositoryId,
          prNumber: row.prNumber,
          privateReview: row.privateReview,
          headSha: { not: row.headSha },
          status: { in: ["DONE", "POSTED"] },
          OR: [
            { createdAt: { lt: row.createdAt } },
            { createdAt: row.createdAt, id: { lt: row.id } },
          ],
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, headSha: true, findings: true },
      })
    : null;
  const before = findingSnapshot.safeParse(previous?.findings).data;
  return {
    id: row.id,
    prTitle: row.prTitle,
    status: row.status,
    headSha: row.headSha.slice(0, 8),
    privateReview: row.privateReview,
    repository: row.repository.name,
    prUrl: safeGitHubLink(row.prUrl),
    githubPostUrl:
      !row.privateReview && isPublished(row.status)
        ? safeGitHubLink(row.githubPostUrl)
        : null,
    markdown: isPublished(row.status) ? row.review : null,
    coverage: isPublished(row.status)
      ? (coverageSchema.safeParse(row.coverage).data ?? null)
      : null,
    newerReviewId: newer?.id ?? null,
    findingFollowUp: current
      ? {
          previous: previous
            ? { id: previous.id, headSha: previous.headSha.slice(0, 8) }
            : null,
          compared: before !== undefined,
          entries: before
            ? compareFindings(current, before)
            : current.map((finding) => ({
                ...finding,
                status: null,
                earlier: false,
              })),
        }
      : null,
  };
}

export async function listReviewSkips() {
  const scope = await owner();
  const skips = await prisma.reviewSkip.findMany({
    where: scope,
    select: {
      id: true,
      reason: true,
      prNumber: true,
      headSha: true,
      createdAt: true,
      repository: { select: { name: true, url: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
  });
  return skips.map(({ repository, ...skip }) => ({
    ...skip,
    headSha: skip.headSha.slice(0, 8),
    repository: repository.name,
    prUrl: safeGitHubLink(repository.url + "/pull/" + skip.prNumber),
  }));
}
