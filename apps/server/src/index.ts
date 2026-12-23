import { createApp } from './app.js';
import { EnvValidationError, loadConfig } from './config/env.js';
import { createLogger } from './lib/logger.js';

function main(): void {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    // Fail fast with a readable message instead of starting half-configured.
    if (error instanceof EnvValidationError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config);
  const app = createApp({ config, logger });

  const server = app.listen(config.PORT, () => {
    logger.info(
      { port: config.PORT, env: config.NODE_ENV, geminiConfigured: Boolean(config.GEMINI_API_KEY) },
      'Twiggy server listening',
    );
  });

  // Graceful shutdown: stop accepting connections, let in-flight requests finish.
  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main();
