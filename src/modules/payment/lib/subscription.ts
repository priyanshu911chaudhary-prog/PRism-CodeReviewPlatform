import "server-only";

import prisma from "@/lib/db";

export type SubscriptionTier = "FREE" | "PRO";
export type SubscriptionStatus = "ACTIVE" | "CANCELED" | "EXPIRED";

export interface UserLimits {
  tier: SubscriptionTier;
  repositories: {
    current: number;
    limit: number | null; // null means unlimited
    canAdd: boolean;
  };
  reviews: {
    [repositoryId: string]: {
      current: number;
      limit: number | null;
      canAdd: boolean;
    };
  };
}

import { TIER_LIMITS } from "./limits";
export async function getUserTier(userId: string): Promise<SubscriptionTier> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { subscriptionTier: true, paidThrough: true },
  });

  return user?.subscriptionTier === "PRO" &&
    (!user.paidThrough || user.paidThrough > new Date())
    ? "PRO"
    : "FREE";
}

async function getUserUsage(userId: string) {
  return prisma.userUsage.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });
}

export async function canConnectRepository(userId: string): Promise<boolean> {
  const tier = await getUserTier(userId);

  if (tier === "PRO") {
    return true; // Unlimited for pro users
  }

  const usage = await getUserUsage(userId);
  const limit = TIER_LIMITS.FREE.repositories;

  return usage.repositoriesCount < limit;
}

/**
 * Increment repository count for user
 */
export async function incrementRepositoryCount(userId: string): Promise<void> {
  await prisma.userUsage.upsert({
    where: { userId },
    create: {
      userId,
      repositoriesCount: 1,
    },
    update: {
      repositoriesCount: {
        increment: 1,
      },
    },
  });
}

export async function getRemainingLimits(userId: string): Promise<UserLimits> {
  const tier = await getUserTier(userId);
  const usage = await getUserUsage(userId);

  const limits: UserLimits = {
    tier,
    repositories: {
      current: usage.repositoriesCount,
      limit: tier === "PRO" ? null : TIER_LIMITS.FREE.repositories,
      canAdd:
        tier === "PRO" ||
        usage.repositoriesCount < TIER_LIMITS.FREE.repositories,
    },
    reviews: {},
  };

  // Get all user's repositories
  const repositories = await prisma.repository.findMany({
    where: { userId },
    select: { id: true, reviewUsage: { select: { count: true } } },
  });

  // Calculate limits for each repository
  for (const repo of repositories) {
    const currentCount = repo.reviewUsage?.count ?? 0;
    limits.reviews[repo.id] = {
      current: currentCount,
      limit: tier === "PRO" ? null : TIER_LIMITS.FREE.reviewsPerRepo,
      canAdd: tier === "PRO" || currentCount < TIER_LIMITS.FREE.reviewsPerRepo,
    };
  }

  return limits;
}
