import { createApp } from './app.js';
import { loadEnv, toAppConfig } from './config/index.js';
import { buildContainer } from './container.js';

/** Boots the HTTP server and closes connections cleanly on SIGINT/SIGTERM. */
async function main(): Promise<void> {
  const config = toAppConfig(loadEnv());
  const container = await buildContainer(config);
  const app = createApp(container);

  const server = app.listen(config.port, () => {
    container.logger.info({ port: config.port, env: config.env }, 'askmico api listening');
  });

  const stop = (signal: string) => {
    container.logger.info({ signal }, 'shutting down');
    server.close(() => {
      void container.shutdown().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
