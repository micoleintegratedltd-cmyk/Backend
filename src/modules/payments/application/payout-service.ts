import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { addSeconds, NotFoundError, type Clock, type PageCursor } from '../../../shared/kernel/index.js';
import { payoutNotRetryable } from '../domain/errors.js';
import { accounts } from '../domain/ledger.js';
import {
  MAX_PAYOUT_ATTEMPTS,
  retryDelaySeconds,
  type BankSnapshot,
  type Payout,
  type PayoutStatus,
} from '../domain/payment.js';
import type { BankAccountRepository, NewPayout, PayoutRepository } from '../domain/repositories.js';
import type { Ledger } from './ledger.js';
import type { PaymentGateway } from './ports.js';

// How long a sent payout can go quiet before we ask Payaza about it.
const STALE_AFTER_SECONDS = 5 * 60;

export interface PayoutServiceDeps {
  db: Database;
  payouts: PayoutRepository;
  bankAccounts: BankAccountRepository;
  ledger: Ledger;
  gateway: PaymentGateway | null;
  events: EventBus;
  clock: Clock;
  logger: Logger;
  decisions: DecisionLog;
}

// Sends money to users' bank accounts and keeps trying until it lands or we give up.
export class PayoutService {
  constructor(private readonly deps: PayoutServiceDeps) {}

  // Queues a transfer. It is sent once the caller's transaction commits, or held until the user adds a bank
  // account.
  async queue(input: Omit<NewPayout, 'bank'>): Promise<Payout> {
    const { payouts, bankAccounts, clock, db } = this.deps;
    const bank = await bankAccounts.find(input.recipientId);
    const payout = await payouts.create({ ...input, bank: bank ? snapshot(bank) : null }, clock.now());
    if (bank) await db.afterCommit(() => this.sendQuietly(payout.id));
    return payout;
  }

  // Points every payout waiting for a bank account at the new one, and sends them.
  async attachBank(userId: string, bank: BankSnapshot): Promise<void> {
    const ids = await this.deps.payouts.attachBank(userId, bank, this.deps.clock.now());
    for (const id of ids) await this.deps.db.afterCommit(() => this.sendQuietly(id));
  }

  async sendQuietly(payoutId: string): Promise<void> {
    try {
      await this.send(payoutId);
    } catch (err) {
      this.deps.logger.error({ err, payoutId }, 'payout send failed');
    }
  }

  // Sends one payout if it's due. The row is marked as sent before we call Payaza, so two workers can never
  // send it twice.
  async send(payoutId: string): Promise<void> {
    const { db, payouts, gateway, clock } = this.deps;
    if (!gateway) return;
    const claimed = await db.transaction(async () => {
      const payout = await payouts.lock(payoutId);
      if (!payout || payout.status !== 'pending' || !payout.bank) return null;
      if (payout.nextAttemptAt && payout.nextAttemptAt > clock.now()) return null;
      const attempts = payout.attempts + 1;
      return payouts.update(payoutId, {
        status: 'processing',
        attempts,
        reference: `${payout.id.replaceAll('-', '')}-${attempts}`,
        sentAt: clock.now(),
        nextAttemptAt: null,
      });
    });
    if (!claimed?.bank || !claimed.reference) return;

    const result = await gateway
      .sendPayout({
        reference: claimed.reference,
        amountKobo: claimed.amountKobo,
        bankCode: claimed.bank.bankCode,
        accountNumber: claimed.bank.accountNumber,
        accountName: claimed.bank.accountName,
        narration: claimed.purpose === 'refund' ? 'AskMico refund' : 'AskMico earnings',
      })
      .catch((err: unknown) => ({ status: 'unknown' as const, reason: String(err) }));

    if (result.status === 'succeeded') await this.complete(claimed.id);
    else if (result.status === 'failed') await this.fail(claimed.id, result.reason);
    else if (result.status === 'unknown') {
      await payouts.update(claimed.id, { lastError: result.reason });
    }
  }

  // Applies what Payaza told us about a transfer, from a webhook or a status check.
  async applyResult(
    reference: string,
    status: 'succeeded' | 'failed',
    message: string | null,
  ): Promise<void> {
    const payout = await this.deps.payouts.findByReference(reference);
    if (!payout) return;
    if (status === 'succeeded') await this.complete(payout.id);
    else await this.fail(payout.id, message ?? 'The bank turned the transfer down.');
  }

