import { execSync } from 'node:child_process';

const TEST_DATABASE_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://askmico:askmico@127.0.0.1:5434/askmico_test';

// Runs every migration on the test database once, before the integration tests start.
export default function setup(): void {
  try {
    execSync('npx prisma migrate deploy', {
      stdio: 'pipe',
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    });
  } catch (error) {
    const output = String((error as { stdout?: Buffer }).stdout ?? '') + String(error);
    if (output.includes('P1001')) {
      throw new Error(
        "The test database isn't running. Start Docker Desktop, then run `npm run db:up` and try again.",
        { cause: error },
      );
    }
    throw error;
  }
}
