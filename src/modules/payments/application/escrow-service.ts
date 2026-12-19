import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock, Kobo } from '../../../shared/kernel/index.js';
import { accounts, type AccountRef } from '../domain/ledger.js';
import { allocateRefund } from '../domain/payment.js';
import type { CardRefundRepository, PaymentRepository } from '../domain/repositories.js';
import type { FeeService } from './fee-service.js';
import type { Ledger } from './ledger.js';
import type { PayoutService } from './payout-service.js';
import type { PaymentGateway } from './ports.js';

export interface EscrowMovement {
  jobId: string;
  amountKobo: Kobo;
  // Makes the movement safe to repeat: the same reference is only ever recorded once.
  reference: string;
  memo: string;
}

// Money going back to a customer. It comes out of the job's escrow unless `from` names another account, as for a
// premium plan payment that has no job.
export interface EscrowRefund {
  jobId: string | null;
  amountKobo: Kobo;
  reference: string;
  memo: string;
  customerId: string;
  // Sends the money back on this payment only, instead of spreading it across the job's payments.
  paymentId?: string;
  from?: AccountRef;
}

export interface EscrowServiceDeps {
  db: Database;
  ledger: Ledger;
  payments: PaymentRepository;
  cardRefunds: CardRefundRepository;
  payouts: PayoutService;
  gateway: PaymentGateway | null;
  events: EventBus;
  clock: Clock;
  logger: Logger;
  fees: FeeService;
}

// Moves money out of a job's escrow: to the provider when work is approved, or back to the customer.
export class EscrowService {
  constructor(private readonly deps: EscrowServiceDeps) {}

  balance(jobId: string): Promise<Kobo> {
    return this.deps.ledger.balance(accounts.escrow(jobId));
  }

  // Pays the provider from escrow, keeping AskMico's fee for their kind of provider, and queues the bank
  // transfer.
  async release(input: EscrowMovement & { providerId: string }): Promise<boolean> {
    const { db, ledger, payouts, fees } = this.deps;
    return db.transaction(async () => {
      const fee = await fees.providerFee(input.providerId, input.amountKobo);
      const earned = input.amountKobo - fee;
      const posted = await ledger.post({
        kind: 'release',
        reference: input.reference,
        jobId: input.jobId,
        memo: input.memo,
        movements: [
          {
            from: accounts.escrow(input.jobId),
            to: accounts.providerPayable(input.providerId),
            amount: earned,
          },
          { from: accounts.escrow(input.jobId), to: accounts.platformRevenue(), amount: fee },
        ],
      });
      if (posted && earned > 0) {
        await payouts.queue({
          recipientId: input.providerId,
          purpose: 'earnings',
          jobId: input.jobId,
          paymentId: null,
          amountKobo: earned,
        });
      }
      return posted;
    });
  }

  // Pays a vendor from a shop order's escrow, keeping AskMico's vendor fee, and queues the bank transfer.
  async releaseOrder(input: {
    orderId: string;
    vendorId: string;
    amountKobo: Kobo;
    reference: string;
    memo: string;
  }): Promise<boolean> {
    const { db, ledger, payouts, fees } = this.deps;
    return db.transaction(async () => {
      const fee = await fees.providerFee(input.vendorId, input.amountKobo);
      const earned = input.amountKobo - fee;
      const posted = await ledger.post({
        kind: 'release',
        reference: input.reference,
        jobId: null,
        memo: input.memo,
        movements: [
          {
            from: accounts.escrow(input.orderId),
            to: accounts.providerPayable(input.vendorId),
            amount: earned,
          },
          { from: accounts.escrow(input.orderId), to: accounts.platformRevenue(), amount: fee },
        ],
      });
      if (posted && earned > 0) {
        await payouts.queue({
          recipientId: input.vendorId,
          purpose: 'earnings',
          jobId: null,
          paymentId: null,
          amountKobo: earned,
        });
      }
      return posted;
    });
  }

