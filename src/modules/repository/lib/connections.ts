import "server-only";
import type { PrismaClient, Prisma } from "@/generated/prisma/client";
import { TIER_LIMITS } from "@/modules/payment/lib/limits";

interface GitHubRepository {
  id: number;
  owner: { login: string };
  name: string;
  html_url: string;
}
interface RemoteConnection {
  repository(owner: string, name: string): Promise<GitHubRepository>;
  hook(owner: string, name: string): Promise<number>;
}
function lockGitHubRepository(tx: Prisma.TransactionClient, id: bigint) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(${id}::bigint)`;
}

export async function connect(
  db: PrismaClient,
  userId: string,
  owner: string,
  name: string,
  expectedId: number,
  remote: RemoteConnection,
) {
  const canonical = await remote.repository(owner, name);
  if (canonical.id !== expectedId)
    throw new Error("Repository identity changed");
  const githubId = BigInt(canonical.id);
  return db.$transaction(
    async (tx) => {
      await lockGitHubRepository(tx, githubId);
      await tx.$queryRaw`SELECT id FROM "user" WHERE id=${userId} FOR UPDATE`;
      const existing = await tx.repository.findUnique({
        where: { userId_githubId: { userId, githubId } },
      });
      const identity = {
        owner: canonical.owner.login,
        name: canonical.name,
        fullName: canonical.owner.login + "/" + canonical.name,
        url: canonical.html_url,
      };
      if (existing?.githubHookId)
        return tx.repository.update({
          where: { id: existing.id },
          data: identity,
        });
      if (!existing) {
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        const paid =
          user.subscriptionTier === "PRO" &&
          (!user.paidThrough || user.paidThrough > new Date());
        const count = await tx.repository.count({ where: { userId } });
        if (!paid && count >= TIER_LIMITS.FREE.repositories)
          throw new Error("Repository limit reached");
        await tx.userUsage.upsert({
          where: { userId },
          create: { userId, repositoriesCount: count + 1 },
          update: { repositoriesCount: count + 1 },
        });
      }
      const githubHookId = BigInt(
        await remote.hook(identity.owner, identity.name),
      );
      const connection = await tx.repository.upsert({
        where: { userId_githubId: { userId, githubId } },
        create: { ...identity, userId, githubId, githubHookId },
        update: { ...identity, githubHookId },
      });
      await tx.queueOutbox.createMany({
        data: { job: "index-repo", targetId: connection.id },
        skipDuplicates: true,
      });
      return connection;
    },
    { timeout: 60000, maxWait: 30000 },
  );
}
export type RemoveHook = (
  owner: string,
  repo: string,
  id: number,
) => Promise<void>;
export async function disconnect(
  db: PrismaClient,
  userId: string,
  id: string,
  remove: RemoveHook,
) {
  const candidate = await db.repository.findFirst({ where: { id, userId } });
  if (!candidate) return;
  await db.$transaction(
    async (tx) => {
      await lockGitHubRepository(tx, candidate.githubId);
      await tx.$queryRaw`SELECT id FROM repository WHERE id=${id} FOR UPDATE`;
      const repo = await tx.repository.findFirst({ where: { id, userId } });
      if (!repo) return;
      if (!repo.githubHookId)
        throw new Error("Repository hook migration required");
      const shared = await tx.repository.count({
        where: {
          githubId: repo.githubId,
          id: { not: id },
          OR: [{ githubHookId: repo.githubHookId }, { githubHookId: null }],
        },
      });
      if (!shared)
        await remove(repo.owner, repo.name, Number(repo.githubHookId));
      await tx.$queryRaw`SELECT id FROM "user" WHERE id=${userId} FOR UPDATE`;
      await tx.repository.delete({ where: { id } });
      const count = await tx.repository.count({ where: { userId } });
      await tx.userUsage.upsert({
        where: { userId },
        create: { userId, repositoriesCount: count },
        update: { repositoriesCount: count },
      });
    },
    { timeout: 60000, maxWait: 30000 },
  );
}
