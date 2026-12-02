import { expect, test } from "vitest";
import {
  createRepository,
  createUser,
  startDatabase,
} from "./helpers/postgres";

test("L1 stores normalized enums and scopes repository and review identities", async () => {
  const { db, stop } = await startDatabase();
  try {
    const user = await createUser(db);
    expect(user.subscriptionTier).toBe("FREE");
    const repo = await createRepository(db, user.id);
    const other = await createUser(db);
    const { githubId, name, owner, fullName, url } = repo;
    const data = { githubId, name, owner, fullName, url };
    await db.repository.create({ data: { ...data, userId: other.id } });
    await expect(
      db.repository.create({ data: { ...data, userId: user.id } }),
    ).rejects.toMatchObject({ code: "P2002" });
    const job = {
      repositoryId: repo.id,
      prNumber: 1,
      headSha: "abc",
      review: "",
      prTitle: "",
      prUrl: url,
    };
    expect((await db.review.create({ data: job })).status).toBe("QUEUED");
    await expect(db.review.create({ data: job })).rejects.toMatchObject({
      code: "P2002",
    });
  } finally {
    await stop();
  }
}, 120000);
