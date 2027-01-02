import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { AuthGuards, IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { OrdersApi } from '../../orders/index.js';
import type { ConversationRepository } from '../domain/repositories.js';
import type { SupportTicket } from '../domain/ticket.js';
import type { TicketService } from '../application/ticket-service.js';
import { toTicketDetails, toTicketRows } from '../application/ticket-views.js';
import * as schema from './schemas.js';

// /admin/support/tickets: support tickets with their priority, owner and reply-by time. The chat itself is
// read and answered through /admin/support/conversations/:conversationId.
export function ticketDeskRoutes(
  tickets: TicketService,
  deps: {
    guards: AuthGuards;
    identity: IdentityApi;
    jobs: Pick<JobsApi, 'get' | 'bookingCounts'>;
    orders: Pick<OrdersApi, 'describeOrder'>;
    conversations: ConversationRepository;
    clock: Clock;
  },
): Router {
  const router = Router();
  const { guards, identity, conversations, clock } = deps;
  router.use(guards.authenticate, guards.requireAdmin('support'));

  const unreadFor = (adminId: string, list: SupportTicket[]) =>
    conversations.unreadCounts(
      adminId,
      list.map((ticket) => ticket.conversationId),
    );
  const details = async (adminId: string, ticket: SupportTicket) => {
    const [previous, unread] = await Promise.all([tickets.previousFor(ticket), unreadFor(adminId, [ticket])]);
    return toTicketDetails(
      deps,
      { ticket, previous, unread: unread.get(ticket.conversationId) ?? 0 },
      clock.now(),
    );
  };

  // Open and waiting tickets come first by when they should be answered. ?owner=me lists your own.
  router.get('/', async (req, res) => {
    const query = schema.ticketQuery.parse(req.query);
    const adminId = currentAuth(req).userId;
    const list = await tickets.list(adminId, query);
    const unread = await unreadFor(adminId, list);
    const rows = list.map((ticket) => ({ ticket, unread: unread.get(ticket.conversationId) ?? 0 }));
    res.json({ data: await toTicketRows(identity, rows, clock.now()) });
  });

  router.get('/counts', async (req, res) => {
    res.json({ data: await tickets.counts(currentAuth(req).userId) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await details(currentAuth(req).userId, await tickets.get(id)) });
  });

  // Subject, priority and the linked booking or order. The reply-by time follows the priority.
  router.patch('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.ticketChangeSchema.parse(req.body);
    res.json({ data: await details(currentAuth(req).userId, await tickets.change(id, input)) });
  });

  // Gives the ticket to a support admin (your own id takes it), or to nobody with null.
  router.put('/:id/owner', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { ownerId } = schema.ownerSchema.parse(req.body);
    res.json({ data: await details(currentAuth(req).userId, await tickets.assign(id, ownerId)) });
  });

  // Marks the ticket urgent and tells the super admins. A ticket is escalated once.
  router.post('/:id/escalate', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason } = schema.escalateSchema.parse(req.body);
    const adminId = currentAuth(req).userId;
    res.json({ data: await details(adminId, await tickets.escalate(adminId, id, reason)) });
  });

  return router;
}
