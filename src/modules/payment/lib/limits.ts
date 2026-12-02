export const TIER_LIMITS = {
  FREE: {
    repositories: 5,
    reviewsPerRepo: 5,
  },
  PRO: {
    repositories: null, // unlimited
    reviewsPerRepo: null, // unlimited
  },
} as const;