  // Sends what's due and checks on transfers that have gone quiet.
  async sweep(): Promise<void> {
    const { payouts, gateway, clock } = this.deps;
    if (!gateway) return;
    for (const id of await payouts.due(clock.now(), 50)) await this.sendQuietly(id);
    for (const id of await payouts.stale(addSeconds(clock.now(), -STALE_AFTER_SECONDS), 50)) {
      const payout = await payouts.find(id);
      if (!payout?.reference) continue;
      const status = await gateway.payoutStatus(payout.reference).catch(() => 'processing' as const);
      if (status === 'succeeded') await this.complete(id);
      else if (status === 'failed') await this.fail(id, 'The bank turned the transfer down.');
      else if (status === 'not_found') await this.fail(id, 'Payaza has no record of this transfer.');
    }
  }

  // An admin sends a payout again after it failed for good.
  async retry(payoutId: string, adminId: string): Promise<Payout> {
    const { db, payouts, decisions } = this.deps;
    const payout = await db.transaction(async () => {
      const current = await payouts.lock(payoutId);
      if (!current) throw new NotFoundError('Payout');
      if (current.status !== 'failed') throw payoutNotRetryable();
      // The recipient may have fixed their bank details since it failed, so pay their account as it is now.
      const bank = (await this.currentBank(current.recipientId)) ?? current.bank;
      await decisions.record({
        adminId,
        action: 'payments.payout_retried',
        subjectType: 'payout',
        subjectId: payoutId,
        details: {
          recipientId: current.recipientId,
          amountKobo: current.amountKobo,
          failedAttempts: current.attempts,
          lastError: current.lastError,
        },
      });
      return payouts.update(payoutId, {
        status: bank ? 'pending' : 'awaiting_bank_account',
        bank,
        attempts: 0,
        nextAttemptAt: null,
      });
    });
    await this.sendQuietly(payout.id);
    return (await payouts.find(payoutId))!;
  }

  listForRecipient(userId: string): Promise<Payout[]> {
    return this.deps.payouts.listForRecipient(userId, 50);
  }

  listRecent(filter: { status?: PayoutStatus; before?: PageCursor; limit: number }): Promise<Payout[]> {
    return this.deps.payouts.recent(filter);
  }

  listFailed(): Promise<Payout[]> {
    return this.deps.payouts.listByStatus('failed', 100);
  }

  private async complete(payoutId: string): Promise<void> {
    const { db, payouts, ledger, events, clock } = this.deps;
    await db.transaction(async () => {
      const payout = await payouts.lock(payoutId);
      if (!payout || payout.status === 'succeeded') return;
      await payouts.update(payoutId, { status: 'succeeded', completedAt: clock.now(), lastError: null });
      const from =
        payout.purpose === 'earnings'
          ? accounts.providerPayable(payout.recipientId)
          : accounts.customerRefund(payout.recipientId);
      await ledger.post({
        kind: 'payout',
        reference: `payout:${payout.id}`,
        jobId: payout.jobId,
        memo: payout.bank ? `${payout.bank.bankName} •••• ${payout.bank.lastFour}` : null,
        movements: [{ from, to: accounts.disbursements(), amount: payout.amountKobo }],
      });
      await events.publish('payments.money_sent', {
        id: payout.id,
        channel: 'bank',
        recipientId: payout.recipientId,
        purpose: payout.purpose,
        jobId: payout.jobId,
        amountKobo: payout.amountKobo,
        bankName: payout.bank?.bankName ?? null,
        lastFour: payout.bank?.lastFour ?? null,
      });
    });
  }

  private async fail(payoutId: string, reason: string): Promise<void> {
    const { db, payouts, events, clock } = this.deps;
    await db.transaction(async () => {
      const payout = await payouts.lock(payoutId);
      if (!payout || payout.status !== 'processing') return;
      if (payout.attempts >= MAX_PAYOUT_ATTEMPTS) {
        await payouts.update(payoutId, { status: 'failed', lastError: reason });
        await events.publish('payments.payout_failed', {
          payoutId,
          recipientId: payout.recipientId,
          amountKobo: payout.amountKobo,
          reason,
        });
        return;
      }
      await payouts.update(payoutId, {
        status: 'pending',
        lastError: reason,
        nextAttemptAt: addSeconds(clock.now(), retryDelaySeconds(payout.attempts)),
      });
    });
  }

  private async currentBank(userId: string): Promise<BankSnapshot | null> {
    const bank = await this.deps.bankAccounts.find(userId);
    return bank ? snapshot(bank) : null;
  }
}

const snapshot = (bank: BankSnapshot): BankSnapshot => ({
  bankCode: bank.bankCode,
  bankName: bank.bankName,
  accountNumber: bank.accountNumber,
  accountName: bank.accountName,
  lastFour: bank.lastFour,
});
