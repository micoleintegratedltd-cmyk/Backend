import type { Kobo } from '../../../shared/kernel/index.js';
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
  | 'note'
  | 'holdUntil'
  | 'createdAt'
> & { items: Omit<OrderItem, 'id'>[] };

export type OrderChanges = Partial<
  Omit<
    Order,
    'id' | 'customerId' | 'vendorId' | 'createdAt' | 'items' | 'itemsKobo' | 'deliveryKobo' | 'totalKobo'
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
  find(id: string): Promise<Order | null>;
  lock(id: string): Promise<Order | null>;
  update(id: string, changes: OrderChanges): Promise<Order>;
  listForCustomer(customerId: string, statuses: OrderStatus[] | undefined, limit: number): Promise<Order[]>;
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
