import "server-only";
import pLimit from "p-limit";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  disconnect,
  type RemoveHook,
} from "@/modules/repository/lib/connections";

export async function disconnectBatch(
  db: PrismaClient,
  userId: string,
  remove: RemoveHook,
) {
  const initial = await db.repository.findMany({
    where: { userId },
    select: { id: true },
  });
  const limit = pLimit(4);
  const outcomes = await Promise.allSettled(
    initial.map(({ id }) => limit(() => disconnect(db, userId, id, remove))),
  );
  return { failed: outcomes.filter((r) => r.status === "rejected").length };
}
