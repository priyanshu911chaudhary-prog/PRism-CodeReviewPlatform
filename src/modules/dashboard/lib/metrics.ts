import type { PrismaClient } from "@/generated/prisma/client";
import type { Octokit } from "octokit";
export interface Calendar {
  totalContributions: number;
  weeks: { contributionDays: { date: string; contributionCount: number }[] }[];
}

export async function pullRequests(
  client: Octokit,
  login: string,
  start: Date,
  end: Date,
) {
  const base = "author:" + login + " type:pr";
  async function search(q: string, page: number, size: number) {
    const { data } = await client.rest.search.issuesAndPullRequests({
      q,
      page,
      per_page: size,
      sort: "created",
      order: "asc",
    });
    if (data.incomplete_results) throw Error("GitHub search incomplete");
    return data;
  }
  const day = (d: Date) => d.toISOString().slice(0, 10);
  async function range(from: Date, to: Date): Promise<string[]> {
    const q = base + " created:" + day(from) + ".." + day(to);
    const first = await search(q, 1, 100);
    if (first.total_count > 1000) {
      const days = Math.round((to.getTime() - from.getTime()) / 86400000);
      if (!days) return Array<string>(first.total_count).fill(day(from));
      const middle = new Date(
        from.getTime() + Math.floor((days - 1) / 2) * 86400000,
      );
      return [
        ...(await range(from, middle)),
        ...(await range(new Date(middle.getTime() + 86400000), to)),
      ];
    }
    const dates = first.items.map((pr) => pr.created_at);
    for (let page = 2; page <= Math.ceil(first.total_count / 100); page++)
      dates.push(
        ...(await search(q, page, 100)).items.map((pr) => pr.created_at),
      );
    return dates;
  }
  return {
    total: (await search(base, 1, 1)).total_count,
    dates: await range(start, new Date(day(end))),
  };
}
export async function dashboardMetrics(
  db: PrismaClient,
  userId: string,
  now: Date,
  calendar: () => Promise<Calendar>,
  prs: (start: Date, end: Date) => Promise<{ total: number; dates: string[] }>,
) {
  const buckets = new Map<
    string,
    { name: string; contributions: number; prs: number; reviews: number }
  >();
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1),
  );
  for (let offset = 0; offset < 6; offset++) {
    const month = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + offset, 1),
    );
    buckets.set(month.toISOString().slice(0, 7), {
      name: month.toLocaleString("en", { month: "short", timeZone: "UTC" }),
      contributions: 0,
      prs: 0,
      reviews: 0,
    });
  }
  const where = {
    repository: { userId },
    status: { in: ["POSTED" as const, "DONE" as const] },
  };
  const [activity, pulls, totalRepos, totalReviews, reviews] =
    await Promise.all([
      calendar(),
      prs(start, now),
      db.repository.count({ where: { userId } }),
      db.review.count({ where }),
      db.review.findMany({
        where: { ...where, createdAt: { gte: start, lte: now } },
        select: { createdAt: true },
      }),
    ]);
  const contributions = activity.weeks
    .flatMap((w) => w.contributionDays)
    .map((d) => ({
      date: d.date,
      count: d.contributionCount,
      level: Math.min(4, Math.floor(d.contributionCount / 3)),
    }));
  for (const d of contributions) {
    const month = buckets.get(d.date.slice(0, 7));
    if (month) month.contributions += d.count;
  }
  for (const d of pulls.dates) {
    const month = buckets.get(d.slice(0, 7));
    if (month) month.prs++;
  }
  for (const r of reviews) {
    const month = buckets.get(r.createdAt.toISOString().slice(0, 7));
    if (month) month.reviews++;
  }
  return {
    contributions,
    totalContributions: activity.totalContributions,
    totalPRs: pulls.total,
    totalReviews,
    totalRepos,
    months: [...buckets.values()],
  };
}
