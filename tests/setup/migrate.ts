import { execSync } from 'node:child_process';

const TEST_DATABASE_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://askmico:askmico@127.0.0.1:5434/askmico_test';

/** Applies all migrations to the test database once before integration tests run. */
export default function setup(): void {
  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
  });
}
