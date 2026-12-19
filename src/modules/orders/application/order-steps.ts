import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { ProductsApi } from '../../products/index.js';
import { wrongOrderStatus } from '../domain/errors.js';
import { orderReference, type Order, type OrderStatus } from '../domain/order.js';
import type { OrderEvent, OrderRepository } from '../domain/repositories.js';

export interface OrdersContext {
  db: Database;
  orders: OrderRepository;
  products: ProductsApi;
  payments: PaymentsApi;
  events: EventBus;
  clock: Clock;
}

export type Side = 'customer' | 'vendor';

// Steps every order service shares: loading an order for one side, checking where it is, recording what
// happened, and moving its money and stock.
export class OrderSteps {
  constructor(private readonly ctx: OrdersContext) {}

  // Locks the order for an update, if it belongs to this customer or vendor.
  async lockFor(userId: string, orderId: string, side: Side): Promise<Order> {
    const order = await this.ctx.orders.lock(orderId);
    const owner = side === 'customer' ? order?.customerId : order?.vendorId;
    if (!order || owner !== userId) throw new NotFoundError('Order');
    return order;
  }

  expect(order: Order, doing: string, ...statuses: OrderStatus[]): void {
    if (!statuses.includes(order.status)) throw wrongOrderStatus(doing);
  }

  async log(
    order: Order,
    event: Omit<OrderEvent, 'createdAt' | 'data'> & { data?: Record<string, unknown> },
  ) {
    const data = event.data ?? {};
    await this.ctx.orders.addEvent(order.id, { ...event, data, createdAt: this.ctx.clock.now() });
    await this.ctx.events.publish('orders.activity', {
      orderId: order.id,
      customerId: order.customerId,
      vendorId: order.vendorId,
      type: event.type,
      data: { reference: orderReference(order), ...data },
    });
  }

  // Puts the order's stock back on sale.
  releaseStock(order: Order): Promise<void> {
    return this.ctx.products.release(
      order.items.map((item) => ({ productId: item.productId, quantity: item.quantity })),
    );
  }

  // Sends everything still in the order's escrow back onto the customer's payment.
  async refundAll(order: Order, why: string): Promise<number> {
    const held = await this.ctx.payments.orderEscrow(order.id);
    if (held > 0 && order.paymentId) {
      await this.ctx.payments.refundOrder({
        orderId: order.id,
        customerId: order.customerId,
        paymentId: order.paymentId,
        amountKobo: held,
        reference: `order:${order.id}:refund:${why}`,
        memo: `Order ${orderReference(order)} ${why}`,
      });
    }
    return held;
  }

  // Pays the vendor everything in the order's escrow, less AskMico's vendor fee.
  async payVendor(order: Order): Promise<number> {
    const held = await this.ctx.payments.orderEscrow(order.id);
    if (held > 0) {
      await this.ctx.payments.releaseOrder({
        orderId: order.id,
        vendorId: order.vendorId,
        amountKobo: held,
        reference: `order:${order.id}:release`,
        memo: `Order ${orderReference(order)} completed`,
      });
    }
    return held;
  }
}
