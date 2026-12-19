import { WebhookCustomerCreatedPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhookcustomercreatedpayload";
import { WebhookSubscriptionActivePayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptionactivepayload";
import { WebhookSubscriptionCanceledPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptioncanceledpayload";
import { WebhookSubscriptionRevokedPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptionrevokedpayload";
import { WebhookSubscriptionUpdatedPayload$inboundSchema } from "@polar-sh/sdk/models/components/webhooksubscriptionupdatedpayload";
import {
  validateEvent,
  WebhookVerificationError,
} from "@polar-sh/sdk/webhooks";
import { Webhook } from "standardwebhooks";
import { z } from "zod";

const envelope = z.object({ type: z.string().min(1) });

export function validatePolarWebhook(
  body: string,
  headers: Record<string, string>,
  secret: string,
) {
  try {
    return validateEvent(body, headers, secret);
  } catch (error) {
    if (
      !(error instanceof WebhookVerificationError) ||
      !secret.startsWith("whsec_")
    ) {
      throw error;
    }
  }

  // The installed Polar SDK treats the entire secret as the legacy UTF-8 key.
  const payload: unknown = new Webhook(secret).verify(body, headers);
  switch (envelope.parse(payload).type) {
    case "customer.created":
      return WebhookCustomerCreatedPayload$inboundSchema.parse(payload);
    case "subscription.active":
      return WebhookSubscriptionActivePayload$inboundSchema.parse(payload);
    case "subscription.canceled":
      return WebhookSubscriptionCanceledPayload$inboundSchema.parse(payload);
    case "subscription.revoked":
      return WebhookSubscriptionRevokedPayload$inboundSchema.parse(payload);
    case "subscription.updated":
      return WebhookSubscriptionUpdatedPayload$inboundSchema.parse(payload);
    default:
      return null;
  }
}
