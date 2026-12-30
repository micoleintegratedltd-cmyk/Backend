import type { Logger } from '../../../shared/http/logger.js';
import { wrongFulfilment } from '../domain/errors.js';
import { ACCEPT_HOURS, CONFIRM_DAYS, receiptNumber, type Order } from '../domain/order.js';
import type { CartRepository, IssueRepository, OrderChanges } from '../domain/repositories.js';
import type { OrderSteps, OrdersContext } from './order-steps.js';

const HOUR_MS = 60 * 60 * 1000;

// What one vendor step changes on the order, and what it records in the timeline.
interface StepResult {
  changes: OrderChanges;
  type: string;
  data?: Record<string, unknown>;
}
const DAY_MS = 24 * HOUR_MS;

// An order from payment to payout: the vendor accepts, gets it ready or sends it out, and marks it delivered;
// the customer confirms and the vendor is paid. The timer handles the cases where someone doesn't act.
export class OrderService {
  constructor(
    private readonly ctx: OrdersContext & { cart: CartRepository; issues: IssueRepository; logger: Logger },
    private readonly steps: OrderSteps,
  ) {}

  // The payment reached escrow. The vendor now has 2 hours to accept, and the cart lets go of what was bought.
  async paid(orderId: string, paymentId: string): Promise<void> {
    const { db, orders, cart, clock, logger } = this.ctx;
    await db.transaction(async () => {
      const order = await orders.lock(orderId);
      if (order?.status !== 'awaiting_payment' || order.paymentId !== paymentId) {
        return logger.warn(
          { orderId, paymentId, status: order?.status },
          'payment for an order that moved on',
        );
      }
      const now = clock.now();
      const paid = await orders.update(orderId, {
        status: 'paid',
        paidAt: now,
        receiptNumber: receiptNumber(await orders.nextReceiptNumber()),
        holdUntil: null,
        acceptBy: new Date(now.getTime() + ACCEPT_HOURS * HOUR_MS),
      });
      await cart.remove(
        order.customerId,
        order.items.map((item) => item.productId),
      );
      await this.steps.log(paid, { actor: 'customer', actorId: order.customerId, type: 'order_paid' });
    });
  }

  // A short payment was sent back and a new request made for the full amount.
  async paymentReplaced(orderId: string, paymentId: string): Promise<void> {
    const order = await this.ctx.orders.lock(orderId);
    if (order?.status === 'awaiting_payment') await this.ctx.orders.update(orderId, { paymentId });
  }

  accept(vendorId: string, orderId: string): Promise<Order> {
    return this.move(vendorId, orderId, 'be accepted', ['paid'], (order, now) => ({
      changes: { status: 'accepted', acceptedAt: now, acceptBy: null },
      type: 'order_accepted',
    }));
  }

  // The vendor can't fill the order. The customer gets everything back and the stock goes back on sale.
  async reject(vendorId: string, orderId: string, reason: string): Promise<Order> {
    return this.ctx.db.transaction(async () => {
      const order = await this.steps.lockFor(vendorId, orderId, 'vendor');
      this.steps.expect(order, 'be rejected', 'paid');
      const refundedKobo = await this.steps.refundAll(order, 'rejected');
      await this.steps.releaseStock(order);
      const rejected = await this.ctx.orders.update(orderId, {
        status: 'rejected',
        rejectReason: reason,
        acceptBy: null,
      });
      await this.steps.log(rejected, {
        actor: 'vendor',
        actorId: vendorId,
        type: 'order_rejected',
        data: { reason, refundedKobo },
      });
      return rejected;
    });
  }

  readyForPickup(vendorId: string, orderId: string): Promise<Order> {
    return this.move(vendorId, orderId, 'be ready for pickup', ['accepted'], (order, now) => {
      if (order.fulfilment !== 'pickup') throw wrongFulfilment('be picked up');
      return { changes: { status: 'ready_for_pickup', readyAt: now }, type: 'order_ready' };
    });
  }

  dispatch(vendorId: string, orderId: string, rider: { name: string; phone: string }): Promise<Order> {
    return this.move(vendorId, orderId, 'be sent out', ['accepted'], (order, now) => {
      if (order.fulfilment === 'pickup') throw wrongFulfilment('be sent out');
      return {
        changes: { status: 'dispatched', dispatchedAt: now, riderName: rider.name, riderPhone: rider.phone },
        type: 'order_dispatched',
        data: { riderName: rider.name },
      };
    });
  }

