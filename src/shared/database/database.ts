import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma, PrismaClient } from './client.js';

export type DbClient = PrismaClient | Prisma.TransactionClient;

/** Wraps Prisma with an ambient transaction so repositories join the caller's unit of work. */
export class Database {
  private readonly scope = new AsyncLocalStorage<Prisma.TransactionClient>();

  constructor(readonly prisma: PrismaClient) {}

  /** The active transaction client, or the root client when no transaction is open. */
  get client(): DbClient {
    return this.scope.getStore() ?? this.prisma;
  }

  /** Runs `work` in a transaction; nested calls reuse the outer one. */
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    if (this.scope.getStore()) return work();
    return this.prisma.$transaction((tx) => this.scope.run(tx, work), {
      isolationLevel: 'ReadCommitted',
      timeout: 15_000,
    });
  }

  /** Checks the database answers a trivial query. */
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
