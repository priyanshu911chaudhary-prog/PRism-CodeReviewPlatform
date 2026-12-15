import { safeText, type Hunk } from "./review";
export interface Match {
  path: string;
  snippet: string;
}
export interface Search {
  context: string[] | null;
  tokens: number;
  capped: boolean;
}
export async function retrieveHunks(
  hunks: Hunk[],
  budget: number,
  lookup: (
    query: string,
  ) => Promise<{ semantic: Match[]; keyword: Match[]; tokens: number }>,
) {
  let tokens = 0,
    capped = false;
  const candidates = new Map<string, number>();
  for (const h of hunks) {
    const query = await safeText(h.file + "\n" + h.excerpt, 600);
    if (!query) continue;
    if (tokens + Buffer.byteLength(query) + 16 > budget) {
      capped = true;
      break;
    }
    const response = await lookup(query);
    tokens += response.tokens;
    for (const list of [response.semantic, response.keyword]) {
      for (const [i, v] of list.entries()) {
        const text = await safeText(v.path + "\n" + v.snippet, 240);
        if (text)
          candidates.set(text, (candidates.get(text) ?? 0) + 1 / (60 + i + 1));
      }
    }
  }
  const ranked = [...candidates]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([t]) => t);
  return { context: ranked.slice(0, 4), tokens, capped };
}
