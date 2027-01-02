import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import { CASE_TYPES, REPORT_REASONS, TARGET_TYPES, TRUST_ACTIONS } from '../domain/trust-case.js';

export const idParam = z.object({ id: z.uuid() });

export const reportSchema = z.object({
  // message, review, product_review, store_review, provider (an artisan's or business's profile, by user id),
  // business_service, product or account (by user id).
  targetType: z.enum(TARGET_TYPES),
  targetId: z.uuid(),
  reason: z.enum(REPORT_REASONS),
  note: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .transform((value) => value || null),
});

export const caseQuery = z.object({
  // active (the default) is every case not yet closed.
  status: z.enum(['active', 'open', 'watching', 'escalated', 'closed']).default('active'),
  // A tab of the queue: fraud_alert, account, review, content or message.
  type: z.enum(CASE_TYPES).optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const actionSchema = z.object({
  action: z.enum(TRUST_ACTIONS),
  // What the team found, kept with the decision.
  finding: z.string().trim().min(5).max(2000),
  // For restrict: which of the case's accounts to make read-only. All of them when left out.
  accountIds: z.array(z.uuid()).min(1).max(20).optional(),
});
