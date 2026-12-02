import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";

const requireModule = createRequire(import.meta.url);
const prismaPackage = requireModule.resolve("prisma/package.json");
const prismaCli = join(
  dirname(prismaPackage),
  requireModule(prismaPackage).bin.prisma,
);

export async function startDatabase() {
  const container = await new PostgreSqlContainer("postgres:16-alpine").start();
  try {
    const url = container.getConnectionUri();
    execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: "inherit",
    });
    const db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url }),
    });
    return {
      url,
      db,
      async stop() {
        try {
          await db.$disconnect();
        } finally {
          await container.stop();
        }
      },
    };
  } catch (error) {
    await container.stop();
    throw error;
  }
}

export function createUser(db: PrismaClient) {
  const id = randomUUID();
  return db.user.create({
    data: { id, name: "Test user", email: id + "@example.test" },
  });
}

export function createRepository(db: PrismaClient, userId: string) {
  const name = randomUUID();
  const fullName = "fixtures/" + name;
  const githubId = BigInt("0x" + name.replaceAll("-", "").slice(0, 15));
  return db.repository.create({
    data: {
      userId,
      githubId,
      name,
      fullName,
      owner: "fixtures",
      url: "https://github.com/" + fullName,
    },
  });
}
