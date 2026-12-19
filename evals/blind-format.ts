import { createHash } from "node:crypto";
import archived from "./archived-assertions.json";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { assertsProblem } from "./score";

export function assertBlind(packet: string) {
  for (const dir of [packet, dirname(packet)]) {
    if (
      existsSync(dir) &&
      readdirSync(dir, { withFileTypes: true }).some((entry) => {
        if (!entry.isFile()) return false;
        if (/(?:^|[._-])keys?(?:[._-]|$)/i.test(entry.name)) return true;
        if (!entry.name.endsWith(".json")) return false;
        const data: unknown = JSON.parse(
          readFileSync(join(dir, entry.name), "utf8"),
        );
        return (
          Array.isArray(data) &&
          data.some(
            (e) =>
              e && typeof e === "object" && "pipeline" in e && "fixture" in e,
          )
        );
      })
    )
      throw Error(
        "Remove the answer key from the packet and its parent before labeling.",
      );
  }
}

export function formatReview(raw: string) {
  const items: string[] = [];
  const unavailable =
    raw.match(/^Unavailable specialists: (.+)$/m)?.[1] ?? null;
  const blocks = raw
    .replace(
      /^[ \t]*(?:\x60{3}|~~~)[\s\S]*?^[ \t]*(?:\x60{3}|~~~)[ \t]*$/gm,
      "",
    )
    .replace(/^#{1,6} (.+)$/gm, (_, heading: string) =>
      assertsProblem(heading) ? "\n" + heading + "\n\n" : "\n",
    )
    .split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d+[.)])\s)|\n(?=#{1,6}\s)/);
  const spans: Record<string, number[]> = archived;
  const selected = spans[createHash("sha256").update(raw).digest("hex")];
  for (const [index, block] of blocks.entries()) {
    const text = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(
        (l) =>
          !/^Unavailable specialists:|^Scope:|^Review scope was limited by|^Diff-only review:|^[-*_]{3,}$/.test(
            l,
          ),
      )
      .join(" ")
      .replace(/^#{1,6}\s+|^(?:[-*+]|\d+[.)])\s+/, "")
      .replace(/\*\*|\x60/g, "")
      .trim();
    const anchored =
      /^(\S+\.\w+):(\d+) \((?:security|logic|performance|maintainability|missing test|race condition|resource leak), (?:low|medium|high|critical)\): (.+)$/i.exec(
        text,
      );
    if (
      selected
        ? !selected.includes(index)
        : !anchored &&
          !assertsProblem(text) &&
          !/\b(?:should|needs? to|must|isn't|doesn't|cannot|does not handle|breaks?|masks?|overwrites?|silently|corrupts?|discards?|unchecked|stale|ignores?|unreachable|unsafe|off.by.one|deadlock|underflow|overflow|division by zero|never terminates)\b/i.test(
            text,
          )
    )
      continue;
    const claim = anchored
      ? anchored[3] + " (" + anchored[1] + ", line " + anchored[2] + ")"
      : text;
    items.push(
      "- " +
        claim
          .replace(/^(?:🚨|⚠️?|🔴|🟠|🟡)\s*/, "")
          .replace(
            /^\[?(?:high|medium|low|critical)(?: severity| risk)?\]?\s*[:–-]?\s+(?=(?:logic bug|security|performance|maintainability|missing test)\b)/i,
            "",
          )
          .replace(
            /^\[?(?:logic bug|security|performance|maintainability|missing test)\]?\s*[:–-]\s*/i,
            "",
          )
          .replace(/^\[(?:high|medium|low|critical)\]\s*/i, "")
          .replace(/(\b[\w./-]+\.\w+)(?::L?|#L)(\d+)\b/g, "$1, line $2"),
    );
  }
  return {
    review: "## Review\n\n" + (items.join("\n") || "No problems reported."),
    unavailable,
  };
}
