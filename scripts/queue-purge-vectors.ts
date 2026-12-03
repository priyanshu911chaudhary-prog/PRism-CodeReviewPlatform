import "dotenv/config";
import { pineconeIndex } from "../src/lib/pinecone";
import { applyChanges } from "./migration-options";
async function main() {
  const apply = applyChanges(process.argv.slice(2));
  // The legacy writer always used the default namespace, including for deleted connections.
  let paginationToken: string | undefined;
  const totals = new Map<string, number>();
  do {
    const page = await pineconeIndex.listPaginated({
      limit: 100,
      paginationToken,
    });
    paginationToken = page.pagination?.next;
    const ids = page.vectors?.flatMap((v) => (v.id ? [v.id] : [])) ?? [];
    if (!ids.length) continue;
    const { records } = await pineconeIndex.fetch({ ids });
    const legacy: string[] = [];
    for (const record of Object.values(records)) {
      const meta = record.metadata;
      if (
        typeof meta?.repoId !== "string" ||
        !/^[\w.-]+\/[\w.-]+$/.test(meta.repoId) ||
        typeof meta.content !== "string" ||
        typeof meta.path !== "string" ||
        record.id !== meta.repoId + "-" + meta.path.replaceAll("/", "_")
      )
        continue;
      legacy.push(record.id);
      totals.set(meta.repoId, (totals.get(meta.repoId) ?? 0) + 1);
    }
    if (apply && legacy.length) await pineconeIndex.deleteMany({ ids: legacy });
  } while (paginationToken);
  for (const [name, count] of totals)
    console.info(
      name,
      count,
      apply ? "submitted for deletion" : "would delete",
    );
  console.info(
    "Legacy vectors:",
    [...totals.values()].reduce((a, b) => a + b, 0),
  );
}
main().catch(() => {
  console.error(
    "Legacy vector purge failed. Check flags and Pinecone access; rerun to resume.",
  );
  process.exitCode = 1;
});
