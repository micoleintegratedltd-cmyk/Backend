import pg from 'pg';
import type { Database } from '../database/index.js';
import type { Logger } from '../http/logger.js';

const CHANNEL = 'askmico_live';
const MAX_RETRY_MS = 30_000;

// Passes live signals between API servers through Postgres LISTEN/NOTIFY, so a message sent through one server
// reaches people connected to another. Signals carry ids only, never message text.
export class PostgresSignals {
  private client: pg.Client | null = null;
  private stopped = true;
  private retryMs = 1000;
  private retryTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: Database,
    private readonly databaseUrl: string,
    private readonly logger: Logger,
  ) {}

  // Sent on the open transaction's connection, so Postgres only passes it on once the transaction commits.
  async send(signal: unknown): Promise<void> {
    await this.db.client
      .$queryRaw`SELECT 1 FROM (SELECT pg_notify(${CHANNEL}, ${JSON.stringify(signal)})) AS sent`;
  }

  // Starts listening. If the connection drops it keeps trying to come back, and `onReconnect` runs once it
  // does, since anything sent in the gap was missed.
  async listen(onSignal: (signal: unknown) => void, onReconnect: () => void): Promise<void> {
    this.stopped = false;
    await this.connect(onSignal, onReconnect, false);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const client = this.client;
    this.client = null;
    await client?.end().catch(() => undefined);
  }

  private async connect(
    onSignal: (signal: unknown) => void,
    onReconnect: () => void,
    reconnecting: boolean,
  ): Promise<void> {
    const client = new pg.Client({ connectionString: this.databaseUrl, application_name: 'askmico-live' });
    let dropped = false;
    const drop = (err?: unknown) => {
      if (dropped || this.stopped) return;
      dropped = true;
      this.client = null;
      this.logger.warn({ err }, 'live signal connection dropped');
      client.end().catch(() => undefined);
      this.retry(onSignal, onReconnect);
    };
    client.on('notification', (message) => {
      if (message.channel !== CHANNEL || !message.payload) return;
      try {
        onSignal(JSON.parse(message.payload));
      } catch (err) {
        this.logger.warn({ err }, 'bad live signal');
      }
    });
    client.on('error', drop);
    client.on('end', () => drop());

    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
    } catch (err) {
      if (!reconnecting) throw err;
      drop(err);
      return;
    }
    this.client = client;
    this.retryMs = 1000;
    if (reconnecting) {
      this.logger.info('live signal connection back');
      onReconnect();
    }
  }

  private retry(onSignal: (signal: unknown) => void, onReconnect: () => void): void {
    const wait = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
    this.retryTimer = setTimeout(() => {
      if (!this.stopped) void this.connect(onSignal, onReconnect, true);
    }, wait);
    this.retryTimer.unref();
  }
}
