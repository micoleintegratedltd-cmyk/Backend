import type { ProductsApi } from '../../products/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import { alreadyReviewed, notInOrder } from '../domain/errors.js';
import type { Order } from '../domain/order.js';
import type { ReviewRepository } from '../domain/repositories.js';
import type { OrderSteps, OrdersContext } from './order-steps.js';

export interface ReviewInput {
  store: { rating: number; comment: string | null };
  products: { productId: string; rating: number; comment: string | null }[];
}

// The customer's stars for the store and for what they bought, once per completed order. Product and store
// pages show the averages.
export class ReviewService {
  constructor(
    private readonly ctx: OrdersContext & {
      reviews: ReviewRepository;
      vendors: VendorsApi;
      products: ProductsApi;
    },
    private readonly steps: OrderSteps,
  ) {}

  async review(customerId: string, orderId: string, input: ReviewInput): Promise<Order> {
    const { db, reviews, vendors, products, clock } = this.ctx;
    return db.transaction(async () => {
      const order = await this.steps.lockFor(customerId, orderId, 'customer');
      this.steps.expect(order, 'be reviewed', 'completed');
      if (await reviews.hasReviewed(orderId)) throw alreadyReviewed();
      const bought = new Set(order.items.map((item) => item.productId));
      const rated = new Map(input.products.map((line) => [line.productId, line]));
      for (const productId of rated.keys()) if (!bought.has(productId)) throw notInOrder();
      const now = clock.now();
      await reviews.addVendorReview({
        orderId,
        customerId,
        vendorId: order.vendorId,
        ...input.store,
        createdAt: now,
      });
      await vendors.addRating(order.vendorId, input.store.rating);
      for (const line of rated.values()) {
        await reviews.addProductReview({ orderId, customerId, ...line, createdAt: now });
        await products.addRating(line.productId, line.rating);
      }
      await this.steps.log(order, {
        actor: 'customer',
        actorId: customerId,
        type: 'order_reviewed',
        data: { rating: input.store.rating },
      });
      return order;
    });
  }

  forProduct(productId: string) {
    return this.ctx.reviews.forProduct(productId, 50);
  }

  forStore(vendorId: string) {
    return this.ctx.reviews.forVendor(vendorId, 50);
  }
}
