# Twiggy Genie

> "Tell me what you're craving. I'll handle the rest."

An AI-native food delivery app. Three surfaces share **one commerce layer and one safety engine**:

| Surface                  | What it is                                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Commerce REST API**    | Express 5: catalogue, cart, checkout, orders, profile, SSE                                                                                                                       |
| **MCP server** at `/mcp` | Streamable HTTP and Bearer auth, 15 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` + extras) |
| **Genie**                | Gemini chat agent (Vercel AI SDK) that reaches commerce **only through a real MCP client over HTTP**                                                                             |

The web app (React 19) has 11 pages: browse, cart, checkout, live order tracking, profile, MCP tokens and the Genie chat.

## Safety guarantees (enforced in code, not prompts)

- **Diet and allergens** are checked on add, replace, quantity change, view, preview **and inside the placement transaction**. Unsafe dishes are never shown. Missing safety data fails closed.
- **Budget**: cap = min(profile budget, conversation cap). Going over needs an explicit user click.
- **Consent**: Genie's model never sees `place_order`. A deterministic controller places an order only after a Confirm click (or a clear "yes" to an active preview). Orders above ₹2,000 need a second confirmation, enforced in backend state.
- **Confirmation IDs**: single-use, SHA-256 hashed, 5-min TTL, bound to the user, the cart version, the profile version, the items and the total.
- **Prompt injection**: restaurant descriptions (8 are malicious) are never sent to the model. The delivery address comes only from the profile.
- **Identity** comes from the session or bearer token, never from tool arguments.

## Quick start

Requirements: Node ≥ 22.12 and a Neon project (dev and test branches).

```bash
npm ci
cp .env.example .env          # fill in DATABASE_URL, DIRECT_DATABASE_URL, TEST_DATABASE_URL,
                              # BETTER_AUTH_SECRET, GEMINI_API_KEY (optional)
npm run db:migrate && npm run db:seed
npm run dev                   # API on :4000, web on :5173 (proxying /api)
```

Without `GEMINI_API_KEY` everything works except Genie (503 `GENIE_UNAVAILABLE`).

## Evaluator contract

```bash
curl -X POST http://localhost:4000/api/eval/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bangalore","budget":500}'
# → {"token":"tg_..."}  (fresh isolated user, 24 h)
```

Use the token as `Authorization: Bearer <token>` on `POST /mcp`. Dataset IDs are verbatim (`get_menu R001`, `add_to_cart D0001`).

## Scripts

| Command                                                                              | Purpose                                                         |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `npm run dev`                                                                        | shared watch + API + web                                        |
| `npm run typecheck` / `lint` / `format:check` / `build`                              | static checks                                                   |
| `npm test`                                                                           | all workspace tests (server tests use the Neon **test** branch) |
| `npm run e2e`                                                                        | Playwright smoke (desktop and mobile; no Gemini calls)          |
| `npm run eval -- --mode guard`                                                       | safety-floor eval over all 40 intents via `/mcp` (no LLM)       |
| `npm run eval -- --mode genie --intents 1-5 --max-model-calls 20 --steps-per-turn 4` | live Genie eval with a hard model-call budget                   |
| `npm run test:eval`                                                                  | eval grading unit tests                                         |
| `npm run genie:try -w @twiggy/server`                                                | 5-turn live Genie check (spends Gemini quota)                   |
| `npm run db:check` / `db:migrate` / `db:seed`                                        | database                                                        |

## Docs

- [ARCHITECTURE.md](ARCHITECTURE.md): design, data flow, decisions
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Neon + Railway + Vercel steps
- [INTERVIEW_PREPARATION.md](INTERVIEW_PREPARATION.md): likely questions and answers
- [docs/PROGRESS.md](docs/PROGRESS.md): phase-by-phase verified evidence
- [docs/PHASE_0_PLAN.md](docs/PHASE_0_PLAN.md): the original plan

## Stack

React 19, Vite 8, Tailwind 4, shadcn-style UI, React Router 8, TanStack Query 5, React Hook Form + Zod 4 · Node 22+, Express 5, Prisma 7.10 + `@prisma/adapter-neon`, Neon Postgres, Better Auth 1.7, pino · `ai` 7, `@ai-sdk/google` 4, `@ai-sdk/mcp` 2, `@modelcontextprotocol/sdk` 1.32 · Vitest, Supertest, Playwright.
