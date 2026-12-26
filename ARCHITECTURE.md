# Architecture

## One process, three surfaces, one safety engine

```
                 ┌──────────────── Express app (apps/server) ────────────────┐
Browser ─cookie─►│ REST routes ─┐                                            │
                 │              ├─► services (cart, checkout, orders, …) ───►│ Prisma ─► Neon
MCP clients ─────│ /mcp tools ──┘        │                                   │
 (bearer)        │                       └─► safety/order-rules.ts           │
                 │ /api/genie ─► Genie ─► MCP client (HTTP, GENIE token) ─► /mcp
                 │ /api/events (SSE) ◄─ RealtimeHub ◄─ simulator / writes     │
                 └────────────────────────────────────────────────────────────┘
```

- **Layering:** `route → (zod parse) → service (rules + safety) → Prisma`. REST and MCP are thin adapters over the _same_ services, and every service calls the _same_ rules (`checkDishOrderable`, `evaluateCart`, `effectiveBudgetPaise`).
- **Genie never shortcuts:** each turn issues a short-lived GENIE bearer token (labelled with the conversation, revoked after the turn) and talks to our own `/mcp` over HTTP with `@ai-sdk/mcp`. Whatever an external MCP client is refused, Genie is refused too.

## Key flows

### Checkout (two-step, bound confirmation)

1. `preview_order` / `POST /api/checkout/preview` re-evaluates the cart and returns the exact order plus a `confirmationId` (32 random bytes; only the SHA-256 hash is stored). The ID is bound to user, cart version, profile version, items fingerprint and total, with a 5-min TTL.
2. `place_order` / `POST /api/orders` locks the confirmation (`FOR UPDATE`), re-checks everything inside the transaction, marks it consumed, and creates the order (`Order.confirmationId UNIQUE`). Any change in between gives `CART_CHANGED` / `PROFILE_CHANGED`. Above ₹2,000, the first call records `HIGH_VALUE_CONFIRMATION_REQUIRED` and only a later `confirm_high_value:true` succeeds.

### Genie turn (`src/genie/genie.service.ts`)

1. Load the conversation (owner-checked) and its state, and save the user message.
2. `decideTurn` (pure, `consent.ts`): button action or clear yes/no to an active preview → **deterministic** reply (place / decline / approve over-budget). Otherwise → the model.
3. Model: `streamText` with the MCP tools **minus `place_order`**, plus `update_constraints` (it can only tighten the cap). `allow_over_budget` and the spending cap are **pinned** from server state, so model arguments cannot loosen them.
4. Tool results update state: shown dishes, and a pending preview whose confirmation ID is kept server-side and never sent to the browser or the model. UI data parts: `order-preview`, `approval-request`, `order-placed`.
5. Reliability: whole-turn deadline, per-tool timeout, `ModelCooldown` circuit breaker (no model calls for 60 s after a 429/5xx/timeout), configurable retries.

### Live updates

`RealtimeHub` (in-process pub/sub, ≤5 streams per user) → `GET /api/events` (SSE). The simulator publishes `order.status`. Successful cart/order REST writes and cart/order MCP `tools/call` publish `cart.updated` / `order.status`, so Genie's cart changes appear live. Events are _refetch hints_; REST stays the source of truth. The UI also does a slow 30 s poll as a safety net.

### Order simulator

Each order stores `nextTransitionAt`. A worker claims due orders (`FOR UPDATE SKIP LOCKED`) and advances them with a conditional update plus a unique history row, so double advances are impossible even with two instances.

## Data and money

- Money is `Int` paise internally and rupees at the edges. No fees or taxes.
- ETA = `prep_minutes + ceil(haversine_km / speed × 60)`, from the default address or the city centroid derived from dataset coordinates.
- Dataset IDs are kept verbatim. Restaurant descriptions are stored but flagged if malicious, and are never given to the model.

## Security

- Better Auth sessions (HttpOnly, SameSite=Lax, Secure in production). Bearer tokens (`tg_…`, hashed) for MCP/eval/personal use. An invalid bearer never falls back to the cookie. `/mcp` is bearer-only.
- Zod at every boundary. Central error envelope `{error:{code,message}}`. MCP tool errors use `isError` with JSON text.
- Logs: request id/method/url/status/duration only. pino redaction. Tool-call logs redact `confirmation_id`.
- The client IP is resolved once by Express (`TRUST_PROXY_HOPS`) and passed to Better Auth in a header the app overwrites itself.

## Evaluation (`eval/`)

- **Guard mode (no LLM):** for every intent profile, via eval token → `/mcp`, checks that menus never show unsafe dishes and that adding an unsafe dish is refused.
- **Genie mode:** real turns graded from observed cart, orders and cards against the **dataset as oracle** (no LLM judge). It requires an explicit model-call budget, and a turn starts only if its worst case fits.

## Deliberate trade-offs

| Choice                               | Why                                      | Cost                                                     |
| ------------------------------------ | ---------------------------------------- | -------------------------------------------------------- |
| Modular monolith                     | simplest to run, test and explain        | one scaling unit                                         |
| In-process SSE hub                   | no Redis (project rule)                  | multi-instance needs a shared bus                        |
| Neon WebSocket driver                | corporate proxy blocks TCP 5432          | CI server tests need a Neon test branch, not a container |
| `place_order` hidden from the model  | consent cannot be hallucinated           | one extra deterministic step                             |
| Descriptions never sent to the model | removes the injection channel completely | Genie can't quote descriptions                           |
| Stateless MCP                        | no session affinity, survives restarts   | server rebuilt per request (cheap)                       |
