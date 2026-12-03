export async function githubClient(token: string) {
  const { Octokit } = await import("octokit");
  return new Octokit({ auth: token });
}
export async function getDiff(
  token: string,
  owner: string,
  repo: string,
  prNumber: number,
) {
  const octokit = await githubClient(token);
  const { data: pr } = await octokit.rest.pulls.get({
    owner,
    repo,
    pull_number: prNumber,
  });
  const { data: diff } = await octokit.rest.pulls.get({
    owner,
    repo,
    pull_number: prNumber,
    mediaType: {
      format: "diff",
    },
  });
  return {
    diff: diff as unknown as string,
    headSha: pr.head.sha,
    title: pr.title,
    description: pr.body || "",
  };
}
