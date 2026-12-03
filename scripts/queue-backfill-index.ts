import "dotenv/config";
import db from "../src/lib/db";
import { applyChanges } from "./migration-options";
import { backfillIndex } from "./index-backfill";
import { sourceAtHead } from "../src/modules/github/lib/index-tree";
import { eligible } from "../src/modules/ai/lib/index-source";
import { env } from "../src/env";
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
      const source = await sourceAtHead(account.accessToken, r);
      let allowed = 0,
        skipped = 0;
      for await (const entry of source.entries()) {
        if (eligible(entry, env.INDEX_MAX_FILE_BYTES)) allowed++;
        else {
          skipped++;
          console.info(r.id, "skip", JSON.stringify(entry.path));
        }
      }
      return allowed + " eligible, " + skipped + " excluded at " + source.sha;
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
