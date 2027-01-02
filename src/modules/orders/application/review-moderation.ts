import type { Database } from '../../../shared/database/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { ProductsApi } from '../../products/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import type { ReviewRepository, ShopReviewKind, StoredReview } from '../domain/repositories.js';

// Lets AskMico hide a shop review after a report. The stars come off the product's or store's rating.
export class ShopReviewModeration {
  constructor(
    private readonly deps: {
      db: Database;
      reviews: ReviewRepository;
      products: ProductsApi;
      vendors: VendorsApi;
      clock: Clock;
    },
  ) {}

  describe(kind: ShopReviewKind, id: string): Promise<StoredReview | null> {
    return this.deps.reviews.find(kind, id);
  }

  async hide(kind: ShopReviewKind, id: string): Promise<void> {
    const { db, reviews, products, vendors, clock } = this.deps;
    await db.transaction(async () => {
      const review = await reviews.find(kind, id);
      if (!review || review.hiddenAt) return;
      await reviews.hide(kind, id, clock.now());
      if (kind === 'product') await products.removeRating(review.subjectId, review.rating);
      else await vendors.removeRating(review.subjectId, review.rating);
    });
  }
}
