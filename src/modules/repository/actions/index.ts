"use server";
import prisma from "@/lib/db";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { getGithubToken, getRepositories } from "@/modules/github/lib/github";
import { revalidatePath } from "next/cache";
import { connect } from "../lib/connections";
import { Octokit } from "octokit";
import { env } from "@/env";
import { configureReviewHook } from "@/modules/github/lib/signing";
import {
  pagination,
  connection,
  invalidInput,
  repositoryId,
} from "../lib/inputs";
import { z } from "zod";
export const fetchRepositories = async (page: number, perPage: number) => {
  if (!pagination.safeParse([page, perPage]).success) return invalidInput;
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });
    if (!session?.user) {
      throw new Error("Unauthorized");
    }
    const repos = await getRepositories(page, perPage, session.user.id);

    const dbRepos = await prisma.repository.findMany({
      where: {
        userId: session.user.id,
      },
    });

    const connectedRepo = new Set(dbRepos.map((repo) => repo.githubId));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return repos.map((repo: any) => {
      return {
        ...repo,
        isConnected: connectedRepo.has(BigInt(repo.id)),
      };
    });
  } catch (err) {
    console.log(err);
    throw new Error("Failed to fetch repositories");
  }
};

export const connectRepository = async (
  owner: string,
  repo: string,
  githubId: number,
) => {
  if (!connection.safeParse([owner, repo, githubId]).success)
    return invalidInput;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    throw new Error("Unauthorized");
  }

  try {
    const client = new Octokit({ auth: await getGithubToken() });
    await connect(prisma, session.user.id, owner, repo, githubId, {
      repository: async (owner, repo) =>
        (await client.rest.repos.get({ owner, repo })).data,
      hook: async (owner, repo) =>
        (
          await configureReviewHook(
            client,
            owner,
            repo,
            env.NEXT_PUBLIC_APP_BASE_URL + "/api/webhooks/github",
            env.GITHUB_WEBHOOK_SECRET,
            true,
          )
        ).id,
    });
    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/repository");
    return { success: true as const };
  } catch {
    throw new Error("Failed to connect repository");
  }
};

export async function repositoryReviewReadiness(input: unknown) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user.id) throw Error("Unauthorized");
  const ids = z
    .array(z.string().regex(/^[1-9]\d{0,18}$/))
    .max(50)
    .parse(input);
  const repositories = await prisma.repository.findMany({
    where: {
      userId: session.user.id,
      githubId: {
        in: ids
          .map((id) => BigInt(id))
          .filter((id) => id <= BigInt("9223372036854775807")),
      },
    },
    select: {
      id: true,
      githubId: true,
      indexError: true,
      lastIndexIntent: true,
      reviewsPaused: true,
      skipDraftReviews: true,
    },
  });
  const connected = repositories.map(({ id }) => id);
  if (!connected.length) return [];
  const [snapshots, intents] = await Promise.all([
    prisma.indexSnapshot.findMany({
      where: {
        repositoryId: { in: connected },
        status: { in: ["READY", "BUILDING"] },
      },
      select: { repositoryId: true, status: true },
    }),
    prisma.queueOutbox.findMany({
      where: { job: "index-repo", targetId: { in: connected } },
      select: { id: true, targetId: true },
    }),
  ]);
  const ready = new Set(
    snapshots.filter((s) => s.status === "READY").map((s) => s.repositoryId),
  );
  const building = new Set(
    snapshots.filter((s) => s.status === "BUILDING").map((s) => s.repositoryId),
  );
  const intentByRepo = new Map(intents.map((row) => [row.targetId, row.id]));
  return repositories.map((repo) => {
    const intent = intentByRepo.get(repo.id);
    const pending =
      !repo.indexError &&
      (building.has(repo.id) ||
        (intent !== undefined && intent !== repo.lastIndexIntent));
    const available = ready.has(repo.id);
    const label = repo.indexError
      ? available
        ? "Context ready · refresh needs attention"
        : "Index needs attention"
      : pending
        ? available
          ? "Refreshing context"
          : "Indexing"
        : available
          ? "Context ready"
          : "Waiting for context";
    return {
      githubId: repo.githubId.toString(),
      label,
      pending,
      repositoryId: repo.id,
      reviewsPaused: repo.reviewsPaused,
      skipDraftReviews: repo.skipDraftReviews,
    };
  });
}

export async function updateReviewControl(input: unknown) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user.id) throw Error("Unauthorized");
  const { id, control, enabled } = z
    .strictObject({
      id: repositoryId,
      control: z.enum(["reviewsPaused", "skipDraftReviews"]),
      enabled: z.boolean(),
    })
    .parse(input);
  const result = await prisma.repository.updateMany({
    where: { id, userId: session.user.id },
    data: { [control]: enabled },
  });
  if (!result.count) throw Error("Repository not found");
  return { success: true };
}
