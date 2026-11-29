import type { User } from "../src/generated/prisma/client";
import { reconcilePages } from "../src/modules/payment/lib/entitlement";

type Local = Pick<
  User,
  | "id"
  | "polarCustomerId"
  | "polarSubscriptionId"
  | "subscriptionTier"
  | "subscriptionStatus"
  | "paidThrough"
>;
type Pages = Parameters<typeof reconcilePages>[0];
export async function reconcileUser(
  user: Local,
  productId: string,
  apply: boolean,
  ops: {
    customer: (
      user: Local,
    ) => Promise<{ id: string; externalId?: string | null } | null>;
    pages: (customerId: string) => Promise<Pages>;
    write: (
      data: Awaited<ReturnType<typeof reconcilePages>> & {
        polarCustomerId: string;
        billingUpdatedAt: Date;
      },
    ) => Promise<boolean>;
  },
) {
  const observedAt = new Date();
  const customer = await ops.customer(user);
  if (!customer) return "skipped: no Polar customer";
  if (
    customer.externalId !== user.id ||
    (user.polarCustomerId && customer.id !== user.polarCustomerId)
  )
    return "skipped: missing or conflicting external ID; verify ownership manually";
  const next = await reconcilePages(
    await ops.pages(customer.id),
    productId,
    observedAt,
  );
  if (
    user.polarCustomerId === customer.id &&
    user.polarSubscriptionId === next.polarSubscriptionId &&
    user.subscriptionTier === next.subscriptionTier &&
    user.subscriptionStatus === next.subscriptionStatus &&
    user.paidThrough?.getTime() === next.paidThrough?.getTime()
  )
    return "unchanged";
  const summary = JSON.stringify({
    customer: customer.id,
    subscription: next.polarSubscriptionId,
    tier: next.subscriptionTier,
    status: next.subscriptionStatus,
    paidThrough: next.paidThrough,
  });
  if (!apply) return "would update to " + summary;
  if (
    !(await ops.write({
      ...next,
      polarCustomerId: customer.id,
      billingUpdatedAt: observedAt,
    }))
  )
    throw new Error("Concurrent update");
  return "updated to " + summary;
}
