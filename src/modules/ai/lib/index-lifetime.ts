import type {
  PrismaClient,
  Prisma,
  IndexSnapshot,
} from "@/generated/prisma/client";
import { vectorId } from "./index-chunks";
import {
  type Sink,
  type Vector,
  writeFileBatches,
  saveSnippets,
  namespace,
  batchSize,
} from "./index-batches";
import { eligible, type FileEntry } from "./index-source";
import { rearmIndex } from "@/modules/github/lib/push";
export interface VectorStore extends Sink {
  count(ns: string): Promise<number>;
  fetch(ns: string, ids: string[]): Promise<Vector[]>;
  remove(ns: string, ids: string[]): Promise<void>;
  drop(ns: string): Promise<void>;
}
interface Source {
  sha: string;
  entries(): AsyncIterable<FileEntry>;
  blob(sha: string): Promise<Buffer>;
}
function ids(s: IndexSnapshot, path: string, start: number, end: number) {
  return Array.from({ length: end - start }, (_, n) =>
    vectorId(s.repositoryId, path, start + n),
  );
}
const retire = { status: "SUPERSEDED", restartCount: 0, error: null } as const;
export async function readyContext(
  db: PrismaClient,
  repositoryId: string,
  lookup: (snapshot: IndexSnapshot) => Promise<string[]>,
) {
  const where = { repositoryId, status: "READY" as const };
  const ready = await db.indexSnapshot.findFirst({ where });
  if (!ready) return null;
  const active = () =>
    db.indexSnapshot.count({ where: { ...where, id: ready.id } });
  try {
    const context = await lookup(ready);
    return (await active()) ? context : null;
  } catch (error) {
    if (!(await active())) return null;
    throw error;
  }
}
// Caller holds the connection row lock. Batch checkpoints commit independently of promotion.
export async function buildSnapshot(
  db: PrismaClient,
  tx: Prisma.TransactionClient,
  repositoryId: string,
  source: Source,
  cap: number,
  store: VectorStore,
) {
  const ready = await tx.indexSnapshot.findFirst({
    where: { repositoryId, status: "READY" },
  });
  let build = await db.indexSnapshot.findFirst({
    where: { repositoryId, status: "BUILDING" },
  });
  if (build && build.sha !== source.sha) {
    await db.indexSnapshot.update({
      where: { id: build.id },
      data: { ...retire, updatedAt: new Date() },
    });
    build = null;
  }
  if (ready?.sha === source.sha) return true;
  build ??= await db.indexSnapshot.create({
    data: { repositoryId, sha: source.sha },
  });
  const started = Date.now();
  for await (const e of source.entries()) {
    if (!eligible(e, cap)) continue;
    const key = { snapshotId: build.id, path: e.path },
      where = { snapshotId_path: key };
    const checkpoint = await db.indexFile.findUnique({ where });
    if (checkpoint?.done) continue;
    const previous =
      ready &&
      (await db.indexFile.findUnique({
        where: { snapshotId_path: { snapshotId: ready.id, path: e.path } },
      }));
    if (ready && previous?.done && previous.blobSha === e.sha) {
      await db.indexFile.upsert({
        where,
        create: { ...key, blobSha: e.sha },
        update: {},
      });
      for (let n = checkpoint?.count ?? 0; n < previous.count; n += batchSize) {
        const keys = ids(
          ready,
          e.path,
          n,
          Math.min(n + batchSize, previous.count),
        );
        const records = await store.fetch(namespace(ready), keys);
        if (records.length !== keys.length)
          throw Error("Source vectors unavailable");
        await store.upsert(
          namespace(build),
          records.map((v) => ({
            ...v,
            metadata: { ...v.metadata, commitSha: build.sha },
          })),
        );
        await saveSnippets(db, build.id, records);
        await db.indexFile.update({
          where,
          data: { count: n + records.length },
        });
      }
      await db.indexFile.update({ where, data: { done: true } });
    } else await writeFileBatches(db, build, e, source.blob, cap, store);
    if (Date.now() - started > 60000) {
      await db.indexSnapshot.update({
        where: { id: build.id },
        data: { updatedAt: new Date() },
      });
      await rearmIndex(tx, repositoryId);
      return false;
    }
  }
  const total = await db.indexFile.aggregate({
    where: { snapshotId: build.id },
    _sum: { count: true },
  });
  const expected = total._sum.count ?? 0;
  if (expected && (await store.count(namespace(build))) !== expected)
    throw Error("Snapshot vectors are not yet visible");
  if (ready)
    await tx.indexSnapshot.update({
      where: { id: ready.id },
      data: { ...retire, updatedAt: new Date() },
    });
  await tx.indexSnapshot.update({
    where: { id: build.id },
    data: { status: "READY" },
  });
  return true;
}
export async function deleteSnapshot(
  tx: Prisma.TransactionClient,
  id: string,
  store: Pick<VectorStore, "remove" | "drop">,
) {
  const [s] = await tx.$queryRaw<
    IndexSnapshot[]
  >`SELECT * FROM index_snapshot WHERE id=${id} AND status='SUPERSEDED' AND error IS NULL FOR UPDATE`;
  if (!s) return;
  const ns = namespace(s);
  const started = Date.now();
  for (;;) {
    const files = await tx.indexFile.findMany({
      where: { snapshotId: id },
      take: 32,
      orderBy: { path: "asc" },
    });
    if (!files.length) break;
    for (const f of files) {
      for (let n = 0; n < f.count; n += 100)
        await store.remove(ns, ids(s, f.path, n, Math.min(n + 100, f.count)));
      await tx.indexFile.delete({
        where: { snapshotId_path: { snapshotId: id, path: f.path } },
      });
    }
    if (Date.now() - started > 60000) {
      await tx.indexSnapshot.update({
        where: { id },
        data: { updatedAt: new Date() },
      });
      await rearmIndex(tx, "cleanup:" + id);
      return;
    }
  }
  await store.drop(ns);
  await tx.indexSnapshot.delete({ where: { id } });
}
