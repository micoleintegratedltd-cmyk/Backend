import type { Kobo } from '../../../shared/kernel/index.js';

export const DISPUTE_REASONS = [
  'poor_quality',
  'incomplete_work',
  'damage_to_property',
  'not_as_agreed',
  'other',
] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

// Why a provider raises a dispute about a job.
export const PROVIDER_DISPUTE_REASONS = [
  'customer_not_confirming',
  'customer_unreachable',
  'site_access_refused',
  'extra_work_not_paid',
  'abusive_behaviour',
  'other',
] as const;
export type ProviderDisputeReason = (typeof PROVIDER_DISPUTE_REASONS)[number];

export const ASKED_VIA = ['in_person', 'phone_call', 'whatsapp', 'sms', 'in_app_chat', 'other'] as const;
export type AskedVia = (typeof ASKED_VIA)[number];

export type CaseKind = 'dispute' | 'extra_money';
export type CaseStatus =
  'awaiting_provider' | 'awaiting_customer' | 'under_review' | 'resolved' | 'withdrawn';
export type CaseParty = 'customer' | 'provider';
// Still waiting on the other side's answer.
export const AWAITING_RESPONSE: CaseStatus[] = ['awaiting_provider', 'awaiting_customer'];
// A case that's over: decided by AskMico or taken back.
export const isClosed = (status: CaseStatus) => status === 'resolved' || status === 'withdrawn';
export const DISPUTE_OUTCOMES = ['release', 'refund_minus_fare', 'split'] as const;
export const REPORT_OUTCOMES = ['upheld', 'not_upheld'] as const;
export type CaseOutcome = (typeof DISPUTE_OUTCOMES)[number] | (typeof REPORT_OUTCOMES)[number];
export type CaseActor = 'customer' | 'provider' | 'admin' | 'system';

// The artisan has this long to give their side of a dispute before AskMico decides without it.
export const RESPONSE_HOURS = 24;
export const MAX_CASE_FILES = 10;

export interface Case {
  id: string;
  kind: CaseKind;
  jobId: string;
  customerId: string;
  providerId: string;
  status: CaseStatus;
  openedBy: CaseParty;
  reason: string;
  description: string;
  amountKobo: Kobo | null;
  askedBy: string | null;
  askedVia: AskedVia | null;
  respondBy: Date | null;
  providerResponse: string | null;
  respondedAt: Date | null;
  outcome: CaseOutcome | null;
  providerKobo: Kobo | null;
  customerKobo: Kobo | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  signed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CaseEvent {
  id: string;
  caseId: string;
  actor: CaseActor;
  actorId: string | null;
  type: string;
  note: string | null;
  createdAt: Date;
}

export interface CaseFile {
  id: string;
  caseId: string;
  uploadedBy: string;
  key: string;
  contentType: string;
  size: number;
  createdAt: Date;
}

// The side that answers a dispute: whoever didn't raise it.
export const respondentOf = (item: Pick<Case, 'openedBy'>): CaseParty =>
  item.openedBy === 'customer' ? 'provider' : 'customer';

// Extra-money reports are private: the artisan never sees them, AskMico contacts them instead.
export const visibleTo = (
  item: Pick<Case, 'kind' | 'customerId' | 'providerId'>,
  userId: string,
): CaseActor | null =>
  item.customerId === userId
    ? 'customer'
    : item.kind === 'dispute' && item.providerId === userId
      ? 'provider'
      : null;
