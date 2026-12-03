# Repository Guidelines

## Project structure

PRism uses the Next.js App Router. Put pages and layouts in `src/app` and HTTP handlers in `src/app/api/**/route.ts`. The dashboard layout calls `requireAuth`. Check the session and resource ownership in each user-facing Server Action as well.

Keep feature code in `src/modules/<feature>`. Repository actions manage connections, GitHub helpers wrap Octokit, AI helpers index and retrieve code, and payment actions manage subscriptions. Most features use `actions/index.ts`. Billing currently uses `payment/action/index.ts`. Use `src/lib` for shared clients and `src/components/ui` for shared primitives. The RabbitMQ adapter lives in `src/lib/queue`. Register job handlers in the standalone `src/worker` process.

Keep models in `prisma/schema.prisma` and their SQL migrations in `prisma/migrations`. Regenerate the ignored client in `src/generated/prisma` after schema changes.

## Naming and style

Use strict TypeScript and the `@/*` alias for imports rooted at `src`. Use PascalCase for components and Prisma models, camelCase for functions, and `use` prefixes for hooks. Shared UI filenames generally use kebab-case. Retain Next.js route filenames. Match the surrounding feature's layout and naming. Use `"use client"` for interactive components and hooks. Reserve module-level `"use server"` for callable actions. ESLint uses Next.js Core Web Vitals and TypeScript rules.

## Commands and completion

Copy `.env.example` to `.env` for local verification. Use Node.js 24 and a running Docker engine with Linux containers. Install locked dependencies with `npm ci`. Its postinstall generates Prisma Client. For live features configure the credentials listed in the README.

| Task                               | Command                                         |
| ---------------------------------- | ----------------------------------------------- |
| Develop                            | `npm run dev`                                   |
| Lint                               | `npm run lint`                                  |
| Generate route types and typecheck | `npm run typecheck`                             |
| Run all tests                      | `npm test`                                      |
| Run one test file                  | `npm test -- tests/repository.test.ts`          |
| Watch or measure coverage          | `npm run test:watch` or `npm run test:coverage` |
| Production build                   | `npm run build`                                 |
| Serve the build                    | `npm start`                                     |

**Every task must finish with lint, typecheck, and tests passing.** Run integration tests against their disposable, migrated Postgres container.
