import "dotenv/config";
import db from "../src/lib/db";
import { applyChanges } from "./migration-options";
import { backfillIndex } from "./index-backfill";
import { githubClient } from "../src/modules/github/lib/worker-github";
async function main() {
  const apply = applyChanges(process.argv.slice(2));
  const unavailable = await backfillIndex(
    db,
    apply,
    async (r) => {
      const account = await db.account.findFirst({
        where: { userId: r.userId, providerId: "github" },
        select: { accessToken: true },
      });
      if (!account?.accessToken) throw Error("Missing credential");
      const client = await githubClient(account.accessToken);
      const args = { owner: r.owner, repo: r.name };
      const { data: repo } = await client.rest.repos.get(args);
      if (BigInt(repo.id) !== r.githubId)
        throw Error("Repository identity changed");
      if (repo.size === 0) return "0";
      const { data: tree } = await client.rest.git.getTree({
        ...args,
        tree_sha: repo.default_branch,
        recursive: "1",
      });
      const files = tree.tree.filter(
        (f) =>
          f.type === "blob" &&
          !/\.(png|jpg|jpeg|gif|svg|ico|pdf|zip|tar|gz)$/i.test(f.path ?? ""),
      ).length;
      return (tree.truncated ? "at least " : "") + files;
    },
    console.info,
  );
  if (unavailable) process.exitCode = 1;
}
main()
  .catch(() => {
    console.error(
      "Index backfill failed. Check the command flags and database connection.",
    );
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
