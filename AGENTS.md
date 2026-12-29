<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Signing in to the dev server

To check a change in a browser as a particular admin, never use LinkedIn. `npm run dev:accounts` lets in four made-up accounts, one per kind of access (`src/lib/dev-accounts.ts`): it adds them to `ADMIN_EMAILS` and `TECH_ADMIN_EMAILS` in `.env.local`, keeping what is there, and gives them their CMS roles in the local database. It refuses a database that is not on this machine. Restart the dev server after it changes `.env.local`.

Each account signs in on its own localhost subdomain of the dev server's port, by opening `/api/admin/dev-login` there:

- `tech.localhost` → `tech@example.com`, technical admin: everything
- `publish.localhost` → `publish@example.com`, edits and publishes pages
- `draft.localhost` → `draft@example.com`, edits page drafts
- `reviewer.localhost` → `reviewer@example.com`, reviews applications only

For example `http://publish.localhost:3001/api/admin/dev-login` (add `?next=/admin/cms` to land elsewhere). Cookies are kept per subdomain, so several accounts can be open side by side, and plain `localhost` stays signed out. `?as=publish` signs in on any host. The route answers 404 anywhere but `next dev`.

## Opportunity listings on the live site

To see or change the live board's listings, drafts included, use `npm run opportunities -- <command>` (`list --status draft`, `get <slug>`, `create <file>`, `update <slug> <file>`, `publish <slug>`). It signs requests with `OPPORTUNITIES_API_KEY` from `.env.local` without printing it, so never read the key yourself. `update` changes only the fields in its file. Publishing is public: confirm with the user first. The API itself is documented in `opportunities-ingestion-api.md`.

Listings are in British English by default, but a US listing (such as LawAI Summer Fellowship (US)) may stay in American English, including text taken from the organisation's own page. Don't respell a US listing for consistency; fix only factual errors and missing fields.

## Tuning the News radar

To judge how relevant the News radar's items are and tune its topics and keywords, follow `news-radar-tuning.md`. It uses `npm run -s news-radar -- <command>` (`export`, `settings get`, `settings put <file>`, `rescore <file>`), signed with `NEWS_RADAR_API_KEY` from `.env.local`, which, as with opportunities, you never read yourself. `rescore` is a dry run; `settings put` changes what the live radar watches, so send Harry the before/after summary the guide describes and wait for his approval first.

Sources are chosen by their terms of use, not only by what works technically. Don't propose these again:

- GDELT: it throttles almost every caller with 429.
- Bing News RSS: its copyright notice allows only personal, non-commercial use.
- CourtListener: its [allowed-usage rules](https://free.law/membership/allowed-api-usage/) count any internal tool for an organisation, non-profit included, as commercial use, and its terms cover the whole site, so its public RSS feeds are no way round. Reconsider it only with a commercial agreement or written OK from Free Law Project.

GNews (gnews.io) is fine on its free plan: GNews confirmed by email that our use (an internal monitor for a non-profit, nothing sold or published) is non-commercial; a paid plan would be needed only if the organisation made a profit. The free plan gives 100 requests a day, 10 articles per request, with a 12-hour delay. For EU case law, EUR-Lex case-law RSS and HUDOC search RSS need no account.

## Write-ups and migrations

When asked for a document or write-up (research, a plan, an outline), write it as a markdown file in `local-docs/` (gitignored) and give its path; don't make an Artifact or a Claude Doc.

Funding budget pages are the exception to markdown: they are HTML files in `local-docs/`, made with the `funding-budget` skill (`.claude/skills/funding-budget/SKILL.md`). Their figures never go in the repo, an issue or a PR.

Migrations in `netlify/database/migrations/` are applied automatically on deploy, so there's no migration step to remind anyone of after a merge.

## Testing

`npm run check-all` runs typecheck, lint and every test with coverage; run it before raising a PR. CI runs the same on every PR and push to `main`, against a Postgres service container.

- `npm test` runs every test once, `npm run test:watch` reruns on change, and `npm run test:coverage` adds coverage (listing uncovered lines when only coverage fails).
- Vitest has four projects: `*.test.ts` runs in node and `*.test.tsx` in jsdom, and `*.db.test.ts(x)` files run in the matching database project. Each database test file gets its own Postgres database, cloned from a template migrated with `netlify/database/migrations/` (`test/pg.ts`), and the app's own `src/lib/db.ts` pool talks to it; never mock the database. Other test files get no database.
- The database tests use `TEST_DATABASE_URL`, or else `DATABASE_URL` from `.env.local` if it points at this machine (`npm run db:up`). Each run names its databases with its own token, so parallel worktrees can share one server. Without Postgres, `npm test` still runs the other tests and each database file fails saying why; `npm run test:no-db` leaves them out. CI always runs them.
- Comments describe the code as it stands, never the edit, and hold no measured numbers.

### Fakes and seams

Only the outside world is faked, and only at a seam. The app reaches Turnstile, Brevo, Slack, LinkedIn and Google through `fetch`, so `test/setup-env.ts` replaces it: a request to the app's own origin runs the real route handler (`test/app-fetch.ts`), a request to a service goes to its fake in `test/fakes/`, and any other request throws.

- Fakes have named helpers so a test's intent is visible: `turnstile.solve()`, `turnstile.failNext()`, `emails.to(address)`, `emails.failNext()`, `oauthProviders.signIn(provider, user)` (LinkedIn and Google sign-in), `slack.messages`. The harness resets them before each test.
- Assert on what would have reached the outside world: the email's recipient and body, the request Turnstile was sent.
- Never `vi.mock` our own modules. If code under `src/` needs faking, give it a seam (a parameter or setter with a production default) and add a fake in `test/fakes/`. `vi.mock` is only for framework edges such as `next/navigation` (`test/setup-dom.ts`), `next/cache` (`test/next-cache.ts`, an in-memory data cache, and `connection()` from `next/server`, both in `test/setup-env.ts`) and `next/headers` (`test/next-headers.ts`, mocked by the test file that needs it).
- Fake the clock with `vi.useFakeTimers({ toFake: ["Date"] })` and `vi.setSystemTime`; set settings with `vi.stubEnv`. Both are undone after each test.

### Coverage

`src/cms/**` must have 100% line and statement coverage. The threshold applies to each file from the moment it exists under `src/cms/`, so the CMS is written with its tests. Everything else under `src/` has a floor in `vitest.config.mts`: raise it as tests are added, never lower it.

- Never use `/* v8 ignore */`, `/* istanbul ignore */` or any other coverage-exclusion comment.
- Don't remove a defensive guard, or replace it with a `!` assertion, to make a line unreachable. Reach it with a test, or narrow the type at the call site. If a line truly cannot run, say so in the PR.

### Flaky tests

A test that fails once and passes on rerun is a bug to fix now, not noise. Rerun that test file 8 times, find the race, fix it, then rerun it 8 times again until every run passes.
