import "dotenv/config";
import { env } from "../src/env";
import { prisma } from "../src/lib/db";
import { rotateReviewHooks } from "../src/modules/github/lib/signing";
import { applyChanges } from "./migration-options";

async function migrate() {
  const { Octokit } = await import("octokit");
  const apply = applyChanges(process.argv.slice(2));
  const url = env.NEXT_PUBLIC_APP_BASE_URL + "/api/webhooks/github";
  let changed = 0;
  const repos = await prisma.repository.findMany({
    select: {
      id: true,
      githubId: true,
      githubHookId: true,
      fullName: true,
      url: true,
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
  for (const record of repos) {
    const { id, owner, name, user } = record;
    const target = owner + "/" + name;
    try {
      const token = user.accounts[0]?.accessToken;
      if (!token) {
        console.error(target, "missing GitHub credential");
        process.exitCode = 1;
        continue;
      }
      const client = new Octokit({ auth: token });
      const { data: canonical } = await client.rest.repos.get({
        owner,
        repo: name,
      });
      if (BigInt(canonical.id) !== record.githubId)
        throw Error("Identity mismatch");
      const hooks = await rotateReviewHooks(
        client,
        owner,
        name,
        url,
        env.GITHUB_WEBHOOK_SECRET,
        false,
      );
      if (hooks.length !== 1) {
        console.error(target, "expected exactly one registered callback");
        process.exitCode = 1;
        continue;
      }
      const data = {
        githubHookId: BigInt(hooks[0].id),
        owner: canonical.owner.login,
        name: canonical.name,
        fullName: canonical.full_name,
        url: canonical.html_url,
      };
      if (
        data.githubHookId !== record.githubHookId ||
        data.fullName !== record.fullName ||
        data.url !== record.url ||
        data.name !== name ||
        data.owner !== owner
      )
        changed++;
      if (apply) {
        await client.rest.repos.updateWebhook({
          owner: data.owner,
          repo: data.name,
          hook_id: hooks[0].id,
          add_events: ["pull_request", "push", "repository"],
          config: {
            url,
            content_type: "json",
            secret: env.GITHUB_WEBHOOK_SECRET,
          },
        });
        await prisma.repository.updateMany({
          where: { id, githubId: record.githubId },
          data,
        });
      }
      console.info(
        target,
        apply ? "recorded" : "would record",
        data.fullName,
        "hook",
        hooks[0].id,
      );
    } catch {
      console.error(target, "hook migration failed");
      process.exitCode = 1;
    }
  }
  console.info("repository:", changed, "rows with identity or hook changes");
}
migrate()
  .catch(() => {
    console.error(
      "Hook migration failed. Check configuration and command flags.",
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
