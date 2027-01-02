import type { RouteMount } from '../../container.js';
import type { CryptoServices } from '../../shared/crypto/index.js';
import type { Database } from '../../shared/database/index.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { Live } from '../../shared/live/index.js';
import type { Uploads } from '../../shared/storage/index.js';
import type { AgenciesApi } from '../agencies/index.js';
import type { AuthGuards, IdentityApi } from '../identity/index.js';
import type { JobsApi } from '../jobs/index.js';
import type { OrdersApi } from '../orders/index.js';
import type { ProjectsApi } from '../projects/index.js';
import type { VendorsApi } from '../vendors/index.js';
import { ChatMembers } from './application/chat-members.js';
import { connectMessagingToLive } from './application/live-updates.js';
import { MessagingService, type MessagingDeps } from './application/messaging-service.js';
import { MessageModeration, type ReportedMessage } from './application/moderation.js';
import { SupportService } from './application/support-service.js';
import { TicketService } from './application/ticket-service.js';
import { conversationRoutes, supportDeskRoutes } from './http/routes.js';
import { ticketDeskRoutes } from './http/ticket-routes.js';
import { PrismaTicketRepository } from './infrastructure/prisma-ticket-repository.js';
import {
  PrismaConversationRepository,
  PrismaMessageRepository,
} from './infrastructure/prisma-messaging-repositories.js';
import './domain/events.js';

export { MESSAGE_UPLOAD } from './application/messaging-service.js';

export { hideContacts } from './domain/contact-filter.js';

export type { ReportedMessage };

// What the rest of the app can ask of messaging.
export interface MessagingApi {
  // A message someone else sent in one of this person's chats, for a report; null if they can't report it.
  messageForReport(userId: string, messageId: string): Promise<ReportedMessage | null>;
  describeMessage(messageId: string): Promise<ReportedMessage | null>;
  removeMessage(messageId: string): Promise<void>;
}

export interface MessagingModule {
  api: MessagingApi;
  routes: RouteMount[];
}

export function createMessagingModule(deps: {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  live: Live;
  guards: AuthGuards;
  identity: IdentityApi;
  projects: ProjectsApi;
  vendors: VendorsApi;
  agencies: AgenciesApi;
  jobs: Pick<JobsApi, 'get' | 'bookingCounts'>;
  orders: Pick<OrdersApi, 'describeOrder'>;
  rateLimiter: MessagingDeps['rateLimiter'];
}): MessagingModule {
  const conversations = new PrismaConversationRepository(deps.db);
  const messages = new PrismaMessageRepository(deps.db, deps.crypto.cipher);
  const tickets = new TicketService({
    ...deps,
    conversations,
    tickets: new PrismaTicketRepository(deps.db, deps.crypto.cipher),
  });
  const service = new MessagingService({
    ...deps,
    conversations,
    messages,
    tickets,
    members: new ChatMembers({ agencies: deps.agencies, identity: deps.identity }),
  });
  const support = new SupportService({ ...deps, conversations, messages, tickets });
  connectMessagingToLive({ ...deps, service, support });
  const moderation = new MessageModeration({ service, messages, uploads: deps.uploads, clock: deps.clock });
  return {
    api: {
      messageForReport: (userId, messageId) => moderation.forReport(userId, messageId),
      describeMessage: (messageId) => moderation.describe(messageId),
      removeMessage: (messageId) => moderation.remove(messageId),
    },
    routes: [
      { path: '/conversations', router: conversationRoutes(service, tickets, deps) },
      { path: '/admin/support/tickets', router: ticketDeskRoutes(tickets, { ...deps, conversations }) },
      { path: '/admin/support', router: supportDeskRoutes(service, support, tickets, deps) },
    ],
  };
}
