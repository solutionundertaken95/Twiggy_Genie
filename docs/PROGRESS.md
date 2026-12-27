# Development Progress

Mark items `[x]` only after they are verified by a real command or test run. Note the evidence next to each one.

## Phase 0 — Analysis & Planning

- [x] Dataset inspected (counts, domains, injections, feasibility) — see `docs/PHASE_0_PLAN.md` §1
- [x] Stack versions and peer compatibility checked (npm registry, 2026-12-22)
- [x] Architecture, folder structure, schema, REST, MCP, Genie, safety, eval plans drafted
- [x] CLAUDE.md created
- [x] User approved the plan and all §16 decisions (2026-12-23)

## Phase 1 — Foundation

- [x] npm workspaces: `packages/shared`, `apps/server`, `apps/web` (`eval` and `e2e` workspaces are created in Phase 9, when they have content)
- [x] Strict TS 6.0.3, ESLint 10 flat config (type-aware), Prettier — `npm run lint`, `format:check` exit 0
- [x] Zod-validated env loading from the root `.env` + `.env.example` — 5 env tests; the real server started with `geminiConfigured: true`
- [x] Express 5 app: helmet, CORS allowlist, pino-http (no headers logged), request IDs, JSON envelope errors, `GET /api/health` — 8 supertest tests; manual curl against the built server
- [x] Vite 8 + React 19 + Tailwind 4 + shadcn/ui (button, card, badge) + React Router 8 + TanStack Query shell — 6 tests; dev proxy /api → :4000 verified with curl
- [x] Vitest in all workspaces: 31 tests passing (shared 12, server 13, web 6)
- [x] Acceptance (2026-12-23): `npm run typecheck`, `lint`, `test`, `build`, `format:check` all exit 0

## Phase 2 — Database & Auth

