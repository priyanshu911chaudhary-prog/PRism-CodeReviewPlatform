CREATE INDEX "review_revision_history_idx"
  ON "review" ("repositoryId", "prNumber", "privateReview", "createdAt" DESC, "id" DESC);
