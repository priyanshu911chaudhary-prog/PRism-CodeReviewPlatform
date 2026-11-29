import { env } from "@/env";
import { sendVerificationLink } from "./verification-mail";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@/lib/db"; // your prisma client instance
import { polar, checkout, portal, usage } from "@polar-sh/better-auth";
import { polarClient } from "@/modules/payment/config/polar";

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.NEXT_PUBLIC_APP_BASE_URL,
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  user: {
    changeEmail: {
      enabled: true,
      updateEmailWithoutVerification: false,
      sendChangeEmailConfirmation: async ({ user, url }) =>
        sendVerificationLink(user.email, url, "Confirm email change"),
    },
  },
  emailVerification: {
    sendVerificationEmail: async ({ user, url }) =>
      sendVerificationLink(user.email, url, "Verify your email address"),
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await polarClient.customers.create({
            externalId: user.id,
            email: user.email,
            name: user.name,
          });
        },
      },
      update: {
        after: async (user) => {
          await polarClient.customers.updateExternal({
            externalId: user.id,
            customerUpdateExternalID: { email: user.email, name: user.name },
          });
        },
      },
      delete: {
        after: async (user) => {
          await polarClient.customers.deleteExternal({ externalId: user.id });
        },
      },
    },
  },
  socialProviders: {
    github: {
      clientId: env.GITHUB_CLIENT_ID as string,
      clientSecret: env.GITHUB_CLIENT_SECRET as string,
      scope: ["repo"],
    },
  },
  trustedOrigins: ["http://localhost:3000", env.NEXT_PUBLIC_APP_BASE_URL],
  emailAndPassword: {
    enabled: env.NEXT_PUBLIC_DEMO_MODE === "true",
  },
  plugins: [
    polar({
      client: polarClient,
      createCustomerOnSignUp: false,
      use: [
        checkout({
          products: [
            {
              productId: env.POLAR_PRODUCT_ID,
              slug: "PRism", // Custom slug for easy reference in Checkout URL, e.g. /checkout/PRism
            },
          ],
          successUrl: env.POLAR_SUCCESS_URL,
          authenticatedUsersOnly: true,
        }),
        portal({
          returnUrl: env.NEXT_PUBLIC_APP_BASE_URL || "http://localhost:3000",
        }),
        usage(),
      ],
    }),
  ],
});