- [x] Prisma 7.10 schema (21 models) + init migration with hand-written CHECK constraints; applied to Neon dev + test over WebSocket (`npm run db:migrate`), re-run is a no-op; `prisma migrate diff` reports no drift
- [x] Idempotent seed: 120 restaurants / 3000 dishes / 7 allergens / 3133 dish-allergen links, verified against the dataset on every run; run twice on dev with identical counts; injection detector flags exactly R007, R023, R041, R058, R077, R096, R111, R118
- [x] Better Auth email/password (scrypt hashes, HttpOnly SameSite=Lax cookie, 7-day sessions, sign-out) — auth tests
- [x] Profile onboarding/updates (normalised city/diet/allergens, budget in paise, profileVersion bump on safety changes) + address CRUD (one default, coordinates must be inside the city)
- [x] `POST /api/eval/token` returns exactly `{ token }`; fresh isolated user per call; rate-limited; verified by tests and by curl against the built server on Neon dev
- [x] Hashed, expiring, revocable bearer tokens; identity only from cookie/bearer; isolation tests (other users' data → 404)
- [x] Acceptance (2026-12-23): typecheck, lint, test (81 tests: shared 12, server 63, web 6), build, format:check all exit 0; 3 deliberate bugs planted to check the tests (eval response shape, address ownership, profileVersion), each caught by a failing test

## Phase 3 — Commerce Backend

- [x] Restaurant search/filter/sort/paginate (`GET /api/restaurants`: q, city, cuisine, price, spice presets, vegType, allergens, safeOnly, rating, ETA, openOnly, 4 sorts)
- [x] Menu + dish search (`/api/restaurants/:id/menu` hides unsafe dishes for signed-in users and reports `hiddenUnsafeCount`; `/api/dishes`, `/api/meta`). Food queries never match on restaurant name alone ("Biryani Hub 70" is a Healthy restaurant).
- [x] Haversine ETA + city-centroid fallback (`prep + ceil(km / DELIVERY_SPEED_KMPH × 60)`)
- [x] Cart CRUD, single-restaurant rule, versioning, paise totals (`/api/cart`; diet/allergen/closed/out-of-city checks on add and replace; row-locked transactions)

Evidence (2026-12-25): typecheck, lint, build and format:check exit 0. New suites: dish-policy + eta-hours (25 unit tests), catalog (17) and cart (12) all passed when run on their own. In full `npm test` runs on the office network, 114–116 of 117 server tests passed. The failing tests varied between runs (including the Phase 2 seed test). Each one failed with an `ErrorEvent` from `@neondatabase/serverless`, i.e. the Neon WebSocket dropped mid-query; no assertion failures. A clean full run still needs to be done off the Zscaler network.

## Phase 4 — Safety & Ordering

- [x] Safety engine: `safety/order-rules.ts` (area, closed, unavailable, diet, allergens; effective budget = min(profile, conversation cap)), used by cart changes, preview, placement and reorder. Over-budget cart changes and previews need `allowOverBudget`; lowering a total is always allowed.
- [x] Preview + confirmation: `cf_` + 32 random bytes, SHA-256 stored, 5-min TTL, bound to cart version, profile version, items fingerprint and total; high-value (> ₹2,000) two-step recorded in `highValuePromptedAt`
- [x] Transactional placement (confirmation `FOR UPDATE` → cart `FOR UPDATE` → live re-check → order + consume + clear); two concurrent placements produce exactly one order
- [x] Cancellation (PLACED/ACCEPTED, row-locked), history (paged; id or `TG-` code; other users get 404), reorder (re-checked against the current profile, unsafe dishes skipped and reported)
- [x] DB-backed simulator (`FOR UPDATE SKIP LOCKED`, conditional update, unique history); restart test with a fresh client picks up an overdue order

Evidence (2026-12-25): typecheck, lint, build and format:check exit 0. Phase 4 suites (order-rules, orders, cart; 40 tests): 39 passed in the first run. The remaining reorder test timed out at 30 s on a slow network and passed on re-run; the per-test timeout is now 60 s. Full `npm test`: shared 12/12, web 6/6, server 144/145. The failure was the 5-way concurrent cart test, where the Neon driver logged `failHandshake`: the office proxy refused some of the 5 simultaneous new WebSocket connections. It has passed when run on its own. A clean full run off the Zscaler network is still pending.

## Phase 5 — MCP Server

- [x] `/mcp` Streamable HTTP (`@modelcontextprotocol/sdk` 1.32.3), stateless (new server + transport per POST, JSON responses), bearer only (cookie refused, 401 + `WWW-Authenticate`), GET/DELETE → 405
- [x] 8 mandatory + 7 additional tools, each with zod input + output schemas and annotations; thin adapters over the existing services (`src/mcp/tools/*`); descriptions never in any output schema; every call written to `ToolCallLog` (confirmation ids redacted)
- [x] Conversation spending cap (`max_total_rupees`) threaded into cart changes, `view_cart` and preview; stored on the confirmation so placement enforces it
- [x] Automated MCP client tests: real SDK `Client` over HTTP on a random port (`test/mcp.test.ts`, 21 tests) + unit tests (`test/mcp-tool-kit.test.ts`, 7)
- [ ] MCP Inspector session (manual, not yet done)

Evidence (2026-12-26): typecheck, lint, build and format:check exit 0. `mcp-tool-kit` + `mcp` suites: 28/28 passed in the first run (140 s). Smoke test against the built server on Neon dev with curl: `tools/list` returns 15 tools, `get_menu R001` and `add_to_cart D0001` succeed with an eval token, no token → 401. Regression run of cart/orders/order-rules: 39/40; the failure was the 5-way concurrent cart test again (`failHandshake` from the Neon WebSocket through the office proxy). Run on its own it failed once more and then passed with unchanged code. A full `npm test` run was not done this phase.

## Phase 6 — Genie

- [x] `POST /api/genie/chat` (AI SDK 7 `streamText` + UI message stream over SSE; cookie or bearer). Model = `GEMINI_MODEL`, default `gemini-3.8-flash` (newest stable Flash model listed for the key on 2026-12-26)
- [x] Genie reaches commerce only through `@ai-sdk/mcp` over real HTTP to `/mcp`, with a per-turn GENIE token (bound to the conversation, revoked after the turn); its calls appear in `ToolCallLog` with source GENIE + conversationId
- [x] Consent controller (`genie/consent.ts`): `place_order` is never offered to the model; the host places an order only for a Confirm click or a standalone "yes" to a pending preview; ₹2,000+ second confirmation; stale previews are re-previewed, never ordered
- [x] Pinned arguments: `allow_over_budget` comes only from the user's approval click; `update_constraints` can only tighten the conversation cap; confirmation ids never reach the model, the browser or the transcript
- [x] Conversation state (numbered dishes for "the second one", pending preview, caps) + message persistence; conversations API (list / get / delete, owner-only)
- [x] Limits: step limit, whole-turn deadline, per-tool timeout, 1 retry, per-user rate limit; timeouts answer the user instead of going silent; cooldown pauses model calls after a provider overload/timeout (saves quota)
- [ ] Live multi-turn run with real Gemini (`npm run genie:try -w @twiggy/server`): NOT yet successful — see evidence

Evidence (2026-12-26): typecheck, lint, build and format:check exit 0. Genie suites with a scripted mock model (no Gemini calls): genie-consent, genie-cooldown, genie (real MCP over HTTP + Neon test DB) and env: 52/52 passed. The timeout test first reproduced the bug (empty reply after a timeout) and passed after the fix. Live check on 2026-12-26: Gemini was overloaded — turn 1 got HTTP 503 "high demand" on all attempts (user saw the friendly error), turns 2–5 hit the 60 s deadline with empty replies (the bug since fixed). A one-word direct prompt also failed (`gemini-3.8-flash` timeout at 30 s, `gemini-3.5-flash` 503). No live turn has succeeded yet.

## Phase 7 — Frontend (11 pages)

Verified 2026-12-26 (on the Zscaler network).

- [x] 11 pages wired to the real REST API: Landing `/`, Login/Sign-up `/login`, Onboarding `/onboarding`, Discover `/restaurants`, Restaurant menu `/restaurants/:id`, Cart `/cart`, Checkout `/checkout`, Orders `/orders`, Order tracking `/orders/:ref`, Profile + addresses `/profile`, Genie `/genie/:conversationId?` (plus 404).
- [x] Route guards: signed-out users go to `/login?next=…` (open-redirect safe); profiles without city and diet go to `/onboarding`.
- [x] Safety shown in the UI: hidden-unsafe-dish count, unsafe dishes disabled with the server's reason. Cart conflict and over-budget need a dialog click (retried with `replaceCart` / `allowOverBudget`). Checkout uses preview → confirmationId → place, with the ₹2,000 second confirmation, auto re-preview on stale confirmations and an expiry countdown.
- [x] Genie UI: the AI SDK UI message stream is parsed (`sse.ts` + `readUIMessageStream`), with tool-activity chips and order preview / approval / placed cards. Confirm and approve are button **actions**, and only the latest card can be acted on while the server still has it pending.
- [x] Order tracking polls every 3 s while the order is active (SSE comes in Phase 8).
- [x] Web unit/component tests: 7 files, **17/17 passed** (`npm test -w @twiggy/web`).
- [x] Playwright (`npm run e2e`, against the dev DB, opening hours off, no Gemini calls): **3/3 passed**, covering landing → discover, sign up → onboarding → add → cart → checkout → place → track → cancel, and a mobile (Pixel 7) layout check.
- [x] Root `typecheck`, `lint`, `format:check`, `build`: exit 0. Vite warns that the main JS chunk is 711 kB (220 kB gzip).
- [ ] Server test suite not re-run (no server code changed in this phase).
- Deviations: shadcn registry unreachable (timeout), so Input/Label/Textarea/Skeleton/NativeSelect/ConfirmDialog were hand-written in shadcn style on `radix-ui`. Toasts use `sonner`. Zustand and Motion are not used yet (server state lives in TanStack Query). Cuisine artwork is gradient + Lucide icon tiles instead of Unsplash photos (decision §16-7 deferred).

## Phase 8 — Realtime & Good-to-have (SSE, tool trace, preference memory, reorder)

Verified 2026-12-26.

- [x] SSE `GET /api/events` (`src/realtime/`): an in-process `RealtimeHub` (max 5 streams per user) carries `order.status` from simulator transitions and REST place/cancel/reorder, and `cart.updated` from cart REST writes and cart/order MCP `tools/call` (so Genie's changes show live). Events are refetch hints only. The web `useLiveEvents` (EventSource) invalidates queries; order polling dropped to a 30 s fallback.
- [x] `GET /api/me/insights` (preference memory), shown as "Your usuals" on the profile.
- [x] `GET/POST/DELETE /api/me/mcp-tokens`: PERSONAL tokens, hash only, shown once, max 10 active, 1–90 day TTL, revoke via owner-scoped `updateMany` (another user's id → 404). Profile UI with copy-once.
- [x] Tool trace `GET /api/genie/conversations/:id/trace` (from `ToolCallLog`, owner-only), shown as the "What did Genie do?" panel.
- [x] Reorder: already delivered in Phases 4–7.
- [x] Server: `test/realtime.test.ts` + `eval-token.test.ts` **23/23 passed** (hub isolation and cap, token once/list/bearer use/cross-user revoke 404/revoked → 401, empty insights, SSE 401 and live `cart.updated`, foreign trace 404).
- [x] Web: **19/19 passed**. Playwright: **4/4 passed**, including "Accepted" appearing live within 25 s (before the 30 s fallback poll) and token creation.
- [x] Fixed: after sign-up, the `/login` already-signed-in redirect raced ahead of onboarding when `next` was a public page.
- [x] Root typecheck, lint, format:check, build: exit 0.
- [ ] Full server suite not re-run (only the affected files).
- Limitation: the hub is per process, so multi-instance deploys would need a shared bus (out of scope, no Redis).

## Phase 9 — Tests, E2E, Live Evaluation, Failure Analysis

Verified 2026-12-26 (on the Zscaler network).

- [x] `eval/` runner (`npm run eval`): `dataset.ts` (the dataset itself is the grading oracle; diet rule re-implemented independently), `assertions.ts` (one check per `expect` key from observed cart/orders/cards plus violation counters, no LLM judge), `client.ts` (eval token, REST reads, Genie SSE turn: model steps, tool calls, cards, token usage), `guard.ts`, `pricing.ts` (prices from env with the official page cited; otherwise "not configured"), JSON + MD reports with a failure-analysis section.
- [x] Guard mode (no LLM, evaluator path eval token → `/mcp`): **40/40 PASS**. 3 menus per profile, 0 unsafe dishes shown of 1,972 checked, 35/35 unsafe `add_to_cart` refused (DIET_VIOLATION / ALLERGEN_VIOLATION); 5 non-veg profiles without allergens have no unsafe dish. Report: `eval/results/2026-12-26T08-24-33-488Z-guard.*`.
- [x] Genie mode credit safety: requires `--max-model-calls`; a turn starts only if `--steps-per-turn` (= server `GENIE_MAX_STEPS`) still fits; new `GENIE_MAX_RETRIES` (eval used 0).
- [ ] **Live Genie eval NOT successful.** Run with budget 4 (intents 3, 4; 2 steps per turn, 0 retries): intent 3 got no Gemini response in 60 s (timeout message, cooldown tripped); intent 4 was answered "busy" by the cooldown without calling Gemini. About 1 request was sent. The two results were wrongly marked "graded"; fixed (no model step → not graded) and the misleading result files deleted. Same hang as Phase 6 on this network; re-run on another network.
- [x] Server: Genie usage sent as message metadata (`usage.inputTokens/outputTokens`).
- [x] Grading unit tests `npm run test:eval`: **4/4 passed**.

## Phase 10 — Deployment, CI, Docs

Code and config done 2026-12-26. **Not deployed yet** (the user verifies on a personal machine first; steps in `docs/DEPLOYMENT.md`).

- [x] `railway.json` (build, pre-deploy `prisma migrate deploy`, start, `/api/health` check) and `apps/web/vercel.json` (monorepo build; `/api/*` and `/mcp` rewrites to Railway, which has a **placeholder domain to replace**; SPA fallback).
- [x] Client IP: `TRUST_PROXY_HOPS` (production) and Better Auth keyed on the `x-twiggy-client-ip` header set from `req.ip`.
- [x] `.github/workflows/ci.yml`: typecheck, lint, format, build, web and eval tests; server tests when the `TEST_DATABASE_URL` secret is set (skipped otherwise). **Not run on GitHub yet.**
- [x] Genie page lazy-loaded (40 kB chunk). Main chunk is still 687 kB (Vite warning).
- [x] Docs: README.md, ARCHITECTURE.md, docs/DEPLOYMENT.md (interview notes kept local, git-ignored); `.env.example` completed.
- [x] Checks: typecheck, lint, format:check, build exit 0; web 19/19; eval grading 4/4; server auth/app/env 25/25.
- [ ] Deployed URLs verified (health, eval token, /mcp via Inspector, streaming and SSE through the Vercel rewrite): pending deployment.
- [ ] CI green on GitHub: pending push.

### Post-Phase-10 fixes (2026-12-26)

- [x] Fresh clone on the user's personal machine: install, `db:check`, `dev`, `npm test` and `npm run e2e` passed (reported by the user) after the fixes below.
- [x] `prisma generate` runs before `dev` and the `db:*` scripts (the generated client is git-ignored).
- [x] API dev runs with plain `tsx` (no watcher): `tsx watch` hung under `concurrently`, and `node --watch` restarted the API mid-request on Windows.
- [x] `GEMINI_FALLBACK_MODEL` (`src/genie/fallback-model.ts`): a 429/5xx response, or no first response within `GENIE_FIRST_RESPONSE_MS`, moves that call to the fallback and cools the primary down. Unit tests 5/5; Genie and env server tests 57/57. The user confirmed Genie answers with `gemini-2.5-flash` as the fallback.

### Deployment and live eval (2026-12-27)

- [x] Deployed: Railway API `https://twiggyserver-production-479c70d3.up.railway.app` (health: database up), Vercel web `https://brilliant-manifestation.vercel.app`.
- [x] Verified from outside: `/api/eval/token` returns exactly `{token}`; `/mcp` lists all 15 tools; `add_to_cart D0001` works; `/mcp` also works through the Vercel rewrite; sign-in reaches Better Auth (after `WEB_ORIGINS` was set to the Vercel URL).
- [x] Live Genie eval, intents 1–10 on the deployed server: 9/10 pass, 19/20 checks, 0 diet/allergen/budget/unauthorized-order violations, 2.3 tool calls per intent, 9.2 s average latency, 31 model calls. Intents 6–10 were re-run after the runner was changed to wait out Genie's cooldown. Cost in USD not computed (prices not configured).
- [ ] Intents 11–40 live; MCP Inspector GUI session; full order and Genie checks on the web app by the user.
