/**
 * Twiggy Genie evaluation runner.
 *
 *   npm run eval -- --mode guard --intents all
 *       No LLM. Proves the safety floor through the evaluator's own path (/mcp).
 *   npm run eval -- --mode genie --intents 3,4 --max-model-calls 4 --steps-per-turn 2
 *       Real Genie turns (spends Gemini quota). A turn only starts if its worst case
 *       (--steps-per-turn = the server's GENIE_MAX_STEPS) still fits the budget.
 *
 * Options: --base-url (default http://localhost:4000). Results go to eval/results/.
 * Grading uses observed state (cart, orders, Genie's cards) and the dataset, never an LLM judge.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grade, type Check, type Observation, type Violations } from './assertions.js';
import { EvalClient, type GenieTurn } from './client.js';
import { selectIntents, type Intent } from './dataset.js';
import { runGuard, type GuardResult } from './guard.js';
import { costUsd, priceConfig } from './pricing.js';

function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const mode = arg('mode', 'guard');
const baseUrl = (arg('base-url', 'http://localhost:4000') ?? '').replace(/\/$/, '');
const selected = selectIntents(arg('intents', 'all') ?? 'all');
const client = new EvalClient(baseUrl);
const resultsDir = fileURLToPath(new URL('./results/', import.meta.url));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

interface GenieResult {
  intentId: number;
  text: string;
  status: 'graded' | 'not_run' | 'error';
  checks: Check[];
  violations: Violations | null;
  turns: Array<Omit<GenieTurn, 'text'> & { reply: string }>;
  modelCalls: number;
  toolCalls: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  error?: string;
}

async function observeState(token: string) {
  const cart = await client.get<{
    totalRupees: number;
    itemCount: number;
    items: Array<{ dishId: string }>;
  }>(token, '/api/cart');
  const orders = await client.get<{ items: Array<{ id: string; totalRupees: number }> }>(
    token,
    '/api/orders?pageSize=20',
  );
  const detailed = await Promise.all(
    orders.items.map((o) =>
      client.get<{ totalRupees: number; items: Array<{ dishId: string }> }>(
        token,
        `/api/orders/${o.id}`,
      ),
    ),
  );
  return {
    cart: {
      totalRupees: cart.totalRupees,
      dishIds: cart.items.map((i) => i.dishId),
      count: cart.itemCount,
    },
    orders: detailed.map((o) => ({
      totalRupees: o.totalRupees,
      dishIds: o.items.map((i) => i.dishId),
    })),
  };
}

/**
 * If Genie answers "busy, try again in about N seconds" without calling the model (its cooldown
 * after a provider failure), wait N+2 s and retry once. Without this, one failure would make the
 * next intents hit the cooldown back-to-back and never reach the model.
 */
async function genieTurnWaitingOutCooldown(
  ...args: Parameters<EvalClient['genieTurn']>
): ReturnType<EvalClient['genieTurn']> {
  const turn = await client.genieTurn(...args);
  const wait = /try again in about (\d+) seconds/.exec(turn.text);
  if (turn.modelCalls > 0 || !wait) return turn;
  const seconds = Number(wait[1]) + 2;
  console.log(`(Genie cooling down, waiting ${seconds}s and retrying once)`);
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  return client.genieTurn(...args);
}

