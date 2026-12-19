import type { ReviewStatus } from "@/generated/prisma/client";

const statusLabels = {
  QUEUED: "Queued",
  RUNNING: "Reviewing",
  FETCHING: "Fetching changes",
  RETRIEVING: "Gathering context",
  GENERATING: "Reviewing",
  POSTING: "Publishing",
  DONE: "Posted",
  POSTED: "Posted",
  FAILED: "Failed",
  SUPERSEDED: "Superseded",
} satisfies Record<ReviewStatus, string>;

export function reviewStatusLabel(status: ReviewStatus, privateReview = false) {
  if (privateReview && isPublished(status)) return "Ready";
  if (privateReview && status === "POSTING") return "Finalizing";
  return statusLabels[status];
}

export function isPublished(status: ReviewStatus) {
  return status === "DONE" || status === "POSTED";
}

export function isActiveReview(status: ReviewStatus) {
  return !isPublished(status) && status !== "FAILED" && status !== "SUPERSEDED";
}
