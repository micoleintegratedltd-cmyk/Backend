import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { SubscriptionRepository } from '../domain/repositories.js';
import { PrismaInvoiceRepository } from '../infrastructure/prisma-invoice-repository.js';
import { PrismaLeadUsageRepository } from '../infrastructure/prisma-lead-usage-repository.js';
import { PrismaPlanRepository } from '../infrastructure/prisma-plan-repository.js';
import { PrismaSubscriptionRepository } from '../infrastructure/prisma-subscription-repository.js';
import { AccountManagerService } from './account-manager-service.js';
import { BillingService } from './billing-service.js';
import { LeadService } from './lead-service.js';
import { PlanService } from './plan-service.js';
import { RenewalService } from './renewal-service.js';

export interface SubscriptionsDependencies {
  db: Database;
  clock: Clock;
  events: EventBus;
  logger: Logger;
  decisions: DecisionLog;
  identity: IdentityApi;
  businesses: BusinessesApi;
  payments: PaymentsApi;
}

export interface SubscriptionsServices {
  identity: IdentityApi;
  businesses: BusinessesApi;
  subscriptions: SubscriptionRepository;
  plans: PlanService;
  billing: BillingService;
  renewals: RenewalService;
  leads: LeadService;
  managers: AccountManagerService;
}

export function createSubscriptionsServices(deps: SubscriptionsDependencies): SubscriptionsServices {
  const { db, clock, events, logger, decisions, identity, businesses, payments } = deps;
  const plans = new PrismaPlanRepository(db);
  const subscriptions = new PrismaSubscriptionRepository(db);
  const invoices = new PrismaInvoiceRepository(db);
  const usage = new PrismaLeadUsageRepository(db);
  const billing = new BillingService({
    db,
    plans,
    subscriptions,
    invoices,
    businesses,
    payments,
    events,
    clock,
    logger,
  });
  return {
    identity,
    businesses,
    subscriptions,
    plans: new PlanService({ db, plans, decisions, clock }),
    billing,
    renewals: new RenewalService({
      db,
      plans,
      subscriptions,
      invoices,
      businesses,
      billing,
      events,
      clock,
      logger,
    }),
    leads: new LeadService({ businesses, subscriptions, usage, clock }),
    managers: new AccountManagerService({ db, subscriptions, identity, decisions, events }),
  };
}
