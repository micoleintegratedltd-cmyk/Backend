import type { IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { OrdersApi } from '../../orders/index.js';
import { ticketReference, type SupportTicket } from '../domain/ticket.js';

type People = Map<string, { name: string; roles: string[] }>;

async function peopleFrom(identity: Pick<IdentityApi, 'getUser'>, ids: (string | null)[]): Promise<People> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  const users = await Promise.all(unique.map((id) => identity.getUser(id)));
  return new Map(
    unique.map((id, index) => [
      id,
      { name: users[index]?.fullName ?? 'Deleted account', roles: users[index]?.roles ?? [] },
    ]),
  );
}

// The person's own view of their ticket.
export const toPersonTicketView = (ticket: SupportTicket | null) =>
  ticket && {
    id: ticket.id,
    reference: ticketReference(ticket),
    subject: ticket.subject,
    status: ticket.status,
    jobId: ticket.jobId,
    orderId: ticket.orderId,
    createdAt: ticket.createdAt,
    closedAt: ticket.closedAt,
  };

const row = (ticket: SupportTicket, people: People, now: Date, unread: number) => ({
  id: ticket.id,
  reference: ticketReference(ticket),
  subject: ticket.subject,
  conversationId: ticket.conversationId,
  jobId: ticket.jobId,
  orderId: ticket.orderId,
  from: { id: ticket.userId, ...people.get(ticket.userId)! },
  priority: ticket.priority,
  status: ticket.status,
  owner: ticket.ownerId ? { id: ticket.ownerId, name: people.get(ticket.ownerId)!.name } : null,
  // When the team should answer the person's last message, and whether that time has passed.
  replyBy: ticket.replyBy,
  late: ticket.replyBy !== null && ticket.replyBy < now,
  escalated: ticket.escalatedAt !== null,
  unread,
  createdAt: ticket.createdAt,
  updatedAt: ticket.updatedAt,
  closedAt: ticket.closedAt,
});

export async function toTicketRows(
  identity: Pick<IdentityApi, 'getUser'>,
  list: { ticket: SupportTicket; unread: number }[],
  now: Date,
) {
  const people = await peopleFrom(
    identity,
    list.flatMap(({ ticket }) => [ticket.userId, ticket.ownerId]),
  );
  return list.map(({ ticket, unread }) => row(ticket, people, now, unread));
}

export async function toTicketDetails(
  deps: {
    identity: Pick<IdentityApi, 'getUser'>;
    jobs: Pick<JobsApi, 'get' | 'bookingCounts'>;
    orders: Pick<OrdersApi, 'describeOrder'>;
  },
  details: { ticket: SupportTicket; previous: SupportTicket | null; unread: number },
  now: Date,
) {
  const { ticket, previous, unread } = details;
  const people = await peopleFrom(deps.identity, [ticket.userId, ticket.ownerId]);
  const [job, order, bookings] = await Promise.all([
    ticket.jobId ? deps.jobs.get(ticket.jobId) : Promise.resolve(null),
    ticket.orderId ? deps.orders.describeOrder(ticket.orderId) : Promise.resolve(null),
    deps.jobs.bookingCounts(ticket.userId),
  ]);
  return {
    ...row(ticket, people, now, unread),
    escalation: ticket.escalatedAt ? { at: ticket.escalatedAt, reason: ticket.escalationReason } : null,
    booking: job ? { id: job.id, title: job.title, status: job.status } : null,
    order: order ? { id: order.id, receiptNumber: order.receiptNumber } : null,
    // Who wrote in: their open bookings and their ticket before this one.
    person: {
      id: ticket.userId,
      ...people.get(ticket.userId)!,
      openBookings: bookings.active,
      lastTicket: previous
        ? {
            id: previous.id,
            reference: ticketReference(previous),
            subject: previous.subject,
            closedAt: previous.closedAt,
          }
        : null,
    },
  };
}
