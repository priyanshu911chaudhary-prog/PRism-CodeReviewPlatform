import "dotenv/config";
import { Octokit } from "octokit";
import { env } from "../src/env";
import { prisma } from "../src/lib/db";
import { rotateReviewHooks } from "../src/modules/github/lib/signing";
import { applyChanges } from "./migration-options";

async function migrate() {
  const apply = applyChanges(process.argv.slice(2));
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
  for (const { owner, name, user } of repos) {
    const target = owner + "/" + name;
    try {
      const token = user.accounts[0]?.accessToken;
      if (!token) {
        console.error(target, "missing GitHub credential");
        process.exitCode = 1;
        continue;
      }
      const hooks = await rotateReviewHooks(
        new Octokit({ auth: token }),
        owner,
        name,
        url,
        env.GITHUB_WEBHOOK_SECRET,
        apply,
      );
      if (!hooks.length) {
        console.error(target, "registered callback missing");
        process.exitCode = 1;
        continue;
      }
      console.info(
        target,
        apply
          ? "updated signing secret on hooks"
          : "would set signing secret on hooks",
        hooks.map((h) => h.id).join(", "),
      );
    } catch {
      console.error(target, "hook migration failed");
      process.exitCode = 1;
    }
  }
}
migrate()
  .catch(() => {
    console.error(
      "Hook migration failed. Check configuration and command flags.",
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
