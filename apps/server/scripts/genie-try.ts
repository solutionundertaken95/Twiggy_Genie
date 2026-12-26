/**
 * Manual live check of Genie with the REAL Gemini model and the dev database.
 *   npm run genie:try -w @twiggy/server
 *
 * Starts the app in-process on a random port, creates a fresh evaluation user and plays a
 * short multi-turn conversation through POST /api/genie/chat, printing what Genie said,
 * which MCP tools it used and how long each turn took. It places one small order.
 * Costs a few Gemini calls, and stops at the first turn that fails so an outage
 * doesn't burn quota on the remaining turns. Prints no secrets.
 */
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { createAuth } from '../src/auth/auth.js';
import { loadConfig } from '../src/config/env.js';
import { createPrisma } from '../src/db/prisma.js';
import { createLogger } from '../src/lib/logger.js';

const TURNS = [
  "I'm craving a veg South Indian breakfast, something under ₹400",
  'add the first one to my cart',
  'looks good, show me the order summary',
  'yes',
  'where is my order?',
];

const config = { ...loadConfig(), LOG_LEVEL: 'warn' as const, SIMULATOR_ENABLED: false };
if (!config.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is not set in the root .env');
  process.exit(1);
}
const prisma = createPrisma(config.DATABASE_URL);
let mcpUrl = '';
const app = createApp({
  config,
  logger: createLogger(config),
  prisma,
  auth: createAuth(prisma, config),
  genie: { mcpUrl: () => mcpUrl },
});
const server = app.listen(0);
await new Promise<void>((resolve) => server.once('listening', () => resolve()));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
mcpUrl = `${base}/mcp`;
console.log(`Model: ${config.GEMINI_MODEL}`);

try {
  const tokenRes = await fetch(`${base}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 600 }),
  });
  const { token } = (await tokenRes.json()) as { token: string };
  console.log('Fresh user: veg, peanut allergy, Bengaluru, budget ₹600\n');

  let conversationId: string | undefined;
  for (const message of TURNS) {
    const started = Date.now();
    const res = await fetch(`${base}/api/genie/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message, ...(conversationId ? { conversationId } : {}) }),
    });
    const body = await res.text();
    const chunks = body
      .split('\n')
      .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
      .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
    conversationId ??= (chunks.find((c) => c.type === 'data-conversation')?.data as { id: string })
      ?.id;

    const tools = chunks
      .filter((c) => c.type === 'tool-output-available')
      .map((c) => {
        const output = c.output as { ok: boolean; error?: { code: string } };
        const name = chunks.find(
          (i) => i.type === 'tool-input-available' && i.toolCallId === c.toolCallId,
        )?.toolName as string;
        return output.ok ? name : `${name} (${output.error?.code})`;
      });
    const cards = chunks.filter(
      (c) => String(c.type).startsWith('data-') && c.type !== 'data-conversation',
    );
    const text = chunks
      .filter((c) => c.type === 'text-delta')
      .map((c) => c.delta as string)
      .join('');
    const errors = chunks.filter((c) => c.type === 'error');

    console.log(`USER : ${message}`);
    console.log(`TOOLS: ${tools.join(', ') || '-'}`);
    if (cards.length) console.log(`CARDS: ${cards.map((c) => c.type).join(', ')}`);
    if (errors.length) console.log(`ERROR: ${JSON.stringify(errors)}`);
    console.log(`GENIE: ${text}`);
    console.log(`(${res.status}, ${Date.now() - started} ms)\n`);
    if (res.status !== 200 || errors.length > 0 || /took too long|very busy/.test(text) || !text) {
      console.log('Stopping here: Genie could not answer this turn (see above).');
      break;
    }
  }
} finally {
  server.close();
  await prisma.$disconnect();
}
