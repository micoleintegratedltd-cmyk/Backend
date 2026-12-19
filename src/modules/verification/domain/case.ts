export const SUBJECT_TYPES = ['artisan', 'sole_business', 'agency', 'vendor', 'agency_staff'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export const CASE_STATUSES = [
  'draft',
  'pending',
  'needs_documents',
  'awaiting_officer',
  'assigned',
  'visit_planned',
  'in_progress',
  'paused',
  'evidence_submitted',
  'rework',
  'approved',
  'rejected',
  'review_required',
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const DECISIONS = ['approved', 'rejected', 'review_required'] as const;
export type Decision = (typeof DECISIONS)[number];

export type VisitStatus = 'proposed' | 'confirmed' | 'change_requested';
export type Finding = 'passed' | 'failed' | 'needs_action';

export const DOCUMENT_KINDS = [
  'owner_id',
  'business_proof',
  'location_proof',
  'service_proof',
  'licence',
  'other',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type DocumentStatus = 'pending' | 'accepted' | 'replace';

// The documents a business must send before it can apply. Service proof can also come from the portfolio.
export const REQUIRED_BUSINESS_DOCUMENTS: DocumentKind[] = ['owner_id', 'business_proof', 'location_proof'];
export const MAX_DOCUMENTS = 12;
// How long a provider has to correct an application once admin asks.
export const CORRECTION_DAYS = 14;

// Cases an officer is still working on. They count towards the officer's capacity.
export const OFFICER_ACTIVE: CaseStatus[] = ['assigned', 'visit_planned', 'in_progress', 'paused', 'rework'];
// Cases admin can decide: documents only, or after the officer's evidence, or when the field visit stalled.
export const DECIDABLE: CaseStatus[] = ['pending', 'awaiting_officer', 'paused', 'evidence_submitted'];
export const CLOSED: CaseStatus[] = ['approved', 'rejected'];

export interface CaseDocument {
  id: string;
  kind: DocumentKind;
  key: string;
  contentType: string;
  size: number;
  fileName: string | null;
  status: DocumentStatus;
  note: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

export interface CaseEntry {
  id: string;
  authorId: string | null;
  kind: string;
  body: string | null;
  createdAt: Date;
}

export interface CaseEvidence {
  id: string;
  key: string;
  contentType: string;
  size: number;
  label: string | null;
  createdAt: Date;
}

// One thing the officer checked on site and what they found.
export interface FieldCheck {
  item: string;
  result: 'match' | 'different' | 'missing' | 'seen' | 'not_seen';
  note: string | null;
}

export interface VerificationCase {
  id: string;
  subjectType: SubjectType;
  subjectId: string;
  status: CaseStatus;
  fieldCheck: boolean | null;
  officerId: string | null;
  instructions: string | null;
  assignedAt: Date | null;
  visit: {
    startsAt: Date | null;
    endsAt: Date | null;
    message: string | null;
    status: VisitStatus | null;
    reply: string | null;
    startedAt: Date | null;
  };
  checks: FieldCheck[];
  notes: string | null;
  finding: Finding | null;
  evidenceSubmittedAt: Date | null;
  decision: Decision | null;
  decisionReason: string | null;
  dueAt: Date | null;
  submittedAt: Date | null;
  decidedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const isOpen = (status: CaseStatus): boolean => !CLOSED.includes(status);

// Who applies through the verification centre with their own documents. Artisans apply through their
// application instead.
export const subjectTypeForRoles = (roles: readonly string[]): SubjectType | null =>
  roles.includes('agency')
    ? 'agency'
    : roles.includes('sme')
      ? 'sole_business'
      : roles.includes('vendor')
        ? 'vendor'
        : null;
