import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from '../src/config/env.js';

const REQUIRED = {
  DATABASE_URL: 'postgresql://user:pw@ep-example-pooler.neon.tech/neondb?sslmode=require',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'http://localhost:4000',
};

describe('parseEnv', () => {
  it('applies safe defaults for everything optional', () => {
    const config = parseEnv({ ...REQUIRED });
    expect(config).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      LOG_LEVEL: 'info',
      WEB_ORIGINS: ['http://localhost:5173'],
      EVAL_TOKEN_TTL_HOURS: 24,
      EVAL_TOKEN_RATE_LIMIT_PER_MINUTE: 30,
    });
    expect(config.GEMINI_API_KEY).toBeUndefined();
  });

  it('requires the database URL and auth settings', () => {
    try {
      parseEnv({});
      expect.unreachable('parseEnv should have thrown');
    } catch (error) {
      const message = (error as EnvValidationError).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('BETTER_AUTH_SECRET');
      expect(message).toContain('BETTER_AUTH_URL');
    }
  });

  it('rejects a short auth secret and a non-Postgres database URL', () => {
    expect(() => parseEnv({ ...REQUIRED, BETTER_AUTH_SECRET: 'too-short' })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
    expect(() => parseEnv({ ...REQUIRED, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('splits and trims the CORS origin allowlist', () => {
    const config = parseEnv({
      ...REQUIRED,
      WEB_ORIGINS: 'https://twiggy.app, http://localhost:5173 ,',
    });
    expect(config.WEB_ORIGINS).toEqual(['https://twiggy.app', 'http://localhost:5173']);
  });

  it('treats blank optional values as unset', () => {
    expect(parseEnv({ ...REQUIRED, GEMINI_API_KEY: '   ' }).GEMINI_API_KEY).toBeUndefined();
  });

  it('rejects invalid values and names every problem', () => {
    try {
      parseEnv({ ...REQUIRED, PORT: 'eighty', WEB_ORIGINS: 'not-a-url', NODE_ENV: 'staging' });
      expect.unreachable('parseEnv should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      const message = (error as EnvValidationError).message;
      expect(message).toContain('PORT');
      expect(message).toContain('WEB_ORIGINS');
      expect(message).toContain('NODE_ENV');
    }
  });

  it('never echoes variable values in validation errors', () => {
    try {
      parseEnv({ ...REQUIRED, BETTER_AUTH_SECRET: 'super-secret-but-short' });
      expect.unreachable('parseEnv should have thrown');
    } catch (error) {
      expect((error as Error).message).not.toContain('super-secret-but-short');
    }
  });
});
