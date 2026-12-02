export async function githubClient(token: string) {
  const { Octokit } = await import("octokit");
  return new Octokit({ auth: token });
}
export async function getRepoFileContents(
  token: string,
  owner: string,
  repo: string,
  path: string = "",
): Promise<{ path: string; content: string }[]> {
  const octokit = await githubClient(token);
  const { data: file } = await octokit.rest.repos.getContent({
    owner,
    repo,
    path,
  });
  if (!Array.isArray(file)) {
    if (
      file.type === "file" &&
      "content" in file &&
      typeof file.content === "string"
    ) {
      return [
        {
          path: file.path,
          content: Buffer.from(file.content, "base64").toString("utf-8"),
        },
      ];
    }
    return [];
  }
  let files: { path: string; content: string }[] = [];
  for (const item of file) {
    if (item.type === "file") {
      const { data: fileData } = await octokit.rest.repos.getContent({
        owner,
        repo,
        path: item.path,
      });
      if (
        !Array.isArray(fileData) &&
        fileData.type === "file" &&
        "content" in fileData &&
        typeof fileData.content === "string"
      ) {
        // Filter out non-code files if needed (images, etc.)
        // For now, let’s include everything that looks like text
        if (!item.path.match(/\.(png|jpg|jpeg|gif|svg|ico|pdf|zip|tar|gz)$/i)) {
          files.push({
            path: item.path,
            content: Buffer.from(fileData.content, "base64").toString("utf-8"),
          });
        }
      }
    } else if (item.type === "dir") {
      const subFiles = await getRepoFileContents(token, owner, repo, item.path);
      files = files.concat(subFiles);
    }
  }
  return files;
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
