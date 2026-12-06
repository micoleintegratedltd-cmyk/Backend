import { pino } from 'pino';
import supertest from 'supertest';
import { createApp } from '../../src/app.js';
import { loadEnv, toAppConfig } from '../../src/config/index.js';
import { buildContainer, type Container, type ContainerOverrides } from '../../src/container.js';

const APP_SCHEMAS = ['platform', 'identity', 'catalog', 'customers', 'artisans', 'discovery'];

export interface Harness {
  container: Container;
  http: ReturnType<typeof supertest>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** Boots the real app against the test database with vendor ports swapped for doubles. */
export async function createHarness(overrides: ContainerOverrides = {}): Promise<Harness> {
  const config = toAppConfig(loadEnv());
  const container = await buildContainer(config, {
    logger: pino({ level: 'silent' }),
    passwordOptions: { memoryCost: 8192, timeCost: 1, parallelism: 1 },
    ...overrides,
  });
  const app = createApp(container);

  return {
    container,
    http: supertest(app),
    reset: () => truncateAll(container),
    close: () => container.shutdown(),
  };
}

async function truncateAll(container: Container): Promise<void> {
  const rows = await container.db.prisma.$queryRaw<{ name: string }[]>`
    SELECT format('%I.%I', table_schema, table_name) AS name
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE' AND table_schema = ANY(${APP_SCHEMAS})
      AND table_name <> 'data_keys'`;
  if (rows.length === 0) return;
  await container.db.prisma.$executeRawUnsafe(
    `TRUNCATE ${rows.map((row) => row.name).join(', ')} RESTART IDENTITY CASCADE`,
  );
}
