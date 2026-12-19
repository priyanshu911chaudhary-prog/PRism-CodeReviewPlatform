"use server";

import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";

export const requireAuth = async () => {
  let session;
  const requestHeaders = await headers();
  try {
    session = await auth.api.getSession({
      headers: requestHeaders,
    });
  } catch (err) {
    unstable_rethrow(err);
    console.error("[requireAuth] Failed to get session:", err);
    session = null;
  }

  if (!session) {
    redirect("/login");
  }

  return session;
};

export const requireUnAuth = async (afterSignIn: "/" | "/success" = "/") => {
  let session;
  const requestHeaders = await headers();
  try {
    session = await auth.api.getSession({
      headers: requestHeaders,
    });
  } catch (err) {
    unstable_rethrow(err);
    console.error("[requireUnAuth] Failed to get session:", err);
    session = null;
  }

  if (session) {
    redirect(afterSignIn === "/success" ? "/success" : "/");
  }

  return session;
};
