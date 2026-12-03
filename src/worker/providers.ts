import { namespace, type Vector } from "@/modules/ai/lib/index-batches";
import {
  buildSnapshot,
  deleteSnapshot,
  readyContext,
  type VectorStore,
} from "@/modules/ai/lib/index-lifetime";
import { pineconeIndex } from "@/lib/pinecone";
import { generateText } from "ai";
import { google } from "@/lib/ai";
import type { PrismaClient, Prisma } from "@/generated/prisma/client";
import { githubClient, getDiff } from "@/modules/github/lib/worker-github";
import { env } from "@/env";
import { sourceAtHead } from "@/modules/github/lib/index-tree";
import { generateEmbedding, retrieveContext } from "@/modules/ai/lib/rag";
import type { Providers } from "./handlers";
export function providers(db: PrismaClient): Providers {
  async function token(userId: string, reader: Prisma.TransactionClient = db) {
    const account = await reader.account.findFirst({
      where: { userId, providerId: "github" },
      select: { accessToken: true },
    });
    if (!account?.accessToken) throw Error("Missing GitHub credential");
    return account.accessToken;
  }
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
      getDiff(await token(r.userId, tx), r.owner, r.name, pr),
    index: async (r, tx) => {
      const source = await sourceAtHead(await token(r.userId, tx), r);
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
    retrieve: (r, title, description) =>
      readyContext(db, r.id, (s) =>
        retrieveContext(
          "PR Title: " + title + "\nPR Description: " + description,
          r.id,
          namespace(s),
          s.sha,
          3,
        ),
      ),
    generate: async (title, description, diff, context) =>
      (
        await generateText({
          model: google("gemini-3.6-flash"),
          prompt: `
                Review the following Pull Request for the codebase.

                PR Title: ${title}
                PR Description: ${description}
                Diff: ${diff}

                Context from codebase:
                ${context.join("\n\n")}

                Provide a detailed review including:
                1. Code quality
                2. Best practices
                3. Potential bugs
                4. Security vulnerabilities
                5. Performance improvements
                6. Test coverage
                7. Documentation
                8. Style and formatting

                Structure your review as follows:
                # Code Quality
                ...

                # Best Practices
                ...

                # Potential Bugs
                ...

                # Security Vulnerabilities
                ...

                # Performance Improvements
                ...

                # Test Coverage
                ...

                # Documentation
                ...

                # Style and Formatting
                ...

                and format your response in mardown
                `,
        })
      ).text,
    comments: async (r, prNumber) => {
      const client = await githubClient(await token(r.userId));
      const { owner, name: repo } = r;
      const args = { owner, repo, issue_number: prNumber };
      return {
        head: async () =>
          (await client.rest.pulls.get({ owner, repo, pull_number: prNumber }))
            .data.head.sha,
        find: async (marker) => {
          const me = (await client.rest.users.getAuthenticated()).data.id;
          for await (const page of client.paginate.iterator(
            client.rest.issues.listComments,
            { ...args, per_page: 100 },
          )) {
            const comment = page.data.find(
              (c) => c.user?.id === me && c.body?.endsWith(marker),
            );
            if (comment) return comment.id;
          }
          return null;
        },
        create: async (body) =>
          (await client.rest.issues.createComment({ ...args, body })).data.id,
        update: async (comment_id, body) => {
          await client.rest.issues.updateComment({
            owner,
            repo,
            comment_id,
            body,
          });
        },
      };
    },
  };
}
