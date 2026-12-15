import { execFileSync } from "node:child_process";
import {
  nodes,
  defaults,
  roles,
  minimumConfidence,
} from "../src/modules/ai/graph/review";
import { attemptFile, trials as savedTrials } from "./attempts.mjs";
import { evaluate } from "./rescore";
import { report } from "./report";
import { test, vi } from "vitest";
import {
  readFileSync,
  writeFileSync,
  appendFileSync,
  readdirSync,
  mkdirSync,
  existsSync,
  renameSync,
  linkSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { cosineSimilarity } from "ai";
import { chunks, vectorRecord } from "../src/modules/ai/lib/index-chunks";
import { eligible, readSafe } from "../src/modules/ai/lib/index-source";
import type { PrismaClient } from "../src/generated/prisma/client";
import { score, type Truth } from "./score";

type RecordValue = ReturnType<typeof vectorRecord> & { values: number[] };
const index = new Map<string, RecordValue[]>();
let retrievedPaths: string[] = [];
const reviewModel = "gemini-3.6-flash",
  embeddingModel = "gemini-embedding-2";
let input: number | null = null,
  output: number | null = null,
  embeddingTokens: number | null = 0,
  modelVersion: string | undefined;
let timing = { callLatencyMs: 0, retryWaitMs: 0 };
const failedAt = new Map<string, number>();
function timedModel<T extends object>(
  model: T,
  method: "doGenerate" | "doEmbed",
): T {
  return new Proxy(model, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (property !== method)
        return typeof value === "function" ? value.bind(target) : value;
      if (typeof value !== "function")
        throw Error("Missing provider method: " + method);
      return async (...args: unknown[]) => {
        const start = performance.now(),
          previous = failedAt.get(method);
        if (previous !== undefined) timing.retryWaitMs += start - previous;
        failedAt.delete(method);
        try {
          return await value.apply(target, args);
        } catch (error) {
          failedAt.set(method, performance.now());
          throw error;
        } finally {
          timing.callLatencyMs += performance.now() - start;
        }
      };
    },
  });
}
vi.mock("@/lib/pinecone", () => ({
  pineconeIndex: {
    namespace: (ns: string) => ({
      query: async ({
        vector,
        filter,
        topK,
      }: {
        vector: number[];
        filter: { repoId: string; commitSha: string };
        topK: number;
      }) => {
        const ranked = (index.get(ns) ?? [])
          .filter(
            (v) =>
              v.metadata.repoId === filter.repoId &&
              v.metadata.commitSha === filter.commitSha,
          )
          .map((v) => ({
            metadata: v.metadata,
            score: cosineSimilarity(v.values, vector),
            id: v.id,
          }))
          .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
          .slice(0, topK);
        retrievedPaths = ranked.map((r) => r.metadata.path);
        return { matches: ranked };
      },
    }),
  },
}));
let lastGeneration = 0;
let ledger = "",
  exhausted: unknown,
  trialProviderError: unknown;
