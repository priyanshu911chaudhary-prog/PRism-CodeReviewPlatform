# Local dashboard demo

Use a disposable PostgreSQL database and Node 24. Copy `.env.example` to `.env`, set DATABASE_URL for that database, and set both NEXT_PUBLIC_DEMO_MODE=true and REVIEW_DISABLED=true before starting Next. Keep the example provider values. Do not configure real credentials, connect live webhooks or start a worker.

```sh
npm ci
npx prisma migrate deploy
npm run seed:demo
npm run dev
```

At http://localhost:3000/login choose **Sign in with Demo Account**. This uses the public demo credential demo@prism.local / Demo@123. Use only on a private local machine. The seed creates repositories, per-repository usage, legacy comments and an inline graph review on PR 142. Review history uses fixed dates. Dashboard activity combines local review data with a simulated GitHub contribution calendar. Example PR links, billing, email and GitHub mutations are outside the offline walkthrough.

Disabled reviews show a dashboard notice and return a message for valid signed PR events before dispatch. This switch does not cancel existing jobs or disable indexing. Re-run the seed to upsert examples or use `npm run seed:demo:reset` to delete and recreate the demo tenant including its history and sessions.
