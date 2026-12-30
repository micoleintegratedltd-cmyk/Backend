import type { DecisionLog } from '../../../shared/audit/index.js';
import { NotFoundError, type Kobo, type PageCursor } from '../../../shared/kernel/index.js';
import { refundTooLarge, wrongIssueStatus, wrongOrderStatus } from '../domain/errors.js';
import { CONFIRM_DAYS, orderReference, type Order } from '../domain/order.js';
import type { IssueRepository, OrderIssue } from '../domain/repositories.js';
import type { OrderSteps, OrdersContext } from './order-steps.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const ISSUE_REASONS = ['wrong_item', 'damaged', 'missing_items', 'not_as_described', 'other'] as const;
export type IssueReason = (typeof ISSUE_REASONS)[number];

// A problem the customer finds after delivery. The money stays in escrow while the vendor sends a replacement
// or gives some back, and AskMico decides when the two can't agree.
export class IssueService {
  constructor(
    private readonly ctx: OrdersContext & { issues: IssueRepository; decisions: DecisionLog },
    private readonly steps: OrderSteps,
  ) {}

  get(orderId: string): Promise<OrderIssue | null> {
    return this.ctx.issues.find(orderId);
  }

  list(statuses: OrderIssue['status'][], limit: number, after?: PageCursor): Promise<OrderIssue[]> {
    return this.ctx.issues.list(statuses, limit, after);
  }

  // Stops the 3-day auto-confirm until the problem is sorted out.
  async report(customerId: string, orderId: string, input: { reason: IssueReason; note: string | null }) {
    const { db, orders, issues, clock } = this.ctx;
    return db.transaction(async () => {
      const order = await this.steps.lockFor(customerId, orderId, 'customer');
      this.steps.expect(order, 'take a problem report', 'delivered');
      if (await issues.find(orderId)) throw wrongOrderStatus('take a second problem report');
      await issues.create({ orderId, ...input, createdAt: clock.now() });
      const held = await orders.update(orderId, { status: 'issue', confirmBy: null });
      await this.steps.log(held, {
        actor: 'customer',
        actorId: customerId,
        type: 'issue_reported',
        data: input,
      });
      return held;
    });
  }

  // The vendor sends a replacement. The order goes back to them to dispatch or have ready again.
  async replace(vendorId: string, orderId: string, note: string | null): Promise<Order> {
    const { db, orders, issues, clock } = this.ctx;
    return db.transaction(async () => {
      const order = await this.steps.lockFor(vendorId, orderId, 'vendor');
      await this.openIssue(order);
      await issues.update(orderId, { status: 'replacing', vendorNote: note, respondedAt: clock.now() });
      const back = await orders.update(orderId, {
        status: 'accepted',
        dispatchedAt: null,
        deliveredAt: null,
        readyAt: null,
      });
      await this.steps.log(back, {
        actor: 'vendor',
        actorId: vendorId,
        type: 'issue_replacing',
        data: { note },
      });
      return back;
    });
  }

  // The vendor gives some of the money back now. The customer can then confirm, or still ask AskMico.
  async refundPart(vendorId: string, orderId: string, amountKobo: Kobo, note: string | null): Promise<Order> {
    const { db, orders, issues, payments, clock } = this.ctx;
    return db.transaction(async () => {
      const order = await this.steps.lockFor(vendorId, orderId, 'vendor');
      await this.openIssue(order);
      const held = await payments.orderEscrow(orderId);
      if (amountKobo >= held) throw refundTooLarge(held, true);
      await this.refund(order, amountKobo, 'part');
      const now = clock.now();
      await issues.update(orderId, {
        status: 'partly_refunded',
        vendorNote: note,
        refundedKobo: amountKobo,
        respondedAt: now,
      });
      const back = await orders.update(orderId, {
        status: 'delivered',
        confirmBy: new Date(now.getTime() + CONFIRM_DAYS * DAY_MS),
      });
      await this.steps.log(back, {
        actor: 'vendor',
        actorId: vendorId,
        type: 'issue_refunded',
        data: { refundedKobo: amountKobo, note },
      });
      return back;
    });
  }

  // The customer asks AskMico to decide, if the vendor hasn't answered or the customer isn't satisfied.
  async escalate(customerId: string, orderId: string, note: string | null): Promise<Order> {
    const { db, orders, issues, clock } = this.ctx;
    return db.transaction(async () => {
      const order = await this.steps.lockFor(customerId, orderId, 'customer');
      const issue = await issues.find(orderId);
      if (!issue || !['open', 'partly_refunded'].includes(issue.status))
        throw wrongIssueStatus('go to AskMico');
      this.steps.expect(order, 'go to AskMico', 'issue', 'delivered');
      await issues.update(orderId, { status: 'escalated', escalatedAt: clock.now() });
      const held = await orders.update(orderId, { status: 'issue', confirmBy: null });
      await this.steps.log(held, {
        actor: 'customer',
        actorId: customerId,
        type: 'issue_escalated',
        data: { note },
      });
      return held;
    });
  }

  // AskMico's decision: part of what is held goes back to the customer and the rest to the vendor. The
  // decision is signed and kept.
  async decide(adminId: string, orderId: string, refundKobo: Kobo, note: string): Promise<Order> {
    const { db, orders, issues, payments, decisions, clock } = this.ctx;
    return db.transaction(async () => {
      const order = await orders.lock(orderId);
      if (!order) throw new NotFoundError('Order');
      const issue = await issues.find(orderId);
      if (issue?.status !== 'escalated') throw wrongIssueStatus('be decided');
      const held = await payments.orderEscrow(orderId);
      if (refundKobo > held) throw refundTooLarge(held, false);
      await this.refund(order, refundKobo, 'decision');
      const paidKobo = await this.steps.payVendor(order);
      const now = clock.now();
      await issues.update(orderId, {
        status: 'resolved',
        refundedKobo: issue.refundedKobo + refundKobo,
        decisionNote: note,
        decidedBy: adminId,
        resolvedAt: now,
      });
      const closed = await orders.update(orderId, {
        ...(paidKobo > 0
          ? { status: 'completed', completedAt: now }
          : { status: 'cancelled', cancelledAt: now }),
        cancelReason: paidKobo > 0 ? null : 'Refunded after AskMico reviewed a problem',
        confirmBy: null,
      });
      await decisions.record({
        adminId,
        action: 'orders.issue_decided',
        subjectType: 'order',
        subjectId: orderId,
        details: { reference: orderReference(order), refundKobo, paidKobo, note },
      });
      await this.steps.log(closed, {
        actor: 'admin',
        actorId: adminId,
        type: 'issue_decided',
        data: { refundedKobo: refundKobo, paidKobo, note },
      });
      return closed;
    });
  }

  private async openIssue(order: Order): Promise<OrderIssue> {
    this.steps.expect(order, 'take an answer to the problem', 'issue');
    const issue = await this.ctx.issues.find(order.id);
    if (issue?.status !== 'open') throw wrongIssueStatus('take an answer from the store');
    return issue;
  }

  private async refund(order: Order, amountKobo: Kobo, why: string): Promise<void> {
    if (amountKobo <= 0 || !order.paymentId) return;
    await this.ctx.payments.refundOrder({
      orderId: order.id,
      customerId: order.customerId,
      paymentId: order.paymentId,
      amountKobo,
      reference: `order:${order.id}:refund:${why}`,
      memo: `Order ${orderReference(order)} ${why} refund`,
    });
  }
}
