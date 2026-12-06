import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const root = "evals/blind",
  [command, flag, ...ids] = process.argv.slice(2);
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const write = (file: string, data: unknown) =>
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
function valid(id: string) {
  if (!/^[0-9TZ.-]+$/.test(id) || id.includes(".."))
    throw Error("Invalid run ID");
  return id;
}
interface Entry {
  id: string;
  pass: number;
  fixture: string;
  kind: string;
  pipeline: string;
}
if (command === "pack") {
  if (flag !== "--runs" || ids.length !== 2)
    throw Error("Use --runs <baseline timestamp> <graph timestamp>");
  const eligible = (id: string) => {
    const dir = join("evals/results", valid(id));
    return readdirSync(dir)
      .filter((n) => /^run-\d+-.*\.json$/.test(n))
      .map((n) => read(join(dir, n)))
      .filter((r) => r.raw && !r.providerError && r.kind !== "injection");
  };
  const [a, b] = ids.map(eligible);
  if (
    a.some((r) => r.pipeline !== "baseline") ||
    b.some((r) => r.pipeline !== "graph")
  )
    throw Error("Expected baseline then graph");
  const paired = (r: { run: number; id: string }, others: typeof a) =>
    others.some((x) => x.run === r.run && x.id === r.id);
  const rows = [
    ...a.filter((r) => paired(r, b)),
    ...b.filter((r) => paired(r, a)),
  ]
    .map((r) => ({
      r,
      sort: createHash("sha256")
        .update("prism-v1|" + r.pipeline + "|" + r.run + "|" + r.id)
        .digest("hex"),
    }))
    .sort((x, y) => x.sort.localeCompare(y.sort));
  if (!rows.length) throw Error("No paired returned reviews");
  const pack = join(root, ids.join("_")),
    out = join(pack, "packet");
  mkdirSync(out, { recursive: true });
  const key: Entry[] = [],
    labels: Record<string, null> = {};
  for (const [i, { r }] of rows.entries()) {
    const id = String(i + 1).padStart(4, "0");
    // Preserve prose and code examples, including claims the automatic extractor misses.
    const items = String(r.raw)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !/^#{1,6}\s|^[-*_]{3,}$|^\x60{3}/.test(line))
      .map((line) =>
        line.replace(/^[-*+]\s+|^\d+[.)]\s+/, "").replace(/\*\*|\x60/g, ""),
      );
    const diff = readFileSync(
      join("evals/fixtures", r.id, "change.diff"),
      "utf8",
    );
    writeFileSync(
      join(out, id + ".md"),
      "# " +
        id +
        "\n\n~~~diff\n" +
        diff +
        "\n~~~\n\n## Review\n\n" +
        (items.map((s) => "- " + s).join("\n") || "No review text.") +
        "\n",
      { flag: "wx" },
    );
    key.push({
      id,
      pass: r.run,
      fixture: r.id,
      kind: r.kind,
      pipeline: r.pipeline,
    });
    labels[id] = null;
  }
  write(join(pack, "key.json"), key);
  write(join(out, "labels.json"), labels);
  console.log(out, rows.length, "anonymized reviews");
} else if (command === "unblind") {
  if (!flag || !/^[-\dTZ._]+$/.test(flag) || flag.includes(".."))
    throw Error("Supply a pack ID");
  const pack = join(root, flag),
    key: Entry[] = read(join(pack, "key.json")),
    labels = read(join(pack, "packet/labels.json"));
  for (const pipeline of ["baseline", "graph"]) {
    const counts = { found: 0, partial: 0, missed: 0, yes: 0, no: 0 };
    for (const e of key.filter((v) => v.pipeline === pipeline)) {
      const label = labels[e.id];
      if (label == null) continue;
      if (
        !(
          e.kind === "clean" ? ["yes", "no"] : ["found", "partial", "missed"]
        ).includes(label)
      )
        throw Error("Invalid label for " + e.id);
      counts[label as keyof typeof counts]++;
    }
    const buggy = counts.found + counts.partial + counts.missed,
      clean = counts.yes + counts.no;
    console.log(
      JSON.stringify({
        pipeline,
        buggy,
        clean,
        counts,
        found: buggy ? counts.found / buggy : null,
        partial: buggy ? counts.partial / buggy : null,
        missed: buggy ? counts.missed / buggy : null,
        falseAlarmRate: clean ? counts.yes / clean : null,
      }),
    );
  }
} else throw Error("Expected pack or unblind");
