import type { Notification } from '../domain/notification.js';

export const toNotificationView = (item: Notification) => ({
  id: item.id,
  type: item.type,
  title: item.title,
  body: item.body,
  data: item.data,
  read: item.readAt !== null,
  createdAt: item.createdAt,
});
