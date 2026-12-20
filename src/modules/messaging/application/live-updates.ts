import { z } from 'zod';
import type { EventBus } from '../../../shared/events/index.js';
import type { Live } from '../../../shared/live/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import { ValidationError } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { MessagingService } from './messaging-service.js';
import type { SupportService } from './support-service.js';
import { toMessageView } from './views.js';

// One typing signal per person and conversation in this window; the apps send them while someone types.
const TYPING_EVERY_MS = 2000;

const typingFrame = z.object({ conversationId: z.uuid() });

// Puts the chat on the live connection: new messages, read receipts, typing and the unread message count.
export function connectMessagingToLive(deps: {
  live: Live;
  events: EventBus;
  service: MessagingService;
  support: SupportService;
  uploads: Uploads;
  clock: Clock;
}): void {
  const { live, events, service, support, uploads, clock } = deps;

  events.subscribe('messaging.message_sent', async (event) => {
    const data = { conversationId: event.conversationId, messageId: event.messageId };
    await live.signal('message', [event.senderId, ...event.teamIds, ...event.recipientIds], data);
    await live.signal('unread', [...event.recipientIds, ...event.teamIds]);
  });
  events.subscribe('messaging.conversation_read', async (event) => {
    await live.signal('read', event.otherIds, { conversationId: event.conversationId, upTo: event.upTo });
    await live.signal('unread', event.readerIds);
  });

  // Each person gets the message as they would from the API: whether it's theirs, whether it's been read and
  // their own link to any attachment.
  live.on('message', async ({ conversationId = '', messageId = '' }, userIds) => {
    for (const userId of userIds) {
      const found = await service.messageFor(userId, conversationId, messageId);
      if (!found) continue;
      const message = await toMessageView(uploads, found, userId, found.message);
      live.hub.send(userId, { type: 'message.new', data: { conversationId, message } });
    }
  });
  live.on('read', ({ conversationId, upTo }, userIds) => {
    for (const userId of userIds)
      live.hub.send(userId, { type: 'message.read', data: { conversationId, upTo } });
  });
  live.on('typing', ({ conversationId, userId: typist }, userIds) => {
    for (const userId of userIds) {
      live.hub.send(userId, { type: 'typing', data: { conversationId, userId: typist } });
    }
  });

  const lastTyping = new Map<string, number>();
  live.onClient('typing', async (userId, frame) => {
    const parsed = typingFrame.safeParse(frame);
    if (!parsed.success) throw new ValidationError([{ path: 'conversationId', message: 'Invalid input' }]);
    const { conversationId } = parsed.data;
    const key = `${userId}:${conversationId}`;
    const now = clock.now().getTime();
    if (now - (lastTyping.get(key) ?? 0) < TYPING_EVERY_MS) return;
    lastTyping.set(key, now);
    if (lastTyping.size > 10_000) lastTyping.clear();
    const to = await service.typingTo(userId, conversationId);
    await live.signal('typing', to, { conversationId, userId });
  });

  live.counter('messages', (userId) => service.unreadTotal(userId));
  // Admins also get the support desk's unread count.
  live.counter('support', (userId) => support.unreadFor(userId));
}
