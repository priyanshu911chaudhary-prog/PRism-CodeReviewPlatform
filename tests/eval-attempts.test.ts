import { describe, expect, it } from "vitest";
import { trials, degraded } from "../evals/attempts.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("infrastructure-only retries", () => {
  it("does not select by review quality", () => {
    expect(degraded({ raw: "No findings met the evidence threshold." })).toBe(
      false,
    );
    expect(degraded({ raw: "", providerError: "HTTP 503" })).toBe(true);
    expect(degraded({ raw: "Unavailable specialists: logic." })).toBe(true);
    expect(
      degraded({ raw: "A finding", audit: { unavailable: ["logic"] } }),
    ).toBe(true);
  });
  it.each([
    ["2026-12-03T19-25-49.206Z", [53, 4, 0], 0],
    ["2026-12-06T17-59-44.501Z", [0, 2, 4], 3],
    ["2026-12-06T18-07-56.181Z", [27, 1, 20], 17],
  ] as const)("reproduces the manifest for %s", (id, totals, failed) => {
    const dir = join("evals/results", id);
    const rows = trials(dir);
    expect(rows.some((t) => t.pending)).toBe(false);
    expect(rows.filter((t) => degraded(t.row))).toHaveLength(failed);
    expect(
      [1, 2, 3].map((n) => rows.filter((t) => t.attempt === n).length),
    ).toEqual(totals);
    expect(
      Object.fromEntries(
        rows.map((t) => [t.row.run + "/" + t.row.id, t.attempt]),
      ),
    ).toEqual(
      JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"))
        .countedAttempts,
    );
    expect(trials(dir, true).filter((t) => t.pending).length).toEqual(
      totals[1] + totals[2],
    );
  });
});
