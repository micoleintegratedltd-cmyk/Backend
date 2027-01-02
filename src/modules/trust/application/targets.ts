import type { ArtisansApi } from '../../artisans/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { MessagingApi } from '../../messaging/index.js';
import type { OrdersApi } from '../../orders/index.js';
import type { ProductsApi } from '../../products/index.js';
import type { ReviewsApi } from '../../reviews/index.js';
import { contentNotRemovable } from '../domain/errors.js';
import type { TargetType } from '../domain/trust-case.js';

export interface TargetApis {
  identity: Pick<IdentityApi, 'getUser'>;
  artisans: Pick<ArtisansApi, 'getListing'>;
  businesses: Pick<BusinessesApi, 'getListing' | 'describeService' | 'takeDownService'>;
  products: Pick<ProductsApi, 'describeProduct' | 'takeDownProduct'>;
  messaging: MessagingApi;
  reviews: ReviewsApi;
  orders: OrdersApi;
}

// The reported thing as the team sees it. `gone` means it was already removed, hidden or taken down.
export interface TargetView {
  type: TargetType;
  id: string;
  ownerId: string;
  title: string;
  text: string | null;
  gone: boolean;
  // Where it lives, so the team can open it: a chat, a job, a product or a store.
  context: Record<string, string>;
}

const shopKind = (type: TargetType) => (type === 'product_review' ? 'product' : 'store');

// Finds reported things in the modules that own them and removes them when the team decides to.
export class ReportTargets {
  constructor(private readonly apis: TargetApis) {}

  // Who owns the thing, if this person can see it and it is still up. Null otherwise.
  async ownerForReporter(reporterId: string, type: TargetType, id: string): Promise<string | null> {
    const { messaging, identity, artisans, businesses } = this.apis;
    switch (type) {
      case 'message': {
        const message = await messaging.messageForReport(reporterId, id);
        return message && !message.removed ? message.senderId : null;
      }
      case 'provider': {
        const listed = (await artisans.getListing(id)) ?? (await businesses.getListing(id));
        return listed ? id : null;
      }
      case 'account': {
        const user = await identity.getUser(id);
        return user && user.adminRoles.length === 0 && user.status !== 'deleted' ? id : null;
      }
      default: {
        const view = await this.describe(type, id);
        return view && !view.gone ? view.ownerId : null;
      }
    }
  }

  async describe(type: TargetType, id: string): Promise<TargetView | null> {
    const { messaging, reviews, orders, businesses, products, identity } = this.apis;
    const view = (ownerId: string, title: string, text: string | null, gone: boolean, context = {}) => ({
      type,
      id,
      ownerId,
      title,
      text,
      gone,
      context,
    });
    switch (type) {
      case 'message': {
        const message = await messaging.describeMessage(id);
        if (!message) return null;
        const text = message.body ?? (message.hasAttachment ? 'A file' : null);
        return view(message.senderId, 'Chat message', text, message.removed, {
          conversationId: message.conversationId,
        });
      }
      case 'review': {
        const review = await reviews.describeReview(id);
        if (!review) return null;
        return view(review.authorId, `${review.overall}-star review`, review.text, review.hidden, {
          jobId: review.jobId,
          subjectId: review.subjectId,
        });
      }
      case 'product_review':
      case 'store_review': {
        const kind = shopKind(type);
        const review = await orders.describeShopReview(kind, id);
        if (!review) return null;
        const title = `${review.rating}-star ${kind} review`;
        return view(review.customerId, title, review.comment, review.hiddenAt !== null, {
          [kind === 'product' ? 'productId' : 'vendorId']: review.subjectId,
        });
      }
      case 'business_service': {
        const service = await businesses.describeService(id);
        if (!service) return null;
        return view(service.ownerId, service.title, null, service.status !== 'live');
      }
      case 'product': {
        const product = await products.describeProduct(id);
        if (!product) return null;
        return view(product.vendorId, product.name, null, product.status !== 'active');
      }
      case 'provider':
      case 'account': {
        const user = await identity.getUser(id);
        if (!user) return null;
        return view(id, user.fullName, null, user.status === 'deleted');
      }
    }
  }

  async remove(adminId: string, type: TargetType, id: string, note: string): Promise<void> {
    const { messaging, reviews, orders, businesses, products } = this.apis;
    switch (type) {
      case 'message':
        return messaging.removeMessage(id);
      case 'review':
        return reviews.hideReview(id);
      case 'product_review':
      case 'store_review':
        return orders.hideShopReview(shopKind(type), id);
      case 'business_service':
        return businesses.takeDownService(adminId, id, note);
      case 'product':
        return products.takeDownProduct(adminId, id, note);
      default:
        throw contentNotRemovable();
    }
  }
}
