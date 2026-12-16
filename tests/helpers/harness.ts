import { pino } from 'pino';
import supertest from 'supertest';
import { createApp } from '../../src/app.js';
import { loadEnv, toAppConfig } from '../../src/config/index.js';
import { buildContainer, type Container } from '../../src/container.js';
import { FakeGoogleVerifier } from '../doubles/fake-google-verifier.js';
import { FakeKycProvider } from '../doubles/fake-kyc-provider.js';
import { FakePaymentGateway } from '../doubles/fake-payment-gateway.js';
import { FixedBankList } from '../doubles/fixed-bank-list.js';
import { InMemoryMailer } from '../doubles/in-memory-mailer.js';
import { InMemoryObjectStorage } from '../doubles/in-memory-object-storage.js';
import { InMemorySms } from '../doubles/in-memory-sms.js';
import { MutableClock } from '../doubles/mutable-clock.js';

const APP_SCHEMAS = [
  'platform',
  'identity',
  'catalog',
  'customers',
  'artisans',
  'discovery',
  'payments',
  'projects',
  'jobs',
  'reviews',
  'disputes',
  'messaging',
  'notifications',
];

export interface Harness {
  container: Container;
  http: ReturnType<typeof supertest>;
  mailer: InMemoryMailer;
  sms: InMemorySms;
  storage: InMemoryObjectStorage;
  kyc: FakeKycProvider;
  payaza: FakePaymentGateway;
  google: FakeGoogleVerifier;
  clock: MutableClock;
  reset(): Promise<void>;
  close(): Promise<void>;
}

// Starts the real app against the test database, with the outside services swapped for in-memory fakes. Pass
// `kyc: 'off'` to run with the Smile ID check switched off.
export function createHarness(options: { kyc?: 'fake' | 'off' } = {}): Harness {
  const mailer = new InMemoryMailer();
  const sms = new InMemorySms();
  const google = new FakeGoogleVerifier();
  const storage = new InMemoryObjectStorage();
  const kyc = new FakeKycProvider();
  const payaza = new FakePaymentGateway();
  const clock = new MutableClock();
  const config = toAppConfig(loadEnv());
  const container = buildContainer(config, {
    logger: pino({ level: 'silent' }),
    passwordOptions: { memoryCost: 8192, timeCost: 1, parallelism: 1 },
    mailer,
    sms,
    google,
    clock,
    storage,
    kyc: options.kyc === 'off' ? null : kyc,
    paymentGateway: payaza,
    fallbackBanks: new FixedBankList(),
  });
  const app = createApp(container);

  return {
    container,
    http: supertest(app),
    mailer,
    sms,
    storage,
    kyc,
    payaza,
    google,
    clock,
    reset: async () => {
      await truncateAll(container);
      mailer.clear();
      sms.clear();
      storage.clear();
      kyc.clear();
      payaza.clear();
      clock.reset();
    },
    close: () => container.shutdown(),
  };
}

async function truncateAll(container: Container): Promise<void> {
  const rows = await container.db.prisma.$queryRaw<{ name: string }[]>`
    SELECT format('%I.%I', table_schema, table_name) AS name
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE' AND table_schema = ANY(${APP_SCHEMAS})`;
  if (rows.length === 0) return;
  await container.db.prisma.$executeRawUnsafe(
    `TRUNCATE ${rows.map((row) => row.name).join(', ')} RESTART IDENTITY CASCADE`,
  );
}
