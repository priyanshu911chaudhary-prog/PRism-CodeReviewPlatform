import { inngest } from "@/inngest/client";
import { reviewPullRequest } from "@/modules/ai/lib/dispatch";

export const dispatchGithubReview = inngest.createFunction(
  {
    retries: 4,
    id: "dispatch-github-review",
    triggers: { event: "github.pull-request.received" },
  },
  async ({ event, attempt, maxAttempts }) =>
    reviewPullRequest(
      event.data.owner,
      event.data.repo,
      event.data.prNumber,
      event.data.headSha,
      attempt + 1 >= (maxAttempts ?? 5),
    ),
);
