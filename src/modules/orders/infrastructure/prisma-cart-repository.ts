import type { Database } from '../../../shared/database/index.js';
import type { CartLine, CartRepository } from '../domain/repositories.js';

export class PrismaCartRepository implements CartRepository {
  constructor(private readonly db: Database) {}

  list(customerId: string): Promise<CartLine[]> {
    return this.db.client.cartItem.findMany({
      where: { customerId },
      select: { productId: true, quantity: true, addedAt: true },
      orderBy: [{ addedAt: 'asc' }, { productId: 'asc' }],
    });
  }

  async set(customerId: string, productId: string, quantity: number, at: Date): Promise<void> {
    await this.db.client.cartItem.upsert({
      where: { customerId_productId: { customerId, productId } },
      create: { customerId, productId, quantity, addedAt: at },
      update: { quantity },
    });
  }

  async remove(customerId: string, productIds: string[]): Promise<void> {
    if (productIds.length === 0) return;
    await this.db.client.cartItem.deleteMany({ where: { customerId, productId: { in: productIds } } });
  }
}
