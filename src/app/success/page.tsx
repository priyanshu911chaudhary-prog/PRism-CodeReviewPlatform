import Link from "next/link";
import { syncSubscriptionStatus } from "@/modules/payment/action";

export const instant = false;

export default async function SuccessPage() {
  const result = await syncSubscriptionStatus();
  return (
    <main>
      <h1>Subscription status</h1>
      <p>{result.success ? result.status : result.error || result.message}</p>
      <Link href="/dashboard/subscription">View subscription</Link>
    </main>
  );
}