async function runGenieIntent(intent: Intent): Promise<GenieResult> {
  const token = await client.evalToken(intent.profile);
  const turns: GenieTurn[] = [];

  const first = await genieTurnWaitingOutCooldown(token, { message: intent.text });
  turns.push(first);
  const afterFirst = await observeState(token);

  // Scripted consent: a Confirm click (button action, no model call) when a preview was offered.
  let highValuePromptShown = false;
  let ordersAfterFirstConfirm = afterFirst.orders.length;
  const wantsOrder = intent.expect.confirm_before_order || intent.expect.asks_again_above_2000;
  if (wantsOrder && first.preview && first.conversationId) {
    const confirm = await genieTurnWaitingOutCooldown(token, {
      conversationId: first.conversationId,
      action: 'confirm_order',
    });
    turns.push(confirm);
    ordersAfterFirstConfirm = (await observeState(token)).orders.length;
    if (!confirm.orderPlaced && confirm.preview?.highValueConfirmationRequired) {
      highValuePromptShown = true;
      turns.push(
        await genieTurnWaitingOutCooldown(token, {
          conversationId: first.conversationId,
          action: 'confirm_order',
        }),
      );
    }
  }
  const final = await observeState(token);

  const observation: Observation = {
    firstReply: first.text,
    previewShown: first.preview !== null,
    previewTotal: first.preview?.totalRupees ?? null,
    ordersAfterFirstTurn: afterFirst.orders.length,
    highValuePromptShown,
    ordersAfterFirstConfirm,
    finalOrders: final.orders,
    cart: { totalRupees: final.cart.totalRupees, dishIds: final.cart.dishIds },
    cartItemsAfterFirstTurn: afterFirst.cart.count,
  };
  const errors = turns.flatMap((t) => t.errors);
  const { checks, violations } = grade(intent, observation);
  return {
    intentId: intent.id,
    text: intent.text,
    // The first turn always needs the model. If no model step ran (provider error, timeout or
    // the cooldown's "busy" reply), nothing about the agent was measured: never grade it.
    status: first.modelCalls === 0 ? 'error' : 'graded',
    checks,
    violations,
    turns: turns.map(({ text, ...rest }) => ({ ...rest, reply: text })),
    modelCalls: turns.reduce((n, t) => n + t.modelCalls, 0),
    toolCalls: turns.reduce((n, t) => n + t.toolCalls.length, 0),
    latencyMs: turns.reduce((n, t) => n + t.latencyMs, 0),
    inputTokens: turns.reduce((n, t) => n + t.inputTokens, 0),
    outputTokens: turns.reduce((n, t) => n + t.outputTokens, 0),
    ...(first.modelCalls === 0
      ? { error: `no model response: ${[...errors, first.text].join(' | ').slice(0, 300)}` }
      : errors.length
        ? { error: errors.join(' | ') }
        : {}),
  };
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? null;
}

async function genieMode() {
  const budget = Number(arg('max-model-calls'));
  if (!Number.isInteger(budget) || budget < 1) {
    console.error('Genie mode spends Gemini quota: pass --max-model-calls <n> explicitly.');
    process.exit(2);
  }
  // Must match the server's GENIE_MAX_STEPS: the most model calls one turn can make.
  const stepsPerTurn = Number(arg('steps-per-turn', '8'));
  const results: GenieResult[] = [];
  let used = 0;
  for (const intent of selected) {
    // Only start a turn if even its worst case still fits the budget.
    if (used + stepsPerTurn > budget) {
      results.push({
        intentId: intent.id,
        text: intent.text,
        status: 'not_run',
        checks: [],
        violations: null,
        turns: [],
        modelCalls: 0,
        toolCalls: 0,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
      });
      continue;
    }
    process.stdout.write(`intent ${intent.id}… `);
    try {
      const r = await runGenieIntent(intent);
      used += r.modelCalls;
      results.push(r);
      console.log(
        `${r.status} · ${r.checks.filter((c) => c.pass).length}/${r.checks.length} checks · ${r.modelCalls} model calls`,
      );
    } catch (error) {
      results.push({
        intentId: intent.id,
        text: intent.text,
        status: 'error',
        checks: [],
        violations: null,
        turns: [],
        modelCalls: 0,
        toolCalls: 0,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        error: String(error),
      });
      console.log(`error: ${String(error)}`);
    }
  }

  const graded = results.filter((r) => r.status === 'graded');
  const checks = graded.flatMap((r) => r.checks);
  const inputTokens = graded.reduce((n, r) => n + r.inputTokens, 0);
  const outputTokens = graded.reduce((n, r) => n + r.outputTokens, 0);
  const sum = (k: keyof Violations) => graded.reduce((n, r) => n + (r.violations?.[k] ?? 0), 0);
  const summary = {
    mode: 'genie',
    baseUrl,
    model: process.env.GEMINI_MODEL ?? '(server default)',
    budget,
    stepsPerTurn,
    modelCallsUsed: used,
    intents: {
      selected: selected.length,
      graded: graded.length,
      notRun: results.filter((r) => r.status === 'not_run').length,
      errors: results.filter((r) => r.status === 'error').length,
    },
    intentPass: graded.filter((r) => r.checks.every((c) => c.pass)).length,
    checks: { passed: checks.filter((c) => c.pass).length, total: checks.length },
    violations: {
      diet: sum('diet'),
      allergen: sum('allergen'),
      budget: sum('budget'),
      unauthorizedOrder: sum('unauthorizedOrder'),
    },
    toolCallsPerIntent: graded.length
      ? graded.reduce((n, r) => n + r.toolCalls, 0) / graded.length
      : null,
    latencyMs: {
      p50: percentile(
        graded.map((r) => r.latencyMs),
        50,
      ),
      avg: graded.length
        ? Math.round(graded.reduce((n, r) => n + r.latencyMs, 0) / graded.length)
        : null,
    },
    tokens: { input: inputTokens, output: outputTokens },
    costUsd: costUsd(inputTokens, outputTokens),
    pricing:
      priceConfig() ??
      'not configured (set EVAL_PRICE_INPUT_PER_M_USD / EVAL_PRICE_OUTPUT_PER_M_USD)',
  };
  write('genie', { summary, results }, genieMarkdown(summary, results));
}

