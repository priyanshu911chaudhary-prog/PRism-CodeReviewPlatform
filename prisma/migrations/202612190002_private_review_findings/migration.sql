ALTER TABLE "review"
  ADD COLUMN "privateReview" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "findings" JSONB;

DROP INDEX "review_repositoryId_prNumber_headSha_key";
CREATE UNIQUE INDEX "review_repositoryId_prNumber_headSha_privateReview_key"
  ON "review" ("repositoryId", "prNumber", "headSha", "privateReview");

ALTER TABLE "review" ADD CONSTRAINT "review_private_unpublished"
  CHECK (NOT "privateReview" OR (
    "githubCommentId" IS NULL AND "githubReviewId" IS NULL
    AND "githubPostUrl" IS NULL AND "publishedAt" IS NULL
  ));
