import "dotenv/config";
import { env } from "../src/env";
import { prisma } from "../src/lib/db";
import { polarClient } from "../src/modules/payment/config/polar";
import { applyChanges } from "./migration-options";
import { reconcileUser } from "./billing-plan";

async function migrate() {
  const apply = applyChanges(process.argv.slice(2));
  const users = await prisma.user.findMany({
    select: {
      id: true,
      updatedAt: true,
      polarCustomerId: true,
      polarSubscriptionId: true,
      subscriptionTier: true,
      subscriptionStatus: true,
      paidThrough: true,
    },
  });
  for (const user of users) {
    try {
      const outcome = await reconcileUser(user, env.POLAR_PRODUCT_ID, apply, {
        customer: async (row) => {
          try {
            return row.polarCustomerId
              ? await polarClient.customers.get({ id: row.polarCustomerId })
              : await polarClient.customers.getExternal({ externalId: row.id });
          } catch (error) {
            if (
              error &&
              typeof error === "object" &&
              "statusCode" in error &&
              error.statusCode === 404
            )
              return null;
            throw error;
          }
        },
        pages: (id) => polarClient.subscriptions.list({ customerId: id }),
        write: async (data) =>
          (
            await prisma.user.updateMany({
              where: { id: user.id, updatedAt: user.updatedAt },
              data,
            })
          ).count === 1,
      });
      console.info(user.id, outcome);
    } catch {
      console.error(
        user.id,
        "reconciliation failed; rerun after checking provider access or concurrent writes",
      );
      process.exitCode = 1;
    }
  }
}
migrate()
  .catch(() => {
    console.error(
      "Billing reconciliation failed. Check configuration and command flags.",
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
