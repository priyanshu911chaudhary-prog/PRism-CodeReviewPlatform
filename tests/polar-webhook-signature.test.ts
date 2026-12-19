import { randomBytes, randomUUID } from "node:crypto";
import { Webhook } from "standardwebhooks";
import { expect, test } from "vitest";
import { validatePolarWebhook } from "../src/modules/payment/lib/webhook-event";
import { subscriptionBody } from "./helpers/polar";

test.each(["subscription.active", "subscription.updated"])(
  "accepts a Standard Webhooks signature for %s and validates the billing payload",
  (type) => {
    const secret = "whsec_" + randomBytes(32).toString("base64");
    const signer = new Webhook(secret);
    const now = new Date();
    const id = randomUUID();
    const customerId = randomUUID();
    const payload = { ...subscriptionBody(customerId), type };
    const body = JSON.stringify(payload);
    const headers = {
      "webhook-id": id,
      "webhook-timestamp": String(Math.floor(+now / 1000)),
      "webhook-signature": signer.sign(id, now, body),
    };

    expect(validatePolarWebhook(body, headers, secret)).toMatchObject({
      type,
      data: { customerId },
    });
    expect(() => validatePolarWebhook(body + " ", headers, secret)).toThrow();

    payload.data.customer_id = null;
    const invalidBody = JSON.stringify(payload);
    expect(() =>
      validatePolarWebhook(
        invalidBody,
        { ...headers, "webhook-signature": signer.sign(id, now, invalidBody) },
        secret,
      ),
    ).toThrow();
  },
);
