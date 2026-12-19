import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import { salesSummary } from '../application/sales.js';
import type { OrdersServices } from '../application/services.js';
import { toCartView, toCustomerOrder, toVendorOrder } from '../application/views.js';
import type { Order } from '../domain/order.js';
import * as schema from './schemas.js';

// /cart: the customer's cart, and checking out one store's part of it.
export function cartRoutes(services: OrdersServices, guards: AuthGuards): Router {
  const router = Router();
  const { carts, checkout, vendors, products } = services;
  router.use(guards.authenticate, guards.requireRole('customer'));

  const view = async (customerId: string) => {
    const entries = await carts.entries(customerId);
    const ids = [...new Set(entries.flatMap((e) => (e.product ? [e.product.vendorId] : [])))];
    const names = new Map(
      await Promise.all(ids.map(async (id) => [id, await vendors.storeName(id)] as const)),
    );
    return toCartView(products, entries, names);
  };

  router.get('/', async (req, res) => {
    res.json({ data: await view(currentAuth(req).userId) });
  });

  router.post('/', async (req, res) => {
    const { productId, quantity } = schema.cartLineSchema.parse(req.body);
    await carts.set(currentAuth(req).userId, productId, quantity);
    res.status(201).json({ data: await view(currentAuth(req).userId) });
  });

  router.patch('/:productId', async (req, res) => {
    const { productId } = schema.productParam.parse(req.params);
    const { quantity } = schema.quantitySchema.parse(req.body);
    await carts.set(currentAuth(req).userId, productId, quantity);
    res.json({ data: await view(currentAuth(req).userId) });
  });

  router.delete('/:productId', async (req, res) => {
    const { productId } = schema.productParam.parse(req.params);
    await carts.remove(currentAuth(req).userId, productId);
    res.json({ data: await view(currentAuth(req).userId) });
  });

  // Makes the order and returns its payment. The app opens Payaza with POST /payments/{paymentId}/checkout.
  router.post('/checkout', async (req, res) => {
    const userId = currentAuth(req).userId;
    const order = await checkout.checkout(userId, schema.checkoutSchema.parse(req.body));
    res.status(201).json({ data: await customerView(services, order) });
  });

  return router;
}

const customerView = async (services: OrdersServices, order: Order) =>
  toCustomerOrder(
    services.products,
    order,
    await services.vendors.storeName(order.vendorId),
    await services.orders.events(order.id),
    await services.issues.get(order.id),
  );

const vendorView = async (services: OrdersServices, order: Order) =>
  toVendorOrder(
    services.products,
    order,
    (await services.identity.getUser(order.customerId))?.fullName ?? null,
    await services.orders.events(order.id),
    await services.issues.get(order.id),
  );

// /orders: the customer's orders.
export function customerOrderRoutes(services: OrdersServices, guards: AuthGuards): Router {
  const router = Router();
  const { orders, lifecycle } = services;
  router.use(guards.authenticate, guards.requireRole('customer'));

  const mine = async (userId: string, id: string) => {
    const order = await orders.find(id);
    if (order?.customerId !== userId) throw new NotFoundError('Order');
    return order;
  };

  router.get('/', async (req, res) => {
    const { status, limit } = schema.listQuery.parse(req.query);
    const list = await orders.listForCustomer(currentAuth(req).userId, status ? [status] : undefined, limit);
    res.json({ data: await Promise.all(list.map((order) => customerView(services, order))) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await customerView(services, await mine(currentAuth(req).userId, id)) });
  });

  router.post('/:id/confirm', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await customerView(services, await lifecycle.confirm(currentAuth(req).userId, id)) });
  });

  // Free before the order is sent out; after that it asks the store.
  router.post('/:id/cancel', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason } = schema.reasonSchema.parse(req.body);
    res.json({
      data: await customerView(
        services,
        await services.cancels.byCustomer(currentAuth(req).userId, id, reason),
      ),
    });
  });

  router.post('/:id/issue', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.issueSchema.parse(req.body);
    res.status(201).json({
      data: await customerView(services, await services.issues.report(currentAuth(req).userId, id, input)),
    });
  });

  router.post('/:id/issue/escalate', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { note } = schema.noteSchema.parse(req.body);
    res.json({
      data: await customerView(services, await services.issues.escalate(currentAuth(req).userId, id, note)),
    });
  });

  router.post('/:id/review', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.reviewSchema.parse(req.body);
    res.status(201).json({
      data: await customerView(services, await services.reviews.review(currentAuth(req).userId, id, input)),
    });
  });

  return router;
}

