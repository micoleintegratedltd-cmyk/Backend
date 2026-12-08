import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma, PrismaClient } from './client.js';

export type DbClient = PrismaClient | Prisma.TransactionClient;

// Wraps Prisma so repositories automatically join whatever transaction the caller has open.
export class Database {
  private readonly scope = new AsyncLocalStorage<Prisma.TransactionClient>();

  constructor(readonly prisma: PrismaClient) {}

  // The client for the open transaction, or the normal client if there isn't one.
  get client(): DbClient {
    return this.scope.getStore() ?? this.prisma;
  }

  // Runs `work` inside a transaction. If one is already open, it joins that one instead of starting another.
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    if (this.scope.getStore()) return work();
    return this.prisma.$transaction((tx) => this.scope.run(tx, work), {
      isolationLevel: 'ReadCommitted',
      timeout: 15_000,
    });
  }

  // Checks the database answers a simple query.
  async ping(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  async disconnect(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
