import { test, expect } from "vitest";
import { chunks, vectorRecord } from "../src/modules/ai/lib/index-chunks";
test("M3 chunk boundaries preserve declarations, long tails and path identity", () => {
  const a = "export function first(){return 1;}";
  const b = "export class Second {}";
  expect([...chunks("file.ts", a + "\n" + b)].map((s) => s.trim())).toEqual([
    a,
    b,
  ]);
  const long = "a".repeat(9000) + "TAIL";
  const windows = [...chunks("file.py", long)];
  expect(windows.at(-1)).toContain("TAIL");
  expect(windows.every((s) => s.length <= 2400)).toBe(true);
  const record = vectorRecord("id", "sha", "a/b.ts", 0, a);
  expect(record.id).not.toBe(vectorRecord("id", "sha", "a_b.ts", 0, a).id);
  expect(record.metadata).toMatchObject({
    repoId: "id",
    commitSha: "sha",
    language: "ts",
    chunkIndex: 0,
    path: "a/b.ts",
  });
  expect(record.metadata.snippet).not.toBe(a);
});
