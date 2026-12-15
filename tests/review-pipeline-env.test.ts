import { vi, test, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});
test.each([
  [undefined, "legacy"],
  ["legacy", "legacy"],
  ["graph", "graph"],
])("worker setting %s resolves to %s", async (value, expected) => {
  for (const [k, v] of Object.entries(parse(readFileSync(".env.example"))))
    vi.stubEnv(k, v);
  vi.stubEnv("REVIEW_PIPELINE", value);
  vi.resetModules();
  expect((await import("../src/env")).env.REVIEW_PIPELINE).toBe(expected);
});
