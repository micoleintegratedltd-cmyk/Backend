import type { RouteMount } from '../../container.js';
import type { Database } from '../../shared/database/index.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { Mailer } from '../../shared/mail/index.js';
import type { SmsSender } from '../../shared/sms/index.js';
import type { CustomersApi } from '../customers/index.js';
import type { AuthGuards, IdentityApi } from '../identity/index.js';
import type { JobsApi } from '../jobs/index.js';
import { Notifier, type NotifierDeps } from './application/notifier.js';
import { subscribeNotifications } from './application/subscriptions.js';
import { notificationRoutes } from './http/routes.js';
import { PrismaNotificationRepository } from './infrastructure/prisma-notification-repository.js';

export { inQuietHours } from './domain/notification.js';

export interface NotificationsModule {
  routes: RouteMount[];
}

export function createNotificationsModule(deps: {
  db: Database;
  clock: Clock;
  events: EventBus;
  logger: NotifierDeps['logger'];
  mailer: Mailer;
  sms: SmsSender;
  guards: AuthGuards;
  identity: IdentityApi;
  customers: CustomersApi;
  jobs: JobsApi;
  appUrl: string;
}): NotificationsModule {
  const notifications = new PrismaNotificationRepository(deps.db);
  const notifier = new Notifier({ ...deps, notifications });
  subscribeNotifications({ events: deps.events, notifier, identity: deps.identity, jobs: deps.jobs });
  deps.events.subscribe('identity.user_deleted', ({ userId }) => notifications.deleteForUser(userId));
  return {
    routes: [{ path: '/notifications', router: notificationRoutes(notifications, deps.guards, deps.clock) }],
  };
}