// /vendors/me/orders and /vendors/me/sales: the vendor's side.
export function vendorOrderRoutes(services: OrdersServices, guards: AuthGuards, clock: Clock): Router {
  const router = Router();
  const { orders, lifecycle } = services;
  router.use(guards.authenticate, guards.requireRole('vendor'));

  router.get('/sales', async (req, res) => {
    res.json({ data: await salesSummary(orders, clock, currentAuth(req).userId) });
  });

  router.get('/orders', async (req, res) => {
    const { status, limit } = schema.listQuery.parse(req.query);
    const list = await orders.listForVendor(currentAuth(req).userId, status ? [status] : undefined, limit);
    res.json({ data: await Promise.all(list.map((order) => vendorView(services, order))) });
  });

  router.get('/orders/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const order = await orders.find(id);
    // Vendors only see orders that were paid.
    if (
      order?.vendorId !== currentAuth(req).userId ||
      ['awaiting_payment', 'unpaid'].includes(order.status)
    ) {
      throw new NotFoundError('Order');
    }
    res.json({ data: await vendorView(services, order) });
  });

  const act = (path: string, run: (vendorId: string, id: string, body: unknown) => Promise<Order>) =>
    router.post(`/orders/:id/${path}`, async (req, res) => {
      const { id } = schema.idParam.parse(req.params);
      res.json({ data: await vendorView(services, await run(currentAuth(req).userId, id, req.body)) });
    });

  act('accept', (vendorId, id) => lifecycle.accept(vendorId, id));
  act('reject', (vendorId, id, body) =>
    lifecycle.reject(vendorId, id, schema.rejectSchema.parse(body).reason),
  );
  act('ready', (vendorId, id) => lifecycle.readyForPickup(vendorId, id));
  act('dispatch', (vendorId, id, body) => {
    const { riderName, riderPhone } = schema.dispatchSchema.parse(body);
    return lifecycle.dispatch(vendorId, id, { name: riderName, phone: riderPhone });
  });
  act('delivered', (vendorId, id) => lifecycle.delivered(vendorId, id));
  act('cancel', (vendorId, id, body) =>
    services.cancels.byVendor(vendorId, id, schema.reasonSchema.parse(body).reason),
  );
  act('cancel-request', (vendorId, id, body) =>
    services.cancels.answer(vendorId, id, schema.answerSchema.parse(body).agree),
  );
  act('issue/replace', (vendorId, id, body) =>
    services.issues.replace(vendorId, id, schema.noteSchema.parse(body).note),
  );
  act('issue/refund', (vendorId, id, body) => {
    const { amountKobo, note } = schema.partRefundSchema.parse(body);
    return services.issues.refundPart(vendorId, id, amountKobo, note);
  });

  return router;
}

// /admin/orders: problem reports customers sent to AskMico, and the decisions on them.
export function adminOrderRoutes(services: OrdersServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('admin'));

  router.get('/issues', async (req, res) => {
    const { status, limit } = schema.issueListQuery.parse(req.query);
    const list = await services.issues.list([status], limit);
    res.json({
      data: await Promise.all(
        list.map(async (issue) => {
          const order = await services.orders.find(issue.orderId);
          return {
            order: order ? await vendorView(services, order) : null,
            customerId: order?.customerId ?? null,
          };
        }),
      ),
    });
  });

  // Splits what is held: refundKobo goes back to the customer and the rest to the vendor.
  router.post('/:id/decision', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { refundKobo, note } = schema.decisionSchema.parse(req.body);
    const order = await services.issues.decide(currentAuth(req).userId, id, refundKobo, note);
    res.json({ data: await vendorView(services, order) });
  });

  return router;
}

// /shop/reviews: what customers said about a product or a store.
export function reviewRoutes(services: OrdersServices): Router {
  const router = Router();
  const view = (review: { rating: number; comment: string | null; createdAt: Date }) => ({
    rating: review.rating,
    comment: review.comment,
    createdAt: review.createdAt,
  });

  router.get('/products/:productId', async (req, res) => {
    const { productId } = schema.productParam.parse(req.params);
    res.json({ data: (await services.reviews.forProduct(productId)).map(view) });
  });

  router.get('/stores/:vendorId', async (req, res) => {
    const { vendorId } = schema.vendorParam.parse(req.params);
    res.json({ data: (await services.reviews.forStore(vendorId)).map(view) });
  });

  return router;
}
