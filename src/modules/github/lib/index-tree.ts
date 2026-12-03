import { retryRateLimit } from "@/modules/ai/lib/index-retry";
import { githubClient } from "./worker-github";
import { type FileEntry } from "@/modules/ai/lib/index-source";

type TreeItem = Partial<FileEntry>;
export async function* walkTree(
  root: string,
  tree: (
    sha: string,
    recursive: boolean,
  ) => Promise<{ truncated: boolean; tree: TreeItem[] }>,
): AsyncGenerator<FileEntry> {
  const all = await tree(root, true);
  if (!all.truncated) {
    for (const item of all.tree)
      if (item.path && item.sha && item.type !== "tree")
        yield { ...item, path: item.path, sha: item.sha };
    return;
  }
  async function* walk(sha: string, prefix: string): AsyncGenerator<FileEntry> {
    const page = await tree(sha, false);
    if (page.truncated) throw Error("Incomplete Git tree");
    for (const item of page.tree) {
      if (!item.path || !item.sha) throw Error("Incomplete Git tree entry");
      const path = prefix + item.path;
      if (item.type === "tree") yield* walk(item.sha, path + "/");
      else yield { ...item, path, sha: item.sha };
    }
  }
  yield* walk(root, "");
}
export async function sourceAtHead(
  token: string,
  r: { owner: string; name: string; githubId: bigint },
) {
  const client = await githubClient(token);
  client.hook.wrap("request", (request, options) =>
    retryRateLimit(async () => request(options)),
  );
  const args = { owner: r.owner, repo: r.name };
  const { data: repo } = await client.rest.repos.get(args);
  if (BigInt(repo.id) !== r.githubId)
    throw Error("GitHub repository identity changed");
  const { data: head } = await client.rest.git.getRef({
    ...args,
    ref: "heads/" + repo.default_branch,
  });
  const { data: commit } = await client.rest.git.getCommit({
    ...args,
    commit_sha: head.object.sha,
  });
  return {
    sha: commit.sha,
    entries: () =>
      walkTree(
        commit.tree.sha,
        async (sha, recursive) =>
          (
            await client.rest.git.getTree({
              ...args,
              tree_sha: sha,
              ...(recursive ? { recursive: "1" } : {}),
            })
          ).data,
      ),
    blob: async (sha: string) =>
      Buffer.from(
        (await client.rest.git.getBlob({ ...args, file_sha: sha })).data
          .content,
        "base64",
      ),
  };
}
