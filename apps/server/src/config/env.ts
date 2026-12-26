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
  // Required from Phase 6 (Genie). Optional now so the commerce API runs without AI.
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: optionalString,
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
