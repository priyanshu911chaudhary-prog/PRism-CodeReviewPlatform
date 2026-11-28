import { env } from "@/env";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@/lib/db"; // your prisma client instance
import { polar, checkout, portal, usage } from "@polar-sh/better-auth"
import { polarClient } from "@/modules/payment/config/polar";

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.NEXT_PUBLIC_APP_BASE_URL,
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  socialProviders: {
    github: {
      clientId: env.GITHUB_CLIENT_ID as string,
      clientSecret: env.GITHUB_CLIENT_SECRET as string,
      scope: ["repo"]
    },
  },
  trustedOrigins: [
    "http://localhost:3000",
    env.NEXT_PUBLIC_APP_BASE_URL,
  ],
  emailAndPassword: {
    enabled: env.NEXT_PUBLIC_DEMO_MODE === "true",
  },
  plugins: [
    polar({
      client: polarClient,
      createCustomerOnSignUp: true,
      use: [
        checkout({
          products: [
            {
              productId: env.POLAR_PRODUCT_ID,
              slug: "PRism" // Custom slug for easy reference in Checkout URL, e.g. /checkout/PRism
            }
          ],
          successUrl: env.POLAR_SUCCESS_URL,
          authenticatedUsersOnly: true
        }),
        portal({
          returnUrl: env.NEXT_PUBLIC_APP_BASE_URL || "http://localhost:3000",
        }),
        usage(),
      ],
    })
  ]
});
