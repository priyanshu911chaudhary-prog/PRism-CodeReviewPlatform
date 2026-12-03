import { writeFileBatches } from "@/modules/ai/lib/index-batches";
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
  return {
    fetch: async (r, pr, tx) =>
      getDiff(await token(r.userId, tx), r.owner, r.name, pr),
    index: async (r, tx) => {
      const source = await sourceAtHead(await token(r.userId, tx), r);
      const snapshot =
        (await db.indexSnapshot.findFirst({
          where: { repositoryId: r.id, status: "BUILDING" },
        })) ??
        (await db.indexSnapshot.create({
          data: { repositoryId: r.id, sha: source.sha },
        }));
      if (snapshot.sha !== source.sha) throw Error("Pinned revision changed");
      for await (const entry of source.entries())
        await writeFileBatches(
          db,
          snapshot,
          entry,
          source.blob,
          env.INDEX_MAX_FILE_BYTES,
          {
            embed: generateEmbedding,
            upsert: (ns, records) =>
              pineconeIndex.namespace(ns).upsert({ records }),
          },
        );
      await tx.indexSnapshot.update({
        where: { id: snapshot.id },
        data: { status: "READY" },
      });
    },
    retrieve: async (r, title, description) => {
      const snap = await db.indexSnapshot.findFirst({
        where: { repositoryId: r.id, status: "READY" },
      });
      if (!snap) return [];
      return retrieveContext(
        "PR Title: " + title + "\nPR Description: " + description,
        r.id,
        r.id + ":" + snap.id,
        3,
      );
    },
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
