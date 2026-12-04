import { readFileSync, readdirSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { aggregate, summarize, type Measurement } from "./score";

// Called after timing so metering requests cannot inflate measured review latency.
export async function report(dir: string) {
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
  const manifest = read(join(dir, "manifest.json"));
  const counted = new Map<string, number>();
  const rowsByRun: Measurement[][] = Array.from(
    { length: manifest.runs },
    () => [],
  );
  for (const name of readdirSync(dir)
    .filter((n) => /^run-\d+-.*\.json$/.test(n))
    .sort()) {
    const path = join(dir, name),
      row = read(path);
    if (row.fixtureSetHash !== manifest.fixtureSetHash)
      throw Error("Fixture set mismatch");
    if (row.queryEmbeddingTokens === null) {
      let tokens = counted.get(row.id);
      if (tokens === undefined) {
        const pr = read(join("evals/fixtures", row.id, "pr.json"));
        const text =
          "PR Title: " + pr.title + "\nPR Description: " + pr.description;
        const response = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/" +
            manifest.embeddingModel +
            ":countTokens",
          {
            method: "POST",
            headers: {
              "x-goog-api-key": process.env.GOOGLE_GENERATIVE_AI_API_KEY!,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ contents: [{ parts: [{ text }] }] }),
          },
        );
        if (!response.ok)
          throw Error(
            "Embedding token metering failed: HTTP " + response.status,
          );
        const data = await response.json();
        if (!Number.isSafeInteger(data.totalTokens))
          throw Error("Missing embedding token count");
        tokens = Number(data.totalTokens);
        counted.set(row.id, tokens);
      }
      row.queryEmbeddingTokens = tokens;
      row.embeddingTokenSource =
        "Google countTokens, same embedding model and query";
      row.tokens =
        row.inputTokens === null || row.outputTokens === null
          ? null
          : row.inputTokens + row.outputTokens + tokens;
      writeFileSync(path + ".tmp", JSON.stringify(row, null, 2) + "\n");
      renameSync(path + ".tmp", path);
    }
    rowsByRun[row.run - 1].push(row);
  }
  if (rowsByRun.some((rows) => rows.length !== 24)) {
    const partial = rowsByRun.map((rows, i) => ({
      run: i + 1,
      saved: rows.length,
      metrics: rows.length ? summarize(rows) : null,
    }));
    writeFileSync(
      join(dir, "partial.json"),
      JSON.stringify({ ...manifest, partial }, null, 2) + "\n",
    );
    return;
  }
  const perRun = rowsByRun.map(summarize);
  writeFileSync(
    join(dir, "summary.json"),
    JSON.stringify(
      { ...manifest, perRun, aggregate: aggregate(perRun) },
      null,
      2,
    ) + "\n",
  );
}
