import type { Kobo } from '../../../shared/kernel/index.js';

export type OrderStatus =
  | 'awaiting_payment'
  | 'paid'
  | 'accepted'
  | 'ready_for_pickup'
  | 'dispatched'
  | 'delivered'
  | 'completed'
  | 'rejected'
  | 'expired'
  | 'cancelled'
  | 'issue'
  | 'unpaid';

export type Fulfilment = 'pickup' | 'standard' | 'same_day';

export interface OrderItem {
  id: string;
  productId: string;
  name: string;
  sku: string | null;
  imageKey: string | null;
  unitKobo: Kobo;
  quantity: number;
}

export interface Order {
  id: string;
  customerId: string;
  vendorId: string;
  status: OrderStatus;
  fulfilment: Fulfilment;
  itemsKobo: Kobo;
  deliveryKobo: Kobo;
  totalKobo: Kobo;
  deliveryArea: string | null;
  address: string | null;
  // Who takes the delivery, when it isn't the buyer.
  receiverName: string | null;
  receiverPhone: string | null;
  note: string | null;
  // VAT inside the total, for VAT-registered stores; 0 otherwise.
  vatKobo: Kobo;
  // Given when the order is paid, like AMR-0000123.
  receiptNumber: string | null;
  paymentId: string | null;
  holdUntil: Date | null;
  paidAt: Date | null;
  acceptBy: Date | null;
  acceptedAt: Date | null;
  rejectReason: string | null;
  readyAt: Date | null;
  dispatchedAt: Date | null;
  riderName: string | null;
  riderPhone: string | null;
  deliveredAt: Date | null;
  confirmBy: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  // After dispatch the customer can only ask to cancel; the vendor agrees or says no.
  cancelRequestedAt: Date | null;
  cancelRequestNote: string | null;
  createdAt: Date;
  items: OrderItem[];
}

// Nigerian VAT. Prices already include it, so the VAT part of a total is 7.5/107.5 of it.
export const VAT_PERCENT = 7.5;
export const vatInside = (totalKobo: Kobo): Kobo =>
  Math.round((totalKobo * VAT_PERCENT) / (100 + VAT_PERCENT));

export const receiptNumber = (n: number) => `AMR-${String(n).padStart(7, '0')}`;

// Stock is held this long while the customer pays.
export const HOLD_MINUTES = 30;
// The vendor has this long to accept a paid order, or the money goes back.
export const ACCEPT_HOURS = 2;
// After delivery the customer has this long to confirm or raise an issue before it confirms itself.
export const CONFIRM_DAYS = 3;

// Each unpaid checkout holds stock, so a customer can only have this many at once.
export const MAX_UNPAID_ORDERS = 3;

export const MAX_QUANTITY = 99;
export const MAX_CART_LINES = 50;

// Orders that took the customer's money and are still going.
export const OPEN_STATUSES: OrderStatus[] = [
  'paid',
  'accepted',
  'ready_for_pickup',
  'dispatched',
  'delivered',
];
// Orders that count as sales: paid, and not sent back.
export const SOLD_STATUSES: OrderStatus[] = [...OPEN_STATUSES, 'completed'];

export const orderReference = (order: Pick<Order, 'id'>) =>
  `ORD-${order.id.replaceAll('-', '').slice(-8).toUpperCase()}`;

// Areas match without minding case or extra spaces.
export const sameArea = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
