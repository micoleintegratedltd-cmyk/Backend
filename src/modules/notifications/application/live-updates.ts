import type { Live } from '../../../shared/live/index.js';
import type { NotificationRepository } from '../domain/repositories.js';
import { toNotificationView } from './views.js';

// Puts notifications on the live connection: each new one as it happens, and the unread count.
export function connectNotificationsToLive(live: Live, notifications: NotificationRepository): void {
  live.on('notification', async ({ notificationId = '' }, userIds) => {
    for (const userId of userIds) {
      const notification = await notifications.find(userId, notificationId);
      if (!notification) continue;
      live.hub.send(userId, { type: 'notification.new', data: toNotificationView(notification) });
      await live.sendUnread(userId);
    }
  });
  live.counter('notifications', (userId) => notifications.unreadCount(userId));
}
