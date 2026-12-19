import { env } from "@/env";
import { prisma } from "@/lib/db";
import { validatePolarWebhook } from "@/modules/payment/lib/webhook-event";
import {
  entitlement,
  freeEntitlement,
} from "@/modules/payment/lib/entitlement";

class UnmatchedCustomer extends Error {}

export async function POST(req: Request) {
  let event: ReturnType<typeof validatePolarWebhook>;
  try {
    event = validatePolarWebhook(
      await req.text(),
      Object.fromEntries(req.headers),
      env.POLAR_WEBHOOK_SECRET,
    );
  } catch {
    return new Response(null, { status: 400 });
  }
  const id = req.headers.get("webhook-id");
  if (!id) return new Response(null, { status: 400 });
  if (!event) return new Response(null, { status: 200 });
  const subscription =
    event.type === "subscription.active" ||
    event.type === "subscription.canceled" ||
    event.type === "subscription.revoked" ||
    event.type === "subscription.updated"
      ? event.data
      : null;
  if (
    subscription &&
    (!subscription.customerId ||
      subscription.customer.id !== subscription.customerId ||
      subscription.product.id !== subscription.productId)
  )
    return new Response(null, { status: 400 });
  if (
    event.type === "customer.created" &&
    (!event.data.id || !event.data.externalId)
  )
    return new Response(null, { status: 400 });
  try {
    await prisma.$transaction(
      async (tx) => {
        const precedence =
          event.type === "subscription.revoked"
            ? 2
            : Number(event.type === "subscription.canceled");
        const receipt = await tx.polarWebhookEvent.createMany({
          data: {
            id,
            subscriptionId:
              event.type === "subscription.updated" ? null : subscription?.id,
            eventTime: event.timestamp,
            precedence,
          },
          skipDuplicates: true,
        });
        if (!receipt.count) return;
        if (event.type === "customer.created") {
          const updated = await tx.user.updateMany({
            where: {
              id: event.data.externalId!,
              OR: [
                { polarCustomerId: null },
                { polarCustomerId: event.data.id },
              ],
            },
            data: { polarCustomerId: event.data.id },
          });
          if (!updated.count) throw new UnmatchedCustomer();
          return;
        }
        if (!subscription || subscription.productId !== env.POLAR_PRODUCT_ID)
          return;
        const user = await tx.user.findUnique({
          where: { polarCustomerId: subscription.customerId },
        });
        if (!user) throw new UnmatchedCustomer();
        const superseded = await tx.polarWebhookEvent.count({
          where: {
            subscriptionId: subscription.id,
            OR: [
              { eventTime: { gt: event.timestamp } },
              { eventTime: event.timestamp, precedence: { gt: precedence } },
            ],
          },
        });
        if (
          superseded ||
          (user.billingUpdatedAt && user.billingUpdatedAt > event.timestamp)
        )
          return;
        if (
          event.type !== "subscription.active" &&
          subscription.id !== user.polarSubscriptionId
        )
          return;
        const state =
          event.type === "subscription.revoked"
            ? freeEntitlement
            : entitlement(subscription, env.POLAR_PRODUCT_ID, new Date());
        if (event.type === "subscription.updated") {
          // Non-entitling updates must not replace cancellation or revocation.
          if (state.subscriptionTier !== "PRO") return;
          await tx.polarWebhookEvent.update({
            where: { id },
            data: { subscriptionId: subscription.id },
          });
        }
        await tx.user.update({
          where: { id: user.id },
          data: { ...state, billingUpdatedAt: event.timestamp },
        });
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    return new Response(null, {
      status: error instanceof UnmatchedCustomer ? 409 : 503,
    });
  }
  return new Response(null, { status: 200 });
}
