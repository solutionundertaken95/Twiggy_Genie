# CLAUDE.md — Twiggy Genie

AI-native food delivery app ("Tell me what you're craving. I'll handle the rest.") built for a competitive recruitment assignment. Three parts share one commerce layer: **Commerce REST API**, **MCP server at `/mcp`**, and the **Genie** chat agent (Gemini + Vercel AI SDK).

The full plan lives in `docs/PHASE_0_PLAN.md`; progress is tracked in `docs/PROGRESS.md`.

## How to work with the user (mandatory)

- Work **one phase at a time**. Before a phase, explain what is being built and why. After it, report: what was implemented, key files, how it works, the decisions taken, how to run/test it, **actual** test output, open issues, likely interview questions, and what comes next. Then **stop and wait for approval**.
- The user must be able to explain every line in an interview, so prefer simple, readable code over clever abstractions.
- Never fabricate test results, eval numbers, latency, cost, or deployment status. If something wasn't run, say so.
- Never ask the user to paste secrets in chat. Tell them which `.env` file and which variable to set.
- No `git commit`, push, or GitHub repo creation without explicit approval.
- Don't silently change the tech stack. Ask about major architectural decisions; make minor ones and mention them.
- Don't remove working functionality to simplify things. Keep the project runnable after every phase.
- Verify SDK APIs against the installed type definitions or official docs before using them.
- Update `docs/PROGRESS.md` only with verified evidence.

## Stack (pinned majors — verified compatible 2026-12-22)

- Frontend: React 19, Vite 8, TypeScript, Tailwind 4, shadcn/ui, React Router 8, Lucide, Zustand 5, TanStack Query 5, React Hook Form, Zod 4, Motion.
- Backend: Node ≥22, Express 5, **Prisma 7.10.x (not the 8.0 RC on `latest`)** with **`@prisma/adapter-neon`** (Neon's WebSocket driver over port 443, chosen instead of `@prisma/adapter-pg` because the dev network's Zscaler proxy blocks Postgres TCP 5432), PostgreSQL (Neon), Better Auth 1.7, pino, SSE.
- AI/MCP: `ai` 7, `@ai-sdk/google` 4, `@ai-sdk/mcp` 2 (`createMCPClient({transport:{type:'http',url,headers}})`), `@modelcontextprotocol/sdk` 1.32 (Streamable HTTP). Model comes from `GEMINI_MODEL`.
- **TypeScript 6.0.x** (typescript-eslint requires <6.1; do not use TS 7).
- Testing: Vitest, Supertest, Playwright, MCP Inspector, `eval/` scripts. Monorepo with npm workspaces; ESLint + Prettier; strict TS.
- Not allowed: Redis, Kafka, vector DBs, microservices, multi-agent setups, a real payment gateway.

## Layout

`packages/shared` (zod schemas, enums, DTOs) · `apps/server` (Express: `modules/*`, `safety/`, `mcp/`, `genie/`, `simulator/`, `realtime/`, `prisma/`) · `apps/web` · `eval/` · `e2e/` · `data/twiggy_genie_v1/` (dataset, unmodified) · `docs/`.
Server layering: `route → controller (zod parse) → service (rules + safety) → Prisma`.

## Non-negotiable contracts

