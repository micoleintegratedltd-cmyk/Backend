import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Review, ReviewRepository } from '../domain/repositories.js';

const SELECT = { orderId: true, customerId: true, rating: true, comment: true, createdAt: true } as const;

export class PrismaReviewRepository implements ReviewRepository {
  constructor(private readonly db: Database) {}

  async hasReviewed(orderId: string): Promise<boolean> {
    return (await this.db.client.vendorReview.count({ where: { orderId } })) > 0;
  }

  async addVendorReview(review: Review & { vendorId: string }): Promise<void> {
    await this.db.client.vendorReview.create({ data: { ...review, id: newId() } });
  }

  async addProductReview(review: Review & { productId: string }): Promise<void> {
    await this.db.client.productReview.create({ data: { ...review, id: newId() } });
  }

  forProduct(productId: string, limit: number): Promise<Review[]> {
    return this.db.client.productReview.findMany({
      where: { productId },
      select: SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }

  forVendor(vendorId: string, limit: number): Promise<Review[]> {
    return this.db.client.vendorReview.findMany({
      where: { vendorId },
      select: SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }
}
