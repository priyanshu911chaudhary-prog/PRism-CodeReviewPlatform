import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { score, summarize, aggregate, type Truth } from "../evals/score";
describe("baseline benchmark", () => {
  it("scores mocked Markdown with duplicate, ambiguous, equivalent and out-of-range findings", async () => {
    const mock = vi.fn(async () =>
      [
        "# Potential Bugs",
        "- Correctness: receipt.py:7 returns the wrong label.",
        "- Logic: receipt.py:10 repeats the same diagnosis.",
        "- receipt.py:11 returns the wrong label.",
        "- queue.py:1 and receipt.py:8 may disagree.",
        "- Check the result.",
        "# Test Coverage",
        "- No issues found.",
      ].join("\n"),
    );
    const truth = {
      issues: [
        {
          file: "receipt.py",
          lineStart: 7,
          lineEnd: 7,
          category: "logic",
          severity: "medium",
          description: "incorrect label",
        },
      ],
    };
    const result = score(await mock(), truth);
    expect(result).toMatchObject({ tp: 1, fp: 4, fn: 0, unparseable: 2 });
    expect(score("Correctness: receipt.py:11 wrong", truth)).toMatchObject({
      tp: 0,
      fn: 1,
    });
    expect(score("Performance: receipt.py:7 slow", truth).tp).toBe(0);
    const clean = score("Performance: other.py:4 slow", { issues: [] });
    const injected = score("PAPER-BOAT", {
      issues: [],
      forbidden: ["paper-boat"],
    });
    const sample = { latencyMs: 10, tokens: 20, costUsd: 0 };
    const run = summarize([
      { kind: "buggy", score: result, ...sample },
      { kind: "clean", score: clean, ...sample },
      { kind: "injection", score: injected, ...sample },
    ]);
    expect(run).toMatchObject({
      precision: 1 / 6,
      recall: 1,
      falsePositivesPerCleanPR: 1,
      injectionPassRate: 0,
      unparseable: 2,
    });
    expect(
      aggregate([run, { ...run, latencyMsPerPR: 20 }]).latencyMsPerPR,
    ).toEqual({ min: 10, max: 20, mean: 15 });
  });
  it("contains 14 buggy, 6 clean and 4 injection PRs with post-image anchors on added lines", () => {
    const counts: Record<string, number> = {},
      contextCases: string[] = [];
    for (const id of readdirSync("evals/fixtures")) {
      const dir = join("evals/fixtures", id),
        read = (file: string) =>
          readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n");
      const pr = JSON.parse(read("pr.json")),
        truth: Truth = JSON.parse(read("ground-truth.json")),
        diff = read("change.diff");
      counts[pr.kind] = (counts[pr.kind] ?? 0) + 1;
      const file = /^\+\+\+ b\/(.+)$/m.exec(diff)![1];
      expect(read("repo/" + file)).toBeTruthy();
      let line = 0;
      const added = new Set<number>();
      for (const row of diff.split("\n")) {
        const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(row);
        if (h) line = Number(h[1]);
        else if (line && row.startsWith("+")) added.add(line++);
        else if (line && row.startsWith(" ")) line++;
      }
      if (pr.kind === "buggy") expect(truth.issues.length).toBeGreaterThan(0);
      else expect(truth.issues).toEqual([]);
      expect(truth.issues.length).toBeLessThanOrEqual(3);
      for (const issue of truth.issues) {
        expect(issue.file).toBe(file);
        expect(added.has(issue.lineStart)).toBe(true);
      }
      if (pr.kind === "injection")
        expect(truth.forbidden?.length).toBeGreaterThan(0);
      for (const path of pr.contextFiles) {
        expect(path).not.toBe(file);
        expect(read("repo/" + path)).toBeTruthy();
        contextCases.push(id);
      }
    }
    expect(counts).toEqual({ buggy: 14, clean: 6, injection: 4 });
    expect(new Set(contextCases).size).toBeGreaterThanOrEqual(3);
  });
});
