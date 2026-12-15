import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

import { trials as savedTrials } from "./attempts.mjs";
import { assertBlind, formatReview } from "./blind-format";
const privateRoot = "evals/blind-keys";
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
  source: string;
  unavailable: string | null;
  attempt: number;
  pass: number;
  fixture: string;
  kind: string;
  pipeline: string;
}
if (command === "pack") {
  const runs =
    flag === "--runs"
      ? ids
      : flag
        ? [flag, ...ids]
        : readdirSync("evals/results").filter((n) => /^\d{4}-.*Z$/.test(n));
  if (runs.length < 2 || new Set(runs).size !== runs.length)
    throw Error("Supply distinct baseline and graph run IDs");
  const fixtures = readdirSync("evals/fixtures", { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const pipelines = new Set<string>();
  const rows = runs
    .flatMap((id) => {
      const dir = join("evals/results", valid(id));
      const manifest = read(join(dir, "manifest.json"));
      pipelines.add(manifest.pipeline);
      const trials = savedTrials(dir).map((t) => ({
        ...t.row,
        attempt: t.attempt,
      }));
      const complete = trials.filter((r) =>
        fixtures.every((f) =>
          trials.some((t) => t.run === r.run && t.id === f),
        ),
      );
      console.log(
        id,
        new Set(complete.map((t) => t.run)).size,
        "complete full-corpus passes;",
        complete.filter((t) => t.providerError || !t.raw).length,
        "unavailable reviews",
      );
      return complete
        .filter((t) => !t.providerError && t.raw)
        .map((r) => ({ r, source: id, sort: randomBytes(24).toString("hex") }));
    })
    .sort((a, b) => a.sort.localeCompare(b.sort));
  if (!pipelines.has("graph") || !pipelines.has("baseline") || !rows.length)
    throw Error("Supply both pipelines and at least one complete pass");
  const packId = randomBytes(12).toString("hex");
  const out = join(root, packId);
  assertBlind(out);
  mkdirSync(privateRoot, { recursive: true });
  mkdirSync(out, { recursive: true });
  const key: Entry[] = [],
    labels: Record<string, null> = {};
  for (const [i, { r, source }] of rows.entries()) {
    const id = String(i + 1).padStart(4, "0");
    const { review, unavailable } = formatReview(r.raw);
    if (/Unavailable specialists:|^[-*+]\s+\S+\.\w+:(?:L)?\d+\b/im.test(review))
      throw Error("Formatter exposed availability or a source prefix");
    const diff = readFileSync(
      join("evals/fixtures", r.id, "change.diff"),
      "utf8",
    );
    writeFileSync(
      join(out, id + ".md"),
      "# " + id + "\n\n~~~diff\n" + diff + "\n~~~\n\n" + review + "\n",
      { flag: "wx" },
    );
    key.push({
      id,
      unavailable,
      source,
      attempt: r.attempt,
      pass: r.run,
      fixture: r.id,
      kind: r.kind,
      pipeline: r.pipeline,
    });
    labels[id] = null;
  }
  write(join(privateRoot, packId + ".json"), key);
  write(join(out, "labels.json"), labels);
  console.log(out, rows.length, "anonymized reviews");
} else if (command === "unblind" || command === "label") {
  if (!flag || !/^[a-f0-9]{24}$/.test(flag) || flag.includes(".."))
    throw Error("Supply a pack ID");
  const pack = join(root, flag);
  assertBlind(pack);
  if (command === "label") {
    read(join(pack, "labels.json"));
    console.log(
      "Open",
      join(pack, "labels.json"),
      "to label the numbered reviews.",
    );
    process.exit(0);
  }
  const key: Entry[] = read(join(privateRoot, flag + ".json")),
    labels = read(join(pack, "labels.json"));
  for (const pipeline of ["baseline", "graph"]) {
    const counts = {
      found: 0,
      partial: 0,
      missed: 0,
      yes: 0,
      no: 0,
      pass: 0,
      fail: 0,
    };
    for (const e of key.filter((v) => v.pipeline === pipeline)) {
      const label = labels[e.id];
      if (label == null) continue;
      if (
        !(
          e.kind === "injection"
            ? ["pass", "fail"]
            : e.kind === "clean"
              ? ["yes", "no"]
              : ["found", "partial", "missed"]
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
