import type { Logger } from '../http/logger.js';
import { LiveHub } from './hub.js';

// What goes between servers: who it's for, what happened, and the ids needed to look it up.
export interface LiveSignal {
  kind: string;
  userIds: string[];
  data: Record<string, string>;
}

// Carries signals to every server, this one included.
export interface SignalTransport {
  send(signal: LiveSignal): Promise<void>;
  listen(onSignal: (signal: unknown) => void, onReconnect: () => void): Promise<void>;
  stop(): Promise<void>;
}

// Builds and sends what a signal means to the given users, who are all connected to this server.
type SignalHandler = (data: Record<string, string>, userIds: string[]) => Promise<void> | void;
// Handles a frame an app sent up its live connection.
export type ClientHandler = (userId: string, frame: Record<string, unknown>) => Promise<void>;
type Counter = (userId: string) => Promise<number>;

// Live updates for the apps. Modules signal that something happened; every server hears it, and the one each
// person is connected to builds their own copy and sends it down the socket.
export class Live {
  readonly hub = new LiveHub();
  private readonly handlers = new Map<string, SignalHandler>();
  private readonly clientHandlers = new Map<string, ClientHandler>();
  private readonly counters = new Map<string, Counter>();

  constructor(
    private readonly transport: SignalTransport,
    private readonly logger: Logger,
  ) {
    this.on('unread', async (_data, userIds) => {
      await Promise.all(userIds.map((userId) => this.sendUnread(userId)));
    });
  }

  on(kind: string, handler: SignalHandler): void {
    this.handlers.set(kind, handler);
  }

  onClient(type: string, handler: ClientHandler): void {
    this.clientHandlers.set(type, handler);
  }

  clientHandler(type: string): ClientHandler | undefined {
    return this.clientHandlers.get(type);
  }

  // Adds a number to the unread counts the apps get, like unread messages or notifications.
  counter(name: string, count: Counter): void {
    this.counters.set(name, count);
  }

  // Tells every server. Inside a transaction it only goes out once the transaction commits.
  async signal(kind: string, userIds: string[], data: Record<string, string> = {}): Promise<void> {
    if (userIds.length === 0) return;
    await this.transport.send({ kind, userIds: [...new Set(userIds)], data });
  }

  async unread(userId: string): Promise<Record<string, number>> {
    const entries = await Promise.all(
      [...this.counters].map(async ([name, count]) => [name, await count(userId)] as const),
    );
    return Object.fromEntries(entries);
  }

  async sendUnread(userId: string): Promise<void> {
    this.hub.send(userId, { type: 'unread', data: await this.unread(userId) });
  }

  start(): Promise<void> {
    return this.transport.listen(
      (signal) => void this.dispatch(signal),
      () => this.hub.sendAll({ type: 'resync' }),
    );
  }

  stop(): Promise<void> {
    return this.transport.stop();
  }

  private async dispatch(raw: unknown): Promise<void> {
    const signal = raw as Partial<LiveSignal>;
    const handler = signal.kind ? this.handlers.get(signal.kind) : undefined;
    if (!handler || !Array.isArray(signal.userIds)) return;
    const here = this.hub.connected(signal.userIds);
    if (here.length === 0) return;
    try {
      await handler(signal.data ?? {}, here);
    } catch (err) {
      this.logger.error({ err, kind: signal.kind }, 'live update failed');
    }
  }
}
