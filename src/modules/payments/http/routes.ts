import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { PaymentsServices } from '../application/services.js';
import { toBankAccountView, toEscrowAccountView, toPaymentView, toPayoutView } from '../application/views.js';
import * as schema from './schemas.js';

// /payments: a customer paying into escrow, by Payaza checkout or by bank transfer.
export function paymentRoutes(services: PaymentsServices, guards: AuthGuards): Router {
  const router = Router();
  const { payments } = services;
  router.use(guards.authenticate);

  router.get('/', async (req, res) => {
    const list = await payments.listForPayer(currentAuth(req).userId);
    res.json({ data: await Promise.all(list.map((payment) => toPaymentView(payment, payments))) });
  });

  router.post('/receipts/upload', async (req, res) => {
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await payments.beginReceiptUpload(currentAuth(req).userId, input) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await toPaymentView(await payments.get(id, currentAuth(req).userId), payments) });
  });

  router.post('/:id/checkout', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await payments.startCheckout(id, currentAuth(req).userId) });
  });

  router.post('/:id/verify', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await toPaymentView(await payments.verify(id, currentAuth(req).userId), payments) });
  });

  router.post('/:id/bank-transfer', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { receiptKey } = schema.transferSchema.parse(req.body);
    const payment = await payments.submitTransfer(id, currentAuth(req).userId, receiptKey);
    res.json({ data: await toPaymentView(payment, payments) });
  });

  return router;
}

// /banking: the bank account a user is paid into, and their payouts.
export function bankingRoutes(services: PaymentsServices, guards: AuthGuards): Router {
  const router = Router();
  const { banking } = services;
  router.use(guards.authenticate);

  router.get('/banks', async (_req, res) => {
    res.json({ data: await banking.listBanks() });
  });

  router.post('/lookup', async (req, res) => {
    const { bankCode, accountNumber } = schema.bankAccountSchema.parse(req.body);
    const found = await banking.lookup(bankCode, accountNumber);
    res.json({
      data: { bankCode: found.bankCode, bankName: found.bankName, accountName: found.accountName },
    });
  });

  router.get('/account', async (req, res) => {
    const account = await banking.get(currentAuth(req).userId);
    res.json({ data: account ? toBankAccountView(account) : null });
  });

  router.put('/account', async (req, res) => {
    const { bankCode, accountNumber } = schema.bankAccountSchema.parse(req.body);
    const account = await banking.save(currentAuth(req).userId, bankCode, accountNumber);
    res.json({ data: toBankAccountView(account) });
  });

  router.get('/payouts', async (req, res) => {
    const list = await services.payouts.listForRecipient(currentAuth(req).userId);
    res.json({ data: list.map((payout) => toPayoutView(payout)) });
  });

  // An artisan's earnings over a recent period, for the earnings screen.
  router.get('/earnings', guards.requireRole('artisan'), async (req, res) => {
    const { period } = schema.earningsQuery.parse(req.query);
    res.json({ data: await services.earnings.forPeriod(currentAuth(req).userId, period) });
  });

  return router;
}

// /admin/payments: every payment in and out, checking bank transfer receipts, sending failed payouts again,
// and AskMico's escrow account for transfers.
export function adminPaymentRoutes(services: PaymentsServices, guards: AuthGuards): Router {
  const router = Router();
  const { payments, payouts, escrowAccount } = services;
  router.use(guards.authenticate, guards.requireRole('admin'));

  router.get('/escrow-account', async (_req, res) => {
    res.json({ data: toEscrowAccountView(await escrowAccount.get()) });
  });

  router.put('/escrow-account', async (req, res) => {
    const { bankCode, accountNumber } = schema.bankAccountSchema.parse(req.body);
    const account = await escrowAccount.set(currentAuth(req).userId, bankCode, accountNumber);
    res.json({ data: toEscrowAccountView(account) });
  });

  router.get('/transactions', async (req, res) => {
    const list = await payments.listRecent(schema.transactionFilter.parse(req.query));
    res.json({
      data: await Promise.all(
        list.map(async (payment) => ({
          ...(await toPaymentView(payment, payments)),
          payerId: payment.payerId,
        })),
      ),
    });
  });

  router.get('/payouts', async (req, res) => {
    const { status } = schema.payoutFilter.parse(req.query);
    res.json({ data: (await payouts.listRecent(status)).map((payout) => toPayoutView(payout, true)) });
  });

  router.get('/transfers', async (_req, res) => {
    const list = await payments.listAwaitingReview();
    res.json({ data: await Promise.all(list.map((payment) => toPaymentView(payment, payments))) });
  });

  router.post('/transfers/:id/confirm', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({
      data: await toPaymentView(await payments.confirmTransfer(id, currentAuth(req).userId), payments),
    });
  });

  router.post('/transfers/:id/reject', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason } = schema.rejectSchema.parse(req.body);
    const payment = await payments.rejectTransfer(id, currentAuth(req).userId, reason);
    res.json({ data: await toPaymentView(payment, payments) });
  });

  router.get('/payouts/failed', async (_req, res) => {
    res.json({ data: (await payouts.listFailed()).map((payout) => toPayoutView(payout, true)) });
  });

  router.post('/payouts/:id/retry', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toPayoutView(await payouts.retry(id, currentAuth(req).userId), true) });
  });

  return router;
}

// /webhooks/payaza: Payaza's payment and transfer notifications, checked by signature.
export function payazaWebhookRoutes(services: PaymentsServices): Router {
  const router = Router();
  router.post('/', async (req, res) => {
    await services.payments.handleNotice(req.rawBody, req.header('x-payaza-signature'), req.body);
    res.json({ data: { received: true } });
  });
  return router;
}
