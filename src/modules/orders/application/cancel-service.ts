import { wrongOrderStatus } from '../domain/errors.js';
import type { Order } from '../domain/order.js';
import type { OrderSteps, OrdersContext } from './order-steps.js';

// Calling an order off. Before it is sent out the customer can cancel for free and the stock goes back on sale.
// Once it is on the way the customer can only ask, and the vendor decides. A vendor can also cancel an
// order they accepted but can't fill.
export class CancelService {
  constructor(
    private readonly ctx: OrdersContext,
    private readonly steps: OrderSteps,
  ) {}

  async byCustomer(customerId: string, orderId: string, reason: string): Promise<Order> {
    const { db, orders, payments, clock } = this.ctx;
    return db.transaction(async () => {
      const order = await this.steps.lockFor(customerId, orderId, 'customer');
      if (order.status === 'dispatched') {
        if (order.cancelRequestedAt) throw wrongOrderStatus('take another cancel request');
        const asked = await orders.update(orderId, {
          cancelRequestedAt: clock.now(),
          cancelRequestNote: reason,
        });
        await this.steps.log(asked, {
          actor: 'customer',
          actorId: customerId,
          type: 'cancel_requested',
          data: { reason },
        });
        return asked;
      }
      this.steps.expect(order, 'be cancelled', 'awaiting_payment', 'paid', 'accepted', 'ready_for_pickup');
      if (order.status === 'awaiting_payment') await payments.cancelOpenForOrder(orderId);
      const refundedKobo = await this.steps.refundAll(order, 'cancelled');
      await this.steps.releaseStock(order);
      return this.close(order, 'customer', customerId, reason, refundedKobo);
    });
  }

  // The vendor's answer to a customer asking to cancel an order that is on its way.
  async answer(vendorId: string, orderId: string, agree: boolean): Promise<Order> {
    const { db, orders } = this.ctx;
    return db.transaction(async () => {
      const order = await this.steps.lockFor(vendorId, orderId, 'vendor');
      if (!order.cancelRequestedAt) throw wrongOrderStatus('take an answer to a cancel request');
      if (!agree) {
        const kept = await orders.update(orderId, { cancelRequestedAt: null, cancelRequestNote: null });
        await this.steps.log(kept, { actor: 'vendor', actorId: vendorId, type: 'cancel_declined' });
        return kept;
      }
      this.steps.expect(order, 'be cancelled', 'dispatched');
      // The goods are out, so the vendor restocks them when they come back.
      const refundedKobo = await this.steps.refundAll(order, 'cancelled');
      return this.close(
        order,
        'vendor',
        vendorId,
        order.cancelRequestNote ?? 'Agreed with the customer',
        refundedKobo,
      );
    });
  }

  // The vendor accepted the order but can't fill it after all.
  async byVendor(vendorId: string, orderId: string, reason: string): Promise<Order> {
    return this.ctx.db.transaction(async () => {
      const order = await this.steps.lockFor(vendorId, orderId, 'vendor');
      this.steps.expect(order, 'be cancelled', 'accepted', 'ready_for_pickup');
      const refundedKobo = await this.steps.refundAll(order, 'cancelled');
      await this.steps.releaseStock(order);
      return this.close(order, 'vendor', vendorId, reason, refundedKobo);
    });
  }

  private async close(
    order: Order,
    by: 'customer' | 'vendor',
    actorId: string,
    reason: string,
    refundedKobo: number,
  ) {
    const cancelled = await this.ctx.orders.update(order.id, {
      status: 'cancelled',
      cancelledAt: this.ctx.clock.now(),
      cancelReason: reason,
      cancelRequestedAt: null,
      holdUntil: null,
      acceptBy: null,
    });
    await this.steps.log(cancelled, {
      actor: by,
      actorId,
      type: 'order_cancelled',
      data: { by, reason, refundedKobo },
    });
    return cancelled;
  }
}
