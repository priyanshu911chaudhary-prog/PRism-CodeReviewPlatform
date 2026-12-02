"use server";
import prisma from "@/lib/db";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { getGithubToken, getRepositories } from "@/modules/github/lib/github";
import { revalidatePath } from "next/cache";
import { inngest } from "@/inngest/client";
import { connect } from "../lib/connections";
import { Octokit } from "octokit";
import { env } from "@/env";
import { configureReviewHook } from "@/modules/github/lib/signing";
import { pagination, connection, invalidInput } from "../lib/inputs";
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
    const record = await connect(
      prisma,
      session.user.id,
      owner,
      repo,
      githubId,
      {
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
      },
    );
    await inngest.send({
      id: "repository-" + record.id,
      name: "repository.connected",
      data: { owner: record.owner, repo: record.name, userId: session.user.id },
    });
    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/repository");
    return { success: true as const };
  } catch {
    throw new Error("Failed to connect repository");
  }
};
