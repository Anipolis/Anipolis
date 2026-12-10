# AGENTS.md

Shared operating manual for AI coding agents in **Anipolis** (social anime community first, anime DB second: prioritize discussion, watch rooms, and anime/episode context over engagement bait or sterile metadata tables).

Stack: SvelteKit 3 + Svelte 5 (runes) + Vite 8 (`vite.config.js`, no `svelte.config.js`) + Cloudflare Workers + remote Supabase (`@supabase/ssr`) + UnoCSS (`i-lucide-*`, `i-brand-*`) + Biome + Vitest. Check `package.json`/`mise.toml` for exact versions.

## Critical Traps (MUST follow)

- **SvelteKit 3 imports**: NEVER use `$lib/*`, `$env/*`, or `$app/environment`. Use `#lib/*` **with explicit extensions** (`.ts`, `.svelte.ts`, `.svelte`, `/index.ts`), and `$app/env`, `$app/env/public`, `$app/env/private` (register new env vars via `defineEnvVars` in `src/env.ts`).
  `import { type Post, toPost } from "#lib/types.ts";` / `import { browser, dev } from "$app/env";` / `import { PUBLIC_SUPABASE_URL } from "$app/env/public";`
- **Quoted posts (`PGRST200`)**: NEVER inline self-FK joins (`quoted_post:posts!posts_quoted_post_id_fkey`). Fetch `RawPost[]` → `enrichPostsWithCounts(supabase, rawPosts, userId)` → `toPost()` (`src/lib/types.ts`).
- **CSS `corner-shape`**: `src/app.css` sets `corner-shape: squircle` globally. Any `.css` or `.svelte` `<style>` block with `border-radius: 999px`, `9999px`, or `50%` MUST declare `corner-shape: round;` in the **same block** (`pnpm check:corner-shape`).
- **DB IDs & types**: `anime.id`/`anime_id` is `number` in DB, `string` in app (`Number(animeId)` to query, `String(id)` to UI). `studio`/`producer`/`genre`/`official_hashtag` are JSONB `string[] | null`. NEVER hand-edit `src/lib/supabase/database.types.ts` (run `pnpm supabase:types`).
- **Auth & RLS**: Derive user on server via `event.locals.safeGetSession()` (`auth.getUser()`); NEVER trust client `user_id`. RLS is the security boundary (private accounts, blocks, BANs, admin hiding); service-role clients bypass RLS and need explicit auth checks.

## Architecture, Coding & UX

- **Server DB**: Reads in `src/lib/server/queries.ts`, writes in `src/lib/server/actions.ts`, or a focused `src/lib/server/<feature>.ts`. Keep `+page.server.ts` thin; avoid route-local Supabase queries unless tiny and explicitly justified.
- **Components**: Shared UI in `src/lib/components/` (PascalCase, local `Props`, no route `$types`, no direct DB calls).
- **TS / Svelte 5**: Keep `@tsconfig/strictest`, avoid `any`, use `import type`, runes (`$props`/`$state`/`$derived`), form actions returning `fail(status, { message })`, reversible optimistic UI, and Japanese user-facing copy matching surrounding UI.
- **Styling & a11y**: Follow `docs/ux-guidelines.md` (update it first before diverging). Use `src/app.css` CSS variables; preserve dark (primary) + `[data-theme="light"]`; mobile-first. No `autofocus`; icon-only buttons need `aria-label`; modals need `role="dialog"`, `aria-modal="true"`, labelled heading, `trapFocus`, Escape close.
- **Analytics (PostHog)**: Route usage analytics, surveys, and A/B experiments through PostHog via `track()` / `featureVariant()` in `#lib/analytics.ts` (typed in `AnalyticsEvents`); never write tracking, heartbeat, or survey logic in screens (`docs/analytics.md`). When sending new data to PostHog, update section 2.6 of `docs/Privacy_Policy.md`.
- **Reference docs**: `docs/ux-guidelines.md`, `docs/analytics.md`, `docs/branching.md`, `docs/staging.md`, `docs/mfa.md` (read before adding Realtime subscriptions or service-role code under MFA-exempt paths), `docs/test-coverage.md` (coverage floors and the high-risk branch map; update when adding or lowering a floor).

## Supabase & Migrations

