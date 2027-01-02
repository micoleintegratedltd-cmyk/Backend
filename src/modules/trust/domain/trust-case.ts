// What people can report.
export const TARGET_TYPES = [
  'message',
  'review',
  'product_review',
  'store_review',
  'provider',
  'business_service',
  'product',
  'account',
] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

export const REPORT_REASONS = [
  'spam',
  'scam',
  'abusive',
  'fake_or_misleading',
  'off_platform_payment',
  'no_show',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

// The tabs of the trust and safety queue.
export const CASE_TYPES = ['fraud_alert', 'account', 'review', 'content', 'message'] as const;
export type CaseType = (typeof CASE_TYPES)[number];

export const TARGETS_BY_TYPE: Record<Exclude<CaseType, 'fraud_alert'>, TargetType[]> = {
  account: ['account', 'provider'],
  review: ['review', 'product_review', 'store_review'],
  content: ['business_service', 'product'],
  message: ['message'],
};

export type CaseKind = 'report' | 'fraud_alert';
export type CaseStatus = 'open' | 'watching' | 'escalated' | 'closed';
export type Outcome = 'dismissed' | 'restricted' | 'content_removed';
export type FraudSignal = 'same_bank_account' | 'same_id_number' | 'same_device' | 'many_reports';

// What the team can do with a case. Everything but watch and escalate closes it.
export const TRUST_ACTIONS = ['dismiss', 'watch', 'restrict', 'remove_content', 'escalate'] as const;
export type TrustAction = (typeof TRUST_ACTIONS)[number];

export interface TrustCase {
  id: string;
  number: number;
  kind: CaseKind;
  targetType: TargetType | null;
  targetId: string | null;
  ownerId: string | null;
  signal: FraudSignal | null;
  signalKey: string | null;
  accountIds: string[];
  status: CaseStatus;
  outcome: Outcome | null;
  escalatedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TrustReport {
  id: string;
  caseId: string;
  reporterId: string;
  reason: ReportReason;
  note: string | null;
  createdAt: Date;
}

export const caseTypeOf = (trustCase: Pick<TrustCase, 'kind' | 'targetType'>): CaseType => {
  if (trustCase.kind === 'fraud_alert' || !trustCase.targetType) return 'fraud_alert';
  const entry = Object.entries(TARGETS_BY_TYPE).find(([, types]) => types.includes(trustCase.targetType!));
  return entry![0] as CaseType;
};

// TR-000123 for reports, FA-0123 for fraud alerts.
export const caseReference = (trustCase: Pick<TrustCase, 'kind' | 'number'>): string =>
  trustCase.kind === 'fraud_alert'
    ? `FA-${String(trustCase.number).padStart(4, '0')}`
    : `TR-${String(trustCase.number).padStart(6, '0')}`;

// The accounts a case is about: the owner of what was reported, or the accounts a fraud alert found.
export const accountsOf = (trustCase: Pick<TrustCase, 'kind' | 'ownerId' | 'accountIds'>): string[] =>
  trustCase.kind === 'fraud_alert' ? trustCase.accountIds : trustCase.ownerId ? [trustCase.ownerId] : [];

// How worrying a case looks: fraud alerts and things three people reported in a week are high.
export function riskOf(kind: CaseKind, reportsThisWeek: number): 'low' | 'medium' | 'high' {
  if (kind === 'fraud_alert' || reportsThisWeek >= 3) return 'high';
  return reportsThisWeek === 2 ? 'medium' : 'low';
}

export const REPORT_WINDOW_DAYS = 7;
