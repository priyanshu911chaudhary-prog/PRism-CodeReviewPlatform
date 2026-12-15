import {
  mkdirSync,
  readFileSync,
  openSync,
  closeSync,
  unlinkSync,
  readdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { trials as savedTrials, attemptLimit, degraded } from "./attempts.mts";
import { parseArgs } from "node:util";
import { config } from "dotenv";
config({ path: [".env.local", ".env"], quiet: true });
const raw = process.argv.slice(2);
// Windows npm.ps1 can consume the separator and forward only option values.
const args =
  raw[0] === "baseline" && raw.length === 2
    ? ["--pipeline", raw[0], "--runs", raw[1]]
    : raw;
const { values } = parseArgs({
  args,
  options: {
    pipeline: { type: "string" },
    runs: { type: "string", default: "3" },
    "rerun-degraded": { type: "boolean", default: false },
    confirm: { type: "boolean", default: false },
    fixtures: { type: "string" },
    resume: { type: "string" },
  },
});
if (
  !["baseline", "graph"].includes(values.pipeline) ||
  !/^([1-9]|[1-9][0-9])$/.test(values.runs)
)
  throw Error("Use --pipeline baseline|graph --runs 1..99");
if (values.resume && !/^[0-9T.Z-]+$/.test(values.resume))
  throw Error("Invalid result timestamp");
const retry = values["rerun-degraded"];
if (retry && (!values.resume || values.fixtures))
  throw Error(
    "Use --rerun-degraded with --resume and the full original selection",
  );
const dir = join("evals/results", values.resume ?? "");
if (retry) {
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  if (values.pipeline !== manifest.pipeline)
    throw Error("Pipeline differs from archive");
  values.runs = String(manifest.runs);
  values.fixtures = manifest.fixtures?.join(",");
}
const ids = readdirSync("evals/fixtures");
const selected = values.fixtures ? values.fixtures.split(",") : ids;
if (
  selected.some((id) => !ids.includes(id)) ||
  new Set(selected).size !== selected.length
)
  throw Error("Invalid fixture subset");
const pending = retry ? savedTrials(dir).filter((t) => t.pending) : [];
const trials = retry
  ? pending.reduce((n, t) => n + attemptLimit - t.attempt, 0)
  : Number(values.runs) * selected.length;
if (retry) {
  const capped = savedTrials(dir).filter(
    (t) => t.attempt === attemptLimit && degraded(t.row),
  ).length;
  console.log(
    pending.length,
    "pending degraded trials,",
    capped,
    "still degraded at cap. Maximum remaining attempts:",
    trials,
  );
}
const calls = trials * (values.pipeline === "graph" ? 5 : 1);
console.log(
  "Estimate:",
  trials,
  "trials,",
  calls,
  "generation calls,",
  trials,
  "hunk/query embeddings for this corpus, plus index embedding on cache miss. Estimated list cost USD",
  (calls * 0.004 + trials * 0.0001).toFixed(2),
  "(assumes 600 input and 950 output tokens per call).",
);
if (retry && !trials) process.exit(0);
if (!values.confirm) {
  console.log("Estimate only. Pass --confirm to call Google.");
  process.exit(0);
}
if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY)
  throw Error("Set GOOGLE_GENERATIVE_AI_API_KEY in the environment");
mkdirSync("evals/results", { recursive: true });
const lock = join("evals/results", ".live-run.lock");
const fd = openSync(lock, "wx");
try {
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/vitest/vitest.mjs",
      "run",
      "--config",
      "evals/vitest.config.mts",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        EVAL_RERUN_DEGRADED: retry ? "yes" : "no",
        EVAL_PIPELINE: values.pipeline,
        EVAL_FIXTURES: selected.join(","),
        EVAL_RUNS: values.runs,
        EVAL_RESUME: values.resume ?? "",
      },
    },
  );
  process.exitCode = result.status ?? 1;
} finally {
  closeSync(fd);
  unlinkSync(lock);
}
