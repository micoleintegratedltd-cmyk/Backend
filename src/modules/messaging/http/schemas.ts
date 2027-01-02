import { z } from 'zod';
import { TICKET_PRIORITIES } from '../domain/ticket.js';

export const idParam = z.object({ id: z.uuid() });

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

// A project chat names the project (and, for the customer, the provider); a shop chat names the store.
export const openSchema = z.union([
  z.object({ projectId: z.uuid(), providerId: z.uuid().optional() }),
  z.object({ vendorId: z.uuid() }),
]);

export const pageQuery = z.object({
  before: z.uuid().optional(),
  after: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const sendSchema = z
  .object({
    body: z
      .string()
      .trim()
      .max(4000)
      .nullable()
      .optional()
      .transform((value) => value || null),
    attachmentKey: z
      .string()
      .min(10)
      .max(300)
      .nullable()
      .optional()
      .transform((value) => value ?? null),
  })
  .refine((value) => value.body !== null || value.attachmentKey !== null, {
    message: 'Write a message or add a file.',
    path: ['body'],
  });

export const readSchema = z.object({ messageId: z.uuid().optional() });

export const supportQueueQuery = z.object({
  status: z.enum(['open', 'resolved']).default('open'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const subject = z.string().trim().min(3).max(120);
const link = z.uuid().nullable().optional();

export const openSupportSchema = z
  .object({ subject: subject.optional(), jobId: z.uuid().optional(), orderId: z.uuid().optional() })
  .refine((value) => !(value.jobId && value.orderId), {
    message: 'Link a booking or an order, not both.',
    path: ['orderId'],
  });

export const deskSendSchema = sendSchema.and(
  // Sends the reply to the person's email as well as in the chat.
  z.object({ alsoEmail: z.boolean().default(false) }),
);

export const ticketQuery = z.object({
  status: z.enum(['active', 'open', 'waiting', 'closed']).default('active'),
  owner: z.union([z.enum(['me', 'unassigned']), z.uuid()]).optional(),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const ticketChangeSchema = z
  .object({
    subject: subject.optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    jobId: link,
    orderId: link,
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Change the subject, priority, booking or order.',
  })
  .refine((value) => !(value.jobId && value.orderId), {
    message: 'Link a booking or an order, not both.',
    path: ['orderId'],
  });

export const ownerSchema = z.object({ ownerId: z.uuid().nullable() });

export const escalateSchema = z.object({ reason: z.string().trim().min(5).max(1000) });
