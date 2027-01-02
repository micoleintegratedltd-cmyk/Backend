// Support tickets: one support request from a person, worked by the AskMico team.
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const TICKET_STATUSES = ['open', 'waiting', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const DEFAULT_SUBJECT = 'Support request';

export interface SupportTicket {
  id: string;
  number: number;
  conversationId: string;
  userId: string;
  subject: string;
  jobId: string | null;
  orderId: string | null;
  priority: TicketPriority;
  status: TicketStatus;
  ownerId: string | null;
  awaitingSince: Date | null;
  replyBy: Date | null;
  escalatedAt: Date | null;
  escalationReason: string | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// How long the team has to answer a person's message, by priority.
const REPLY_HOURS: Record<TicketPriority, number> = { urgent: 2, high: 8, normal: 24, low: 72 };

export const replyByFor = (priority: TicketPriority, since: Date | null): Date | null =>
  since ? new Date(since.getTime() + REPLY_HOURS[priority] * 60 * 60 * 1000) : null;

// ST-000123.
export const ticketReference = (ticket: Pick<SupportTicket, 'number'>): string =>
  `ST-${String(ticket.number).padStart(6, '0')}`;