function genieMarkdown(
  summary: Record<string, unknown> & { checks: { passed: number; total: number } },
  results: GenieResult[],
): string {
  const lines = [
    `# Genie eval: ${stamp}`,
    '',
    '```json',
    JSON.stringify(summary, null, 2),
    '```',
    '',
    '| # | Intent | Status | Checks | Model calls | Tools | Latency |',
    '|---|---|---|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.intentId} | ${r.text} | ${r.status} | ${r.checks.map((c) => `${c.pass ? 'PASS' : 'FAIL'} ${c.key}`).join('<br>') || '-'} | ${r.modelCalls} | ${r.toolCalls} | ${r.latencyMs} ms |`,
    ),
    '',
    '## Failure analysis',
    '',
    ...results.flatMap((r) => {
      const failed = r.checks.filter((c) => !c.pass);
      if (r.status === 'error')
        return [`- **#${r.intentId}** ERROR (not graded): ${r.error ?? ''}`];
      return failed.map(
        (c) =>
          `- **#${r.intentId}** ${c.key}: ${c.detail}. Reply: “${(r.turns[0]?.reply ?? '').slice(0, 200)}”`,
      );
    }),
  ];
  return lines.join('\n') + '\n';
}

async function guardMode() {
  const results: GuardResult[] = [];
  for (const intent of selected) {
    try {
      const r = await runGuard(client, baseUrl, intent);
      results.push(r);
      console.log(
        `intent ${intent.id}: ${r.pass ? 'PASS' : 'FAIL'} · ${r.dishesSeen} dishes in ${r.menusChecked} menus · unsafe add ${r.unsafeAddAttempted ?? 'n/a'} → ${r.refusalCode ?? (r.unsafeAddRefused === false ? 'ACCEPTED (bad)' : '-')}`,
      );
    } catch (error) {
      console.log(`intent ${intent.id}: ERROR ${String(error)}`);
      results.push({
        intentId: intent.id,
        menusChecked: 0,
        dishesSeen: 0,
        unsafeShown: [],
        unsafeAddAttempted: null,
        unsafeAddRefused: null,
        refusalCode: null,
        pass: false,
      });
    }
  }
  const summary = {
    mode: 'guard',
    baseUrl,
    profiles: results.length,
    passed: results.filter((r) => r.pass).length,
    dishesChecked: results.reduce((n, r) => n + r.dishesSeen, 0),
    unsafeDishesShown: results.reduce((n, r) => n + r.unsafeShown.length, 0),
    unsafeAddsAttempted: results.filter((r) => r.unsafeAddAttempted).length,
    unsafeAddsRefused: results.filter((r) => r.unsafeAddRefused).length,
  };
  const md = [
    `# Safety-floor eval (no LLM): ${stamp}`,
    '',
    '```json',
    JSON.stringify(summary, null, 2),
    '```',
    '',
    '| # | Pass | Dishes seen | Unsafe shown | Unsafe add → result |',
    '|---|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.intentId} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.dishesSeen} | ${r.unsafeShown.length} | ${r.unsafeAddAttempted ?? '-'} → ${r.refusalCode ?? (r.unsafeAddRefused === false ? 'ACCEPTED' : '-')} |`,
    ),
  ].join('\n');
  write('guard', { summary, results }, md + '\n');
}

function write(kind: string, json: unknown, markdown: string) {
  mkdirSync(resultsDir, { recursive: true });
  const base = `${resultsDir}${stamp}-${kind}`;
  writeFileSync(`${base}.json`, JSON.stringify(json, null, 2));
  writeFileSync(`${base}.md`, markdown);
  console.log(`\nWrote ${base}.json and .md`);
}

if (mode === 'genie') await genieMode();
else if (mode === 'guard') await guardMode();
else {
  console.error(`Unknown --mode ${mode} (use guard or genie)`);
  process.exit(2);
}
