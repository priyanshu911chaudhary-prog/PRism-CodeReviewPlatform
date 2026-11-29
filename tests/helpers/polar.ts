import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { Webhook } from "standardwebhooks";
import { webhookSubscriptionActivePayloadToJSON } from "@polar-sh/sdk/models/components/webhooksubscriptionactivepayload";
import { afterAll, beforeAll, vi } from "vitest";
import { startDatabase, createUser } from "./postgres";

export const productId = "854f55e7-2166-4afd-a8f6-a5708b2a83ac";
const secret = "synthetic-test-signing-key";

export function polarHarness() {
  const settings = {
    POLAR_WEBHOOK_SECRET: secret,
    POLAR_PRODUCT_ID: productId,
  };
  let database: Awaited<ReturnType<typeof startDatabase>>;
  let route: typeof import("../../src/app/api/polar/webhooks/route");
  beforeAll(async () => {
    database = await startDatabase();
    vi.doMock("server-only", () => ({}));
    vi.doMock("@/env", () => ({
      env: settings,
    }));
    vi.doMock("@/lib/db", () => ({
      default: database.db,
      prisma: database.db,
    }));
    route = await import("../../src/app/api/polar/webhooks/route");
  });
  afterAll(async () => {
    await database?.stop();
  });
  return {
    useProduct(id: string) {
      settings.POLAR_PRODUCT_ID = id;
    },
    get db() {
      return database.db;
    },
    async user() {
      const user = await createUser(database.db);
      return database.db.user.update({
        where: { id: user.id },
        data: { polarCustomerId: randomUUID() },
      });
    },
    async send(body: string, id: string = randomUUID(), valid = true) {
      const now = new Date();
      const signer = new Webhook(Buffer.from(secret).toString("base64"));
      const headers = {
        "webhook-id": id,
        "webhook-timestamp": String(Math.floor(+now / 1000)),
        "webhook-signature": valid ? signer.sign(id, now, body) : "invalid",
      };
      return route.POST(
        new NextRequest("http://localhost/api/polar/webhooks", {
          method: "POST",
          headers,
          body,
        }),
      );
    },
  };
}

// Synthetic: generated with the pinned SDK's outbound serializer.
export function subscriptionBody(customerId: string) {
  const date = new Date();
  const organizationId = randomUUID();
  return JSON.parse(
    webhookSubscriptionActivePayloadToJSON({
      type: "subscription.active",
      timestamp: date,
      data: {
        id: randomUUID(),
        createdAt: date,
        modifiedAt: date,
        amount: 100,
        currency: "usd",
        recurringInterval: "month",
        recurringIntervalCount: 1,
        status: "active",
        currentPeriodStart: date,
        currentPeriodEnd: new Date(+date + 86400000),
        trialStart: null,
        trialEnd: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        startedAt: date,
        endsAt: null,
        endedAt: null,
        customerId,
        productId,
        discountId: null,
        checkoutId: null,
        customerCancellationReason: null,
        customerCancellationComment: null,
        metadata: {},
        customer: {
          id: customerId,
          createdAt: date,
          modifiedAt: null,
          metadata: {},
          type: "individual",
          emailVerified: true,
          name: null,
          billingAddress: null,
          taxId: null,
          organizationId,
          deletedAt: null,
          avatarUrl: "https://example.test/avatar",
        },
        product: {
          id: productId,
          createdAt: date,
          modifiedAt: null,
          trialInterval: null,
          trialIntervalCount: null,
          name: "Test",
          description: null,
          visibility: "public",
          recurringInterval: "month",
          recurringIntervalCount: 1,
          isRecurring: true,
          isArchived: false,
          organizationId,
          metadata: {},
          prices: [],
          benefits: [],
          medias: [],
          attachedCustomFields: [],
        },
        discount: null,
        prices: [],
        meters: [],
        pendingUpdate: null,
      },
    }),
  );
}
