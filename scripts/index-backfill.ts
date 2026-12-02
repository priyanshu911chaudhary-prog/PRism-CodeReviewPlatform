import type { PrismaClient, Repository } from "../src/generated/prisma/client";

type Target = Pick<
  Repository,
  | "id"
  | "userId"
  | "githubId"
  | "owner"
  | "name"
  | "fullName"
  | "indexedAt"
  | "indexError"
>;
export async function backfillIndex(
  db: PrismaClient,
  apply: boolean,
  estimate: (r: Target) => Promise<string>,
  report: (line: string) => void,
) {
  let unavailable = 0;
  const connections = await db.repository.findMany({
    orderBy: { id: "asc" },
    select: {
      id: true,
      userId: true,
      githubId: true,
      owner: true,
      name: true,
      fullName: true,
      indexedAt: true,
      indexError: true,
    },
  });
  for (const r of connections) {
    const label = r.id + " " + r.fullName + " user=" + r.userId;
    const key = { job: "index-repo", targetId: r.id };
    let count;
    try {
      count = await estimate(r);
    } catch {
      report(label + " – estimate unavailable; skipped");
      unavailable++;
      continue;
    }
    const estimateLabel = label + " – estimated files: " + count;
    if (r.indexedAt || r.indexError) {
      report(
        estimateLabel +
          "; " +
          (r.indexError ? "failed; inspect DLQ" : "already indexed"),
      );
      continue;
    }
    if (await db.queueOutbox.findUnique({ where: { job_targetId: key } })) {
      report(estimateLabel + "; already scheduled");
      continue;
    }
    if (!apply) {
      report(estimateLabel + "; would enqueue");
      continue;
    }
    const added = await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM repository WHERE id=${r.id} AND "indexedAt" IS NULL AND "indexError" IS NULL FOR UPDATE`;
      return (
        rows.length &&
        (await tx.queueOutbox.createMany({ data: key, skipDuplicates: true }))
          .count
      );
    });
    report(
      label +
        " – estimated files: " +
        count +
        "; " +
        (added ? "enqueued" : "already handled"),
    );
  }
  return unavailable;
}
