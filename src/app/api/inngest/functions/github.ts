import { inngest } from "@/inngest/client";
import { reviewPullRequest } from "@/modules/ai/lib/dispatch";

export const dispatchGithubReview = inngest.createFunction(
  {
    id: "dispatch-github-review",
    triggers: { event: "github.pull-request.received" },
  },
  async ({ event }) =>
    reviewPullRequest(event.data.owner, event.data.repo, event.data.prNumber),
);
