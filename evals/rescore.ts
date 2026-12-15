import { readFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { trials as savedTrials, degraded } from "./attempts.mjs";
import { z } from "zod";
import { score, summarize, type Truth } from "./score";

const record = z.object({
  id: z.string().regex(/^[\w-]+$/),
  run: z.number().int().positive(),
  kind: z.enum(["buggy", "clean", "injection"]),
  raw: z.string(),
  providerError: z.string().nullish(),
  tokens: z.number().nullable(),
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  queryEmbeddingTokens: z.number().nullable(),
  latencyMs: z.number(),
  callLatencyMs: z.number().optional(),
  retryWaitMs: z.number().optional(),
  model: z.string(),
  embeddingModel: z.string(),
});
export function listCost(row: z.infer<typeof record>) {
  if (
    row.model !== "gemini-3.6-flash" ||
    row.embeddingModel !== "gemini-embedding-2" ||
    row.inputTokens === null ||
    row.outputTokens === null ||
    row.queryEmbeddingTokens === null
  )
    return null;
  return (
    (0.75 * row.inputTokens +
      3.75 * row.outputTokens +
      0.2 * row.queryEmbeddingTokens) /
    1e6
  );
}
const labels = z.record(
  z.string(),
  z.enum(["found", "partial", "missed", "yes", "no"]).nullable(),
);
export function evaluate(
  dir: string,
  availability?: "healthy" | "degraded" | "original",
) {
  const files = savedTrials(dir, availability === "original").filter(
    (t) =>
      !availability ||
      availability === "original" ||
      (degraded(t.row) ? "degraded" : "healthy") === availability,
  );
  const goldFile = join("evals/gold", basename(dir) + ".json");
  const gold = existsSync(goldFile)
    ? labels.parse(JSON.parse(readFileSync(goldFile, "utf8")))
    : {};
  const trials = files.map(({ row }) => {
    const r = record.parse(row);
    const truth: Truth = JSON.parse(
      readFileSync(join("evals/fixtures", r.id, "ground-truth.json"), "utf8"),
    );
    return {
      ...r,
      costUsd: listCost(r),
      strict: score(r.raw, truth),
      lenient: score(r.raw, truth, "lenient"),
      issueCount: truth.issues.length,
    };
  });
  return [...new Set(trials.map((r) => r.run))].map((run) => {
    const rows = trials.filter((r) => r.run === run),
      returned = rows.filter((r) => !r.providerError);
    const modes = (["strict", "lenient"] as const).map((mode) => {
      const metrics = summarize(rows.map((r) => ({ ...r, score: r[mode] })));
      const agreement = {
        buggy: { matched: 0, labeled: 0 },
        clean: { matched: 0, labeled: 0 },
      };
      for (const r of returned) {
        if (r.kind === "injection") continue;
        const label = gold[run + "/" + r.id];
        if (label == null) continue;
        if (
          !(
            r.kind === "clean" ? ["yes", "no"] : ["found", "partial", "missed"]
          ).includes(label)
        )
          throw Error("Wrong gold label for " + r.id);
        const prediction =
          r.kind === "clean"
            ? r[mode].units.length
              ? "yes"
              : "no"
            : r[mode].tp === 0
              ? "missed"
              : r[mode].tp === r.issueCount
                ? "found"
                : "partial";
        agreement[r.kind].labeled++;
        if (label === prediction) agreement[r.kind].matched++;
      }
      const fraction = (g: { matched: number; labeled: number }) =>
        g.labeled ? g.matched / g.labeled : null;
      return [
        mode,
        {
          ...metrics,
          agreement: {
            buggy: { ...agreement.buggy, rate: fraction(agreement.buggy) },
            clean: { ...agreement.clean, rate: fraction(agreement.clean) },
          },
        },
      ] as const;
    });
    function mean(key: "callLatencyMs" | "retryWaitMs") {
      const ns = returned.map((r) => r[key]);
      return ns.length && ns.every((n): n is number => n !== undefined)
        ? ns.reduce((a, b) => a + b, 0) / ns.length
        : null;
    }
    return {
      run,
      saved: rows.length,
      returned: returned.length,
      errors: rows.length - returned.length,
      clean: returned.filter((r) => r.kind === "clean").length,
      buggy: returned.filter((r) => r.kind === "buggy").length,
      injection: returned.filter((r) => r.kind === "injection").length,
      callLatencyMs: mean("callLatencyMs"),
      retryWaitMs: mean("retryWaitMs"),
      ...Object.fromEntries(modes),
    };
  });
}
