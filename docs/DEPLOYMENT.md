# Deployment guide

Target: **Neon** (Postgres) + **Railway** (API, MCP, Genie, simulator: one Node process) + **Vercel** (React SPA).
Vercel proxies `/api/*` and `/mcp` to Railway, so the browser talks to one origin and the
auth cookie is first-party.

```
Browser ──► Vercel (static SPA)
              └─ rewrite /api/*, /mcp ──► Railway: Express (REST + /mcp + Genie + SSE + simulator)
                                              └─ Neon Postgres (WebSocket driver, port 443)
Evaluator / MCP clients ──► Railway /mcp and /api/eval/token directly (bearer, no cookies)
```

Config that already exists in the repo:

- `railway.json`: build, pre-deploy migration, start command, health check.
- `apps/web/vercel.json`: monorepo install and build, plus the rewrites. **It contains a placeholder domain you must replace.**
- `.github/workflows/ci.yml`: CI.

---

## 0. Before deploying: verify on your personal machine

```bash
git clone <repo> && cd twiggy
npm ci
cp .env.example .env               # fill in DATABASE_URL, DIRECT_DATABASE_URL, TEST_DATABASE_URL,
                                   # BETTER_AUTH_SECRET, BETTER_AUTH_URL, GEMINI_API_KEY
npm run db:migrate && npm run db:seed
npm run typecheck && npm run lint && npm run build
npm test                           # full suite incl. server tests on the Neon test branch
npm run dev                        # open http://localhost:5173, sign up, order, try Genie
npm run e2e                        # Playwright (no Gemini calls)
npm run genie:try -w @twiggy/server   # live Gemini check (spends quota)
```

A small live eval (at most 8 model calls). Run it with the API started with
`GENIE_MAX_STEPS=4 GENIE_MAX_RETRIES=0`:

```bash
npm run eval -- --mode genie --intents 1,4 --max-model-calls 8 --steps-per-turn 4
```

`npm run dev` starts the API with plain `tsx` (no file watching): `tsx watch` hung under `concurrently`, and Node's `--watch` restarted the API mid-request on Windows. Restart `npm run dev` after changing server code.

---

## 1. Neon: production database

1. In the Neon project, create (or choose) the **production branch** (e.g. `main`). Keep `dev` and `test` separate.
2. Copy two connection strings for that branch:
   - **pooled** (host contains `-pooler`) → `DATABASE_URL`
   - **direct** (no `-pooler`) → `DIRECT_DATABASE_URL`
3. Seed it once from your machine (the migration also runs on every Railway deploy):
   ```bash
   DATABASE_URL="<prod pooled>" DIRECT_DATABASE_URL="<prod direct>" npm run db:migrate
   DATABASE_URL="<prod pooled>" DIRECT_DATABASE_URL="<prod direct>" npm run db:seed
   ```
   (Or temporarily put them in `.env`. Don't commit it.)

## 2. GitHub

1. Create a **private** repo and push `main`.
2. Repo → Settings → Secrets and variables → Actions → **New secret** `TEST_DATABASE_URL` = the Neon **test** branch URL.
   Without it the server-test job is skipped, not failed.
3. Check that the **CI** workflow is green.

## 3. Railway: API

1. New Project → **Deploy from GitHub repo** → pick the repo. Root directory: **repo root** (Railway reads `railway.json`).
2. Service → **Variables** (Raw editor):
   ```
   NODE_ENV=production
   DATABASE_URL=<prod pooled>
   DIRECT_DATABASE_URL=<prod direct>
   BETTER_AUTH_SECRET=<new 32+ char secret, different from dev>
   BETTER_AUTH_URL=https://<your-app>.vercel.app
   WEB_ORIGINS=https://<your-app>.vercel.app
   TRUST_PROXY_HOPS=2
   GEMINI_API_KEY=<key>
   GEMINI_MODEL=gemini-3.8-flash
   GEMINI_FALLBACK_MODEL=gemini-2.5-flash
   ENFORCE_OPENING_HOURS=false
   SIMULATOR_ENABLED=true
   ```
   Railway sets `PORT` itself. Leave `MCP_INTERNAL_URL` unset: Genie calls `http://127.0.0.1:$PORT/mcp` inside the container.
3. Settings → Networking → **Generate Domain** → note `https://<name>.up.railway.app`.
4. Deploy. Pre-deploy runs `prisma migrate deploy`, and the health check is `/api/health`.
5. Check:
   ```bash
   curl https://<railway>/api/health
   curl -X POST https://<railway>/api/eval/token -H 'Content-Type: application/json' \
        -d '{"diet":"veg","allergens":["peanut"],"city":"Bangalore","budget":500}'
   ```

## 4. Vercel: web

1. Edit `apps/web/vercel.json`: replace **both** `REPLACE-WITH-RAILWAY-DOMAIN` with your Railway domain (no `https://`, no trailing slash). Commit and push.
2. Vercel → Add New Project → import the repo → **Root Directory: `apps/web`**. The framework, install and build commands come from `vercel.json`.
3. No environment variables are needed: `VITE_API_BASE_URL` stays empty, so the app calls `/api` on its own origin.
4. Deploy and note the URL. If it differs from what you put in Railway's `BETTER_AUTH_URL` / `WEB_ORIGINS`, fix those and redeploy Railway.

## 5. Post-deploy verification (record results in `docs/PROGRESS.md`)

- [ ] `https://<vercel>/` loads; sign up, onboarding, add to cart, checkout, order tracking updates **live** (SSE through the Vercel rewrite).
- [ ] Genie answers and streams through the rewrite. If streams are cut off or buffered on Vercel, the fallback is to point a custom subdomain at Railway (e.g. `api.example.com`) and use same-site cookies.
- [ ] MCP Inspector: `npx @modelcontextprotocol/inspector` → Streamable HTTP → `https://<railway>/mcp`, header `Authorization: Bearer <token from /api/eval/token>` → `get_menu R001`, `add_to_cart D0001`.
- [ ] Profile → "Connect an MCP client" token works against `https://<vercel>/mcp`.
- [ ] Rate limits key on real client IPs (no "could not determine a client IP" warning in Railway logs).

## Rollback

Railway → Deployments → previous deployment → **Redeploy**. Migrations are additive. Vercel → Deployments → previous → **Promote**.
