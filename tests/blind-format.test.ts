import { test, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatReview, assertBlind } from "../evals/blind-format";

test("equivalent assertions expose identical length bucket, anchors and bullet prefixes", () => {
  const graph = formatReview(
    "Unavailable specialists: logic.\n\n# Review\n\n- a.ts:7 (logic, high): Empty input crashes.",
  );
  const legacy = formatReview(
    "# Potential Bugs\n\n* Empty input crashes. (a.ts:7)",
  );
  const features = (v: string) => [
    Math.floor(v.length / 40),
    /\.\w+:\d+/.test(v),
    v.split("\n").map((l) => l.slice(0, 2)),
  ];
  expect(features(graph.review)).toEqual(features(legacy.review));
  expect(graph.review).toBe(legacy.review);
  expect(graph.unavailable).toBe("logic.");
  expect(graph.review).toContain("Empty input crashes.");
  expect(
    formatReview("# Review\n\nNo findings met the evidence threshold.").review,
  ).toBe(formatReview("No issues found.").review);
});
test("refuses keys in packet or its parent, including a renamed key", () => {
  const dir = mkdtempSync(join(tmpdir(), "blind-"));
  const packet = join(dir, "packet");
  mkdirSync(packet);
  try {
    assertBlind(packet);
    for (const file of [join(dir, "key.json"), join(packet, "answers.json")]) {
      writeFileSync(
        file,
        JSON.stringify([{ pipeline: "graph", fixture: "a" }]),
      );
      expect(() => assertBlind(packet)).toThrow(/key/);
      rmSync(file);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
