import { beforeEach, expect, test, vi } from "vitest";
import { getDiff } from "../src/modules/github/lib/worker-github";

const github = vi.hoisted(() => ({
  request: vi.fn(),
  rest: { pulls: { get: vi.fn() } },
}));
vi.mock("octokit", () => ({
  Octokit: class {
    constructor() {
      return github;
    }
  },
}));

const repo = { id: 123, owner: { login: "new-owner" }, name: "new-name" };
const pull = {
  base: { sha: "base", repo: { id: repo.id } },
  head: { sha: "head" },
  title: "Test pull request",
  body: null,
  html_url: "https://github.com/new-owner/new-name/pull/2",
};

beforeEach(() => {
  vi.resetAllMocks();
  github.request.mockResolvedValue({ data: repo });
});

test("fetches review evidence and its link using the current repository identity", async () => {
  github.rest.pulls.get
    .mockResolvedValueOnce({ data: pull })
    .mockResolvedValueOnce({ data: "diff" })
    .mockResolvedValueOnce({ data: pull });
  await expect(getDiff("token", BigInt(123), 2)).resolves.toMatchObject({
    headSha: "head",
    diff: "diff",
    url: pull.html_url,
  });
  expect(github.request).toHaveBeenCalledWith(
    "GET /repositories/{repository_id}",
    { repository_id: "123" },
  );
  for (const [args] of github.rest.pulls.get.mock.calls)
    expect(args).toMatchObject({
      owner: "new-owner",
      repo: "new-name",
      pull_number: 2,
    });
});

test("rejects PR metadata from a different repository before reading the diff", async () => {
  github.rest.pulls.get.mockResolvedValue({
    data: { ...pull, base: { repo: { id: 456 } } },
  });
  await expect(getDiff("token", BigInt(123), 2)).rejects.toThrow(
    "Pull request repository identity changed",
  );
  expect(github.rest.pulls.get).toHaveBeenCalledOnce();
});

test("retries if the head changes while reading the diff", async () => {
  github.rest.pulls.get
    .mockResolvedValueOnce({ data: pull })
    .mockResolvedValueOnce({ data: "diff" })
    .mockResolvedValueOnce({ data: { ...pull, head: { sha: "new-head" } } });
  await expect(getDiff("token", BigInt(123), 2)).rejects.toThrow(
    "Pull request changed while fetching its diff",
  );
});
