import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { SubscriptionsServices } from '../application/services.js';
import { toInvoiceView, toOverview, toPlanView, toSubscriptionRow } from '../application/views.js';
import * as schema from './schemas.js';

// /subscriptions/plans: the price list, open to everyone so the pricing screen works before sign-in.
export function planRoutes(services: SubscriptionsServices): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    res.json({ data: (await services.plans.list()).map(toPlanView) });
  });
  return router;
}

// /subscriptions/me: a business's own plan, invoices and leads.
export function businessPlanRoutes(services: SubscriptionsServices, guards: AuthGuards): Router {
  const router = Router();
  const { billing, leads } = services;
  router.use(guards.authenticate, guards.requireRole('sme', 'agency'));

  const overview = async (ownerId: string) => {
    const [subscription, open, history, usage] = await Promise.all([
      billing.current(ownerId),
      billing.openInvoice(ownerId),
      billing.history(ownerId),
      leads.usage(ownerId),
    ]);
    const manager = subscription?.accountManagerId
      ? await services.identity.getUser(subscription.accountManagerId)
      : null;
    return toOverview(subscription, open, history, usage, manager);
  };

  router.get('/', async (req, res) => {
    res.json({ data: await overview(currentAuth(req).userId) });
  });

  // Raises the invoice. The app then opens Payaza with POST /payments/{paymentId}/checkout.
  router.post('/checkout', async (req, res) => {
    const { plan, interval } = schema.checkoutSchema.parse(req.body);
    const invoice = await billing.checkout(currentAuth(req).userId, plan, interval);
    res.status(201).json({ data: toInvoiceView(invoice) });
  });

  router.post('/cancel', async (req, res) => {
    const userId = currentAuth(req).userId;
    await billing.cancel(userId);
    res.json({ data: await overview(userId) });
  });

  router.post('/resume', async (req, res) => {
    const userId = currentAuth(req).userId;
    await billing.resume(userId);
    res.json({ data: await overview(userId) });
  });

  return router;
}

// /admin/subscriptions: prices and who is on which plan.
export function adminSubscriptionRoutes(services: SubscriptionsServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('payments'));

  router.get('/', async (req, res) => {
    const filter = schema.subscriptionListQuery.parse(req.query);
    const list = await services.subscriptions.list(filter);
    res.json({
      data: await Promise.all(
        list.map(async (subscription) =>
          toSubscriptionRow(
            subscription,
            (await services.businesses.planSubject(subscription.ownerId))?.name ?? null,
          ),
        ),
      ),
    });
  });

  router.get('/plans', async (_req, res) => {
    res.json({ data: (await services.plans.list()).map(toPlanView) });
  });

  // Business Plus only. Send null to take the manager away.
  router.put('/:ownerId/manager', async (req, res) => {
    const { ownerId } = schema.ownerParam.parse(req.params);
    const { managerId } = schema.managerSchema.parse(req.body);
    const saved = await services.managers.assign(currentAuth(req).userId, ownerId, managerId);
    const name = (await services.businesses.planSubject(ownerId))?.name ?? null;
    res.json({ data: toSubscriptionRow(saved, name) });
  });

  router.put('/plans/:code', async (req, res) => {
    const { code } = schema.planParam.parse(req.params);
    const price = schema.priceSchema.parse(req.body);
    res.json({ data: toPlanView(await services.plans.setPrice(currentAuth(req).userId, code, price)) });
  });

  return router;
}
