import {
  Prisma,
  type PrismaClient,
  type IndexSnapshot,
} from "@/generated/prisma/client";
import { chunks, vectorRecord } from "./index-chunks";
import { eligible, readSafe, type FileEntry } from "./index-source";
export type Vector = ReturnType<typeof vectorRecord> & { values: number[] };
export interface Sink {
  embed(text: string): Promise<number[]>;
  upsert(namespace: string, records: Vector[]): Promise<void>;
}
export const namespace = (s: IndexSnapshot) => s.repositoryId + ":" + s.id;
export const batchSize = 16;
export async function writeFileBatches(
  db: PrismaClient,
  s: IndexSnapshot,
  e: FileEntry,
  blob: (sha: string) => Promise<Buffer>,
  cap: number,
  sink: Sink,
) {
  if (!eligible(e, cap)) return;
  const key = { snapshotId: s.id, path: e.path },
    where = { snapshotId_path: key };
  let file = await db.indexFile.upsert({
    where,
    create: { ...key, blobSha: e.sha },
    update: {},
  });
  if (file.done) return;
  async function flush() {
    if (!file.pending) return;
    const records = file.pending as unknown as Vector[];
    await sink.upsert(namespace(s), records);
    await saveSnippets(db, s.id, records);
    file = await db.indexFile.update({
      where,
      data: { count: file.count + records.length, pending: Prisma.DbNull },
    });
    await db.indexSnapshot.update({
      where: { id: s.id },
      data: { updatedAt: new Date() },
    });
  }
  await flush();
  const text = await readSafe(e, blob, cap);
  let batch: Vector[] = [];
  async function save() {
    await flush();
    batch = [];
  }
  if (text) {
    let i = 0;
    for (const chunk of chunks(e.path, text)) {
      const n = i++;
      if (n < file.count) continue;
      const values = await sink.embed(chunk);
      batch.push({
        ...vectorRecord(s.repositoryId, s.sha, e.path, n, chunk),
        values,
      });
      file = await db.indexFile.update({ where, data: { pending: batch } });
      if (batch.length === batchSize) await save();
    }
  }
  if (batch.length) await save();
  await db.indexFile.update({ where, data: { done: true } });
}

export async function saveSnippets(
  db: PrismaClient,
  snapshotId: string,
  records: Vector[],
) {
  await db.indexSnippet.createMany({
    data: records.map((r) => ({
      snapshotId,
      vectorId: r.id,
      path: r.metadata.path,
      snippet: r.metadata.snippet,
    })),
    skipDuplicates: true,
  });
}
