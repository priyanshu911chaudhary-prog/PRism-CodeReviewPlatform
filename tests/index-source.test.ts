import { expect, test, vi } from "vitest";
import {
  eligible,
  readSafe,
  type FileEntry,
} from "../src/modules/ai/lib/index-source";

test("H3 rejects private paths before blob access and detects credentials in otherwise eligible source", async () => {
  const paths = [
    ".env.local",
    "x/server.pem",
    "api.key",
    "id_rsa.pub",
    "credentials.ts",
    "secrets/live.ts",
    "package-lock.json",
    "yarn.lock",
    "logo.png",
    "archive.bin",
    "src/app.min.js",
    "generated/api.ts",
    "node_modules/a.ts",
    "dist/a.ts",
    "build/a.ts",
    ".next/a.ts",
    "vendor/a.ts",
    "oversize.ts",
    "src/config.ts",
    "src/main.ts",
  ];
  const entries = paths.map((path, i): FileEntry => ({
    path,
    sha: String(i),
    size: path === "oversize.ts" ? 3000 : 100,
    mode: "100644",
    type: "blob",
  }));
  const privateText = "const secret = 'ghp_" + "A1b2".repeat(9) + "';";
  const fetch = vi.fn(async (sha: string) =>
    Buffer.from(
      sha === "18" ? privateText : "export function main() { return 42; }",
    ),
  );
  const log = vi.fn();
  const allowed = entries.filter((e) => eligible(e, 1024));
  const safe = [];
  for (const entry of allowed) {
    const content = await readSafe(entry, fetch, 1024, log);
    if (content) safe.push(content);
  }
  expect(paths).toHaveLength(20);
  expect(allowed.map((e) => e.path)).toEqual(["src/config.ts", "src/main.ts"]);
  expect(fetch.mock.calls).toEqual([["18"], ["19"]]);
  expect(log.mock.calls).toEqual([["src/config.ts"]]);
  expect(safe).toEqual(["export function main() { return 42; }"]);
});
