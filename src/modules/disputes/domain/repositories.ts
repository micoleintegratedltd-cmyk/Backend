import type { AuditSignature } from '../../../shared/crypto/index.js';
import type { PageCursor } from '../../../shared/kernel/index.js';
import type { Case, CaseEvent, CaseFile, CaseKind, CaseParty, CaseStatus, EvidenceRequest } from './case.js';

export type NewCase = Omit<
  Case,
  | 'id'
  | 'providerResponse'
  | 'respondedAt'
  | 'outcome'
  | 'providerKobo'
  | 'customerKobo'
  | 'decisionNote'
  | 'decidedBy'
  | 'decidedAt'
  | 'decisionAction'
  | 'ownerId'
  | 'staffMemberId'
  | 'signed'
  | 'updatedAt'
>;

export type CaseChanges = Partial<
  Pick<
    Case,
    | 'status'
    | 'providerResponse'
    | 'respondedAt'
    | 'outcome'
    | 'providerKobo'
    | 'customerKobo'
    | 'decisionNote'
    | 'decidedBy'
    | 'decidedAt'
    | 'decisionAction'
    | 'ownerId'
    | 'staffMemberId'
  >
> & { record?: Record<string, unknown>; signature?: AuditSignature };

export interface CaseRepository {
  create(item: NewCase): Promise<Case>;
  find(caseId: string): Promise<Case | null>;
  lock(caseId: string): Promise<Case | null>;
  update(caseId: string, changes: CaseChanges, at: Date): Promise<Case>;
  list(filter: {
    customerId?: string;
    providerId?: string;
    kinds?: CaseKind[];
    statuses?: CaseStatus[];
    // An admin's id, or null for cases nobody owns yet.
    ownerId?: string | null;
    before?: PageCursor;
    limit?: number;
  }): Promise<Case[]>;
  openDisputeFor(jobId: string): Promise<Case | null>;
  // Disputes and reports not yet closed where the user is the customer or the provider.
  openCountFor(userId: string): Promise<number>;
  // Disputes whose artisan didn't respond in time.
  overdue(now: Date, limit: number): Promise<string[]>;
  addEvent(event: Omit<CaseEvent, 'id'>): Promise<void>;
  events(caseId: string): Promise<CaseEvent[]>;
  addFiles(files: Omit<CaseFile, 'id'>[]): Promise<void>;
  files(caseId: string): Promise<CaseFile[]>;
  addEvidenceRequest(request: Omit<EvidenceRequest, 'id' | 'answeredAt'>): Promise<EvidenceRequest>;
  evidenceRequests(caseId: string): Promise<EvidenceRequest[]>;
  // Marks this side's open requests as answered.
  answerEvidenceRequests(caseId: string, party: CaseParty, at: Date): Promise<void>;
}
