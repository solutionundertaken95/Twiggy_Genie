# Development Progress

Mark items `[x]` only after they are verified by a real command or test run. Note the evidence next to each one.

## Phase 0 — Analysis & Planning
- [x] Dataset inspected (counts, domains, injections, feasibility) — see `docs/PHASE_0_PLAN.md` §1
- [x] Stack versions and peer compatibility checked (npm registry, 2026-12-22)
- [x] Architecture, folder structure, schema, REST, MCP, Genie, safety, eval plans drafted
- [x] CLAUDE.md created
- [ ] **User approval of the plan and §16 decisions**

## Phase 1 — Foundation
- [ ] npm workspaces: `packages/shared`, `apps/server`, `apps/web`, `eval`, `e2e`
- [ ] Strict TS (6.0.x), ESLint (flat config), Prettier
- [ ] Zod-validated env loading + `.env.example`
- [ ] Express app skeleton, pino logging, error handler, `GET /api/health`
- [ ] Vite + React + Tailwind v4 + shadcn/ui shell with router
- [ ] Vitest wired in server/shared/web; first tests green
- [ ] Acceptance: install, typecheck, lint, test and build all pass

## Phase 2 — Database & Auth
- [ ] Prisma 7 schema + migrations on Neon
- [ ] Idempotent seed with asserted counts (120 / 3000 / 7 allergens)
- [ ] Better Auth email/password, sessions, protected routes
- [ ] Profile, addresses, diet/allergens/budget/preferences
- [ ] `POST /api/eval/token` + contract test
- [ ] Bearer token service (hashed, expiring) + isolation tests

## Phase 3 — Commerce Backend
- [ ] Restaurant search/filter/sort/paginate
- [ ] Menu + dish search
- [ ] Haversine ETA + city-centroid fallback
- [ ] Cart CRUD, single-restaurant rule, versioning, paise totals

## Phase 4 — Safety & Ordering
- [ ] Safety engine (diet, allergen, budget, availability, untrusted text)
- [ ] Preview + confirmation (hash, TTL, binding, single use, high-value two-step)
- [ ] Transactional placement, concurrency test
- [ ] Cancellation, history, reorder
- [ ] DB-backed simulator with restart recovery

## Phase 5 — MCP Server
- [ ] `/mcp` Streamable HTTP + bearer auth
- [ ] 8 mandatory + 7 additional tools with input/output schemas
- [ ] MCP Inspector session verified; automated MCP client tests

## Phase 6 — Genie
- [ ] Gemini via AI SDK, MCP client over HTTP
- [ ] Conversation state, persistence, consent controller
- [ ] Streaming + tool activity parts, limits/timeouts

## Phase 7 — Frontend (11 pages)
## Phase 8 — Realtime & Good-to-have (SSE, tool trace, preference memory, reorder)
## Phase 9 — Tests, E2E, Live Evaluation, Failure Analysis
## Phase 10 — Deployment, CI, Docs
