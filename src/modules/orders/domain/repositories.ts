import type { Kobo, PageCursor } from '../../../shared/kernel/index.js';
import type { Order, OrderItem, OrderStatus } from './order.js';

export interface CartLine {
  productId: string;
  quantity: number;
  addedAt: Date;
}

export interface CartRepository {
  list(customerId: string): Promise<CartLine[]>;
  set(customerId: string, productId: string, quantity: number, at: Date): Promise<void>;
  remove(customerId: string, productIds: string[]): Promise<void>;
}

export type NewOrder = Pick<
  Order,
  | 'customerId'
  | 'vendorId'
  | 'fulfilment'
  | 'itemsKobo'
  | 'deliveryKobo'
  | 'totalKobo'
  | 'deliveryArea'
  | 'address'
  | 'receiverName'
  | 'receiverPhone'
  | 'vatKobo'
  | 'note'
  | 'holdUntil'
  | 'createdAt'
> & { items: Omit<OrderItem, 'id'>[] };

export type OrderChanges = Partial<
  Omit<
    Order,
    | 'id'
    | 'customerId'
    | 'vendorId'
    | 'createdAt'
    | 'items'
    | 'itemsKobo'
    | 'deliveryKobo'
    | 'totalKobo'
    | 'vatKobo'
    | 'receiverName'
    | 'receiverPhone'
  >
>;

export interface OrderEvent {
  type: string;
  actor: 'customer' | 'vendor' | 'admin' | 'system';
  actorId: string | null;
  data: Record<string, unknown>;
  createdAt: Date;
}

export interface OrderRepository {
  create(order: NewOrder): Promise<Order>;
  // The next receipt number in the sequence. Call it inside the transaction that marks the order paid.
  nextReceiptNumber(): Promise<number>;
  find(id: string): Promise<Order | null>;
  lock(id: string): Promise<Order | null>;
  update(id: string, changes: OrderChanges): Promise<Order>;
  listForCustomer(customerId: string, statuses: OrderStatus[] | undefined, limit: number): Promise<Order[]>;
  countForCustomer(customerId: string, status: OrderStatus): Promise<number>;
  listForVendor(vendorId: string, statuses: OrderStatus[] | undefined, limit: number): Promise<Order[]>;
  // Orders in this status whose time ran out on this column.
  due(
    status: OrderStatus,
    column: 'holdUntil' | 'acceptBy' | 'confirmBy',
    now: Date,
    limit: number,
  ): Promise<string[]>;
  // Money and count of the vendor's sales placed since the date.
  sales(vendorId: string, statuses: OrderStatus[], since: Date): Promise<{ totalKobo: Kobo; orders: number }>;
  addEvent(orderId: string, event: OrderEvent): Promise<void>;
  events(orderId: string): Promise<OrderEvent[]>;
}

export type IssueStatus = 'open' | 'replacing' | 'partly_refunded' | 'escalated' | 'resolved';

export interface OrderIssue {
  id: string;
  orderId: string;
  reason: string;
  note: string | null;
  status: IssueStatus;
  vendorNote: string | null;
  refundedKobo: Kobo;
  decisionNote: string | null;
  decidedBy: string | null;
  respondedAt: Date | null;
  escalatedAt: Date | null;
  resolvedAt: Date | null;
  createdAt: Date;
}

export interface IssueRepository {
  create(issue: Pick<OrderIssue, 'orderId' | 'reason' | 'note' | 'createdAt'>): Promise<OrderIssue>;
  find(orderId: string): Promise<OrderIssue | null>;
  // Oldest first, like a queue; after the cursor for the next page.
  list(statuses: IssueStatus[], limit: number, after?: PageCursor): Promise<OrderIssue[]>;
  update(
    orderId: string,
    changes: Partial<Omit<OrderIssue, 'id' | 'orderId' | 'createdAt'>>,
  ): Promise<OrderIssue>;
}

export interface Review {
  orderId: string;
  customerId: string;
  rating: number;
  comment: string | null;
  createdAt: Date;
}

export type ShopReviewKind = 'product' | 'store';

// A saved review, as the shop and the trust and safety team see it.
export interface StoredReview extends Review {
  id: string;
  kind: ShopReviewKind;
  // The product or store (vendor) it is about.
  subjectId: string;
  hiddenAt: Date | null;
}

export interface ReviewRepository {
  hasReviewed(orderId: string): Promise<boolean>;
  addVendorReview(review: Review & { vendorId: string }): Promise<void>;
  addProductReview(review: Review & { productId: string }): Promise<void>;
  // Public lists, so hidden reviews are left out.
  forProduct(productId: string, limit: number): Promise<StoredReview[]>;
  forVendor(vendorId: string, limit: number): Promise<StoredReview[]>;
  find(kind: ShopReviewKind, id: string): Promise<StoredReview | null>;
  hide(kind: ShopReviewKind, id: string, at: Date): Promise<void>;
}
