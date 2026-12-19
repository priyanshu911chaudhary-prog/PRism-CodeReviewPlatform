import Link from "next/link";
import { syncSubscriptionStatus } from "@/modules/payment/action";

export const instant = false;

export default async function SuccessPage() {
  const result = await syncSubscriptionStatus();
  if (result.requiresSignIn)
    return (
      <main id="main-content">
        <h1>Check your subscription</h1>
        <p>Sign in to continue to your checkout status.</p>
        <Link href="/login?checkout=1">Sign in</Link>
      </main>
    );

  return (
    <main id="main-content">
      <h1>Subscription status</h1>
      <p>
        {result.success
          ? result.tier === "PRO"
            ? result.status === "CANCELED"
              ? "Your Pro access continues until the end of this billing period."
              : "Your Pro subscription is ready."
            : "Pro access is pending. Check your subscription again shortly."
          : result.error || result.message}
      </p>
      <Link href="/dashboard/subscription">View subscription</Link>
    </main>
  );
}
