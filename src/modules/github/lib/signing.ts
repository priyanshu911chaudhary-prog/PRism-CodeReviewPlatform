import type { Octokit } from "octokit";

export async function configureReviewHook(
  client: Octokit,
  owner: string,
  repo: string,
  url: string,
  secret: string,
  createMissing: boolean,
) {
  const matching = await rotateReviewHooks(
    client,
    owner,
    repo,
    url,
    secret,
    true,
  );
  const config = { url, content_type: "json", secret };
  if (!matching.length) {
    if (!createMissing)
      throw new Error("Registered callback URL was not found");
    return (
      await client.rest.repos.createWebhook({
        owner,
        repo,
        config,
        events: ["push", "pull_request", "repository"],
        active: true,
      })
    ).data;
  }
  return matching[0];
}

export async function rotateReviewHooks(
  client: Octokit,
  owner: string,
  repo: string,
  url: string,
  secret: string,
  apply: boolean,
) {
  const hooks = await client.paginate(client.rest.repos.listWebhooks, {
    owner,
    repo,
    per_page: 100,
  });
  const matching = hooks.filter((hook) => hook.config.url === url);
  const config = { url, content_type: "json", secret };
  if (apply) {
    for (const hook of matching)
      await client.rest.repos.updateWebhook({
        owner,
        repo,
        hook_id: hook.id,
        add_events: ["push", "pull_request", "repository"],
        config,
      });
  }
  return matching;
}
