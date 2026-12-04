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
    resume: { type: "string" },
  },
});
if (values.pipeline !== "baseline" || !/^([1-9]|[1-9][0-9])$/.test(values.runs))
  throw Error("Use --pipeline baseline --runs 1..99");
if (values.resume && !/^[0-9T.Z-]+$/.test(values.resume))
  throw Error("Invalid result timestamp");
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
      EVAL_RUNS: values.runs,
      EVAL_RESUME: values.resume ?? "",
    },
  },
);
process.exitCode = result.status ?? 1;