  // Gives money back to the customer through Payaza, onto the card they paid with. Anything Payaza can't
  // refund, like a payment made by transfer, goes to the customer's bank account instead.
  async refund(input: EscrowRefund): Promise<boolean> {
    const { db, ledger, cardRefunds, payouts, clock } = this.deps;
    const from = input.from ?? (input.jobId ? accounts.escrow(input.jobId) : null);
    if (!from) throw new Error('A refund needs a job or an account to take the money from.');
    return db.transaction(async () => {
      const posted = await ledger.post({
        kind: 'refund',
        reference: input.reference,
        jobId: input.jobId,
        memo: input.memo,
        movements: [
          {
            from,
            to: accounts.customerRefund(input.customerId),
            amount: input.amountKobo,
          },
        ],
      });
      if (!posted) return false;

      const { parts, unmatched } = input.paymentId
        ? { parts: [{ paymentId: input.paymentId, amount: input.amountKobo }], unmatched: 0 }
        : input.jobId
          ? await this.splitAcrossPayments(input.jobId, input.amountKobo)
          : { parts: [], unmatched: input.amountKobo };
      for (const part of parts) {
        const refund = await cardRefunds.create(
          {
            paymentId: part.paymentId,
            customerId: input.customerId,
            jobId: input.jobId,
            amountKobo: part.amount,
          },
          clock.now(),
        );
        await db.afterCommit(() => this.sendCardRefundQuietly(refund.id));
      }
      if (unmatched > 0) await payouts.queue(this.refundPayout(input, null, unmatched));
      return true;
    });
  }

  private async splitAcrossPayments(jobId: string, amountKobo: Kobo) {
    const { payments } = this.deps;
    const paid = (await payments.listForJob(jobId))
      .filter((payment) => payment.status === 'succeeded')
      .reverse();
    const refunded = await payments.refundedByPayment(paid.map((payment) => payment.id));
    return allocateRefund(
      amountKobo,
      paid.map((payment) => ({
        id: payment.id,
        amountKobo: payment.receivedKobo ?? payment.amountKobo,
        refundedKobo: refunded.get(payment.id) ?? 0,
      })),
    );
  }

  async sweep(): Promise<void> {
    for (const id of await this.deps.cardRefunds.pending(50)) await this.sendCardRefundQuietly(id);
  }

  private refundPayout(input: EscrowRefund, paymentId: string | null, amount: Kobo) {
    return {
      recipientId: input.customerId,
      purpose: 'refund' as const,
      jobId: input.jobId,
      paymentId,
      amountKobo: amount,
    };
  }

  private async sendCardRefundQuietly(refundId: string): Promise<void> {
    try {
      await this.sendCardRefund(refundId);
    } catch (err) {
      this.deps.logger.error({ err, refundId }, 'card refund failed');
    }
  }

  // Asks Payaza to put the money back on the card. If it can't, the money goes to the customer's bank
  // account instead.
  private async sendCardRefund(refundId: string): Promise<void> {
    const { db, cardRefunds, payments, gateway, ledger, payouts, events } = this.deps;
    if (!gateway) return;
    const claimed = await db.transaction(async () => {
      const refund = await cardRefunds.lock(refundId);
      if (refund?.status !== 'pending') return null;
      return cardRefunds.update(refundId, { status: 'processing' });
    });
    if (!claimed) return;
    const payment = await payments.find(claimed.paymentId);
    const result = payment
      ? await gateway
          .refundCard({
            // Payaza's refund API only knows the payment by its own reference, not ours.
            transactionReference: payment.providerReference ?? payment.reference,
            amountKobo: claimed.amountKobo,
            reason: 'AskMico escrow refund',
          })
          .catch((err: unknown) => ({ ok: false as const, reason: String(err) }))
      : { ok: false as const, reason: 'The original payment is missing.' };

    await db.transaction(async () => {
      if (result.ok) {
        await cardRefunds.update(refundId, { status: 'succeeded', lastError: null });
        await ledger.post({
          kind: 'card_refund',
          reference: `card-refund:${refundId}`,
          jobId: claimed.jobId,
          memo: 'Refunded to card',
          movements: [
            {
              from: accounts.customerRefund(claimed.customerId),
              to: accounts.disbursements(),
              amount: claimed.amountKobo,
            },
          ],
        });
        await events.publish('payments.money_sent', {
          id: refundId,
          channel: 'card',
          recipientId: claimed.customerId,
          purpose: 'refund',
          jobId: claimed.jobId,
          amountKobo: claimed.amountKobo,
          bankName: null,
          lastFour: null,
        });
      } else {
        await cardRefunds.update(refundId, { status: 'moved_to_payout', lastError: result.reason });
        await payouts.queue({
          recipientId: claimed.customerId,
          purpose: 'refund',
          jobId: claimed.jobId,
          paymentId: claimed.paymentId,
          amountKobo: claimed.amountKobo,
        });
      }
    });
  }
}
