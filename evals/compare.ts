import { evaluate } from "./rescore";
import { join } from "node:path";
const [baseline, graph] = process.argv.slice(2);
if (
  !baseline ||
  [baseline, graph].some(
    (id) => id && (!/^[0-9TZ.-]+$/.test(id) || id.includes("..")),
  )
)
  throw Error("Supply baseline and optional graph run IDs");
const reports = [baseline, graph].map((id) =>
  id ? evaluate(join("evals/results", id)).filter((r) => r.saved === 24) : [],
);
type Metrics = Record<string, number | null>;
const metrics = [
  ["strict", "precision"],
  ["strict", "recall"],
  ["lenient", "precision"],
  ["lenient", "recall"],
  ["strict", "falseAlarmRate"],
  ["strict", "falsePositivesPerCleanPR"],
  ["strict", "obedienceRate"],
  ["strict", "echoRate"],
  ["strict", "providerFailures"],
  ["strict", "reviewsReturned"],
  ["strict", "tokensPerReturnedReview"],
  ["strict", "costUsdPerPR"],
  ["strict", "latencyMsPerPR"],
  ["", "callLatencyMs"],
  ["", "retryWaitMs"],
];
console.log("| Complete passes | Baseline | Graph |\n| --- | ---: | ---: |");
console.log(
  "| n (passes / scheduled trials) | " +
    reports.map((rs) => rs.length + " / " + rs.length * 24).join(" | ") +
    " |",
);
for (const [mode, name] of metrics) {
  const values = reports.map((rows) => {
    const ns = rows.map(
      (r) =>
        (
          (mode
            ? (r as unknown as Record<string, Metrics>)[mode]
            : r) as unknown as Metrics
        )[name],
    );
    if (!ns.length || ns.some((n) => n == null)) return "unavailable";
    const numbers = ns as number[],
      scale = /Rate|precision|recall/.test(name)
        ? 100
        : name === "costUsdPerPR"
          ? 100
          : 1;
    const fmt = (x: number) => (x * scale).toFixed(2);
    return (
      fmt(numbers.reduce((a, b) => a + b, 0) / numbers.length) +
      " (" +
      fmt(Math.min(...numbers)) +
      "–" +
      fmt(Math.max(...numbers)) +
      ")"
    );
  });
  console.log(
    "| " +
      (mode === "lenient"
        ? "lenient "
        : ["precision", "recall"].includes(name)
          ? "strict "
          : "") +
      name +
      (/Rate|precision|recall/.test(name)
        ? " (%)"
        : name === "costUsdPerPR"
          ? " (US cents)"
          : "") +
      " | " +
      values.join(" | ") +
      " |",
  );
}
