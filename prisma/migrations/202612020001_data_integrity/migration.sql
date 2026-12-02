BEGIN;
CREATE TYPE "SubscriptionTier" AS ENUM ('FREE','PRO');
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE','CANCELED','EXPIRED');
CREATE TYPE "ReviewStatus" AS ENUM ('QUEUED','RUNNING','POSTED','FAILED','SUPERSEDED');
ALTER TABLE "user" ALTER COLUMN "subscriptionTier" DROP DEFAULT,
  ALTER COLUMN "subscriptionTier" TYPE "SubscriptionTier" USING upper("subscriptionTier")::"SubscriptionTier",
  ALTER COLUMN "subscriptionStatus" TYPE "SubscriptionStatus" USING upper("subscriptionStatus")::"SubscriptionStatus";
ALTER TABLE "user" ALTER COLUMN "subscriptionTier" SET DEFAULT 'FREE';
ALTER TABLE repository ADD COLUMN "githubHookId" bigint;
CREATE UNIQUE INDEX "repository_userId_githubId_key" ON repository ("userId","githubId");
DROP INDEX "repository_githubId_key";
ALTER TABLE review ADD COLUMN "headSha" text, ADD COLUMN "githubCommentId" bigint, ADD COLUMN error text,
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE "ReviewStatus" USING
    (CASE WHEN lower(status) = 'completed' THEN 'POSTED' ELSE upper(status) END)::"ReviewStatus";
UPDATE review SET "headSha" = 'legacy-' || id;
ALTER TABLE review ALTER COLUMN "headSha" SET NOT NULL, ALTER COLUMN status SET DEFAULT 'QUEUED';
CREATE UNIQUE INDEX "review_repositoryId_prNumber_headSha_key" ON review ("repositoryId","prNumber","headSha");
CREATE TABLE "RepositoryReviewUsage" (
  "repositoryId" text PRIMARY KEY REFERENCES repository(id) ON DELETE CASCADE ON UPDATE CASCADE,
  count integer NOT NULL DEFAULT 0 CHECK (count >= 0)
);
INSERT INTO "RepositoryReviewUsage" ("repositoryId", count)
SELECT r.id, COALESCE((u."reviewsCounts" ->> r.id)::integer, 0)
FROM repository r LEFT JOIN "userUsage" u ON u."userId" = r."userId";
INSERT INTO "userUsage" (id, "userId", "repositoriesCount", "updatedAt")
SELECT gen_random_uuid()::text, u.id, count(r.id)::integer, CURRENT_TIMESTAMP
FROM "user" u LEFT JOIN repository r ON r."userId" = u.id GROUP BY u.id
ON CONFLICT ("userId") DO UPDATE SET "repositoriesCount" = EXCLUDED."repositoriesCount";
-- The unused Test table and legacy JSON remain intact for historical data.
COMMIT;
