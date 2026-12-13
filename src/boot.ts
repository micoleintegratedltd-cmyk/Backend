import { execFileSync } from 'node:child_process';
import { loadRemoteSettings } from './config/remote-settings.js';

// The production entry point: fetches settings from the secrets Worker, brings the database schema up to
// date, then starts the API. Migrations take a lock, so two instances starting together are safe.
async function boot(): Promise<void> {
  await loadRemoteSettings(process.env);
  if (process.env['RUN_MIGRATIONS'] !== 'false') {
    execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy'], { stdio: 'inherit', env: process.env });
  }
  await import('./main.js');
}

boot().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
