import type { Router } from 'express';
import { apiDocsRoutes } from './api-docs.js';
import type { AppConfig } from './config/index.js';
import {
  createArtisansModule,
  SmileIdKycProvider,
  type ArtisansModule,
  type KycProvider,
} from './modules/artisans/index.js';
import { createAuditModule, type AuditModule } from './modules/audit/index.js';
import { createBusinessesModule, type BusinessesModule } from './modules/businesses/index.js';
import { createCatalogModule, type CatalogModule } from './modules/catalog/index.js';
import { createCustomersModule, type CustomersModule } from './modules/customers/index.js';
import { createDiscoveryModule, type DiscoveryModule } from './modules/discovery/index.js';
import {
  createPaymentsModule,
  PayazaGateway,
  PublicBankList,
  type BankDirectory,
  type PaymentGateway,
  type PaymentsModule,
} from './modules/payments/index.js';
import { createDisputesModule, type DisputesModule } from './modules/disputes/index.js';
import { createJobsModule, type JobsModule } from './modules/jobs/index.js';
import { createMessagingModule, type MessagingModule } from './modules/messaging/index.js';
import {
  createNotificationsModule,
  FcmPushSender,
  type NotificationsModule,
  type PushSender,
} from './modules/notifications/index.js';
import { createProjectsModule, type ProjectsModule } from './modules/projects/index.js';
import { createReviewsModule, type ReviewsModule } from './modules/reviews/index.js';
import { createUsersModule, type UsersModule } from './modules/users/index.js';
import { createTrustModule, type TrustModule } from './modules/trust/index.js';
import { createVerificationModule, type VerificationModule } from './modules/verification/index.js';
import { createSubscriptionsModule, type SubscriptionsModule } from './modules/subscriptions/index.js';
import { createInsightsModule, type InsightsModule } from './modules/insights/index.js';
import { createAgenciesModule, type AgenciesModule } from './modules/agencies/index.js';
import { createVendorsModule, type VendorsModule } from './modules/vendors/index.js';
import { createProductsModule, type ProductsModule } from './modules/products/index.js';
import { createOrdersModule, type OrdersModule } from './modules/orders/index.js';
import {
  createIdentityModule,
  GoogleAuthLibraryVerifier,
  type GoogleIdTokenVerifier,
  type IdentityModule,
} from './modules/identity/index.js';
import { DecisionLog } from './shared/audit/index.js';
import {
  createCryptoServices,
  type CryptoServices,
  type PasswordHasherOptions,
} from './shared/crypto/index.js';
import { createPrismaClient, Database } from './shared/database/index.js';
import { EventBus } from './shared/events/index.js';
import { createLogger, type Logger } from './shared/http/logger.js';
import { RateLimiter } from './shared/http/rate-limiter.js';
import { Live, PostgresSignals, type SignalTransport } from './shared/live/index.js';
import { systemClock, type Clock } from './shared/kernel/clock.js';
import { ResendMailer, type Mailer } from './shared/mail/index.js';
import { publicConfigRoutes } from './public-config.js';
import {
  EmailSmsSender,
  NoNoticeSms,
  TextedCodes,
  TwilioSmsSender,
  TwilioVerifyCodes,
  type CodeTexter,
  type SmsSender,
} from './shared/sms/index.js';
import { R2ObjectStorage, Uploads, type ObjectStorage } from './shared/storage/index.js';

export interface RouteMount {
  path: string;
  router: Router;
  // The JSON body size limit for this mount, 100kb if not set. Mounts with bigger limits have to be
  // registered first.
  bodyLimit?: string;
  // Keeps the exact request bytes on req.rawBody, for webhooks signed over the raw body.
  keepRawBody?: boolean;
}

