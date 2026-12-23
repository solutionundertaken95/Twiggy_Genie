import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from '../src/config/env.js';

describe('parseEnv', () => {
  it('applies safe defaults for local development', () => {
    const config = parseEnv({});
    expect(config).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      LOG_LEVEL: 'info',
      WEB_ORIGINS: ['http://localhost:5173'],
    });
    expect(config.GEMINI_API_KEY).toBeUndefined();
  });

  it('splits and trims the CORS origin allowlist', () => {
    const config = parseEnv({ WEB_ORIGINS: 'https://twiggy.app, http://localhost:5173 ,' });
    expect(config.WEB_ORIGINS).toEqual(['https://twiggy.app', 'http://localhost:5173']);
  });

  it('treats blank optional values as unset', () => {
    expect(parseEnv({ GEMINI_API_KEY: '   ' }).GEMINI_API_KEY).toBeUndefined();
  });

  it('rejects invalid values and names every problem', () => {
    try {
      parseEnv({ PORT: 'eighty', WEB_ORIGINS: 'not-a-url', NODE_ENV: 'staging' });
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
    const secretLookingValue = 'ftp://super-secret-value';
    expect(() => parseEnv({ WEB_ORIGINS: secretLookingValue })).toThrow(EnvValidationError);
    try {
      parseEnv({ WEB_ORIGINS: secretLookingValue });
    } catch (error) {
      expect((error as Error).message).not.toContain('super-secret-value');
    }
  });
});
