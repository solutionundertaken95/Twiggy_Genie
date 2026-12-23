import { Writable } from 'node:stream';
import { pino, type Logger } from 'pino';
import { createApp } from '../src/app.js';
import { parseEnv, type AppConfig } from '../src/config/env.js';
import { REDACTED_PATHS } from '../src/lib/logger.js';

export function testConfig(overrides: NodeJS.ProcessEnv = {}): AppConfig {
  return parseEnv({ NODE_ENV: 'test', WEB_ORIGINS: 'http://localhost:5173', ...overrides });
}

/** A logger that writes JSON lines into an array, so tests can assert on what gets logged. */
export function captureLogger(): { logger: Logger; lines: string[] } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const logger = pino(
    { level: 'info', redact: { paths: REDACTED_PATHS, censor: '[Redacted]' } },
    stream,
  );
  return { logger, lines };
}

export function createTestApp(overrides: NodeJS.ProcessEnv = {}) {
  const { logger, lines } = captureLogger();
  const app = createApp({ config: testConfig(overrides), logger });
  return { app, logLines: lines };
}
