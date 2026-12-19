import { graphModel } from "@/modules/ai/graph/model";
import { retrieveHunks, type Match } from "@/modules/ai/graph/retrieve";
import { namespace, type Vector } from "@/modules/ai/lib/index-batches";
import {
  buildSnapshot,
  deleteSnapshot,
  readyContext,
  type VectorStore,
} from "@/modules/ai/lib/index-lifetime";
import { pineconeIndex } from "@/lib/pinecone";
import { embed } from "ai";
import { google } from "@/lib/ai";
import type { PrismaClient } from "@/generated/prisma/client";
import { githubCredential } from "@/modules/github/lib/credential";
import {
  githubClient,
  getDiff,
  repositoryPull,
} from "@/modules/github/lib/worker-github";
import { env } from "@/env";
import { sourceAtHead } from "@/modules/github/lib/index-tree";
import { generateEmbedding } from "@/modules/ai/lib/rag";
import type { Providers } from "./handlers";
export function providers(db: PrismaClient): Providers {
  const store: VectorStore = {
    embed: generateEmbedding,
    upsert: (ns, records) => pineconeIndex.namespace(ns).upsert({ records }),
    fetch: async (ns, ids) =>
      Object.values(
        (await pineconeIndex.namespace(ns).fetch({ ids })).records,
      ) as Vector[],
    remove: (ns, ids) => pineconeIndex.namespace(ns).deleteMany({ ids }),
    drop: async (ns) => {
      try {
        await pineconeIndex.deleteNamespace(ns);
      } catch (e) {
        if (!(e instanceof Error && e.name === "PineconeNotFoundError"))
          throw e;
      }
    },
    count: async (ns) =>
      Number((await pineconeIndex.describeNamespace(ns)).recordCount),
  };
  return {
    fetch: async (r, pr, tx) =>
      getDiff(await githubCredential(db, r.userId, tx), r.githubId, pr),
    index: async (r, tx) => {
      const source = await sourceAtHead(
        await githubCredential(db, r.userId, tx),
        r,
      );
      return buildSnapshot(
        db,
        tx,
        r.id,
        source,
        env.INDEX_MAX_FILE_BYTES,
        store,
      );
    },
    cleanup: (id, tx) => deleteSnapshot(tx, id, store),
    limits: {
      files: env.REVIEW_MAX_FILES,
      findings: env.REVIEW_MAX_FINDINGS,
      tokens: env.REVIEW_MAX_TOKENS,
    },
    model: graphModel,
    search: async (r, hunks, budget) => {
      let tokens = 0,
        capped = false;
      const context = await readyContext(db, r.id, async (snapshot) => {
        const found = await retrieveHunks(hunks, budget, async (query) => {
          const embedding = await embed({
            model: google.embeddingModel("gemini-embedding-2"),
            value: query,
            maxRetries: 0,
          });
          const result = await pineconeIndex
            .namespace(namespace(snapshot))
            .query({
              vector: embedding.embedding,
              filter: { repoId: r.id, commitSha: snapshot.sha },
              includeMetadata: true,
              topK: 5,
            });
          const semantic = result.matches.map((m) => ({
            path: String(m.metadata?.path ?? ""),
            snippet: String(m.metadata?.snippet ?? ""),
          }));
          const words = [
            ...new Set(query.toLowerCase().match(/[a-z_][a-z0-9_]{2,}/g) ?? []),
          ]
            .slice(0, 20)
            .join(" | ");
          const keyword = words
            ? await db.$queryRaw<
                Match[]
              >`SELECT path,snippet FROM index_snippet, to_tsquery('simple',${words}) q WHERE "snapshotId"=${snapshot.id} AND to_tsvector('simple',path || ' ' || snippet) @@ q ORDER BY ts_rank(to_tsvector('simple',path || ' ' || snippet),q) DESC,"vectorId" LIMIT 5`
            : [];
          return {
            semantic,
            keyword,
            tokens:
              embedding.usage.tokens > 0
                ? embedding.usage.tokens
                : Buffer.byteLength(query),
          };
        });
        tokens = found.tokens;
        capped = found.capped;
        return found.context;
      });
      return { context, tokens, capped };
    },
    comments: async (r, prNumber) => {
      const client = await githubClient(await githubCredential(db, r.userId));
      const target = () => repositoryPull(client, r.githubId, prNumber);
      async function writeTarget(expectedSha: string) {
        const { args, pull } = await target();
        if (pull.head.sha !== expectedSha)
          throw Error("Pull request changed before publication");
        return { owner: args.owner, repo: args.repo };
      }
      return {
        findInline: async (marker) => {
          const { args } = await target();
          const me = (await client.rest.users.getAuthenticated()).data.id;
          for await (const page of client.paginate.iterator(
            client.rest.pulls.listReviews,
            { ...args, per_page: 100 },
          )) {
            const match = page.data.find(
              (v) => v.user?.id === me && v.body?.endsWith(marker),
            );
            if (match) return match;
          }
          return null;
        },
        inline: async (body, sha, comments) =>
          (
            await client.rest.pulls.createReview({
              ...(await writeTarget(sha)),
              pull_number: prNumber,
              commit_id: sha,
              event: "COMMENT",
              body,
              comments,
            })
          ).data,
        head: async () => (await target()).pull.head.sha,
        find: async (marker) => {
          const { args } = await target();
          const me = (await client.rest.users.getAuthenticated()).data.id;
          for await (const page of client.paginate.iterator(
            client.rest.issues.listComments,
            {
              owner: args.owner,
              repo: args.repo,
              issue_number: prNumber,
              per_page: 100,
            },
          )) {
            const comment = page.data.find(
              (c) => c.user?.id === me && c.body?.endsWith(marker),
            );
            if (comment) return comment;
          }
          return null;
        },
        create: async (body, sha) =>
          (
            await client.rest.issues.createComment({
              ...(await writeTarget(sha)),
              issue_number: prNumber,
              body,
            })
          ).data,
        update: async (comment_id, body, sha) =>
          (
            await client.rest.issues.updateComment({
              ...(await writeTarget(sha)),
              comment_id,
              body,
            })
          ).data,
      };
    },
  };
}
