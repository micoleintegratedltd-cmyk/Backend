import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { canUseArea, NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { OrdersApi } from '../../orders/index.js';
import type { Conversation } from '../domain/conversation.js';
import { linkNotYours, notSupportAdmin, ticketAlreadyEscalated } from '../domain/errors.js';
import type { ConversationRepository, TicketRepository } from '../domain/repositories.js';
import {
  DEFAULT_SUBJECT,
  replyByFor,
  ticketReference,
  type SupportTicket,
  type TicketPriority,
  type TicketStatus,
} from '../domain/ticket.js';

export interface TicketLink {
  jobId?: string | null;
  orderId?: string | null;
}

export interface TicketQuery {
  status: 'active' | TicketStatus;
  // me, unassigned or an admin's id.
  owner?: string;
  priority?: TicketPriority;
  limit: number;
}

export interface TicketServiceDeps {
  db: Database;
  tickets: TicketRepository;
  conversations: ConversationRepository;
  identity: Pick<IdentityApi, 'getUser'>;
  jobs: Pick<JobsApi, 'get'>;
  orders: Pick<OrdersApi, 'describeOrder'>;
  events: EventBus;
  clock: Clock;
}

// Support tickets. A ticket follows the person's support chat: their message opens one (or puts it back to
// open), a reply from the team sets it waiting, and marking the chat sorted closes it. The team sets the
// priority, owner and subject, and can escalate.
export class TicketService {
  constructor(private readonly deps: TicketServiceDeps) {}

  // Opening the support chat with a subject or a booking or order starts a ticket, or updates the open one.
  async start(userId: string, conversation: Conversation, input: TicketLink & { subject?: string | null }) {
    const { tickets, conversations, clock } = this.deps;
    if (!input.subject && !input.jobId && !input.orderId) return tickets.openFor(userId);
    await this.checkLink(userId, input);
    const now = clock.now();
    const open = await tickets.openFor(userId);
    if (open) {
      return tickets.update(open.id, {
        ...(input.subject ? { subject: input.subject } : {}),
        ...this.linkPatch(input),
        updatedAt: now,
      });
    }
    if (conversation.resolvedAt) await conversations.setResolved(conversation.id, null);
    return this.create(conversation, {
      subject: input.subject ?? DEFAULT_SUBJECT,
      jobId: input.jobId ?? null,
      orderId: input.orderId ?? null,
      awaitingSince: null,
    });
  }

  // The person wrote: the ticket waits for the team again, or a new one starts.
  async personWrote(conversation: Conversation, at: Date): Promise<void> {
    const open = await this.deps.tickets.openFor(conversation.customerId);
    if (!open) {
      await this.create(conversation, {
        subject: DEFAULT_SUBJECT,
        jobId: null,
        orderId: null,
        awaitingSince: at,
      });
      return;
    }
    const since = open.awaitingSince ?? at;
    await this.deps.tickets.update(open.id, {
      status: 'open',
      awaitingSince: since,
      replyBy: replyByFor(open.priority, since),
      updatedAt: at,
    });
  }

  // The team answered: the ticket waits for the person.
  async teamWrote(conversation: Conversation, at: Date): Promise<void> {
    const open = await this.deps.tickets.openFor(conversation.customerId);
    if (!open) return;
    await this.deps.tickets.update(open.id, {
      status: 'waiting',
      awaitingSince: null,
      replyBy: null,
      updatedAt: at,
    });
  }

  async closeFor(conversation: Conversation, at: Date): Promise<void> {
    const open = await this.deps.tickets.openFor(conversation.customerId);
    if (!open) return;
    await this.deps.tickets.update(open.id, {
      status: 'closed',
      closedAt: at,
      awaitingSince: null,
      replyBy: null,
      updatedAt: at,
    });
  }

  // Reopening the chat reopens its last ticket, which waits for the team from now.
  async reopenFor(conversation: Conversation, at: Date): Promise<void> {
    const { tickets } = this.deps;
    if (await tickets.openFor(conversation.customerId)) return;
    const last = await tickets.lastClosedFor(conversation.customerId);
    if (!last) {
      await this.create(conversation, {
        subject: DEFAULT_SUBJECT,
        jobId: null,
        orderId: null,
        awaitingSince: at,
      });
      return;
    }
    await tickets.update(last.id, {
      status: 'open',
      closedAt: null,
      awaitingSince: at,
      replyBy: replyByFor(last.priority, at),
      updatedAt: at,
    });
  }

  list(adminId: string, query: TicketQuery): Promise<SupportTicket[]> {
    const statuses: TicketStatus[] = query.status === 'active' ? ['open', 'waiting'] : [query.status];
    const ownerId =
      query.owner === undefined
        ? undefined
        : query.owner === 'me'
          ? adminId
          : query.owner === 'unassigned'
            ? null
            : query.owner;
    return this.deps.tickets.list({ statuses, ownerId, priority: query.priority, limit: query.limit });
  }

  counts(adminId: string) {
    return this.deps.tickets.counts(adminId);
  }

  async get(id: string): Promise<SupportTicket> {
    const ticket = await this.deps.tickets.find(id);
    if (!ticket) throw new NotFoundError('Ticket');
    return ticket;
  }

  // The person's ticket before this one.
  previousFor(ticket: SupportTicket): Promise<SupportTicket | null> {
    return this.deps.tickets.lastClosedFor(ticket.userId, ticket.createdAt);
  }

  async change(id: string, input: TicketLink & { subject?: string; priority?: TicketPriority }) {
    const ticket = await this.get(id);
    await this.checkLink(ticket.userId, input);
    const priority = input.priority ?? ticket.priority;
    return this.deps.tickets.update(id, {
      ...(input.subject ? { subject: input.subject } : {}),
      ...this.linkPatch(input),
      priority,
      replyBy: replyByFor(priority, ticket.awaitingSince),
      updatedAt: this.deps.clock.now(),
    });
  }

  // Gives the ticket to an admin who works the support desk, or to nobody.
  async assign(id: string, ownerId: string | null): Promise<SupportTicket> {
    await this.get(id);
    if (ownerId) {
      const owner = await this.deps.identity.getUser(ownerId);
      if (!owner || !canUseArea(owner.adminRoles, 'support')) throw notSupportAdmin();
    }
    return this.deps.tickets.update(id, { ownerId, updatedAt: this.deps.clock.now() });
  }

  // Marks the ticket urgent and tells the super admins, once.
  async escalate(adminId: string, id: string, reason: string): Promise<SupportTicket> {
    const { tickets, events, clock } = this.deps;
    const ticket = await this.get(id);
    if (ticket.escalatedAt) throw ticketAlreadyEscalated();
    const now = clock.now();
    const updated = await tickets.update(id, {
      priority: 'urgent',
      escalatedAt: now,
      escalationReason: reason,
      replyBy: replyByFor('urgent', ticket.awaitingSince),
      updatedAt: now,
    });
    await events.publish('messaging.ticket_escalated', {
      ticketId: id,
      reference: ticketReference(updated),
      subject: updated.subject,
      adminId,
    });
    return updated;
  }

  private async create(
    conversation: Conversation,
    fields: Pick<SupportTicket, 'subject' | 'jobId' | 'orderId' | 'awaitingSince'>,
  ): Promise<SupportTicket> {
    const { tickets, clock } = this.deps;
    const created = await tickets.create({
      ...fields,
      conversationId: conversation.id,
      userId: conversation.customerId,
      replyBy: replyByFor('normal', fields.awaitingSince),
      at: clock.now(),
    });
    // Another message opened one at the same moment.
    return created ?? (await tickets.openFor(conversation.customerId))!;
  }

  // A ticket is about one booking or one order, so linking one drops the other.
  private linkPatch(input: TicketLink): Partial<Pick<SupportTicket, 'jobId' | 'orderId'>> {
    if (input.jobId) return { jobId: input.jobId, orderId: null };
    if (input.orderId) return { orderId: input.orderId, jobId: null };
    return {
      ...(input.jobId === null ? { jobId: null } : {}),
      ...(input.orderId === null ? { orderId: null } : {}),
    };
  }

  private async checkLink(userId: string, input: TicketLink): Promise<void> {
    if (input.jobId) {
      const job = await this.deps.jobs.get(input.jobId);
      if (!job || (job.customerId !== userId && job.providerId !== userId)) throw linkNotYours();
    }
    if (input.orderId) {
      const order = await this.deps.orders.describeOrder(input.orderId);
      if (!order || (order.customerId !== userId && order.vendorId !== userId)) throw linkNotYours();
    }
  }
}
