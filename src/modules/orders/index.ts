import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createOrdersServices, type OrdersDependencies } from './application/services.js';
import {
  adminOrderRoutes,
  cartRoutes,
  customerOrderRoutes,
  reviewRoutes,
  vendorOrderRoutes,
} from './http/routes.js';
import './domain/events.js';

export interface OrdersModule {
  routes: RouteMount[];
  // Lets unpaid stock go, refunds orders nobody accepted and confirms delivered orders after 3 days.
  sweep(): Promise<void>;
}

export function createOrdersModule(deps: OrdersDependencies & { guards: AuthGuards }): OrdersModule {
  const services = createOrdersServices(deps);
  deps.events.subscribe('payments.order_paid', ({ orderId, paymentId }) =>
    services.lifecycle.paid(orderId, paymentId),
  );
  deps.events.subscribe('payments.payment_short', async ({ orderId, newPaymentId }) => {
    if (orderId) await services.lifecycle.paymentReplaced(orderId, newPaymentId);
  });
  return {
    sweep: () => services.lifecycle.sweep(),
    routes: [
      { path: '/cart', router: cartRoutes(services, deps.guards) },
      { path: '/orders', router: customerOrderRoutes(services, deps.guards) },
      { path: '/vendors/me', router: vendorOrderRoutes(services, deps.guards, deps.clock) },
      { path: '/admin/orders', router: adminOrderRoutes(services, deps.guards) },
      { path: '/shop/reviews', router: reviewRoutes(services) },
    ],
  };
}
