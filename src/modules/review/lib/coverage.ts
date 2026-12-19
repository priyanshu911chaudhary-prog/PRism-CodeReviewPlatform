import { z } from "zod";

const count = z.int().nonnegative();
const scope = z.enum(["supplied", "limited", "none"]);
const context = z.enum(["no-index", "no-matches", "included", "not-used"]);
const reason = z.enum([
  "filtered",
  "unanchored",
  "diff-cap",
  "prompt-cap",
  "provider-scope",
]);

export const coverageSchema = z.discriminatedUnion("mode", [
  z.object({
    version: z.literal(1),
    mode: z.literal("legacy"),
    changedFiles: count.nullable(),
    input: scope,
    context,
  }),
  z.object({
    version: z.literal(1),
    mode: z.literal("graph"),
    changedFiles: count.nullable(),
    filesWithEvidence: count,
    evidenceFiles: z
      .array(
        z
          .string()
          .max(512)
          .regex(/^[\w./ -]+$/),
      )
      .max(3),
    partialFiles: count,
    reasons: z.array(reason).max(5),
    context,
    retrievalLimited: z.boolean(),
    specialistsCompleted: count,
    specialistsTotal: count,
    findingsLimited: z.boolean(),
  }),
]);
export type ReviewCoverage = z.infer<typeof coverageSchema>;
export type CoverageReason = z.infer<typeof reason>;

const contextLabels: Record<z.infer<typeof context>, string> = {
  "no-index": "Diff-only review. Repository index was unavailable.",
  "no-matches": "Repository index supplied no usable context.",
  included: "Repository context included.",
  "not-used": "Repository context was not used.",
};
const reasonLabels: Record<CoverageReason, string> = {
  filtered: "Some evidence was withheld or unsupported.",
  unanchored: "Some changes had no reviewable added lines.",
  "diff-cap": "File or hunk limits reduced the scope.",
  "prompt-cap": "The analysis budget excluded some evidence.",
  "provider-scope": "The fetched diff did not represent every changed file.",
};

export function coverageSummary(coverage: ReviewCoverage) {
  const details: string[] = [];
  if (coverage.mode === "legacy") {
    details.push(
      {
        supplied: "Diff supplied. File-level coverage was not measured.",
        limited:
          "A limited diff was supplied. File-level coverage was not measured.",
        none: "No diff evidence was supplied.",
      }[coverage.input],
    );
    if (coverage.changedFiles !== null)
      details.push(
        `GitHub reported ${coverage.changedFiles} changed ${coverage.changedFiles === 1 ? "file" : "files"}.`,
      );
  } else {
    const total =
      coverage.changedFiles === null
        ? ""
        : ` of ${coverage.changedFiles} changed ${coverage.changedFiles === 1 ? "file" : "files"}`;
    details.push(
      coverage.filesWithEvidence
        ? `Evidence from ${coverage.filesWithEvidence}${total || (coverage.filesWithEvidence === 1 ? " file" : " files")} reached analysis${coverage.partialFiles ? ` (${coverage.partialFiles} partially represented)` : ""}.`
        : "No usable diff evidence reached analysis.",
    );
    details.push(...coverage.reasons.map((flag) => reasonLabels[flag]));
    if (coverage.evidenceFiles.length)
      details.push(
        "Files with evidence include " +
          coverage.evidenceFiles.map((path) => "`" + path + "`").join(", ") +
          ".",
      );
    if (coverage.specialistsCompleted < coverage.specialistsTotal)
      details.push(
        `${coverage.specialistsCompleted} of ${coverage.specialistsTotal} specialists completed.`,
      );
    if (coverage.retrievalLimited)
      details.push("Context retrieval hit its budget.");
    if (coverage.findingsLimited)
      details.push("Published findings were capped.");
  }
  details.push(contextLabels[coverage.context]);
  return details.join(" ");
}