export interface Container {
  config: AppConfig;
  logger: Logger;
  db: Database;
  clock: Clock;
  crypto: CryptoServices;
  events: EventBus;
  rateLimiter: RateLimiter;
  // Live updates for the apps. Call live.start() before the server takes connections.
  live: Live;
  identity: IdentityModule;
  catalog: CatalogModule;
  customers: CustomersModule;
  artisans: ArtisansModule;
  businesses: BusinessesModule;
  discovery: DiscoveryModule;
  verification: VerificationModule;
  payments: PaymentsModule;
  subscriptions: SubscriptionsModule;
  insights: InsightsModule;
  agencies: AgenciesModule;
  vendors: VendorsModule;
  products: ProductsModule;
  orders: OrdersModule;
  projects: ProjectsModule;
  jobs: JobsModule;
  reviews: ReviewsModule;
  disputes: DisputesModule;
  messaging: MessagingModule;
  notifications: NotificationsModule;
  audit: AuditModule;
  users: UsersModule;
  trust: TrustModule;
  routes: RouteMount[];
  // Background work that runs on a timer: sending payouts and refunds, and releasing escrow when the
  // customer doesn't respond in time.
  sweep(): Promise<void>;
  shutdown(): Promise<void>;
}

// Things tests can swap out, like replacing the real vendor services with in-memory fakes.
export interface ContainerOverrides {
  logger?: Logger;
  clock?: Clock;
  passwordOptions?: PasswordHasherOptions;
  mailer?: Mailer;
  sms?: SmsSender;
  // Codes otherwise go through `sms` as ordinary texts.
  textCodes?: CodeTexter;
  google?: GoogleIdTokenVerifier;
  storage?: ObjectStorage;
  // Null switches the identity check off.
  kyc?: KycProvider | null;
  // Null switches online payments off.
  paymentGateway?: PaymentGateway | null;
  fallbackBanks?: BankDirectory | null;
  // Null switches push notifications off.
  push?: PushSender | null;
  liveSignals?: SignalTransport;
}

