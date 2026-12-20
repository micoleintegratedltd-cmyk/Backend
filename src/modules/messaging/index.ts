import type { RouteMount } from '../../container.js';
import type { CryptoServices } from '../../shared/crypto/index.js';
import type { Database } from '../../shared/database/index.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { Live } from '../../shared/live/index.js';
import type { Uploads } from '../../shared/storage/index.js';
import type { AgenciesApi } from '../agencies/index.js';
import type { AuthGuards, IdentityApi } from '../identity/index.js';
import type { ProjectsApi } from '../projects/index.js';
import type { VendorsApi } from '../vendors/index.js';
import { ChatMembers } from './application/chat-members.js';
import { connectMessagingToLive } from './application/live-updates.js';
import { MessagingService, type MessagingDeps } from './application/messaging-service.js';
import { SupportService } from './application/support-service.js';
import { conversationRoutes, supportDeskRoutes } from './http/routes.js';
import {
  PrismaConversationRepository,
  PrismaMessageRepository,
} from './infrastructure/prisma-messaging-repositories.js';
import './domain/events.js';

export { MESSAGE_UPLOAD } from './application/messaging-service.js';

export { hideContacts } from './domain/contact-filter.js';

export interface MessagingModule {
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
  rateLimiter: MessagingDeps['rateLimiter'];
}): MessagingModule {
  const conversations = new PrismaConversationRepository(deps.db);
  const messages = new PrismaMessageRepository(deps.db, deps.crypto.cipher);
  const service = new MessagingService({
    ...deps,
    conversations,
    messages,
    members: new ChatMembers({ agencies: deps.agencies, identity: deps.identity }),
  });
  const support = new SupportService({ conversations, messages, identity: deps.identity, clock: deps.clock });
  connectMessagingToLive({ ...deps, service, support });
  return {
    routes: [
      { path: '/conversations', router: conversationRoutes(service, deps) },
      { path: '/admin/support', router: supportDeskRoutes(service, support, deps) },
    ],
  };
}
