import { validateEvent } from "@polar-sh/sdk/webhooks";
import { env } from "@/env";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  let event: ReturnType<typeof validateEvent>;
  try {
    event = validateEvent(
      await req.text(),
      Object.fromEntries(req.headers),
      env.POLAR_WEBHOOK_SECRET,
    );
  } catch {
    return Response.json({ error: "Invalid Polar delivery" }, { status: 400 });
  }
  if (event.type === "customer.created") {
    const { email, id } = event.data;
    if (!id || !email) return new Response(null, { status: 400 });
    const user = await prisma.user.updateMany({
      where: { email },
      data: { polarCustomerId: id },
    });
    return new Response(null, { status: user.count ? 200 : 409 });
  }
  if (
    event.type !== "subscription.active" &&
    event.type !== "subscription.canceled" &&
    event.type !== "subscription.revoked"
  )
    return new Response(null, { status: 200 });
  const sub = event.data;
  if (!sub.customerId || sub.customerId !== sub.customer.id)
    return new Response(null, { status: 400 });
  const user = await prisma.user.findUnique({
    where: { polarCustomerId: sub.customerId },
  });
  if (!user) return new Response(null, { status: 409 });
  await prisma.user.update({
    where: { id: user.id },
    data: {
      polarSubscriptionId: sub.id,
      subscriptionTier:
        event.type === "subscription.revoked"
          ? "FREE"
          : event.type === "subscription.active"
            ? "PRO"
            : user.subscriptionTier,
      subscriptionStatus:
        event.type === "subscription.revoked"
          ? "EXPIRED"
          : event.type === "subscription.active"
            ? "ACTIVE"
            : "CANCELED",
    },
  });
  return new Response(null, { status: 200 });
}
