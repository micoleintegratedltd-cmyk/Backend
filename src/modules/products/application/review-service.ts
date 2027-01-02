import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import { wrongProductStatus } from '../domain/errors.js';
import type { Product, ProductStatus } from '../domain/product.js';
import type { ProductRepository } from '../domain/repositories.js';

// Admin's check of new products and big changes before customers see them. Every decision is signed.
export class ProductReviewService {
  constructor(
    private readonly deps: {
      db: Database;
      products: ProductRepository;
      decisions: DecisionLog;
      events: EventBus;
      clock: Clock;
    },
  ) {}

  queue(limit: number): Promise<Product[]> {
    return this.deps.products.listByStatus(['in_review'], limit);
  }

  async get(id: string): Promise<Product> {
    const product = await this.deps.products.find(id);
    if (!product || product.status === 'deleted') throw new NotFoundError('Product');
    return product;
  }

  approve(adminId: string, id: string): Promise<Product> {
    return this.decide(adminId, id, 'approved', null);
  }

  reject(adminId: string, id: string, note: string): Promise<Product> {
    return this.decide(adminId, id, 'rejected', note);
  }

  // Takes a product off the shop for good after a report, even one already on sale.
  takeDown(adminId: string, id: string, note: string): Promise<Product> {
    return this.decide(adminId, id, 'rejected', note, ['in_review', 'active', 'inactive']);
  }

  private async decide(
    adminId: string,
    id: string,
    decision: 'approved' | 'rejected',
    note: string | null,
    from: ProductStatus[] = ['in_review'],
  ): Promise<Product> {
    const { db, products, decisions, events, clock } = this.deps;
    await this.get(id);
    const product = await db.transaction(async () => {
      const current = (await products.lock(id))!;
      if (!from.includes(current.status)) throw wrongProductStatus('be reviewed');
      const now = clock.now();
      const updated = await products.update(id, {
        status: decision === 'approved' ? 'active' : 'rejected',
        reviewNote: note,
        reviewedAt: now,
        ...(decision === 'approved' ? { publishedAt: current.publishedAt ?? now } : {}),
      });
      await decisions.record({
        adminId,
        action: `products.${decision}`,
        subjectType: 'product',
        subjectId: id,
        details: { vendorId: current.vendorId, name: current.name, note },
      });
      return updated;
    });
    await events.publish('products.reviewed', {
      vendorId: product.vendorId,
      productId: product.id,
      name: product.name,
      decision,
      note,
    });
    return product;
  }
}
