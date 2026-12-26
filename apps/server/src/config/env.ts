import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Treats empty strings (common in copied .env files) as "not set". */
const optionalString = z
  .string()
  .trim()
  .transform((value) => (value === '' ? undefined : value))
  .optional();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  /**
   * Proxies in front of the app in production, so req.ip is the real client (rate limits).
   * Railway alone = 1; Vercel rewrite → Railway = 2.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((raw) =>
      raw
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url({ protocol: /^https?$/ })).min(1)),
  // Neon pooled connection string used by the running app (WebSocket driver).
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  // Signs session cookies. 32+ characters of randomness.
  BETTER_AUTH_SECRET: z.string().min(32, 'must be at least 32 characters'),
  // Public base URL of this server (http://localhost:4000 locally, the Railway URL in production).
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ }),
  EVAL_TOKEN_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  EVAL_TOKEN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(30),
  // Average rider speed used for delivery ETAs (city traffic). See docs for the model.
  DELIVERY_SPEED_KMPH: z.coerce.number().min(5).max(60).default(20),
  // When "true", restaurants also refuse orders outside their opening hours (IST).
  // Off by default: the dataset's is_open flag is the authoritative open/closed switch.
  ENFORCE_OPENING_HOURS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // How long an order preview's confirmation id stays valid.
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  // Order status simulator: on/off, how often it checks, and how long each stage lasts.
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  SIMULATOR_TICK_MS: z.coerce.number().int().min(250).max(60_000).default(2000),
  ORDER_ACCEPT_AFTER_SECONDS: z.coerce.number().int().min(1).default(10),
  ORDER_PREPARE_AFTER_SECONDS: z.coerce.number().int().min(1).default(20),
  ORDER_DISPATCH_AFTER_SECONDS: z.coerce.number().int().min(1).default(40),
  ORDER_DELIVER_AFTER_SECONDS: z.coerce.number().int().min(1).default(40),
  // Genie. Without a key the commerce API and MCP still work; /api/genie answers 503.
  GEMINI_API_KEY: optionalString,
  // Newest stable (non-preview) Flash model available to the key, checked on 2026-12-26.
  GEMINI_MODEL: optionalString.transform((value) => value ?? 'gemini-3.8-flash'),
  /** Used when GEMINI_MODEL is overloaded or slow, e.g. gemini-2.5-flash. Unset = no fallback. */
  GEMINI_FALLBACK_MODEL: optionalString,
  /** How long to wait for the primary model to START answering before using the fallback. */
  GENIE_FIRST_RESPONSE_MS: z.coerce.number().int().min(2_000).max(120_000).default(15_000),
  // Where Genie reaches our own MCP server. Defaults to this process: http://127.0.0.1:PORT/mcp.
  MCP_INTERNAL_URL: z
    .url({ protocol: /^https?$/ })
    .optional()
    .or(z.literal('').transform(() => undefined)),
  GENIE_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(8),
  /** Retries per model call on 429/5xx. The eval sets 0 so every model call is counted. */
  GENIE_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
  GENIE_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(300_000).default(60_000),
  GENIE_TOOL_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(20_000),
  GENIE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(20),
  // After Gemini is overloaded or times out, skip model calls for this long (0 = never pause).
  GENIE_COOLDOWN_MS: z.coerce.number().int().min(0).max(600_000).default(60_000),
});

export type AppConfig = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'EnvValidationError';
  }
}

/** Parses and validates configuration. Pure: takes the source explicitly so tests can pass their own. */
export function parseEnv(source: NodeJS.ProcessEnv): AppConfig {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Report variable names and problems only, never values (they may be secrets).
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}

/**
 * Loads the repository-root `.env` (if present) into process.env, then validates it.
 * In production (Railway) there is no file and variables come from the platform.
 * Variables already set in the real environment win over the file.
 */
export function loadConfig(): AppConfig {
  // src/config/env.ts and dist/config/env.js are both four levels below the repo root.
  const envFile = resolve(import.meta.dirname, '../../../../.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return parseEnv(process.env);
}