- **Files**: `supabase/migrations/<NNN>_<name>.sql` using the **next unique sequential number** (e.g., `211_foo.sql`, **NOT** timestamps). Include RLS policies. First-time CLI setup: `pnpm exec supabase login` → `pnpm exec supabase link --project-ref <ref>` (demo seeds disabled by default).
- **Apply order**: `pnpm staging:db-push` (dry-run) → `pnpm staging:db-push -- --apply` → `pnpm exec supabase db push --dry-run` → `pnpm exec supabase db push` → `pnpm supabase:types` (if altering `anime`, sync `anime_with_computed_broadcast_status` for `pnpm check:anime-view`).
- **CLI transactions & repair**: Each migration file + history row runs as one implicit transaction (`LOCK TABLE` holds to EOF; no `BEGIN`/`COMMIT` needed; ignore the wrong autocommit comment in `132_like_repost_notification_dedupe.sql`). Use plain `CREATE INDEX`—avoid `CREATE INDEX CONCURRENTLY` (fails in batch tx; if truly required, isolate in its own file, run manually outside a tx, then `pnpm exec supabase migration repair --status applied <NNN>`). Newer CLIs (Aug 2026+) run `CONCURRENTLY`/`VACUUM`/`CLUSTER`/`ALTER SYSTEM` outside the batch after committing prior statements—keep them out of atomic files. Before any `migration repair`, verify real remote state (function bodies, policies, indexes), not just object presence or history rows.
- **Constraints on growing tables**: On tables growing with user activity (`posts`, `likes`, `reposts`, `notifications`, `post_hashtags`, `follows`, `user_anime_list`, …), add `FOREIGN KEY`/`CHECK` with `NOT VALID`, then `VALIDATE CONSTRAINT` in a **separate later file** (one file = one transaction, so same-file validation holds the add lock throughout). Plain `ADD CONSTRAINT` full-scans and blocks writes (`CHECK`: `ACCESS EXCLUSIVE`; FK: `SHARE ROW EXCLUSIVE` on both tables); `NOT VALID` skips the scan but still takes the same lock briefly, waiting behind running transactions and queueing later queries, so keep that file to the constraint add only; `VALIDATE` takes `SHARE UPDATE EXCLUSIVE` (reads/writes continue). Fix violating rows before validating (e.g. `173` → `174`). For `SET NOT NULL`, add and validate `CHECK (col IS NOT NULL) NOT VALID` first to skip the full scan. Small non-growing tables may use plain `ADD CONSTRAINT`. State the lock levels and prod apply steps (`NOT VALID` file → separate `VALIDATE` file) in the PR body.
- **Applied migrations**: Never edit applied files (e.g. `104` added a `posts` FK without `NOT VALID`); fix forward in a new file. If unavoidable, confirm it matches remote history and real schema first.
- **Prohibited**: Dashboard SQL Editor, `--include-all`, `supabase db reset` on linked project, and re-applying `supabase/migrations_archive/` (already applied in prod; kept for history).

## Tests, Commands & Workflow

- **Vitest**: Server tests `src/**/*.test.ts` (not `*.svelte.test.ts`, `node`); component tests `src/**/*.svelte.test.ts` (`happy-dom`). `expect.requireAssertions` is enabled—every test MUST run `expect(...)`.
- **Commands**:
  - `pnpm dev` (staging `.env.staging`; QA here + `pnpm staging:seed`), `pnpm dev:prod` (prod `.env`)
  - `pnpm check` (read-only: biome + svelte-check + tsc + anime-view + node-version + corner-shape; does **not** auto-fix)
  - `pnpm lint:fix` / `pnpm format`, `pnpm test`, `pnpm build`, `pnpm deploy:dry-run` (CI), `pnpm supabase:migrations`, `pnpm supabase:types`
- **Git & PRs** (`docs/branching.md`): Branch from `origin/master`; PR base is `master` (no `develop`, no direct push to `master`); **Squash merge** only.
- **Scope & Safety**: Read nearby files first; keep diffs minimal (no opportunistic refactors, mojibake cleanup, or hand-edited `pnpm-lock.yaml`). Run `pnpm check` (and `pnpm test` when justified) before finishing; report anything unverified. NEVER expose/commit `.env*` or secrets; QA only on staging; validate upload type/size & bucket policies; ask before destructive ops or prod data migrations.

## Code Review Rules

Write findings in **Japanese**. Report actionable PR-introduced/exposed defects with (1) trigger, (2) user impact, and (3) code path. Verify callers and latest migrations; distinguish reproduced behavior from inference. Match severity to actual impact; leave formatting/mechanical checks to CI.

- **Auth & visibility**: Treat direct Supabase REST/RPC as client-reachable (app checks alone do not enforce ownership, blocks, or write limits). Check RLS, SQL `NULL`, and `SECURITY DEFINER` (RLS-empty ≠ no forbidden relation). Rate limits need trusted server time and atomic accounting not resettable by deleting posts. Preserve private-account, block, BAN, and moderation visibility across posts, quotes, notifications, images, and caches. Before service-role image signing/deletion, verify **both** path ownership **and** referring post visibility (owner/admin access and issued signed-URL lifetime are valid exceptions). Keep CW text hidden in previews/overlays until revealed.
- **Deletion & schema**: Trace FK cascades and Storage pagination; preserve records meant to survive author departure (third-party invite redemptions, pending reports); handle nullable authors; abort account deletion if Storage cleanup is incomplete. Image age alone ≠ unused (respect drafts and image-use lifetime). Check migration compatibility with deploy order and all callers (including direct RPC); for `ALTER TABLE` on growing tables, check lock level, hold duration, and PR prod apply steps (`NOT VALID` → separate `VALIDATE`); keep quoted-post hydration separate unless schema/cache is verified. Prefer isolated DB checks; **never** apply prod migrations or delete real accounts/files to validate a review; state what remains unverified.
- **Async & completeness**: Late responses must not restore discarded drafts, cleared room/CW, superseded searches, or prior account state (trace invalidation/unmount via cancellation or generation checks; check keyed-component resets first). Failed refresh ≠ deleted/invisible posts. Respect RPC batch limits and paginate when all rows are required; filter/sort the full intended candidate set before page boundaries with stable tie-breaking. Partial count failures must not become 0 or false reaction states; new replies must stay reachable after refreshing an open thread.
