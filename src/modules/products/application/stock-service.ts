import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { outOfStock } from '../domain/errors.js';
import { stockAlertFor, type Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/repositories.js';

export interface StockLine {
  productId: string;
  quantity: number;
}

// Stock taken for orders and put back when they don't go ahead. Each line is taken in one statement, so two
// buyers can't both get the last item.
export class StockService {
  constructor(private readonly deps: { db: Database; products: ProductRepository; events: EventBus }) {}

  // Takes every line or none. Fails naming the first product without enough on sale.
  async reserve(lines: StockLine[]): Promise<Product[]> {
    const { db, products } = this.deps;
    const changes = await db.transaction(async () => {
      const done: { before: Product; after: Product }[] = [];
      for (const line of lines) {
        const before = await products.find(line.productId);
        const after = await products.take(line.productId, line.quantity);
        if (!before || !after) throw outOfStock(before?.name ?? 'A product');
        done.push({ before, after });
      }
      return done;
    });
    for (const { before, after } of changes) await this.alert(before, after);
    return changes.map((change) => change.after);
  }

  async release(lines: StockLine[]): Promise<void> {
    await this.deps.db.transaction(async () => {
      for (const line of lines) await this.deps.products.giveBack(line.productId, line.quantity);
    });
  }

  private async alert(before: Product, after: Product): Promise<void> {
    const level = stockAlertFor(before, after);
    if (!level) return;
    await this.deps.events.publish('products.stock_alert', {
      vendorId: after.vendorId,
      productId: after.id,
      name: after.name,
      stock: after.stock,
      level,
    });
  }
}
