BEGIN;
ALTER TABLE review ADD COLUMN "quotaRefunded" boolean NOT NULL DEFAULT false;
UPDATE review SET "quotaRefunded"=true WHERE status IN ('FAILED','SUPERSEDED');
CREATE INDEX "GithubDelivery_receivedAt_idx" ON "GithubDelivery"("receivedAt");
CREATE TABLE "QueueDeadLetter" (
 id text PRIMARY KEY, job text NOT NULL, "targetId" text NOT NULL, attempt integer NOT NULL,
 "collectedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "replayedAt" timestamp(3)
);
COMMIT;
