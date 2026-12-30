import { firstName } from '../../../shared/kernel/index.js';
import type { ProductsApi } from '../../products/index.js';
import { orderReference, type Order } from '../domain/order.js';
import type { OrderEvent, OrderIssue } from '../domain/repositories.js';
import type { CartEntry } from './cart-service.js';

const items = (products: ProductsApi, order: Order) =>
  Promise.all(
    order.items.map(async (item) => ({
      productId: item.productId,
      name: item.name,
      sku: item.sku,
      unitKobo: item.unitKobo,
      quantity: item.quantity,
      imageUrl: item.imageKey ? await products.imageUrl(item.imageKey) : null,
    })),
  );

const money = (order: Order) => ({
  itemsKobo: order.itemsKobo,
  deliveryKobo: order.deliveryKobo,
  totalKobo: order.totalKobo,
  // The VAT inside the total; 0 when the store isn't VAT-registered.
  vatKobo: order.vatKobo,
});

const receiver = (order: Order) =>
  order.receiverName || order.receiverPhone ? { name: order.receiverName, phone: order.receiverPhone } : null;

const dates = (order: Order) => ({
  createdAt: order.createdAt,
  paidAt: order.paidAt,
  acceptBy: order.acceptBy,
  acceptedAt: order.acceptedAt,
  readyAt: order.readyAt,
  dispatchedAt: order.dispatchedAt,
  deliveredAt: order.deliveredAt,
  confirmBy: order.confirmBy,
  completedAt: order.completedAt,
});

// The problem report, if there is one, as both sides see it.
export const toIssueView = (issue: OrderIssue | null) =>
  issue
    ? {
        reason: issue.reason,
        note: issue.note,
        status: issue.status,
        vendorNote: issue.vendorNote,
        refundedKobo: issue.refundedKobo,
        decisionNote: issue.decisionNote,
        escalatedAt: issue.escalatedAt,
        resolvedAt: issue.resolvedAt,
        createdAt: issue.createdAt,
      }
    : null;

const timeline = (events: OrderEvent[]) =>
  events.map((e) => ({ type: e.type, actor: e.actor, data: e.data, at: e.createdAt }));

// The customer's view. The rider's phone shows once the order is out for delivery.
export async function toCustomerOrder(
  products: ProductsApi,
  order: Order,
  storeName: string | null,
  events: OrderEvent[],
  issue: OrderIssue | null,
) {
  const out = order.status === 'dispatched' || order.status === 'delivered';
  return {
    id: order.id,
    reference: orderReference(order),
    status: order.status,
    store: { id: order.vendorId, name: storeName },
    fulfilment: order.fulfilment,
    deliveryAddress: order.address,
    receiver: receiver(order),
    receiptNumber: order.receiptNumber,
    note: order.note,
    items: await items(products, order),
    money: money(order),
    // Pay with POST /payments/{paymentId}/checkout while the order waits for payment.
    paymentId: order.status === 'awaiting_payment' ? order.paymentId : null,
    holdUntil: order.holdUntil,
    rider: out ? { name: order.riderName, phone: order.riderPhone } : null,
    rejectReason: order.rejectReason,
    cancelReason: order.cancelReason,
    cancelRequest: order.cancelRequestedAt
      ? { at: order.cancelRequestedAt, note: order.cancelRequestNote }
      : null,
    issue: toIssueView(issue),
    ...dates(order),
    timeline: timeline(events),
  };
}

// The vendor's view: who it's for (first name only) and where it goes.
export async function toVendorOrder(
  products: ProductsApi,
  order: Order,
  customerName: string | null,
  events: OrderEvent[],
  issue: OrderIssue | null,
) {
  return {
    id: order.id,
    reference: orderReference(order),
    status: order.status,
    customer: { firstName: customerName ? firstName(customerName) : null },
    fulfilment: order.fulfilment,
    deliveryArea: order.deliveryArea,
    deliveryAddress: order.address,
    receiver: receiver(order),
    receiptNumber: order.receiptNumber,
    note: order.note,
    items: await items(products, order),
    money: money(order),
    rider: order.riderName ? { name: order.riderName, phone: order.riderPhone } : null,
    rejectReason: order.rejectReason,
    cancelReason: order.cancelReason,
    cancelRequest: order.cancelRequestedAt
      ? { at: order.cancelRequestedAt, note: order.cancelRequestNote }
      : null,
    issue: toIssueView(issue),
    ...dates(order),
    timeline: timeline(events),
  };
}

// The cart, grouped by store, as the checkout screen shows it.
export async function toCartView(
  products: ProductsApi,
  entries: CartEntry[],
  storeNames: Map<string, string | null>,
) {
  const groups = new Map<string, Awaited<ReturnType<typeof line>>[]>();
  async function line(entry: CartEntry) {
    const product = entry.product;
    return {
      productId: entry.line.productId,
      name: product?.name ?? null,
      quantity: entry.line.quantity,
      unitKobo: product?.priceKobo ?? null,
      inStock: product?.stock ?? 0,
      // Off sale or short of stock: it stays in the cart but can't be bought until it's fixed.
      available: Boolean(product?.onSale) && (product?.stock ?? 0) >= entry.line.quantity,
      imageUrl: product?.coverKey ? await products.imageUrl(product.coverKey) : null,
    };
  }
  const unknownStore = 'unavailable';
  for (const entry of entries) {
    const key = entry.product?.vendorId ?? unknownStore;
    groups.set(key, [...(groups.get(key) ?? []), await line(entry)]);
  }
  return [...groups].map(([vendorId, lines]) => ({
    store: vendorId === unknownStore ? null : { id: vendorId, name: storeNames.get(vendorId) ?? null },
    lines,
    itemsKobo: lines.filter((l) => l.available).reduce((sum, l) => sum + (l.unitKobo ?? 0) * l.quantity, 0),
  }));
}
