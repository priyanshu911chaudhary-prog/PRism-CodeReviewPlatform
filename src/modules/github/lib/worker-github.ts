import type { Octokit } from "octokit";

export async function githubClient(token: string) {
  const { Octokit } = await import("octokit");
  return new Octokit({ auth: token });
}

type GitHubRepository = Awaited<
  ReturnType<Octokit["rest"]["repos"]["get"]>
>["data"];

export async function resolveRepository(client: Octokit, githubId: bigint) {
  const { data }: { data: GitHubRepository } = await client.request(
    "GET /repositories/{repository_id}",
    { repository_id: githubId.toString() },
  );
  if (BigInt(data.id) !== githubId)
    throw Error("GitHub repository identity changed");
  return data;
}

export async function repositoryPull(
  client: Octokit,
  githubId: bigint,
  prNumber: number,
) {
  const repository = await resolveRepository(client, githubId);
  const args = {
    owner: repository.owner.login,
    repo: repository.name,
    pull_number: prNumber,
  };
  const { data: pull } = await client.rest.pulls.get(args);
  if (BigInt(pull.base.repo.id) !== githubId)
    throw Error("Pull request repository identity changed");
  return { args, pull };
}

export async function getDiff(
  token: string,
  githubId: bigint,
  prNumber: number,
) {
  const client = await githubClient(token);
  const { args, pull } = await repositoryPull(client, githubId, prNumber);
  const { data: diff } = await client.rest.pulls.get({
    ...args,
    mediaType: {
      format: "diff",
    },
  });
  const current = await repositoryPull(client, githubId, prNumber);
  if (
    current.pull.head.sha !== pull.head.sha ||
    current.pull.base.sha !== pull.base.sha ||
    current.args.owner !== args.owner ||
    current.args.repo !== args.repo
  )
    throw Error("Pull request changed while fetching its diff");
  return {
    diff: diff as unknown as string,
    headSha: pull.head.sha,
    title: pull.title,
    description: pull.body || "",
    url: pull.html_url,
    changedFileCount:
      Number.isSafeInteger(pull.changed_files) && pull.changed_files >= 0
        ? pull.changed_files
        : null,
  };
}
