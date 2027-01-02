import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { nextCursor } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { PaymentsServices } from '../application/services.js';
import type { Payment } from '../domain/payment.js';
import {
  toBankAccountView,
  toFeeView,
  toPaymentView,
  toPayoutView,
  toStatementCsv,
} from '../application/views.js';
import * as schema from './schemas.js';

// /payments: a customer paying into escrow through Payaza's checkout.
export function paymentRoutes(services: PaymentsServices, guards: AuthGuards): Router {
  const router = Router();
  const { payments } = services;
  const view = (payment: Payment) => toPaymentView(payment, payments.checkoutAvailable);
  router.use(guards.authenticate);

  router.get('/', async (req, res) => {
    res.json({ data: (await payments.listForPayer(currentAuth(req).userId)).map(view) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: view(await payments.get(id, currentAuth(req).userId)) });
  });

  // Opens Payaza's payment page. The payer needs a verified phone first, or this answers phone_required.
  router.post('/:id/checkout', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await payments.startCheckout(id, currentAuth(req).userId) });
  });

  router.post('/:id/verify', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: view(await payments.verify(id, currentAuth(req).userId)) });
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

  // A provider's earnings over a recent period, for the earnings screen.
  // Earnings and statements are for everyone AskMico pays out: artisans, businesses, agencies and vendors.
  const paidOut = guards.requireRole('artisan', 'sme', 'agency', 'vendor');

  router.get('/earnings', paidOut, async (req, res) => {
    const { period } = schema.earningsQuery.parse(req.query);
    res.json({ data: await services.earnings.forPeriod(currentAuth(req).userId, period) });
  });

  // One month of earnings and payouts, as JSON or as a CSV file to download.
  router.get('/statements', paidOut, async (req, res) => {
    const { month, format } = schema.statementQuery.parse(req.query);
    const statement = await services.earnings.statement(currentAuth(req).userId, month);
    if (format === 'json') {
      res.json({ data: statement });
      return;
    }
    res.type('text/csv').attachment(`askmico-statement-${month}.csv`).send(toStatementCsv(statement.lines));
  });

  return router;
}

// /admin/payments: every payment in and out, and sending failed payouts again.
export function adminPaymentRoutes(services: PaymentsServices, guards: AuthGuards): Router {
  const router = Router();
  const { payments, payouts } = services;
  router.use(guards.authenticate, guards.requireAdmin('payments'));

  router.get('/transactions', async (req, res) => {
    const { cursor, ...filter } = schema.transactionFilter.parse(req.query);
    const list = await payments.listRecent({ ...filter, before: cursor });
    res.json({
      data: list.map((payment) => ({
        ...toPaymentView(payment, payments.checkoutAvailable),
        payerId: payment.payerId,
      })),
      nextCursor: nextCursor(list, filter.limit),
    });
  });

  router.get('/payouts', async (req, res) => {
    const { cursor, ...filter } = schema.payoutFilter.parse(req.query);
    const list = await payouts.listRecent({ ...filter, before: cursor });
    res.json({
      data: list.map((payout) => toPayoutView(payout, true)),
      nextCursor: nextCursor(list, filter.limit),
    });
  });

  router.get('/payouts/failed', async (_req, res) => {
    res.json({ data: (await payouts.listFailed()).map((payout) => toPayoutView(payout, true)) });
  });

  router.post('/payouts/:id/retry', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toPayoutView(await payouts.retry(id, currentAuth(req).userId), true) });
  });

  // AskMico's fee for artisans, sole businesses, agencies and vendors.
  router.get('/fees', async (_req, res) => {
    res.json({ data: (await services.fees.list()).map(toFeeView) });
  });

  router.put('/fees/:payee', async (req, res) => {
    const { payee } = schema.feePayeeParam.parse(req.params);
    const { percent } = schema.feeSchema.parse(req.body);
    const rate = await services.fees.set(currentAuth(req).userId, payee, Math.round(percent * 100));
    res.json({ data: toFeeView(rate) });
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
