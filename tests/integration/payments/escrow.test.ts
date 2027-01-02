import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import {
  bearer,
  signInAdmin,
  signUpVerified,
  verifyPhone,
  type SignedInUser,
} from '../../helpers/identity.js';
import { addBankAccount, payByCheckout, payazaWebhook } from '../../helpers/payments.js';

describe('escrow payments', () => {
  let h: Harness;
  let customer: SignedInUser;
  let provider: SignedInUser;
  let jobId: string;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    customer = await signUpVerified(h, { fullName: 'Amaka Eze' });
    await verifyPhone(h, customer);
    provider = await signUpVerified(h, { role: 'artisan', fullName: 'Seun Badmus' });
    jobId = randomUUID();
  });
  afterAll(() => h.close());

  const api = () => h.container.payments.api;
  const ask = (amountKobo = 3_200_000) =>
    api().request({
      jobId,
      payerId: customer.userId,
      purpose: 'deposit',
      amountKobo,
      description: 'Leak repair',
    });

  it('shows the payment only to the payer, paid through checkout', async () => {
    const payment = await ask();
    const res = await h.http
      .get(`/api/v1/payments/${payment.id}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(res.body.data).toMatchObject({ status: 'pending', amountKobo: 3_200_000 });
    expect(res.body.data.options).toEqual({ checkout: true });
    await h.http
      .post(`/api/v1/payments/${payment.id}/bank-transfer`)
      .set(bearer(customer.accessToken))
      .send({ receiptKey: 'payments/receipts/x' })
      .expect(404);
    await h.http.get(`/api/v1/payments/${payment.id}`).set(bearer(provider.accessToken)).expect(403);

    const mine = await h.http.get('/api/v1/payments').set(bearer(customer.accessToken)).expect(200);
    expect(mine.body.data).toMatchObject([{ id: payment.id, amountKobo: 3_200_000 }]);
    expect(
      (await h.http.get('/api/v1/payments').set(bearer(provider.accessToken)).expect(200)).body.data,
    ).toEqual([]);
  });

  it('funds escrow once after checkout, however many times it is confirmed', async () => {
    const payment = await ask();
    const checkout = await h.http
      .post(`/api/v1/payments/${payment.id}/checkout`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(checkout.body.data).toMatchObject({
      provider: 'payaza',
      amount: 32_000,
      currency: 'NGN',
      reference: payment.reference,
      customer: { firstName: 'Amaka', lastName: 'Eze' },
    });
    const link = new URL(checkout.body.data.checkoutUrl);
    expect(link.searchParams.get('transaction_reference')).toBe(payment.reference);
    expect(link.searchParams.get('redirect_url')).toMatch(new RegExp(`/payments/${payment.id}$`));

    const early = await h.http
      .post(`/api/v1/payments/${payment.id}/verify`)
      .set(bearer(customer.accessToken));
    expect(early.body.data.status).toBe('pending');

    h.payaza.pay(payment.reference, 3_200_000);
    const paid = await h.http.post(`/api/v1/payments/${payment.id}/verify`).set(bearer(customer.accessToken));
    expect(paid.body.data).toMatchObject({ status: 'succeeded', channel: 'Card' });
    await payazaWebhook(h, {
      transaction_status: 'Funds Received',
      merchant_reference: payment.reference,
      amount_received: 32_000,
    }).expect(200);
    expect(await api().escrowBalance(jobId)).toBe(3_200_000);
  });

  it('turns away webhooks with a bad signature', async () => {
    const payment = await ask();
    await h.http
      .post('/api/v1/webhooks/payaza')
      .set('x-payaza-signature', 'forged')
      .send({
        transaction_status: 'Funds Received',
        merchant_reference: payment.reference,
        amount_received: 32_000,
      })
      .expect(401);
    expect(await api().escrowBalance(jobId)).toBe(0);
  });

  const fundsReceived = (reference: string, naira: number) =>
    payazaWebhook(h, {
      transaction_status: 'Funds Received',
      merchant_reference: reference,
      amount_received: naira,
    }).expect(200);

  it('sends back a short transfer and asks the customer for the full amount again', async () => {
    const payment = await ask();
    await fundsReceived(payment.reference, 10_000);
    await fundsReceived(payment.reference, 10_000);

    expect(await api().escrowBalance(jobId)).toBe(0);
    expect(h.payaza.refunds).toEqual([{ transactionReference: 'PZ-WEBHOOK', amountKobo: 1_000_000 }]);
    const [short, fresh] = await api().listForJob(jobId);
    expect(short).toMatchObject({ id: payment.id, status: 'underpaid' });
    expect(fresh).toMatchObject({ status: 'pending', amountKobo: 3_200_000, purpose: 'deposit' });
    const inbox = await h.http.get('/api/v1/notifications').set(bearer(customer.accessToken)).expect(200);
    expect(inbox.body.data).toContainEqual(
      expect.objectContaining({ type: 'payment_short', title: 'Please pay again' }),
    );
  });

  it('keeps what was asked for and sends back anything paid on top', async () => {
    const payment = await ask();
    await fundsReceived(payment.reference, 33_000);
    expect(await api().escrowBalance(jobId)).toBe(3_200_000);
    expect(h.payaza.refunds).toEqual([{ transactionReference: 'PZ-WEBHOOK', amountKobo: 100_000 }]);
  });

  it('sends back money paid on a request that was replaced, without counting it', async () => {
    const first = await ask(1_000_000);
    const second = await ask(1_500_000);
    await fundsReceived(first.reference, 10_000);
    await fundsReceived(first.reference, 10_000);

    expect(await api().escrowBalance(jobId)).toBe(0);
    expect(h.payaza.refunds).toEqual([{ transactionReference: 'PZ-WEBHOOK', amountKobo: 1_000_000 }]);
    const payments = await api().listForJob(jobId);
    expect(payments.map((p) => [p.id, p.status])).toEqual([
      [first.id, 'cancelled'],
      [second.id, 'pending'],
    ]);
  });

  it('asks Payaza about payments that went quiet, when the webhook and the app both missed them', async () => {
    const payment = await ask();
    h.payaza.pay(payment.reference, 3_200_000);
    await h.container.sweep();
    expect(await api().escrowBalance(jobId)).toBe(0);

    h.clock.advance(11 * 60);
    await h.container.sweep();
    expect(await api().escrowBalance(jobId)).toBe(3_200_000);
    expect((await api().listForJob(jobId))[0]).toMatchObject({ status: 'succeeded', channel: 'Card' });
  });

  it('finds money paid on a replaced request when the webhook never came, and sends it back', async () => {
    const first = await ask(1_000_000);
    await ask(1_500_000);
    h.payaza.pay(first.reference, 1_000_000);
    h.clock.advance(11 * 60);
    await h.container.sweep();
    expect(await api().escrowBalance(jobId)).toBe(0);
    expect(h.payaza.refunds).toEqual([
      { transactionReference: `PZ-${first.reference}`, amountKobo: 1_000_000 },
    ]);
  });

  it('cancels an older unpaid request when a new one is made', async () => {
    const first = await ask(1_000_000);
    await ask(1_500_000);
    await h.http.post(`/api/v1/payments/${first.id}/checkout`).set(bearer(customer.accessToken)).expect(409);
  });

  it('releases to the provider, holds the payout until they add a bank account, then pays it', async () => {
    const payment = await ask(4_000_000);
    await payByCheckout(h, customer, payment.id);
    expect(
      await api().release({
        jobId,
        providerId: provider.userId,
        amountKobo: 4_000_000,
        reference: `release:${jobId}`,
        memo: 'Leak repair',
      }),
    ).toBe(true);
    expect(
      await api().release({
        jobId,
        providerId: provider.userId,
        amountKobo: 4_000_000,
        reference: `release:${jobId}`,
        memo: 'Leak repair',
      }),
    ).toBe(false);
    expect(await api().escrowBalance(jobId)).toBe(0);

    const waiting = await h.http.get('/api/v1/banking/payouts').set(bearer(provider.accessToken)).expect(200);
    expect(waiting.body.data).toMatchObject([{ status: 'awaiting_bank_account', amountKobo: 4_000_000 }]);
    expect(h.payaza.payouts).toHaveLength(0);

    const noAccount = await h.http
      .get('/api/v1/banking/account')
      .set(bearer(provider.accessToken))
      .expect(200);
    expect(noAccount.body.data).toBeNull();
    const banks = await h.http.get('/api/v1/banking/banks').set(bearer(provider.accessToken)).expect(200);
    expect(banks.body.data.map((b: { name: string }) => b.name)).toEqual(['GTBank', 'Zenith Bank']);
    const lookup = await h.http
      .post('/api/v1/banking/lookup')
      .set(bearer(provider.accessToken))
      .send({ bankCode: '057', accountNumber: '0123456789' })
      .expect(200);
    expect(lookup.body.data).toEqual({
      bankCode: '057',
      bankName: 'Zenith Bank',
      accountName: 'SEUN BADMUS',
    });
    const saved = await addBankAccount(h, provider);
    expect(saved.body.data).toMatchObject({
      bankName: 'Zenith Bank',
      accountNumber: '•••••• 6789',
      accountName: 'SEUN BADMUS',
    });

    const account = await h.http.get('/api/v1/banking/account').set(bearer(provider.accessToken)).expect(200);
    expect(account.body.data).toMatchObject({ bankName: 'Zenith Bank', accountNumber: '•••••• 6789' });

    expect(h.payaza.payouts).toMatchObject([
      { amountKobo: 4_000_000, accountNumber: '0123456789', bankCode: '057' },
    ]);
    await payazaWebhook(h, {
      transaction_status: 'NIP_SUCCESS',
      transaction_reference: h.payaza.payouts[0]!.reference,
    }).expect(200);

    const paid = await h.http.get('/api/v1/banking/payouts').set(bearer(provider.accessToken)).expect(200);
    expect(paid.body.data).toMatchObject([
      { status: 'succeeded', bankName: 'Zenith Bank', lastFour: '6789' },
    ]);
    const admin = await signInAdmin(h);
    const sent = await h.http
      .get('/api/v1/admin/payments/payouts?status=succeeded')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(sent.body.data).toMatchObject([{ status: 'succeeded', amountKobo: 4_000_000 }]);
    const failed = await h.http
      .get('/api/v1/admin/payments/payouts?status=failed')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(failed.body.data).toEqual([]);
    const earnings = await api().earnings(provider.userId, new Date(Date.now() - 86_400_000));
    expect(earnings).toMatchObject({
      earnedKobo: 4_000_000,
      paidOutKobo: 4_000_000,
      availableKobo: 0,
      inTransitKobo: 0,
    });
  });

  it('rejects a bank account the bank does not know', async () => {
    const res = await h.http
      .put('/api/v1/banking/account')
      .set(bearer(provider.accessToken))
      .send({ bankCode: '057', accountNumber: '1111111111' })
      .expect(422);
    expect(res.body.code).toBe('bank_account_not_found');
  });

  it('never lets escrow go below zero, even when two releases race', async () => {
    const payment = await ask(1_000_000);
    await payByCheckout(h, customer, payment.id);
    const attempts = await Promise.allSettled(
      [1, 2].map((n) =>
        api().release({
          jobId,
          providerId: provider.userId,
          amountKobo: 1_000_000,
          reference: `race:${n}`,
          memo: 'race',
        }),
      ),
    );
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((a) => a.status === 'rejected')).toHaveLength(1);
    expect(await api().escrowBalance(jobId)).toBe(0);
  });

  it('retries a failed payout with a new reference, gives up, and an admin retry pays the account the artisan has now', async () => {
    await addBankAccount(h, provider);
    const payment = await ask(500_000);
    await payByCheckout(h, customer, payment.id);
    h.payaza.nextPayoutResults = Array.from({ length: 5 }, () => ({
      status: 'failed' as const,
      reason: 'Bank offline',
    }));
    await api().release({
      jobId,
      providerId: provider.userId,
      amountKobo: 500_000,
      reference: 'r1',
      memo: 'job',
    });
    expect(h.payaza.payouts).toHaveLength(1);
    await addBankAccount(h, provider, '058', '0987654321');

    for (let attempt = 2; attempt <= 5; attempt += 1) {
      await h.container.sweep();
      expect(h.payaza.payouts).toHaveLength(attempt - 1);
      h.clock.advance(3601);
      await h.container.sweep();
      expect(h.payaza.payouts).toHaveLength(attempt);
    }
    expect(new Set(h.payaza.payouts.map((p) => p.reference)).size).toBe(5);
    expect(new Set(h.payaza.payouts.map((p) => p.bankCode))).toEqual(new Set(['057']));

    const admin = await signInAdmin(h);
    const failed = await h.http
      .get('/api/v1/admin/payments/payouts/failed')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(failed.body.data).toMatchObject([{ status: 'failed', attempts: 5, lastError: 'Bank offline' }]);

    const retried = await h.http
      .post(`/api/v1/admin/payments/payouts/${failed.body.data[0].id}/retry`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(retried.body.data.status).toBe('processing');
    expect(h.payaza.payouts).toHaveLength(6);
    expect(h.payaza.payouts[5]).toMatchObject({
      bankCode: '058',
      accountNumber: '0987654321',
      accountName: 'AMAKA EZE',
    });
    const decisions = await h.http
      .get(`/api/v1/admin/decisions?subjectId=${failed.body.data[0].id}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(decisions.body.data).toMatchObject([
      {
        action: 'payments.payout_retried',
        details: { failedAttempts: 5, lastError: 'Bank offline' },
        intact: true,
      },
    ]);

    // Changing a stored record breaks its signature, and the list says so.
    const stored = await h.container.db.prisma.adminDecision.findUniqueOrThrow({
      where: { id: decisions.body.data[0].id },
    });
    await h.container.db.prisma.adminDecision.update({
      where: { id: stored.id },
      data: { record: { ...(stored.record as Record<string, unknown>), adminId: provider.userId } },
    });
    const after = await h.http
      .get(`/api/v1/admin/decisions?subjectId=${failed.body.data[0].id}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(after.body.data.map((d: { intact: boolean }) => d.intact)).toEqual([false]);
  });

  it('refunds a card payment to the card, and falls back to the bank when the card refund fails', async () => {
    const deposit = await ask(3_000_000);
    await payByCheckout(h, customer, deposit.id);
    await api().refund({
      jobId,
      customerId: customer.userId,
      amountKobo: 1_000_000,
      reference: 'refund-1',
      memo: 'Change declined',
    });
    expect(h.payaza.refunds).toEqual([
      { transactionReference: `PZ-${deposit.reference}`, amountKobo: 1_000_000 },
    ]);

    h.payaza.refundsWork = false;
    await api().refund({
      jobId,
      customerId: customer.userId,
      amountKobo: 500_000,
      reference: 'refund-2',
      memo: 'More',
    });
    const payouts = await h.http.get('/api/v1/banking/payouts').set(bearer(customer.accessToken)).expect(200);
    expect(payouts.body.data).toMatchObject([
      { purpose: 'refund', status: 'awaiting_bank_account', amountKobo: 500_000 },
    ]);

    await addBankAccount(h, customer, '058', '0987654321');
    expect(h.payaza.payouts).toMatchObject([{ amountKobo: 500_000, accountName: 'AMAKA EZE' }]);
    expect(await api().escrowBalance(jobId)).toBe(1_500_000);
  });
});
