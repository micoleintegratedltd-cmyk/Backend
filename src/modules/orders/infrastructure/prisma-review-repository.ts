import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Review, ReviewRepository, ShopReviewKind, StoredReview } from '../domain/repositories.js';

const SELECT = {
  id: true,
  orderId: true,
  customerId: true,
  rating: true,
  comment: true,
  hiddenAt: true,
  createdAt: true,
} as const;

type Row = Omit<StoredReview, 'kind' | 'subjectId'>;
const productReview = (row: Row & { productId: string }): StoredReview => {
  const { productId, ...rest } = row;
  return { ...rest, kind: 'product', subjectId: productId };
};
const storeReview = (row: Row & { vendorId: string }): StoredReview => {
  const { vendorId, ...rest } = row;
  return { ...rest, kind: 'store', subjectId: vendorId };
};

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

  async forProduct(productId: string, limit: number): Promise<StoredReview[]> {
    const rows = await this.db.client.productReview.findMany({
      where: { productId, hiddenAt: null },
      select: { ...SELECT, productId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(productReview);
  }

  async forVendor(vendorId: string, limit: number): Promise<StoredReview[]> {
    const rows = await this.db.client.vendorReview.findMany({
      where: { vendorId, hiddenAt: null },
      select: { ...SELECT, vendorId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(storeReview);
  }

  async find(kind: ShopReviewKind, id: string): Promise<StoredReview | null> {
    const client = this.db.client;
    if (kind === 'product') {
      const row = await client.productReview.findUnique({
        where: { id },
        select: { ...SELECT, productId: true },
      });
      return row ? productReview(row) : null;
    }
    const row = await client.vendorReview.findUnique({
      where: { id },
      select: { ...SELECT, vendorId: true },
    });
    return row ? storeReview(row) : null;
  }

  async hide(kind: ShopReviewKind, id: string, at: Date): Promise<void> {
    const data = { hiddenAt: at };
    if (kind === 'product') await this.db.client.productReview.update({ where: { id }, data });
    else await this.db.client.vendorReview.update({ where: { id }, data });
  }
}
