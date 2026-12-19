export const instant = false;

import { env } from "@/env";
import { Metadata } from "next";
import { requireUnAuth } from "@/modules/auth/utils/authUtils";
import LoginPage from "@/modules/auth/components/LoginPage";

export const metadata: Metadata = {
  title: "PRism — AI feedback on GitHub pull requests",
  description:
    "PRism reviews the diff and posts feedback on GitHub. You decide what to change. Sign in with GitHub to get started.",
  openGraph: {
    title: "PRism — AI feedback on GitHub pull requests",
    description: "AI reviews delivered on GitHub.",
    type: "website",
  },
};

export default async function LoginRoute({
  searchParams,
}: PageProps<"/login">) {
  const checkout = (await searchParams).checkout === "1";
  await requireUnAuth(checkout ? "/success" : "/");

  return (
    <main id="main-content" className="bg-background min-h-screen">
      <LoginPage
        demo={env.NEXT_PUBLIC_DEMO_MODE === "true"}
        checkout={checkout}
      />
    </main>
  );
}
