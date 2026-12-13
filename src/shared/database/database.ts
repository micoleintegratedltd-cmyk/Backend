import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma, PrismaClient } from './client.js';

export type DbClient = PrismaClient | Prisma.TransactionClient;

interface TransactionScope {
  tx: Prisma.TransactionClient;
  afterCommit: (() => Promise<void>)[];
}

// Wraps Prisma so repositories automatically join whatever transaction the caller has open.
export class Database {
  private readonly scope = new AsyncLocalStorage<TransactionScope>();

  constructor(readonly prisma: PrismaClient) {}

  // The client for the open transaction, or the normal client if there isn't one.
  get client(): DbClient {
    return this.scope.getStore()?.tx ?? this.prisma;
  }

  // Runs `work` inside a transaction. If one is already open, it joins that one instead of starting another.
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    if (this.scope.getStore()) return work();
    const afterCommit: TransactionScope['afterCommit'] = [];
    const result = await this.prisma.$transaction((tx) => this.scope.run({ tx, afterCommit }, work), {
      isolationLevel: 'ReadCommitted',
      timeout: 15_000,
    });
    for (const task of afterCommit) await task();
    return result;
  }

  // Runs `task` once the open transaction has committed, or straight away if there isn't one. Use it for
  // calls to outside services that must only happen if the data was saved. The task handles its own errors.
  async afterCommit(task: () => Promise<void>): Promise<void> {
    const store = this.scope.getStore();
    if (store) store.afterCommit.push(task);
    else await task();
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
