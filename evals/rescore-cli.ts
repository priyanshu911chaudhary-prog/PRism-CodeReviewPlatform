import { evaluate } from "./rescore";
import { join } from "node:path";
const id = process.argv[2] ?? "2026-12-03T19-25-49.206Z";
if (!/^[0-9TZ.-]+$/.test(id) || id.includes(".."))
  throw Error("Invalid run ID");
console.log(JSON.stringify(evaluate(join("evals/results", id)), null, 2));
