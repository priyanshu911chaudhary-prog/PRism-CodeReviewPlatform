ALTER TABLE "user" ADD COLUMN "billingUpdatedAt" TIMESTAMP(3);
CREATE TABLE "PolarWebhookEvent" ("id" TEXT PRIMARY KEY, "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
ALTER TABLE "PolarWebhookEvent" ADD COLUMN "subscriptionId" TEXT, ADD COLUMN "eventTime" TIMESTAMP(3), ADD COLUMN "precedence" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "PolarWebhookEvent_subscriptionId_eventTime_precedence_idx" ON "PolarWebhookEvent" ("subscriptionId", "eventTime", "precedence");
