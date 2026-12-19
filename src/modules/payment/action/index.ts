"use server";
import { auth } from "@/lib/auth";
import { getRemainingLimits } from "@/modules/payment/lib/subscription";
import { headers } from "next/headers";
import { polarClient } from "@/modules/payment/config/polar";
import { env } from "@/env";
import { entitlement, reconcilePages } from "../lib/entitlement";
import prisma from "@/lib/db";

export interface SubscriptionData {
  user: {
    id: string;
    name: string;
    email: string;
    subscriptionTier: "FREE" | "PRO";
    subscriptionStatus: string | null;
    polarCustomerId: string | null;
    polarSubscriptionId: string | null;
  } | null;
  limits: {
    tier: "FREE" | "PRO";
    repositories: {
      current: number;
      limit: number | null;
      canAdd: boolean;
    };
    reviews: {
      [repositoryId: string]: {
        current: number;
        limit: number | null;
        canAdd: boolean;
      };
    };
  } | null;
}

export async function getSubscriptionData(): Promise<SubscriptionData> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    return { user: null, limits: null };
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
  });

  if (!user) {
    return { user: null, limits: null };
  }

  const limits = await getRemainingLimits(user.id);

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      subscriptionTier: limits.tier,
      subscriptionStatus: user.subscriptionStatus || null,
      polarCustomerId: user.polarCustomerId || null,
      polarSubscriptionId: user.polarSubscriptionId || null,
    },
    limits,
  };
}

export async function syncSubscriptionStatus() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    return {
      success: false,
      requiresSignIn: true as const,
      error: "Sign in to check your subscription.",
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
  });

  if (!user || !user.polarCustomerId) {
    return {
      success: false,
      pending: true as const,
      message:
        "Checkout confirmation is pending. Check your subscription again shortly.",
    };
  }

  try {
    // Fetch subscriptions from Polar
    const observedAt = new Date();
    const result = await polarClient.subscriptions.list({
      customerId: user.polarCustomerId,
    });

    const state = await reconcilePages(
      result,
      env.POLAR_PRODUCT_ID,
      new Date(),
    );
    const write = await prisma.user.updateMany({
      where: { id: user.id, updatedAt: user.updatedAt },
      data: { ...state, billingUpdatedAt: observedAt },
    });
    if (!write.count)
      return {
        success: false,
        error: "Subscription changed during sync. Please retry.",
      };
    return {
      success: true,
      status: state.subscriptionStatus,
      tier: state.subscriptionTier,
    };
  } catch (error) {
    console.error("Failed to sync subscription:", error);
    return { success: false, error: "Failed to sync with Polar" };
  }
}

export async function cancelSubscription() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    return { success: false, error: "Not authenticated" };
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
  });

  if (!user) {
    return { success: false, error: "User not found" };
  }

  if (!user.polarSubscriptionId) {
    return { success: false, error: "No linked subscription to cancel" };
  }

  try {
    const current = await polarClient.subscriptions.get({
      id: user.polarSubscriptionId,
    });
    if (
      current.customerId !== user.polarCustomerId ||
      current.productId !== env.POLAR_PRODUCT_ID
    ) {
      return { success: false, error: "Subscription identity mismatch" };
    }
    const subscription = await polarClient.subscriptions.update({
      id: user.polarSubscriptionId,
      subscriptionUpdate: {
        cancelAtPeriodEnd: true,
      },
    });

    if (
      subscription.customerId !== user.polarCustomerId ||
      subscription.productId !== env.POLAR_PRODUCT_ID
    )
      return { success: false, error: "Subscription identity mismatch" };
    const state = entitlement(subscription, env.POLAR_PRODUCT_ID, new Date());
    await prisma.user.updateMany({
      where: {
        id: user.id,
        polarSubscriptionId: subscription.id,
        updatedAt: user.updatedAt,
      },
      data: {
        ...state,
        billingUpdatedAt: subscription.modifiedAt ?? subscription.createdAt,
      },
    });
    return {
      success: true,
      message: "Subscription will be canceled at end of billing period",
    };
  } catch (error) {
    console.error("[cancelSubscription] Failed to cancel via Polar:", error);
    return {
      success: false,
      error:
        "Failed to cancel subscription. Please try again or use the billing portal.",
    };
  }
}
