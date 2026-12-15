import type { PrismaClient } from "../src/generated/prisma/client";
const DEMO_USER_ID = "demo-user-1";
const EMAIL = "demo@prism.local";
const date = new Date("2026-11-01T00:00:00Z");
// Stable hash of the published demo password.
const password =
  "faaaac5aaa763ae4aa44725a2dc2a8c6:2b39730de3bfbfe01c32382154695d612a40be57efd3ff3332403efe0886647a05a5fb7b9146b395079d9216865aebb264f2d546bf1ebb228316f98e827d1ece";
export async function seedDemo(db: PrismaClient, reset: boolean) {
  let state = 42;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  // 1. Generate Repositories Data first so we know their IDs
  const repos = [
    {
      name: "prism-dashboard",
      desc: "PRism's web dashboard for AI-powered pull request reviews.",
      lang: "TypeScript",
    },
    {
      name: "commerce-api",
      desc: "Backend API for the PRism demo commerce platform.",
      lang: "TypeScript",
    },
    {
      name: "auth-service",
      desc: "Authentication and authorization service.",
      lang: "TypeScript",
    },
    {
      name: "notification-service",
      desc: "Notification and email processing service.",
      lang: "TypeScript",
    },
    {
      name: "analytics-engine",
      desc: "Analytics processing and reporting service.",
      lang: "Python",
    },
  ];

  const repoRecordsData = repos.map((r, i) => ({
    id: `repo-${i + 1}`,
    githubId: BigInt(100000 + i),
    name: r.name,
    owner: "prism-demo-org",
    fullName: `prism-demo-org/${r.name}`,
    url: `https://github.com/prism-demo-org/${r.name}`,
    description: r.desc,
    language: r.lang,
    createdAt: new Date(date.getTime() - 60 * 24 * 60 * 60 * 1000),
  }));

  // 2. Generate Reviews Data
  const showcasePRs = [
    {
      repoId: repoRecordsData[0].id,
      prNumber: 142,
      prTitle: "fix: prevent duplicate webhook processing",
      status: "completed",
      daysAgo: 2,
      reviewText: `The pull request addresses the duplicate webhook issue but introduces some risks in error handling.

### ⚠️ High
**Webhook processing does not appear to be idempotent. Replayed webhook events could create duplicate processing records.**
*Location: \`src/api/webhooks/github.ts\` line 142*
*Status: OPEN*

### 🟡 Medium
**Missing error handling for rate limit.**
The fallback branch silently ignores the error, making production debugging difficult.
*Location: \`src/lib/webhooks/process.ts\` line 54*
*Status: FIXED*

### 🟡 Medium
**Repeated database query inside iteration.**
The current implementation performs one database query per event.
*Location: \`src/lib/webhooks/process.ts\` line 87*
*Status: DISMISSED*

### 🟢 Low
**Consider extracting this logic to a separate function.**
*Location: \`src/api/webhooks/github.ts\` line 210*
*Status: OPEN*
`,
    },
    {
      repoId: repoRecordsData[1].id,
      prNumber: 138,
      prTitle: "feat: optimize repository indexing pipeline",
      status: "completed",
      daysAgo: 5,
      reviewText: `The indexing pipeline is much faster, but there are critical security and performance issues.

### 🚨 Critical
**Potential sensitive token exposure in error logging.**
The authentication token is included in a debug-level log statement. Remove the token from logs to prevent accidental credential exposure.
*Location: \`src/services/repository.service.ts\` line 112*
*Status: FIXED*

### ⚠️ High
**The retry path can execute after the request context has already been closed, potentially resulting in an invalid operation.**
*Location: \`src/services/indexing.ts\` line 45*
*Status: OPEN*

### ⚠️ High
**Memory leak potential.**
The cache array is never cleared during batch processing.
*Location: \`src/services/indexing.ts\` line 201*
*Status: FIXED*

### 🟡 Medium (x3)
Several minor code quality issues regarding typing and imports.
`,
    },
    {
      repoId: repoRecordsData[2].id,
      prNumber: 135,
      prTitle: "refactor: simplify authentication middleware",
      status: "completed",
      daysAgo: 10,
      reviewText: `The implementation is clean and consistent with the existing architecture. No blocking issues were detected.

Looks great! Safe to merge.`,
    },
    {
      repoId: repoRecordsData[1].id,
      prNumber: 129,
      prTitle: "fix: handle failed payment webhook retries",
      status: "completed",
      daysAgo: 15,
      reviewText: `Good fix, but pay attention to the edge cases around timeouts.

### ⚠️ High
**Missing timeout for external payment gateway call.**
*Location: \`src/services/payment.ts\` line 88*
*Status: OPEN*

### 🟡 Medium
**This function is responsible for authentication, persistence, and response formatting. Consider separating these responsibilities.**
*Location: \`src/services/payment.ts\` line 42*
*Status: WONT_FIX*

### 🟡 Medium
**Magic numbers used for retry delays.**
*Location: \`src/services/payment.ts\` line 105*
*Status: FIXED*
`,
    },
  ];

  const standardPRTitles = [
    "feat: add repository activity analytics",
    "fix: resolve dashboard loading state",
    "refactor: simplify repository service",
    "docs: update API integration guide",
    "test: improve authentication coverage",
    "fix: optimize repository synchronization",
    "feat: add bulk notification processing",
    "refactor: migrate repository queries",
    "fix: handle expired authentication tokens",
    "feat: add analytics aggregation",
    "chore: update dependencies",
    "fix: correct typo in settings UI",
    "feat: support dark mode toggle",
    "refactor: split large React components",
    "fix: memory leak in dashboard chart",
    "docs: clarify webhook payload structure",
    "test: add e2e tests for login flow",
    "feat: introduce rate limiting middleware",
    "fix: handle null response from GitHub API",
    "chore: clean up unused variables",
    "feat: user avatar upload",
  ];

  const allReviews = [...showcasePRs];
  for (let i = 0; i < standardPRTitles.length; i++) {
    const title = standardPRTitles[i];
    const repoRecord = repoRecordsData[i % repoRecordsData.length];
    const daysAgo = Math.floor(random() * 45) + 1;
    let reviewText = "The pull request is generally well structured.";
    if (title.startsWith("feat")) {
      reviewText +=
        "\n\n### 🟡 Medium\n**Consider adding unit tests for this new feature.**\n*Status: OPEN*";
    } else if (title.startsWith("fix")) {
      reviewText +=
        "\n\n### 🟢 Low\n**Ensure this fix is covered by regression tests.**\n*Status: FIXED*";
    } else if (title.startsWith("refactor")) {
      reviewText +=
        "\n\nNo significant issues found. The refactor improves maintainability.";
    }

    allReviews.push({
      repoId: repoRecord.id,
      prNumber: 100 + i,
      prTitle: title,
      status: random() > 0.8 ? "failed" : "completed",
      daysAgo: daysAgo,
      reviewText: reviewText,
    });
  }

  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('prism-demo-seed'))`;
    const owner = await tx.user.findUnique({ where: { id: DEMO_USER_ID } });
    if (owner && owner.email !== EMAIL)
      throw Error("Demo ID belongs to a different account");
    if (reset && owner) await tx.user.delete({ where: { id: DEMO_USER_ID } });
    const user = {
      name: "Aarav Sharma",
      email: EMAIL,
      emailVerified: true,
      subscriptionTier: "PRO",
      subscriptionStatus: "ACTIVE",
      polarCustomerId: "mock_polar_cus_123",
      polarSubscriptionId: "mock_polar_sub_123",
      updatedAt: date,
    } as const;
    await tx.user.upsert({
      where: { id: DEMO_USER_ID },
      create: { ...user, id: DEMO_USER_ID, createdAt: date },
      update: user,
    });
    const account = {
      id: "account-" + DEMO_USER_ID,
      userId: DEMO_USER_ID,
      accountId: DEMO_USER_ID,
      providerId: "credential",
      password,
      updatedAt: date,
    };
    await tx.account.upsert({
      where: { id: account.id, userId: DEMO_USER_ID },
      create: { ...account, createdAt: date },
      update: account,
    });
    for (const r of repoRecordsData) {
      await tx.repository.upsert({
        where: { id: r.id, userId: DEMO_USER_ID },
        create: { ...r, userId: DEMO_USER_ID, updatedAt: date },
        update: { ...r, updatedAt: date },
      });
      const count = allReviews.filter(
        (review) => review.repoId === r.id && review.status === "completed",
      ).length;
      await tx.repositoryReviewUsage.upsert({
        where: { repositoryId: r.id },
        create: { repositoryId: r.id, count },
        update: { count },
      });
    }
    const repositoriesCount = await tx.repository.count({
      where: { userId: DEMO_USER_ID },
    });
    await tx.userUsage.upsert({
      where: { userId: DEMO_USER_ID },
      create: {
        id: "usage-" + DEMO_USER_ID,
        userId: DEMO_USER_ID,
        repositoriesCount,
        createdAt: date,
        updatedAt: date,
      },
      update: { repositoriesCount, updatedAt: date },
    });
    for (const r of allReviews) {
      const repo = repoRecordsData.find((repo) => repo.id === r.repoId)!;
      const createdAt = new Date(date.getTime() - r.daysAgo * 86400000);
      const id = "demo-review-" + r.repoId + "-" + r.prNumber;
      const graph = r.repoId === repoRecordsData[0].id && r.prNumber === 142;
      const completed = r.status === "completed";
      const data = {
        prTitle: r.prTitle,
        prNumber: r.prNumber,
        headSha: id,
        prUrl: repo.url + "/pull/" + r.prNumber,
        pipeline: graph ? "graph" : "legacy",
        githubReviewId: graph ? BigInt(80142) : null,
        githubCommentId:
          completed && !graph ? BigInt(90000 + r.prNumber) : null,
        error: completed
          ? null
          : "GitHub was unavailable during the head check.",
        review: graph
          ? "# Review\n\n- src/lib/webhooks/process.ts:54 (logic, high): Two deliveries can pass the existence check before either inserts the receipt. Claim the delivery ID with a unique insert before processing.\n\n- src/lib/webhooks/process.ts:87 (performance, medium): Each event fetches the same installation. Load it once before the loop."
          : completed
            ? r.reviewText
            : "Review failed before posting.",
        createdAt,
        updatedAt: createdAt,
        status:
          r.status === "completed" ? ("DONE" as const) : ("FAILED" as const),
      };
      await tx.review.upsert({
        where: { id, repositoryId: r.repoId },
        create: { ...data, id, repositoryId: r.repoId },
        update: data,
      });
    }
  });
}
