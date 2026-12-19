import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { Providers } from "./handlers";
import { finishInTransaction } from "@/modules/ai/lib/jobs";
import { completePrivateReview, publishReview } from "@/modules/ai/lib/publish";
import { snapshotFindings } from "@/modules/review/lib/findings";
import {
  nodes,
  runGraph,
  classify,
  analyze,
  critique,
  synthesize,
  graphCoverage,
  defaults,
  AnalysisFailure,
  roles,
  type Hunk,
  type Finding,
  type NodeName,
} from "@/modules/ai/graph/review";
interface Checkpoint {
  last: NodeName;
  hunks: Hunk[];
  findings: Finding[];
  capped: boolean;
  classification?: Awaited<ReturnType<typeof classify>>["classification"];
  retrievalLimited?: boolean;
  coverage?: ReturnType<typeof graphCoverage>;
}
export async function processReview(
  db: PrismaClient,
  api: Providers,
  id: string,
) {
  const limits = api.limits ?? defaults;
  await runGraph(async (node) => {
    const next = await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM review WHERE id=${id} FOR UPDATE`;
        const job = await tx.review.findUnique({
          where: { id },
          include: { repository: true },
        });
        if (
          !job ||
          ![
            "QUEUED",
            "RUNNING",
            "FETCHING",
            "RETRIEVING",
            "GENERATING",
            "POSTING",
          ].includes(job.status)
        )
          return;
        const saved = job.graphState as unknown as Checkpoint | null;
        if (saved && nodes.indexOf(saved.last) >= nodes.indexOf(node)) return;
        if (job.status === "POSTING" && !saved && node !== "post") return;
        if (
          node !== "fetchContext" &&
          (job.status !== "POSTING" || saved) &&
          (!saved || nodes.indexOf(saved.last) !== nodes.indexOf(node) - 1)
        )
          throw Error("Review checkpoint changed; retry");
        if (node === "post") return job;
        const cp: Checkpoint = saved ?? {
          last: node,
          hunks: [],
          findings: [],
          capped: false,
        };
        const start = Date.now(),
          data: Prisma.ReviewUpdateInput = {};
        switch (node) {
          case "fetchContext": {
            if (job.diff == null) {
              const pr = await api.fetch(job.repository, job.prNumber, tx);
              if (pr.headSha !== job.headSha) {
                await finishInTransaction(tx, id, "SUPERSEDED", null);
                return;
              }
              data.diff = pr.diff;
              data.prTitle = pr.title;
              data.description = pr.description;
              data.prUrl = pr.url;
              data.changedFileCount = pr.changedFileCount ?? null;
            }
            data.status = "RETRIEVING";
            break;
          }
          case "classify":
            Object.assign(cp, await classify(job.diff ?? "", limits));
            break;
          case "retrieve": {
            const result = await api.search(
              job.repository,
              cp.hunks,
              Math.floor(limits.tokens / 5),
            );
            cp.capped ||= result.capped;
            cp.retrievalLimited = result.capped;
            data.context = result.context ?? [];
            data.diffOnly = result.context === null;
            data.embeddingTokens = { increment: result.tokens };
            data.estimatedCostUsd = { increment: (result.tokens * 0.2) / 1e6 };
            data.status = "GENERATING";
            break;
          }
          case "analyze": {
            const remaining =
              limits.tokens -
              job.inputTokens -
              job.outputTokens -
              job.embeddingTokens;
            if (remaining < 1024)
              throw Error("Review token budget exhausted on previous attempts");
            let result;
            try {
              result = await analyze(
                api.model,
                {
                  title: job.prTitle,
                  description: job.description ?? "",
                  context: job.context,
                  hunks: cp.hunks,
                },
                {
                  ...limits,
                  tokens: Math.min(remaining, Math.floor(limits.tokens * 0.8)),
                },
              );
            } catch (e) {
              if (!(e instanceof AnalysisFailure)) throw e;
              await tx.review.update({
                where: { id },
                data: {
                  inputTokens: { increment: e.input },
                  outputTokens: { increment: e.output },
                  estimatedCostUsd: {
                    increment: (e.input * 0.75 + e.output * 3.75) / 1e6,
                  },
                  invalidFindings: { increment: e.invalid },
                  failedSpecialists: [...roles],
                  nodeMs: {
                    ...(job.nodeMs as Record<string, number>),
                    analyze: Date.now() - start,
                  },
                },
              });
              return "analysis-failed" as const;
            }
            cp.findings = result.findings;
            cp.capped ||= result.capped;
            if (cp.classification) {
              cp.coverage = graphCoverage(cp.classification, result, {
                changedFiles: job.changedFileCount,
                diffOnly: job.diffOnly,
                retrievalLimited: cp.retrievalLimited ?? false,
              });
            }
            cp.hunks = result.submittedHunks;
            data.failedSpecialists = result.failed;
            data.invalidFindings = { increment: result.invalid };
            data.inputTokens = { increment: result.input };
            data.outputTokens = { increment: result.output };
            data.estimatedCostUsd = {
              increment: (result.input * 0.75 + result.output * 3.75) / 1e6,
            };
            break;
          }
          case "critique": {
            const kept = await critique(
              cp.findings,
              cp.hunks,
              limits.findings + 1,
            );
            cp.capped ||= kept.length > limits.findings;
            if (cp.coverage)
              cp.coverage.findingsLimited = kept.length > limits.findings;
            cp.findings = kept.slice(0, limits.findings);
            break;
          }
          case "synthesize":
            data.review = synthesize(
              cp.findings,
              job.diffOnly,
              cp.capped,
              job.failedSpecialists,
              cp.coverage,
            );
            if (cp.coverage) data.coverage = cp.coverage;
            data.findings = snapshotFindings(cp.findings, cp.hunks);
            data.status = "POSTING";
            break;
        }
        cp.last = node;
        data.graphState = cp as unknown as Prisma.InputJsonValue;
        data.nodeMs = {
          ...(job.nodeMs as Record<string, number>),
          [node]: Date.now() - start,
        };
        await tx.review.update({ where: { id }, data });
      },
      { timeout: 300000, maxWait: 30000 },
    );
    if (next === "analysis-failed")
      throw Error("All review specialists failed");
    if (next?.privateReview) {
      await completePrivateReview(db, id);
      return;
    }
    if (next)
      await publishReview(
        db,
        id,
        next.prTitle,
        next.review,
        await api.comments(next.repository, next.prNumber),
        (next.graphState as unknown as Checkpoint | null)?.findings ?? [],
      );
  });
}
