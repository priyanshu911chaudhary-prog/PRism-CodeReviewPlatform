import "server-only";
import { refreshAccessTokenRequest } from "better-auth/oauth2";
import { z } from "zod";
import { env } from "@/env";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";

const accountFields = {
  id: true,
  accessToken: true,
  accessTokenExpiresAt: true,
  refreshToken: true,
  refreshTokenExpiresAt: true,
} satisfies Prisma.AccountSelect;

const tokenEndpoint = "https://github.com/login/oauth/access_token";
const refreshed = z.object({
  access_token: z.string().min(1),
  expires_in: z.int().positive().optional(),
  refresh_token: z.string().min(1).optional(),
  refresh_token_expires_in: z.int().positive().optional(),
});

async function exchangeRefreshToken(refreshToken: string) {
  try {
    const { body, headers } = await refreshAccessTokenRequest({
      refreshToken,
      options: {
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
      },
      tokenEndpoint,
    });
    const response = await fetch(tokenEndpoint, {
      method: "POST",
      body,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error();
    return refreshed.parse(await response.json());
  } catch {
    throw Error("Unable to refresh GitHub authorization.");
  }
}

export async function githubCredential(
  db: PrismaClient,
  userId: string,
  reader: Prisma.TransactionClient = db,
) {
  const where = { userId, providerId: "github" };
  const account = await reader.account.findFirst({
    where,
    select: accountFields,
  });
  if (!account) throw Error("Missing GitHub credential");
  if (
    account.accessToken &&
    (!account.accessTokenExpiresAt ||
      +account.accessTokenExpiresAt > Date.now())
  )
    return account.accessToken;

  // Commit token rotation independently of any review or index transaction.
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM account WHERE id = ${account.id} FOR UPDATE`;
      const current = await tx.account.findFirst({
        where: { ...where, id: account.id },
        select: accountFields,
      });
      if (!current) throw Error("Missing GitHub credential");
      const now = Date.now();
      if (
        current.accessToken &&
        (!current.accessTokenExpiresAt || +current.accessTokenExpiresAt > now)
      )
        return current.accessToken;
      if (
        !current.refreshToken ||
        (current.refreshTokenExpiresAt && +current.refreshTokenExpiresAt <= now)
      )
        throw Error("GitHub authorization expired. Sign in with GitHub again.");

      const tokens = await exchangeRefreshToken(current.refreshToken);
      const receivedAt = Date.now();
      await tx.account.update({
        where: { id: current.id },
        data: {
          accessToken: tokens.access_token,
          accessTokenExpiresAt: tokens.expires_in
            ? new Date(receivedAt + tokens.expires_in * 1000)
            : null,
          refreshToken: tokens.refresh_token,
          refreshTokenExpiresAt: tokens.refresh_token_expires_in
            ? new Date(receivedAt + tokens.refresh_token_expires_in * 1000)
            : undefined,
        },
      });
      return tokens.access_token;
    },
    { maxWait: 15000, timeout: 25000 },
  );
}
