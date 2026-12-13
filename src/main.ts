import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { loadEnv, toAppConfig } from './config/index.js';
import { buildContainer } from './container.js';

// Starts the HTTP server and shuts connections down cleanly on SIGINT or SIGTERM.

function main(): void {
  if (process.env['NODE_ENV'] === 'production' && existsSync('.env')) {
    throw new Error(
      'Refusing to start: production secrets must come from Cloudflare Secrets Store, not a .env file.',
    );
  }
  const config = toAppConfig(loadEnv());
  const container = buildContainer(config);
  const app = createApp(container);

  // Clears out rate-limit counters whose window has ended, so the table doesn't grow forever.
  const purge = setInterval(
    () => {
      container.rateLimiter
        .purgeExpired()
        .catch((err: unknown) => container.logger.warn({ err }, 'rate limit purge failed'));
    },
    10 * 60 * 1000,
  );
  purge.unref();

  // Sends payouts and refunds that are due, and moves on any job whose waiting time has run out.
  let sweeping = false;
  const sweep = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    container
      .sweep()
      .catch((err: unknown) => container.logger.error({ err }, 'background sweep failed'))
      .finally(() => {
        sweeping = false;
      });
  }, 60 * 1000);
  sweep.unref();

  const server = app.listen(config.port, () => {
    container.logger.info({ port: config.port, env: config.env }, 'askmico api listening');
  });

  const stop = (signal: string) => {
    container.logger.info({ signal }, 'shutting down');
    clearInterval(purge);
    clearInterval(sweep);
    server.close(() => {
      void container.shutdown().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exit(1);
}
