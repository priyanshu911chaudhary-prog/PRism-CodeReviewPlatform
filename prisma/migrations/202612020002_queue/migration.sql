BEGIN;
ALTER TYPE "ReviewStatus" ADD VALUE 'FETCHING';
ALTER TYPE "ReviewStatus" ADD VALUE 'RETRIEVING';
ALTER TYPE "ReviewStatus" ADD VALUE 'GENERATING';
ALTER TYPE "ReviewStatus" ADD VALUE 'POSTING';
ALTER TYPE "ReviewStatus" ADD VALUE 'DONE';
ALTER TABLE review ADD COLUMN diff text, ADD COLUMN description text, ADD COLUMN context text[] NOT NULL DEFAULT '{}';
ALTER TABLE repository ADD COLUMN "indexedAt" timestamp(3), ADD COLUMN "indexError" text;
CREATE TABLE "QueueOutbox" (
 id text PRIMARY KEY, job text NOT NULL, "targetId" text NOT NULL,
 attempts integer NOT NULL DEFAULT 0, "availableAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "publishedAt" timestamp(3), error text
);
CREATE UNIQUE INDEX "QueueOutbox_job_targetId_key" ON "QueueOutbox"(job,"targetId");
CREATE INDEX "QueueOutbox_publishedAt_availableAt_idx" ON "QueueOutbox"("publishedAt","availableAt");
INSERT INTO "QueueOutbox"(id,job,"targetId") SELECT gen_random_uuid()::text,'generate-review',id FROM review WHERE status IN ('QUEUED','RUNNING');
INSERT INTO "QueueOutbox"(id,job,"targetId") SELECT gen_random_uuid()::text,'index-repo',id FROM repository;
COMMIT;