  // Handed over, by the rider or at the counter. The customer has 3 days to confirm or raise an issue.
  delivered(vendorId: string, orderId: string): Promise<Order> {
    return this.move(
      vendorId,
      orderId,
      'be marked delivered',
      ['dispatched', 'ready_for_pickup'],
      (_order, now) => ({
        changes: {
          status: 'delivered',
          deliveredAt: now,
          confirmBy: new Date(now.getTime() + CONFIRM_DAYS * DAY_MS),
        },
        type: 'order_delivered',
      }),
    );
  }

  // The customer is happy: the order completes and the vendor is paid.
  async confirm(customerId: string, orderId: string): Promise<Order> {
    return this.ctx.db.transaction(async () => {
      const order = await this.steps.lockFor(customerId, orderId, 'customer');
      this.steps.expect(order, 'be confirmed', 'delivered');
      return this.complete(order, 'customer', customerId);
    });
  }

  // Unpaid checkouts let their stock go, unaccepted orders are refunded, and delivered orders confirm themselves.
  async sweep(): Promise<void> {
    const { orders, clock } = this.ctx;
    const now = clock.now();
    for (const id of await orders.due('awaiting_payment', 'holdUntil', now, 50))
      await this.quietly(id, () => this.lapse(id));
    for (const id of await orders.due('paid', 'acceptBy', now, 50))
      await this.quietly(id, () => this.expire(id));
    for (const id of await orders.due('delivered', 'confirmBy', now, 50))
      await this.quietly(id, () => this.autoConfirm(id));
  }

  private async lapse(orderId: string): Promise<void> {
    const { db, orders, payments, clock } = this.ctx;
    await db.transaction(async () => {
      const order = await orders.lock(orderId);
      if (order?.status !== 'awaiting_payment' || !order.holdUntil || order.holdUntil > clock.now()) return;
      // Cancelled first, so a payment that arrives late is sent straight back.
      await payments.cancelOpenForOrder(orderId);
      await this.steps.releaseStock(order);
      const lapsed = await orders.update(orderId, { status: 'unpaid', holdUntil: null });
      await this.steps.log(lapsed, { actor: 'system', actorId: null, type: 'order_unpaid' });
    });
  }

  private async expire(orderId: string): Promise<void> {
    const { db, orders, clock } = this.ctx;
    await db.transaction(async () => {
      const order = await orders.lock(orderId);
      if (order?.status !== 'paid' || !order.acceptBy || order.acceptBy > clock.now()) return;
      const refundedKobo = await this.steps.refundAll(order, 'expired');
      await this.steps.releaseStock(order);
      const expired = await orders.update(orderId, { status: 'expired', acceptBy: null });
      await this.steps.log(expired, {
        actor: 'system',
        actorId: null,
        type: 'order_expired',
        data: { refundedKobo },
      });
    });
  }

  private async autoConfirm(orderId: string): Promise<void> {
    const { db, orders, clock } = this.ctx;
    await db.transaction(async () => {
      const order = await orders.lock(orderId);
      if (order?.status !== 'delivered' || !order.confirmBy || order.confirmBy > clock.now()) return;
      await this.complete(order, 'system', null);
    });
  }

  private async complete(order: Order, actor: 'customer' | 'system', actorId: string | null): Promise<Order> {
    const paidKobo = await this.steps.payVendor(order);
    // A replacement or part refund that the customer is now happy with is settled.
    const issue = await this.ctx.issues.find(order.id);
    if (issue && issue.status !== 'resolved') {
      await this.ctx.issues.update(order.id, { status: 'resolved', resolvedAt: this.ctx.clock.now() });
    }
    const completed = await this.ctx.orders.update(order.id, {
      status: 'completed',
      completedAt: this.ctx.clock.now(),
      confirmBy: null,
    });
    await this.steps.log(completed, {
      actor,
      actorId,
      type: actor === 'system' ? 'order_auto_confirmed' : 'order_confirmed',
      data: { paidKobo },
    });
    return completed;
  }

  private async move(
    vendorId: string,
    orderId: string,
    doing: string,
    from: Order['status'][],
    decide: (order: Order, now: Date) => StepResult,
  ): Promise<Order> {
    return this.ctx.db.transaction(async () => {
      const order = await this.steps.lockFor(vendorId, orderId, 'vendor');
      this.steps.expect(order, doing, ...from);
      const { changes, type, data } = decide(order, this.ctx.clock.now());
      const updated = await this.ctx.orders.update(orderId, changes);
      await this.steps.log(updated, { actor: 'vendor', actorId: vendorId, type, data });
      return updated;
    });
  }

  private async quietly(orderId: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (err) {
      this.ctx.logger.error({ err, orderId }, 'order timer step failed');
    }
  }
}
