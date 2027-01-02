import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import supertest from 'supertest';
import { createApp } from '../../src/app.js';
import { loadEnv, toAppConfig } from '../../src/config/index.js';
import { buildContainer, type Container } from '../../src/container.js';
import { seedShopCategories } from '../../src/modules/catalog/index.js';
import { attachLiveServer } from '../../src/shared/live/index.js';
import { FakeGoogleVerifier } from '../doubles/fake-google-verifier.js';
import { FakeKycProvider } from '../doubles/fake-kyc-provider.js';
import { FakePaymentGateway } from '../doubles/fake-payment-gateway.js';
import { FixedBankList } from '../doubles/fixed-bank-list.js';
import { InMemoryMailer } from '../doubles/in-memory-mailer.js';
import { InMemoryObjectStorage } from '../doubles/in-memory-object-storage.js';
import { InMemoryPush } from '../doubles/in-memory-push.js';
import { InMemorySms } from '../doubles/in-memory-sms.js';
import type { CodeTexter } from '../../src/shared/sms/index.js';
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
  'businesses',
  'verification',
  'subscriptions',
  'agencies',
  'vendors',
  'products',
  'orders',
  'trust',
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
  push: InMemoryPush;
  clock: MutableClock;
  // Starts a real server with the live connection, the first time it's asked, and returns its ws:// address.
  liveUrl(): Promise<string>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

// Starts the real app against the test database, with the outside services swapped for in-memory fakes. Pass
// `kyc: 'off'` to run with the Smile ID check switched off, and `textCodes` to stand in for Twilio Verify.
export function createHarness(options: { kyc?: 'fake' | 'off'; textCodes?: CodeTexter } = {}): Harness {
  const mailer = new InMemoryMailer();
  const sms = new InMemorySms();
  const google = new FakeGoogleVerifier();
  const storage = new InMemoryObjectStorage();
  const kyc = new FakeKycProvider();
  const payaza = new FakePaymentGateway();
  const clock = new MutableClock();
  const push = new InMemoryPush();
  const config = toAppConfig(loadEnv());
  const container = buildContainer(config, {
    logger: pino({ level: process.env.TEST_LOG ?? 'silent' }),
    passwordOptions: { memoryCost: 8192, timeCost: 1, parallelism: 1 },
    mailer,
    sms,
    textCodes: options.textCodes,
    google,
    clock,
    storage,
    kyc: options.kyc === 'off' ? null : kyc,
    paymentGateway: payaza,
    fallbackBanks: new FixedBankList(),
    push,
  });
  const app = createApp(container);

  let running: Promise<{ server: Server; url: string; close(): Promise<void> }> | null = null;
  const startLive = async () => {
    const server = createServer(app);
    await container.live.start();
    // Short waits, so tests about timeouts and ended sessions run quickly.
    const live = attachLiveServer(
      server,
      {
        live: container.live,
        authenticate: (token) => container.identity.api.authenticate(token),
        allowedOrigins: config.corsOrigins,
        logger: container.logger,
      },
      { authTimeoutMs: 500, recheckMs: 200, heartbeatMs: 2000 },
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return {
      server,
      url: `ws://127.0.0.1:${port}/api/v1/live`,
      close: async () => {
        await live.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      },
    };
  };

  return {
    container,
    http: supertest(app),
    mailer,
    sms,
    storage,
    kyc,
    payaza,
    google,
    push,
    clock,
    liveUrl: async () => {
      running ??= startLive();
      return (await running).url;
    },
    reset: async () => {
      await truncateAll(container);
      // The shop's sections are reference data the app adds on start, so every test begins with them.
      await seedShopCategories(container.db.prisma);
      mailer.clear();
      sms.clear();
      storage.clear();
      kyc.clear();
      payaza.clear();
      push.clear();
      clock.reset();
    },
    close: async () => {
      if (running) await (await running).close();
      await container.shutdown();
    },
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
