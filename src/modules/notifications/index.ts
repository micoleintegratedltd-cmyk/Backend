import type { RouteMount } from '../../container.js';
import type { CryptoServices } from '../../shared/crypto/index.js';
import type { Database } from '../../shared/database/index.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { Live } from '../../shared/live/index.js';
import type { Mailer } from '../../shared/mail/index.js';
import type { SmsSender } from '../../shared/sms/index.js';
import type { CustomersApi } from '../customers/index.js';
import type { AuthGuards, IdentityApi } from '../identity/index.js';
import type { JobsApi } from '../jobs/index.js';
import { ChannelSender } from './application/channel-sender.js';
import { FailedDeliveries } from './application/failed-deliveries.js';
import { connectNotificationsToLive } from './application/live-updates.js';
import { Notifier, type NotifierDeps } from './application/notifier.js';
import type { PushSender } from './application/ports.js';
import { PushDelivery } from './application/push-delivery.js';
import { subscribeNotifications } from './application/subscriptions.js';
import { subscribeSupportNotices } from './application/support-notices.js';
import { subscribeTrustNotices } from './application/trust-notices.js';
import { deviceRoutes } from './http/device-routes.js';
import { failureRoutes } from './http/failure-routes.js';
import { notificationRoutes } from './http/routes.js';
import { PrismaDeliveryFailureRepository } from './infrastructure/prisma-delivery-failure-repository.js';
import { PrismaNotificationRepository } from './infrastructure/prisma-notification-repository.js';
import { PrismaPushDeviceRepository } from './infrastructure/prisma-push-device-repository.js';

export { inQuietHours } from './domain/notification.js';
export type { PushSender, PushResult } from './application/ports.js';
export type { PushMessage } from './domain/push.js';
export { FcmPushSender, type FcmConfig } from './infrastructure/fcm-push-sender.js';

export interface NotificationsModule {
  routes: RouteMount[];
}

export function createNotificationsModule(deps: {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  live: Live;
  // Null when push notifications are switched off.
  push: PushSender | null;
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
  const devices = new PrismaPushDeviceRepository(deps.db, deps.crypto.cipher, deps.crypto.blindIndex);
  const push = deps.push ? new PushDelivery(devices, deps.push, deps.logger) : null;
  const failures = new PrismaDeliveryFailureRepository(deps.db);
  const channels = new ChannelSender(deps);
  const notifier = new Notifier({ ...deps, notifications, failures, channels, push });
  subscribeNotifications({ events: deps.events, notifier, identity: deps.identity, jobs: deps.jobs });
  subscribeTrustNotices({ events: deps.events, notifier, identity: deps.identity });
  subscribeSupportNotices({ events: deps.events, notifier, identity: deps.identity });
  connectNotificationsToLive(deps.live, notifications);
  deps.events.subscribe('identity.user_deleted', async ({ userId }) => {
    await notifications.deleteForUser(userId);
    await devices.deleteForUser(userId);
    await failures.deleteForUser(userId);
  });
  return {
    routes: [
      { path: '/notifications/devices', router: deviceRoutes(devices, deps.guards, deps.clock) },
      {
        path: '/admin/notifications/failures',
        router: failureRoutes(
          new FailedDeliveries({ ...deps, failures, notifications, channels, push }),
          deps.guards,
        ),
      },
      {
        path: '/notifications',
        router: notificationRoutes(notifications, deps.guards, deps.clock, deps.live),
      },
    ],
  };
}
