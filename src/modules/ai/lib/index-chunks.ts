import ts from "typescript";
import { createHash } from "node:crypto";
import { extname } from "node:path";
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const size = 2400,
  overlap = 160;
function* windows(text: string) {
  for (let start = 0; start < text.length; start += size - overlap) {
    yield text.slice(start, start + size);
    if (start + size >= text.length) break;
  }
}
export function* chunks(path: string, text: string) {
  if (/\.[cm]?[jt]sx?$/i.test(path)) {
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false);
    let start = 0;
    for (const node of file.statements) {
      if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
        const boundary = node.getFullStart();
        if (boundary > start) yield* windows(text.slice(start, boundary));
        start = boundary;
      }
    }
    yield* windows(text.slice(start));
  } else yield* windows(text);
}
export const vectorId = (repoId: string, path: string, chunkIndex: number) =>
  repoId + ":" + digest(path) + ":" + chunkIndex;
export function vectorRecord(
  repoId: string,
  commitSha: string,
  path: string,
  chunkIndex: number,
  text: string,
) {
  return {
    id: vectorId(repoId, path, chunkIndex),
    metadata: {
      repoId,
      path,
      language: extname(path).slice(1),
      chunkIndex,
      contentHash: digest(text),
      commitSha,
      snippet: text.slice(0, Math.min(160, Math.max(0, text.length - 1))),
    },
  };
}
