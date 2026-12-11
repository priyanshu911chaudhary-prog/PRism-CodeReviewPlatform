import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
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
const ids = readdirSync("evals/fixtures");
const selected = values.fixtures ? values.fixtures.split(",") : ids;
if (
  selected.some((id) => !ids.includes(id)) ||
  new Set(selected).size !== selected.length
)
  throw Error("Invalid fixture subset");
const trials = Number(values.runs) * selected.length;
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
if (!values.confirm) {
  console.log("Estimate only. Pass --confirm to call Google.");
  process.exit(0);
}
if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY)
  throw Error("Set GOOGLE_GENERATIVE_AI_API_KEY in the environment");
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
      EVAL_PIPELINE: values.pipeline,
      EVAL_FIXTURES: selected.join(","),
      EVAL_RUNS: values.runs,
      EVAL_RESUME: values.resume ?? "",
    },
  },
);
process.exitCode = result.status ?? 1;
