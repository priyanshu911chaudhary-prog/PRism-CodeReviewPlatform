import "dotenv/config";
import { Octokit } from "octokit";
import { env } from "../src/env";
import { prisma } from "../src/lib/db";
import { configureReviewHook } from "../src/modules/github/lib/signing";

async function migrate() {
  const url = env.NEXT_PUBLIC_APP_BASE_URL + "/api/webhooks/github";
  const repos = await prisma.repository.findMany({
    select: {
      owner: true,
      name: true,
      user: {
        select: {
          accounts: {
            where: { providerId: "github" },
            select: { accessToken: true },
            take: 1,
          },
        },
      },
    },
  });
  for (const repo of repos) {
    try {
      const token = repo.user.accounts[0]?.accessToken;
      if (!token) throw new Error("Missing GitHub credential");
      await configureReviewHook(
        new Octokit({ auth: token }),
        repo.owner,
        repo.name,
        url,
        env.GITHUB_WEBHOOK_SECRET,
        false,
      );
      console.info("Updated", repo.owner, repo.name);
    } catch {
      console.error("Could not update", repo.owner, repo.name);
      process.exitCode = 1;
    }
  }
}
migrate()
  .catch(() => {
    console.error("Hook migration failed");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
