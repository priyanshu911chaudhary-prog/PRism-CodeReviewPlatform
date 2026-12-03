import { lintSource } from "@secretlint/core";
import { recommendedRules } from "@secretlint/core/builtin";
import { extname } from "node:path";

export interface FileEntry {
  path: string;
  sha: string;
  mode?: string;
  size?: number;
  type?: string;
}
const allowed = new Set(
  "js jsx ts tsx mjs cjs mts cts py rb go rs java kt swift c h cpp hpp cs php scala sh bash sql css scss html vue svelte md json yaml yml toml".split(
    " ",
  ),
);
const privateName =
  /^(?:\.env|id_rsa|id_ed25519|credentials?|secrets?)|(?:\.pem|\.key|\.lock|\.lockb|\.min\.[^.]+|\.generated\.[^.]+)$|^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|deno\.lock|go\.sum|composer\.lock|bun\.lockb?)$/i;
const excludedDir =
  /^(?:node_modules|dist|build|\.next|vendor|vendored|generated|__generated__|coverage|\.git|out|target|\.ssh|\.aws|\.github-secret)$/i;
export const excludedPath = (path: string) =>
  path
    .split("/")
    .some((part) => privateName.test(part) || excludedDir.test(part));
export function eligible(e: FileEntry, cap: number) {
  return (
    e.type === "blob" &&
    (e.mode === "100644" || e.mode === "100755") &&
    e.size !== undefined &&
    Number.isSafeInteger(e.size) &&
    e.size >= 0 &&
    e.size <= cap &&
    !excludedPath(e.path) &&
    allowed.has(extname(e.path).slice(1).toLowerCase())
  );
}
const rules = recommendedRules
  .filter((r) => !r.meta.id.endsWith("filter-comments"))
  .map((rule) => ({ id: rule.meta.id, rule }));
export async function readSafe(
  entry: FileEntry,
  blob: (sha: string) => Promise<Buffer>,
  cap: number,
  log: (path: string) => void = console.info,
) {
  if (!eligible(entry, cap)) return null;
  const bytes = await blob(entry.sha);
  if (bytes.length > cap || bytes.includes(0)) return null;
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const report = await lintSource({
    source: { content, filePath: entry.path, contentType: "text" },
    options: { maskSecrets: true, noPhysicFilePath: true, config: { rules } },
  });
  if (report.messages.length) {
    log(entry.path);
    return null;
  }
  return content;
}