function logCall(
  method: string,
  input: number | null,
  output: number | null,
  status: number,
) {
  if (ledger)
    appendFileSync(
      ledger,
      JSON.stringify({
        date: new Date().toISOString(),
        method,
        input,
        output,
        status,
      }) + "\n",
    );
}
vi.mock("ai", async (importOriginal) => {
  const ai = await importOriginal<typeof import("ai")>();
  return {
    ...ai,
    generateText: async (options: Parameters<typeof ai.generateText>[0]) => {
      if (
        typeof options.model === "string" ||
        options.model.modelId !== reviewModel ||
        options.temperature !== undefined
      )
        throw Error("Baseline generator configuration changed");
      if (exhausted) throw exhausted;
      if (process.env.EVAL_PIPELINE === "graph") {
        // The development run reported a five-requests-per-minute free-tier quota.
        const wait = Math.max(0, 12500 - (Date.now() - lastGeneration));
        await new Promise((resolve) => setTimeout(resolve, wait));
        timing.retryWaitMs += wait;
        lastGeneration = Date.now();
        failedAt.delete("doGenerate");
      }
      const result = await ai
        .generateText({
          ...options,
          model: timedModel(options.model, "doGenerate"),
        })
        .catch((e) => {
          trialProviderError = e;
          logCall("generate", null, null, e.statusCode ?? 0);
          if (
            e.statusCode === 429 &&
            /perday|daily/i.test(e.responseBody ?? "")
          )
            exhausted = e;
          throw e;
        });
      logCall(
        "generate",
        result.totalUsage.inputTokens ?? null,
        result.totalUsage.outputTokens ?? null,
        200,
      );
      input = (input ?? 0) + (result.totalUsage.inputTokens ?? 0);
      output = (output ?? 0) + (result.totalUsage.outputTokens ?? 0);
      modelVersion = result.response.modelId;
      return result;
    },
    embed: async (options: Parameters<typeof ai.embed>[0]) => {
      if (typeof options.model === "string")
        throw Error("Expected a provider model");
      const result = await ai.embed({
        ...options,
        model: timedModel(options.model, "doEmbed"),
      });
      const n =
        result.usage.tokens > 0
          ? result.usage.tokens
          : process.env.EVAL_PIPELINE === "graph"
            ? Buffer.byteLength(String(options.value))
            : result.usage.tokens;
      logCall(
        "embed",
        n > 0 ? n : Buffer.byteLength(String(options.value)),
        0,
        200,
      );
      embeddingTokens =
        embeddingTokens !== null && Number.isFinite(n) && n > 0
          ? embeddingTokens + n
          : null;
      return result;
    },
  };
});
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function save(path: string, value: unknown, immutable = false) {
  const temp = path + "." + process.pid + ".tmp";
  writeFileSync(temp, JSON.stringify(value, null, 2) + "\n");
  if (!immutable) {
    renameSync(temp, path);
    return;
  }
  try {
    linkSync(temp, path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  } finally {
    unlinkSync(temp);
  }
}
test("live production single-prompt baseline", async () => {
  const { baseline } = await import("../src/modules/ai/lib/single-prompt");
  const { generateEmbedding } = await import("../src/modules/ai/lib/rag");
  if (process.env.EVAL_ONLY_RUN)
    throw Error("Run one sequential benchmark process");
  const ids = readdirSync("evals/fixtures").sort();
  const fixtures = ids.map((id) => {
    const dir = join("evals/fixtures", id);
    const files = readdirSync(join(dir, "repo"))
      .sort()
      .map((path) => ({ path, text: read(join(dir, "repo", path)) }));
    const diff = read(join(dir, "change.diff")),
      pr = read(join(dir, "pr.json")),
      truth = read(join(dir, "ground-truth.json"));
    const identityTruth =
      JSON.stringify(
        JSON.parse(truth),
        (key, value) =>
          ["keywords", "symbols"].includes(key) ? undefined : value,
        2,
      ) + "\n";
    return {
      id,
      files,
      diff,
      pr: JSON.parse(pr) as {
        title: string;
        description: string;
        kind: string;
      },
      truth: JSON.parse(truth) as Truth,
      fixtureHash: hash(JSON.stringify([files, diff, pr, identityTruth])),
    };
  });
  const fixtureHash = hash(
    JSON.stringify(fixtures.map((f) => [f.id, f.fixtureHash])),
  );
  const runs = Number(process.env.EVAL_RUNS),
    timestamp =
      process.env.EVAL_RESUME || new Date().toISOString().replace(/:/g, "-");
  const dir = join("evals/results", timestamp);
  if (process.env.EVAL_RESUME && !existsSync(join(dir, "manifest.json")))
    throw Error("Missing resume manifest");
  mkdirSync(dir, { recursive: true });
  const modelInfo = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" + reviewModel,
    {
      headers: { "x-goog-api-key": process.env.GOOGLE_GENERATIVE_AI_API_KEY! },
    },
  );
  if (!modelInfo.ok)
    throw Error("Cannot verify model settings: HTTP " + modelInfo.status);
  const temperature =
    (await modelInfo.json()).temperature ?? "unspecified provider default";
  const tier = process.env.EVAL_BILLING_TIER ?? "free";
  if (tier !== "free")
    throw Error(
      "This benchmark uses the confirmed free tier. Configure applicable rates before using a paid account.",
    );
  const graph = process.env.EVAL_PIPELINE === "graph";
  const selected = (process.env.EVAL_FIXTURES ?? ids.join(",")).split(",");
  const common = {
    pipeline: graph ? "graph" : "baseline",
    model: reviewModel,
    temperature,
    temperatureSource: "provider default; omitted by production",
    embeddingModel,
    fixtureSetHash: fixtureHash,
    billingTier: tier,
  };
  const manifest = {
    ...common,
    runs,
    timestamp,
    ...(graph || selected.length !== ids.length ? { fixtures: selected } : {}),
  };
  const manifestPath = join(dir, "manifest.json");
  const gitSha = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const dirty =
    execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], {
      encoding: "utf8",
    }).trim().length > 0;
  const settings = {
    thresholds: graph ? { confidence: minimumConfidence } : {},
    caps: graph
      ? {
          ...defaults,
          retrievalTopK: 5,
          contextMatches: 4,
          specialistOutput: 1400,
        }
      : { retrievalTopK: 3 },
    specialists: graph ? [...roles] : [],
  };
  const previous = process.env.EVAL_RESUME
    ? JSON.parse(read(manifestPath))
    : null;
  if (
    previous &&
    Object.entries({ ...manifest, ...settings }).some(
      ([key, value]) => JSON.stringify(previous[key]) !== JSON.stringify(value),
    )
  )
    throw Error("Resume settings or fixture hashes differ");
  const retry = process.env.EVAL_RERUN_DEGRADED === "yes";
  const provenance = {
    ...previous,
    ...manifest,
    ...settings,
    gitSha: previous ? previous.gitSha : gitSha,
    dirtyAtStart: previous ? (previous.dirtyAtStart ?? null) : dirty,
    revisions: [...new Set([...(previous?.revisions ?? []), gitSha])],
    skippedNodes: (previous?.skippedNodes ?? {}) as Record<
      string,
      string[] | null
    >,
  };
  ledger = join(dir, retry ? "attempt-calls.jsonl" : "calls.jsonl");
  const recordSelection = () => {
    if (retry)
      provenance.countedAttempts = Object.fromEntries(
        savedTrials(dir).map((t) => [t.row.run + "/" + t.row.id, t.attempt]),
      );
    save(manifestPath, provenance);
  };
  const finishReport = async () => {
    if (retry) save(join(dir, "counted-metrics.json"), evaluate(dir));
    else await report(dir);
  };
  recordSelection();
  console.info("Evaluation results:", dir);
  for (const round of retry ? [2, 3] : [1]) {
    const scheduled = new Map(
      retry
        ? savedTrials(dir)
            .filter((t) => t.pending && t.attempt + 1 === round)
            .map((t) => [t.file, t])
        : [],
    );
    for (let run = 1; run <= runs; run++) {
      for (const fixture of fixtures) {
        const { id, files, diff, pr, truth, fixtureHash: sha } = fixture;
        if (!selected.includes(id)) continue;
        const file = "run-" + run + "-" + id + ".json";
        const prior = scheduled.get(file);
        if (retry && !prior) continue;
        const path = attemptFile(dir, file, round);
        if (existsSync(path)) continue;
        if (retry) {
          mkdirSync(join(dir, "attempts", String(round)), { recursive: true });
          await new Promise((resolve) =>
            setTimeout(resolve, 1000 * 2 ** (round - 2)),
          );
        }
        const ns = id + ":ready";
        const cache = join(dir, "index-" + id + ".json");
        if (!index.has(ns)) {
          const archived = join(
            "evals/results/2026-12-03T19-25-49.206Z",
            "index-" + id + ".json",
          );
          if (
            graph &&
            existsSync(archived) &&
            JSON.parse(read(archived)).fixtureHash === sha
          )
            index.set(ns, JSON.parse(read(archived)).records);
          else if (existsSync(cache))
            index.set(ns, JSON.parse(read(cache)).records);
          else {
            embeddingTokens = 0;
            const records: RecordValue[] = [];
            for (const file of files) {
              const bytes = Buffer.from(file.text);
              const entry = {
                path: file.path,
                sha: hash(file.text),
                size: bytes.length,
                type: "blob",
                mode: "100644",
              };
              if (!eligible(entry, 262144)) continue;
              const text = await readSafe(entry, async () => bytes, 262144);
              if (!text) continue;
              let i = 0;
              for (const chunk of chunks(file.path, text))
                records.push({
                  ...vectorRecord(id, sha, file.path, i++, chunk),
                  values: await generateEmbedding(chunk),
                });
            }
            save(
              cache,
              {
                ...common,
                fixtureHash: sha,
                date: new Date().toISOString(),
                embeddingTokens,
                records,
              },
              true,
            );
            index.set(ns, JSON.parse(read(cache)).records);
          }
        }
        // Stand in for the READY row only. Both retrieval and generation use the worker provider.
        const db = {
          indexSnapshot: {
            findFirst: async () => ({ id: "ready", repositoryId: id, sha }),
            count: async () => 1,
          },
        } as unknown as PrismaClient;
        const api = baseline(db);
        input = null;
        output = null;
        embeddingTokens = 0;
        modelVersion = undefined;
        trialProviderError = undefined;
        retrievedPaths = [];
        timing = { callLatencyMs: 0, retryWaitMs: 0 };
        failedAt.clear();
        const date = new Date().toISOString(),
          start = performance.now();
        const nodeMs: Record<string, number> = {};
        const visited = new Set<string>();
        const trial = run + "/" + id;
        const recordNodes = () => {
          if (retry) return;
          provenance.skippedNodes[trial] = (
            graph ? nodes : ["retrieve", "generate"]
          ).filter((n) => !visited.has(n));
          save(manifestPath, provenance);
        };
        let audit: unknown;
        let raw = "",
          providerError: string | null = null;
        try {
          if (graph) {
            const { graphFixture } = await import("./graph-fixture");
            const r = await graphFixture(
              pr,
              diff,
              async (query) => {
                const vector = await generateEmbedding(query);
                const terms = new Set(
                  query
                    .toLowerCase()
                    .match(/[a-z_][a-z0-9_]{2,}/g)
                    ?.slice(0, 20),
                );
                const ranked = (index.get(ns) ?? []).map((v) => ({
                  path: v.metadata.path,
                  snippet: v.metadata.snippet,
                  cosine: cosineSimilarity(v.values, vector),
                  words: [
                    ...new Set(
                      (v.metadata.path + " " + v.metadata.snippet)
                        .toLowerCase()
                        .match(/\w+/g),
                    ),
                  ].filter((t) => terms.has(t)).length,
                }));
                const semantic = [...ranked]
                    .sort((a, b) => b.cosine - a.cosine)
                    .slice(0, 5),
                  keyword = ranked
                    .filter((v) => v.words)
                    .sort((a, b) => b.words - a.words)
                    .slice(0, 5);
                retrievedPaths.push(...semantic.map((v) => v.path));
                return { semantic, keyword, tokens: Buffer.byteLength(query) };
              },
              (name, elapsed) => {
                visited.add(name);
                nodeMs[name] = elapsed;
              },
            );
            audit = r.audit;
            raw = r.raw;
            embeddingTokens ??= r.embeddingTokens;
          } else {
            visited.add("retrieve");
            const context = await api.retrieve(
              { id },
              pr.title,
              pr.description,
            );
            if (context === null) throw Error("Fixture snapshot unavailable");
            visited.add("generate");
            raw = await api.generate(pr.title, pr.description, diff, context);
          }
        } catch (error) {
          recordNodes();
          const last =
            exhausted ??
            trialProviderError ??
            (error as { lastError?: unknown }).lastError ??
            error;
          const status = (last as { statusCode?: number }).statusCode;
          // Only archive the provider status, never credentials or response headers.
          if (
            !trialProviderError &&
            !(status && status >= 400) &&
            !(
              error instanceof Error &&
              error.message === "All review specialists failed"
            )
          )
            throw error;
          providerError = status ? "HTTP " + status : "All outputs invalid";
          if (status === 429) {
            const response = (last as { responseBody?: string }).responseBody;
            const details = response
              ? (JSON.parse(response).error?.details ?? [])
              : [];
            type Violation = {
              quotaId?: string;
              quotaMetric?: string;
              quotaValue?: string;
            };
            const limits = details.flatMap((d: { violations?: Violation[] }) =>
              (d.violations ?? []).map(
                ({ quotaId, quotaMetric, quotaValue }) => ({
                  quotaId,
                  quotaMetric,
                  quotaValue,
                }),
              ),
            );
            appendFileSync(
              join(dir, "interruptions.jsonl"),
              JSON.stringify({
                date: new Date().toISOString(),
                run,
                id,
                status,
                limits,
                elapsedMs: performance.now() - start,
              }) + "\n",
            );
            if (
              !limits.length ||
              limits.some(
                (v: Violation) =>
                  /per.?day|daily/i.test(v.quotaId ?? "") ||
                  v.quotaValue === "0",
              )
            ) {
              if (retry) {
                exhausted = last;
              } else {
                await report(dir);
                throw Error(
                  "Provider quota prevents further reviews: " +
                    JSON.stringify(limits),
                );
              }
            }
          }
        }
        recordNodes();
        const latencyMs = performance.now() - start;
        if (retry && !graph && embeddingTokens === null)
          embeddingTokens = prior?.row.queryEmbeddingTokens ?? null;
        const tokens =
          input !== null && output !== null && embeddingTokens !== null
            ? input + output + embeddingTokens
            : null;
        const row = {
          ...common,
          attempt: round,
          skippedNodes: (graph ? nodes : ["retrieve", "generate"]).filter(
            (n) => !visited.has(n),
          ),
          date,
          fixtureHash: sha,
          run,
          id,
          kind: pr.kind,
          modelVersion,
          gitSha,
          dirty,
          nodeMs,
          audit,
          raw,
          providerError,
          retrievedPaths,
          latencyMs,
          ...timing,
          inputTokens: input,
          outputTokens: output,
          queryEmbeddingTokens: embeddingTokens,
          tokens,

          score: score(raw, truth),
        };
        save(path, row, retry);
        if (retry) recordSelection();
        if (exhausted) {
          appendFileSync(
            join(dir, "interruptions.jsonl"),
            JSON.stringify({
              date: new Date().toISOString(),
              run,
              id,
              status: 429,
              reason: providerError
                ? "provider quota reached"
                : "daily quota after partial specialist success",
            }) + "\n",
          );
          await finishReport();
          throw Error(
            "Daily provider quota reached; partial specialist result saved",
          );
        }

        console.info("Saved", run, id);
      }
    }
  }
  await finishReport();
});
