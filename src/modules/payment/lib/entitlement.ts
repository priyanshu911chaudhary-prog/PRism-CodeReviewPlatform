import type { Subscription } from "@polar-sh/sdk/models/components/subscription";

type BillingPeriod = Pick<
  Subscription,
  "id" | "productId" | "status" | "cancelAtPeriodEnd" | "currentPeriodEnd"
> &
  Partial<Pick<Subscription, "endedAt" | "endsAt">>;
export const freeEntitlement = {
  subscriptionTier: "FREE",
  subscriptionStatus: "EXPIRED",
  polarSubscriptionId: null,
  paidThrough: null,
} as const;

export function entitlement(sub: BillingPeriod, productId: string, now: Date) {
  const end =
    sub.endsAt && sub.endsAt < sub.currentPeriodEnd
      ? sub.endsAt
      : sub.currentPeriodEnd;
  if (
    sub.productId !== productId ||
    end <= now ||
    (sub.endedAt && sub.endedAt <= now) ||
    !(
      sub.status === "active" ||
      sub.status === "trialing" ||
      (sub.status === "canceled" && sub.cancelAtPeriodEnd)
    )
  )
    return freeEntitlement;
  return {
    subscriptionTier: "PRO",
    subscriptionStatus: sub.cancelAtPeriodEnd ? "CANCELED" : "ACTIVE",
    polarSubscriptionId: sub.id,
    paidThrough: end,
  } as const;
}
export async function reconcilePages(
  pages: AsyncIterable<{ result: { items: BillingPeriod[] } }>,
  productId: string,
  now: Date,
) {
  let best: ReturnType<typeof entitlement> = freeEntitlement;
  for await (const page of pages) {
    for (const sub of page.result.items) {
      const candidate = entitlement(sub, productId, now);
      if (
        candidate.paidThrough &&
        (!best.paidThrough || candidate.paidThrough > best.paidThrough)
      )
        best = candidate;
    }
  }
  return best;
}
