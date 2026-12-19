ALTER TABLE "repository"
  ADD COLUMN "reviewsPaused" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "skipDraftReviews" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "GithubDelivery" ADD COLUMN "draft" BOOLEAN;

CREATE TYPE "ReviewSkipReason" AS ENUM ('PAUSED', 'DRAFT', 'QUOTA');
CREATE TABLE "ReviewSkip" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "repositoryId" TEXT NOT NULL,
  "prNumber" INTEGER NOT NULL,
  "headSha" TEXT NOT NULL,
  "reason" "ReviewSkipReason" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReviewSkip_repositoryId_fkey" FOREIGN KEY ("repositoryId")
    REFERENCES "repository"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ReviewSkip_repositoryId_prNumber_headSha_reason_key"
  ON "ReviewSkip"("repositoryId", "prNumber", "headSha", "reason");
CREATE INDEX "ReviewSkip_repositoryId_createdAt_idx"
  ON "ReviewSkip"("repositoryId", "createdAt");
