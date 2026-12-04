# Coding standards — CodeBettle web team

## TypeScript
- Strict TypeScript. Never use `any`. Define interfaces for all API responses.
- Prefer pure functions and immutable data over classes.

## Commands (run in this order after every significant change)
- Format: `npm run format`
- Lint: `npm run lint`
- Test: `npm test`
- Build: `npm run build`

Fix regressions before reporting completion.

## Secrets and environment
- Never commit `.env.local` or any API key. Keep a `.env.example` listing
  every required variable with no values.
- Variables that exist locally must also be set in Vercel for Preview and
  Production — a missing production variable is the most common cause of
  "works locally, 500 in production".
- The Supabase service_role key bypasses row-level security and must never
  ship in the browser. The anon key is subject to RLS by design.

## Database
- Supabase Postgres with Prisma. Use the pooled connection string
  (`?pgbouncer=true`) for the app and the direct host as `directUrl` for
  migrations.
- Every table with RLS enabled needs explicit policies for each operation
  (SELECT, INSERT, UPDATE, DELETE) and each role that uses it.
