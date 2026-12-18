import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import type { PlanFeatures } from './domain/plan.js';
import { createSubscriptionsServices, type SubscriptionsDependencies } from './application/services.js';
import { adminSubscriptionRoutes, businessPlanRoutes, planRoutes } from './http/routes.js';
import './domain/events.js';

export { addPeriod, priceFor, unusedCredit, type PlanFeatures } from './domain/plan.js';

// What other modules can ask the subscriptions module.
export interface SubscriptionsApi {
  // Uses one of a Free business's monthly leads, or refuses when none are left. Call it inside the
  // transaction that takes the lead.
  takeLead(providerId: string): Promise<void>;
  // What the user's plan includes right now. Anyone without a paid plan gets the Free features.
  features(userId: string): Promise<PlanFeatures>;
}

export interface SubscriptionsModule {
  routes: RouteMount[];
  api: SubscriptionsApi;
  // Raises renewal invoices and moves unpaid plans into grace and back to Free.
  sweep(): Promise<void>;
}

export function createSubscriptionsModule(
  deps: SubscriptionsDependencies & { guards: AuthGuards },
): SubscriptionsModule {
  const services = createSubscriptionsServices(deps);
  deps.events.subscribe('payments.invoice_paid', ({ invoiceId, paymentId }) =>
    services.billing.invoicePaid(invoiceId, paymentId),
  );
  deps.events.subscribe('payments.payment_short', async ({ invoiceId, newPaymentId }) => {
    if (invoiceId) await services.billing.paymentReplaced(invoiceId, newPaymentId);
  });

  return {
    api: {
      takeLead: (providerId) => services.leads.take(providerId),
      features: (userId) => services.billing.features(userId),
    },
    sweep: () => services.renewals.sweep(),
    routes: [
      { path: '/subscriptions/plans', router: planRoutes(services) },
      { path: '/subscriptions/me', router: businessPlanRoutes(services, deps.guards) },
      { path: '/admin/subscriptions', router: adminSubscriptionRoutes(services, deps.guards) },
    ],
  };
}
