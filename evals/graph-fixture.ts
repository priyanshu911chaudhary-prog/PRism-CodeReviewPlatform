import {
  runGraph,
  classify,
  analyze,
  critique,
  synthesize,
  defaults,
  graphCoverage,
  type Finding,
  type Hunk,
} from "../src/modules/ai/graph/review";
import { retrieveHunks, type Match } from "../src/modules/ai/graph/retrieve";
import { graphModel } from "../src/modules/ai/graph/model";
export async function graphFixture(
  pr: { title: string; description: string },
  diff: string,
  lookup: (
    query: string,
  ) => Promise<{ semantic: Match[]; keyword: Match[]; tokens: number }>,
  timed: (name: string, elapsed: number) => void = () => {},
) {
  const audit = {
    proposed: [] as { role: string; finding: Finding }[],
    dropped: [] as { finding: Finding; reason: string }[],
    unavailable: [] as string[],
  };
  let hunks: Hunk[] = [],
    context: string[] = [],
    findings: Finding[] = [],
    failed: string[] = [],
    capped = false,
    retrievalLimited = false,
    classification:
      Awaited<ReturnType<typeof classify>>["classification"] | undefined,
    coverage: ReturnType<typeof graphCoverage> | undefined,
    raw = "",
    embeddingTokens = 0;
  await runGraph(async (node) => {
    const start = performance.now();
    try {
      switch (node) {
        case "fetchContext":
          break; // Immutable fixture input replaces the GitHub fetch.
        case "classify":
          ({ hunks, capped, classification } = await classify(diff, defaults));
          break;
        case "retrieve": {
          const r = await retrieveHunks(hunks, defaults.tokens / 5, lookup);
          context = r.context;
          embeddingTokens = r.tokens;
          capped ||= r.capped;
          retrievalLimited = r.capped;
          break;
        }
        case "analyze": {
          const a = await analyze(
            graphModel,
            { ...pr, hunks, context },
            { ...defaults, tokens: defaults.tokens * 0.8 },
            true,
            (role, finding) => audit.proposed.push({ role, finding }),
          );
          findings = a.findings;
          hunks = a.submittedHunks;
          if (classification)
            coverage = graphCoverage(classification, a, {
              changedFiles: null,
              diffOnly: false,
              retrievalLimited,
            });
          failed = a.failed;
          audit.unavailable = failed;
          capped ||= a.capped;
          break;
        }
        case "critique":
          findings = await critique(
            findings,
            hunks,
            defaults.findings + 1,
            (finding, reason) => audit.dropped.push({ finding, reason }),
          );
          for (const finding of findings.slice(defaults.findings))
            audit.dropped.push({ finding, reason: "output cap" });
          capped ||= findings.length > defaults.findings;
          if (coverage)
            coverage.findingsLimited = findings.length > defaults.findings;
          findings = findings.slice(0, defaults.findings);
          break;
        case "synthesize":
          raw = synthesize(findings, false, capped, failed, coverage);
          break;
        case "post":
          break; // The archived body is the publication sink.
      }
    } finally {
      timed(node, performance.now() - start);
    }
  });
  return { raw, embeddingTokens, audit };
}
