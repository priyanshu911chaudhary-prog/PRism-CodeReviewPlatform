import { createHash } from "node:crypto";
import { z } from "zod";
import type { Finding, Hunk } from "@/modules/ai/graph/review";

const snapshotFinding = z.object({
  file: z.string(),
  line: z.int().positive(),
  category: z.string(),
  severity: z.string(),
  explanation: z.string(),
  anchor: z.string().nullable(),
});
export const findingSnapshot = z.array(snapshotFinding);
type SnapshotFinding = z.infer<typeof snapshotFinding>;

const normalize = (text: string) =>
  text.trim().replace(/\s+/g, " ").toLowerCase();

function sameFindingExplanation(before: string, after: string) {
  if (normalize(before) === normalize(after)) return true;

  const failureNames = /\b[A-Z][A-Za-z0-9]+(?:Error|Exception)\b/g;
  const earlierFailures = before.match(failureNames);
  const currentFailures = after.match(failureNames);
  if (
    !earlierFailures ||
    !currentFailures ||
    new Set(earlierFailures).size !== 1 ||
    new Set(currentFailures).size !== 1 ||
    earlierFailures[0] !== currentFailures[0]
  ) {
    return false;
  }

  // A shared exception name and a separate code reference survive rephrasing.
  const codeReferences = /\x60([^\x60\r\n]{4,})\x60/g;
  const currentReferences = new Set(
    [...after.matchAll(codeReferences)].map((match) => match[1].trim()),
  );
  return [...before.matchAll(codeReferences)].some((match) => {
    const reference = match[1].trim();
    return reference !== earlierFailures[0] && currentReferences.has(reference);
  });
}

export function snapshotFindings(findings: Finding[], hunks: Hunk[]) {
  return findings.map(({ file, line, category, severity, explanation }) => {
    const text = hunks
      .filter((hunk) => hunk.file === file)
      .flatMap((hunk) => hunk.lines)
      .find((entry) => entry.line === line)
      ?.text.trim();
    return {
      file,
      line,
      category,
      severity,
      explanation,
      anchor: text ? createHash("sha256").update(text).digest("hex") : null,
    };
  });
}

export function compareFindings(
  current: SnapshotFinding[],
  previous: SnapshotFinding[],
) {
  const candidates = current.map((finding) =>
    previous
      .map((old, index) => ({
        index,
        sameAnchor: !!finding.anchor && old.anchor === finding.anchor,
        sameExplanation: sameFindingExplanation(
          old.explanation,
          finding.explanation,
        ),
        comparable:
          old.file === finding.file && old.category === finding.category,
        sameLine: old.line === finding.line,
      }))
      .filter(
        (old) =>
          old.comparable &&
          (old.sameAnchor || old.sameExplanation || old.sameLine),
      ),
  );
  const exact = candidates.map((matches) =>
    matches.filter((old) => old.sameAnchor && old.sameExplanation),
  );
  const matched = new Set<number>();
  const entries = current.map((finding, index) => {
    const confirmed = exact[index];
    if (
      confirmed.length === 1 &&
      exact.filter((matches) =>
        matches.some((old) => old.index === confirmed[0].index),
      ).length === 1
    ) {
      matched.add(confirmed[0].index);
      return { ...finding, status: "Still present", earlier: false } as const;
    }
    const possibilities = candidates[index];
    if (
      possibilities.length === 1 &&
      candidates.filter((matches) =>
        matches.some((old) => old.index === possibilities[0].index),
      ).length === 1
    ) {
      matched.add(possibilities[0].index);
    }
    return {
      ...finding,
      status: possibilities.length ? "Needs another look" : "New",
      earlier: false,
    } as const;
  });
  return [
    ...entries,
    ...previous.flatMap((finding, index) =>
      matched.has(index)
        ? []
        : [
            {
              ...finding,
              status: "Needs another look",
              earlier: true,
            } as const,
          ],
    ),
  ];
}
