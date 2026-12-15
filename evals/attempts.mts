import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const attemptLimit = 3;
export function degraded(row: {
  providerError?: string | null;
  raw: string;
  audit?: { unavailable?: string[] };
}) {
  return Boolean(
    row.providerError ||
    row.audit?.unavailable?.length ||
    /^Unavailable specialists:\s*\S/m.test(row.raw),
  );
}
export function attemptFile(dir: string, file: string, n: number) {
  if (
    !/^run-\d+-[\w-]+\.json$/.test(file) ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > attemptLimit
  )
    throw Error("Invalid evaluation attempt");
  return n === 1 ? join(dir, file) : join(dir, "attempts", String(n), file);
}
export function trials(dir: string, originalsOnly = false) {
  return readdirSync(dir)
    .filter((f) => /^run-\d+-[\w-]+\.json$/.test(f))
    .sort()
    .map((file) => {
      let attempt = 1;
      let row = JSON.parse(
        readFileSync(attemptFile(dir, file, attempt), "utf8"),
      );
      const original = row;
      while (
        !originalsOnly &&
        degraded(row) &&
        attempt < attemptLimit &&
        existsSync(attemptFile(dir, file, attempt + 1))
      ) {
        attempt++;
        row = JSON.parse(readFileSync(attemptFile(dir, file, attempt), "utf8"));
        if (
          row.attempt !== attempt ||
          row.pipeline !== original.pipeline ||
          row.fixtureHash !== original.fixtureHash ||
          row.id !== original.id ||
          row.run !== original.run
        )
          throw Error("Attempt does not match original trial: " + file);
      }
      if (
        file !== "run-" + row.run + "-" + row.id + ".json" ||
        (row.attempt ?? 1) !== attempt
      )
        throw Error("Attempt identity mismatch for " + file);
      return {
        file,
        attempt,
        row,
        pending: degraded(row) && attempt < attemptLimit,
      };
    });
}
