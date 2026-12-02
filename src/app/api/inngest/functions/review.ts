import { inngest } from "@/inngest/client";
import { getDiff } from "@/modules/github/lib/github";
import { retrieveContext } from "@/modules/ai/lib/rag";
import { generateText } from "ai";
import { google } from "@/lib/ai";
import prisma from "@/lib/db";
import { Octokit } from "octokit";
import { finishUnposted } from "@/modules/ai/lib/jobs";
import { publishReview } from "@/modules/ai/lib/publish";

async function credential(userId: string) {
  const account = await prisma.account.findFirst({
    where: { userId, providerId: "github" },
    select: { accessToken: true },
  });
  if (!account?.accessToken) throw new Error("Missing GitHub credential");
  return account.accessToken;
}
export const generateReview = inngest.createFunction(
  {
    id: "generate-review",
    concurrency: { limit: 5 },
    triggers: { event: "pr.review.requested" },
    onFailure: async ({ event, error }) => {
      if (
        typeof event.data.event.data.jobId !== "string" ||
        !event.data.event.data.jobId
      )
        return;
      await finishUnposted(
        prisma,
        event.data.event.data.jobId,
        "FAILED",
        error.message,
      );
    },
  },
  async ({ event, step }) => {
    const id = event.data.jobId;
    if (typeof id !== "string" || !id)
      throw new Error("Review event missing job ID");
    const job = await step.run("start-job", async () => {
      const started = await prisma.review.updateMany({
        where: { id, status: { in: ["QUEUED", "RUNNING"] } },
        data: { status: "RUNNING" },
      });
      if (!started.count) return null;
      return prisma.review.findUnique({
        where: { id },
        select: {
          headSha: true,
          prNumber: true,
          repository: { select: { owner: true, name: true, userId: true } },
        },
      });
    });
    if (!job) return;
    const { owner, name: repo, userId } = job.repository;
    const { prNumber } = job;
    const { diff, title, description, headSha } = await step.run(
      "fetch-pr-data",
      async () => getDiff(await credential(userId), owner, repo, prNumber),
    );
    if (headSha !== job.headSha) {
      await finishUnposted(prisma, id, "SUPERSEDED");
      return;
    }
    const context = await step.run("retrieve-context", async () =>
      retrieveContext(
        "PR Title: " + title + "\nPR Description: " + description,
        owner + "/" + repo,
        3,
      ),
    );
    const review = await step.run("generate-review", async () => {
      const { text } = await generateText({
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
      });
      return text;
    });
    return step.run("publish", async () => {
      const client = new Octokit({ auth: await credential(userId) });
      const args = { owner, repo, issue_number: prNumber };
      return publishReview(prisma, id, title, review, {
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
      });
    });
  },
);