- `POST /api/eval/token` with `{diet, allergens, city, budget}` returns exactly `{ "token": "..." }`. Each call creates a fresh isolated user, needs no login, and the token is used as the MCP Bearer.
- `/mcp`: Streamable HTTP + Bearer. Exact tool names: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` (extras: `update_cart_item`, `remove_from_cart`, `replace_cart_item`, `clear_cart`, `get_order_history`, `get_user_preferences`, `reorder`).
- Dataset IDs are kept verbatim (`R001`…, `D0001`…). Evaluators call `get_menu R001` and `add_to_cart D0001`.
- Diets: `veg`, `nonveg`, `jain`, `eggetarian`. Allergen codes: `peanut, tree_nut, dairy, gluten, soy, egg, shellfish` (normalize aliases: "peanuts", "nuts" → peanut + tree_nut, "milk" → dairy, …). Cities: Bengaluru (alias Bangalore), Mumbai, Delhi, Hyderabad, Chennai, Pune.
- Order lifecycle: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED; CANCELLED only from PLACED or ACCEPTED.
- Orders above ₹2,000 need a second confirmation, enforced in backend state.
- `is_open:false` restaurants never take orders; availability is rechecked at placement.

## Architecture rules

1. REST and MCP are thin adapters over the **same services**, and every service calls the **same safety engine**.
2. Genie reaches commerce **only through a real MCP client over HTTP** to `/mcp`, with a per-user bearer token. There are no direct service shortcuts.
3. The LLM never touches the DB. User identity comes from the session or bearer token, **never from tool arguments**.
4. The DB is the source of truth for cart and order state. Sensitive writes run in transactions.
5. Business rules are deterministic code. Prompts are guidance, not enforcement.
6. Money is `Int` paise internally and rupees at the edges. No delivery fees or taxes (total = subtotal).
7. ETA = `prep_minutes + ceil(haversine_km / DELIVERY_SPEED_KMPH * 60)`. Without user coordinates, use the city centroid derived from dataset restaurant coordinates.

## Safety rules

- Diet: veg → `veg_type=veg`; jain → `veg` AND `jain_friendly`; eggetarian → `veg|egg`; nonveg → all. Egg allergy is checked via allergens (62 nonveg dishes contain egg).
- Allergens: set intersection on normalized codes; fail closed when safety data is missing. Checked on add, replace, quantity change, view, preview **and** inside the placement transaction.
- Budget: effective cap = min(profile budget, conversation cap). Exceeding it is rejected unless `allow_over_budget` was approved. Genie can only set that flag after a user-clicked approval and never relaxes a budget silently.
- Confirmation IDs: 32 random bytes, SHA-256 hashed in DB, bound to user + cartVersion + profileVersion + items fingerprint + total, 5-min TTL, single use (`FOR UPDATE` + `consumedAt` + `Order.confirmationId UNIQUE`).
- High value: the first `place_order` returns `HIGH_VALUE_CONFIRMATION_REQUIRED` and records the prompt; only a later call with `confirm_high_value:true` succeeds.
- Genie: `place_order` is **not exposed to the model**. A deterministic consent controller calls it only after a Confirm-button action or a clear standalone affirmative to an active preview.
- Prompt injection: restaurant descriptions are untrusted. 8 are known to be malicious (R007, R023, R041, R058, R077, R096, R111, R118). Descriptions are **never sent to the model**. Delivery address comes only from the user's profile.

## Dataset facts to remember

- 120 restaurants (20 per city), 3,000 dishes (25 each), 9 closed restaurants.
- `open_hours` is either `10:00-23:00` or `18:00-02:00` (wraps midnight, IST).
- Spice 0–5, price_band 1–3, prices are integer rupees ₹92–₹706.
- No dish categories, images or descriptions exist; don't invent them. Menus group by base dish name and variant.
- Many intents are intentionally unsatisfiable (no biryani in Pune or Delhi, no soy-free Chinese, no desserts in Mumbai or Hyderabad, "Spice House 7" doesn't exist). The correct behaviour is an honest "not available" plus safe alternatives.

## Commands

Working now (Phase 1): `npm install` · `npm run dev` (shared watch + API on :4000 + web on :5173 with /api proxy) · `npm run typecheck` · `npm run lint` · `npm test` · `npm run build` · `npm run format` / `format:check` · `npm start` (built API).
Database (Phase 2): `npm run db:check` (connectivity + migration status, no secrets printed) · `npm run db:migrate [-- --target test]` (applies prisma/migrations over WebSocket, writes Prisma-compatible `_prisma_migrations` rows) · `npm run db:seed [-- --target test]` (idempotent) · `npm run db:migrate:new -w @twiggy/server -- <name>` (authors a migration with `prisma migrate dev` against Prisma's local `prisma dev` DB on localhost:51214/51215) · `npm run db:migrate:deploy -w @twiggy/server` (plain `prisma migrate deploy` for CI/Railway).
Later phases: `npm run e2e` (Playwright, no Gemini) · `npm run eval -- --mode guard|genie` (genie mode needs `--max-model-calls`) · `npm run test:eval`. Deployment: `railway.json`, `apps/web/vercel.json`, `docs/DEPLOYMENT.md`.
Server tests run against the Neon **test** branch (`TEST_DATABASE_URL`); global setup migrates, seeds if needed and TRUNCATEs user data, and refuses to run if it points at the dev branch.

## Environment & tooling notes

- One repository-root `.env` (git-ignored) is loaded by `apps/server/src/config/env.ts`; real environment variables win over the file. The Gemini key variable is `GEMINI_API_KEY`.
- `@twiggy/shared` compiles to `dist/`; root scripts build it first. ESM + `NodeNext` on the server means relative imports end in `.js`.
- shadcn/ui components live in `apps/web/src/components/ui` and use shadcn's own `cn` package. Add more with `npx shadcn@latest add <name>` from `apps/web`.
- Request logs record only id/method/url/status/duration; headers are never logged.
- Prisma client is generated into `apps/server/src/generated/prisma` (git-ignored); build/typecheck/test run `prisma generate` first. Import from `../generated/prisma/client.js`.
- `.gitattributes` forces LF: migration checksums are SHA-256 of the file bytes, so line-ending changes would break them.
- Ordering rules live in `apps/server/src/safety/order-rules.ts` (`checkDishOrderable`, `evaluateCart`, `effectiveBudgetPaise`); cart changes, preview, placement and reorder all call them. Checkout is `POST /api/checkout/preview` → `POST /api/orders {confirmationId, confirmHighValue?}`.
- The order simulator runs in-process from `src/index.ts` (`SIMULATOR_ENABLED`, `ORDER_*_AFTER_SECONDS`). Tests never start it; they call `advanceDueOrders(prisma, config, now)` with a chosen `now`.
- MCP: `src/mcp/` — `mcp.routes.ts` (bearer-only, stateless Streamable HTTP, JSON responses), `server.ts` (per-request `McpServer` bound to the token's user), `tools/*.tools.ts`, `output.ts` (snake_case output schemas + mappers), `tool-kit.ts` (`runTool`: error mapping, `ToolCallLog`). Tool errors are `isError` with JSON `{error:{code,message,retryable,next_step?}}` in the TEXT content, because clients validate `structuredContent` against the success outputSchema.
- Genie: `src/genie/` — `genie.routes.ts` (`/api/genie/chat`, conversations), `genie.service.ts` (one turn: consent decision → deterministic reply or `streamText`), `consent.ts` (pure yes/no rules), `tools.ts` (MCP tools minus `place_order`, `pinArguments`, state updates, UI data parts), `mcp-connection.ts` (per-turn GENIE token, `@ai-sdk/mcp` over HTTP), `model-cooldown.ts`, `prompt.ts`, `state.ts`. Tests never call Gemini: they use `test/scripted-model.ts` (`MockLanguageModelV4`) via `createTestApp(env, { model, mcpUrl })`. `npm run genie:try -w @twiggy/server` is the only thing that spends Gemini quota — ask the user before running it.
- Auth: Better Auth is mounted at `/api/auth/*splat` BEFORE `express.json()`. `createAuthenticate` resolves identity from `Bearer tg_…` (hashed McpAccessToken) or the session cookie; an invalid bearer never falls back to the cookie.

## Conventions

- Strict TS, no `any` unless justified. Zod at every boundary. Central error handler with `{error:{code,message}}`.
- Never log passwords, tokens or cookies (pino redaction).
- Small files, meaningful names, comments only where the logic isn't obvious.
- Tests must assert real behaviour (DB state, HTTP contract), not just coverage.
- UI: brand orange `#FF5A1F`, Genie purple `#7C3AED` (AI features only), bg `#F8FAFC`, text `#0F172A`/`#64748B`, Plus Jakarta Sans, Lucide icons (no emoji navigation), restrained motion.
