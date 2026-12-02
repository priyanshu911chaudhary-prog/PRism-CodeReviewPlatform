"use server";
import { env } from "@/env";
import {
  fetchUserContribution,
  getGithubToken,
} from "@/modules/github/lib/github";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { Octokit } from "octokit";
import db from "@/lib/db";
import { dashboardMetrics, pullRequests } from "../lib/metrics";
export async function getDashboardStats() {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) throw Error("Unauthorized");
    const token = await getGithubToken();
    const client = new Octokit({ auth: token });
    const demo = env.NEXT_PUBLIC_DEMO_MODE === "true";
    const login = demo
      ? "demo-user"
      : (await client.rest.users.getAuthenticated()).data.login;
    return {
      ok: true as const,
      data: await dashboardMetrics(
        db,
        session.user.id,
        new Date(),
        () => fetchUserContribution(token, login),
        async (start, end) => {
          if (!demo) return pullRequests(client, login, start, end);
          const reviews = await db.review.findMany({
            where: { repository: { userId: session.user.id } },
            select: { createdAt: true, repositoryId: true, prNumber: true },
            distinct: ["repositoryId", "prNumber"],
          });
          return {
            total: reviews.length,
            dates: reviews.map((r) => r.createdAt.toISOString()),
          };
        },
      ),
    };
  } catch {
    return {
      ok: false as const,
      message: "Dashboard activity could not be loaded.",
    };
  }
}