// Where everything gets put together: creates the infrastructure, connects the modules and returns what the
// app needs.
export function buildContainer(config: AppConfig, overrides: ContainerOverrides = {}): Container {
  const logger = overrides.logger ?? createLogger(config.logLevel, config.env === 'development');
  const db = new Database(createPrismaClient(config.databaseUrl));
  const clock = overrides.clock ?? systemClock;
  const crypto = createCryptoServices(config.crypto, overrides.passwordOptions);
  const decisions = new DecisionLog(db, crypto.signer, clock);
  const events = new EventBus();
  const rateLimiter = new RateLimiter(db, clock);
  const live = new Live(overrides.liveSignals ?? new PostgresSignals(db, config.databaseUrl, logger), logger);

  const mailer = overrides.mailer ?? new ResendMailer(config.mail.resendApiKey, config.mail.from);
  // The email stand-in for SMS looks people up through identity, which is built further down and needs SMS.
  let emailOf: (userId: string) => Promise<string | null> = () => Promise.resolve(null);
  const smsConfig = config.sms;
  let sms: SmsSender;
  let textCodes: CodeTexter;
  if (overrides.sms) {
    sms = overrides.sms;
    textCodes = overrides.textCodes ?? new TextedCodes(overrides.sms);
  } else if (smsConfig.provider === 'twilio') {
    const from = smsConfig.from;
    sms = from ? new TwilioSmsSender({ ...smsConfig, from }, logger) : new NoNoticeSms();
    textCodes = new TwilioVerifyCodes(smsConfig, logger);
  } else {
    sms = new EmailSmsSender(mailer, (userId) => emailOf(userId), logger);
    textCodes = new TextedCodes(sms);
  }
  const google = overrides.google ?? new GoogleAuthLibraryVerifier(config.google.clientIds);
  const uploads = new Uploads(overrides.storage ?? new R2ObjectStorage(config.storage), clock);

  const identity = createIdentityModule({
    db,
    crypto,
    clock,
    logger,
    events,
    rateLimiter,
    mailer,
    textCodes,
    google,
    appUrl: config.appUrl,
    supportEmail: config.mail.supportEmail,
  });
  emailOf = async (userId) => (await identity.api.getUser(userId))?.email ?? null;

  const catalog = createCatalogModule({ db, guards: identity.guards, uploads });
  const customers = createCustomersModule({
    db,
    crypto,
    clock,
    uploads,
    guards: identity.guards,
    identity: identity.api,
    catalog: catalog.api,
  });
  const kycProvider =
    overrides.kyc !== undefined
      ? overrides.kyc
      : config.smileId
        ? new SmileIdKycProvider({
            ...config.smileId,
            privacyPolicyUrl: `${config.appUrl}/legal/privacy-policy`,
          })
        : null;
  const artisans = createArtisansModule({
    db,
    crypto,
    clock,
    events,
    logger,
    rateLimiter,
    uploads,
    kycProvider,
    mailer,
    sms,
    appUrl: config.appUrl,
    guards: identity.guards,
    identity: identity.api,
    catalog: catalog.api,
  });

  const businesses = createBusinessesModule({
    db,
    crypto,
    clock,
    events,
    uploads,
    decisions,
    guards: identity.guards,
    identity: identity.api,
    catalog: catalog.api,
  });

  const discovery = createDiscoveryModule({
    db,
    clock,
    logger,
    events,
    uploads,
    guards: identity.guards,
    artisans: artisans.api,
    businesses: businesses.api,
    catalog: catalog.api,
    customers: customers.api,
  });

  const vendors = createVendorsModule({
    db,
    crypto,
    clock,
    events,
    uploads,
    guards: identity.guards,
    catalog: catalog.api,
  });

  const products = createProductsModule({
    db,
    clock,
    events,
    uploads,
    decisions,
    guards: identity.guards,
    vendors: vendors.api,
    catalog: catalog.api,
  });

  const verification = createVerificationModule({
    db,
    crypto,
    clock,
    events,
    logger,
    uploads,
    decisions,
    guards: identity.guards,
    identity: identity.api,
    catalog: catalog.api,
    artisans: artisans.api,
    businesses: businesses.api,
    vendors: vendors.api,
  });

  const paymentGateway =
    overrides.paymentGateway !== undefined
      ? overrides.paymentGateway
      : config.payaza
        ? new PayazaGateway({ ...config.payaza, senderName: 'AskMico' })
        : null;
  // Payaza's bank list API won't answer test keys, so test mode falls back to the bank sheet Payaza publishes.
  const fallbackBanks =
    overrides.fallbackBanks !== undefined
      ? overrides.fallbackBanks
      : config.payaza?.mode === 'test'
        ? new PublicBankList()
        : null;
  const payments = createPaymentsModule({
    db,
    crypto,
    clock,
    events,
    logger,
    identity: identity.api,
    guards: identity.guards,
    gateway: paymentGateway,
    fallbackBanks,
    decisions,
    appUrl: config.appUrl,
  });

  const subscriptions = createSubscriptionsModule({
    db,
    clock,
    events,
    logger,
    decisions,
    guards: identity.guards,
    identity: identity.api,
    businesses: businesses.api,
    payments: payments.api,
  });

  const projects = createProjectsModule({
    db,
    crypto,
    clock,
    events,
    uploads,
    guards: identity.guards,
    identity: identity.api,
    catalog: catalog.api,
    customers: customers.api,
    discovery: discovery.api,
  });

  const jobs = createJobsModule({
    db,
    crypto,
    clock,
    events,
    uploads,
    guards: identity.guards,
    identity: identity.api,
    catalog: catalog.api,
    discovery: discovery.api,
    projects: projects.api,
    payments: payments.api,
    subscriptions: subscriptions.api,
    decisions,
  });

  const agencies = createAgenciesModule({
    db,
    crypto,
    clock,
    events,
    logger,
    jobs: jobs.api,
    payments: payments.api,
    uploads,
    mailer,
    rateLimiter,
    appUrl: config.appUrl,
    guards: identity.guards,
    identity: identity.api,
    businesses: businesses.api,
    subscriptions: subscriptions.api,
  });

  const orders = createOrdersModule({
    db,
    crypto,
    clock,
    events,
    logger,
    decisions,
    guards: identity.guards,
    identity: identity.api,
    customers: customers.api,
    vendors: vendors.api,
    products: products.api,
    payments: payments.api,
  });

  const insights = createInsightsModule({
    clock,
    guards: identity.guards,
    discovery: discovery.api,
    projects: projects.api,
    jobs: jobs.api,
    payments: payments.api,
    subscriptions: subscriptions.api,
  });

  const reviews = createReviewsModule({
    db,
    clock,
    events,
    uploads,
    guards: identity.guards,
    identity: identity.api,
    jobs: jobs.api,
  });

  const disputes = createDisputesModule({
    db,
    clock,
    events,
    uploads,
    signer: crypto.signer,
    guards: identity.guards,
    jobs: jobs.api,
    identity: identity.api,
    agencies: agencies.api,
    decisions,
  });

  const messaging = createMessagingModule({
    db,
    crypto,
    clock,
    events,
    uploads,
    live,
    guards: identity.guards,
    identity: identity.api,
    projects: projects.api,
    vendors: vendors.api,
    agencies: agencies.api,
    jobs: jobs.api,
    orders: orders.api,
    rateLimiter,
  });

  const push =
    overrides.push !== undefined ? overrides.push : config.fcm ? new FcmPushSender(config.fcm) : null;
  const notifications = createNotificationsModule({
    db,
    crypto,
    clock,
    live,
    push,
    events,
    logger,
    mailer,
    sms,
    guards: identity.guards,
    identity: identity.api,
    customers: customers.api,
    jobs: jobs.api,
    appUrl: config.appUrl,
  });

  const audit = createAuditModule({ decisions, guards: identity.guards });

  const users = createUsersModule({
    db,
    clock,
    decisions,
    guards: identity.guards,
    identity: identity.api,
    customers: customers.api,
    artisans: artisans.api,
  });

  const trust = createTrustModule({
    db,
    crypto,
    clock,
    events,
    rateLimiter,
    decisions,
    guards: identity.guards,
    identity: identity.api,
    artisans: artisans.api,
    businesses: businesses.api,
    products: products.api,
    messaging: messaging.api,
    reviews: reviews.api,
    orders: orders.api,
    payments: payments.api,
    verification: verification.api,
    jobs: jobs.api,
    disputes: disputes.api,
  });

  return {
    config,
    logger,
    db,
    clock,
    crypto,
    events,
    rateLimiter,
    live,
    identity,
    catalog,
    customers,
    artisans,
    businesses,
    discovery,
    verification,
    payments,
    subscriptions,
    insights,
    agencies,
    vendors,
    products,
    orders,
    projects,
    jobs,
    reviews,
    disputes,
    messaging,
    notifications,
    audit,
    users,
    trust,
    routes: [
      ...payments.routes,
      // Before the artisan profile routes, which only let artisans through: businesses read their requests
      // at /artisans/me/requests too.
      ...projects.routes,
      ...artisans.routes,
      ...businesses.routes,
      ...verification.routes,
      ...subscriptions.routes,
      ...insights.routes,
      ...agencies.routes,
      ...orders.routes,
      ...products.routes,
      ...vendors.routes,
      ...identity.routes,
      ...catalog.routes,
      ...customers.routes,
      ...discovery.routes,
      ...jobs.routes,
      ...reviews.routes,
      ...disputes.routes,
      ...messaging.routes,
      ...notifications.routes,
      ...audit.routes,
      ...users.routes,
      ...trust.routes,
      { path: '/config', router: publicConfigRoutes(config, payments.api, push !== null) },
      { path: '/docs', router: apiDocsRoutes() },
    ],
    sweep: async () => {
      await identity.sweep();
      await jobs.sweep();
      await disputes.sweep();
      await payments.sweep();
      await verification.sweep();
      await subscriptions.sweep();
      await agencies.sweep();
      await orders.sweep();
      await trust.sweep();
    },
    shutdown: async () => {
      await live.stop();
      await db.disconnect();
    },
  };
}
