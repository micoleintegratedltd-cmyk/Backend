import type { PageCursor } from '../../../shared/kernel/index.js';
import type {
  CaseDocument,
  CaseEntry,
  CaseEvidence,
  CaseStatus,
  DocumentKind,
  SubjectType,
  VerificationCase,
} from './case.js';
import type { FieldOfficer } from './officer.js';

export type CaseChanges = Partial<
  Omit<VerificationCase, 'id' | 'subjectType' | 'subjectId' | 'createdAt' | 'updatedAt' | 'visit'>
> & { visit?: Partial<VerificationCase['visit']> };

export interface CaseFilter {
  statuses?: CaseStatus[];
  officerId?: string;
  // Cases updated before this one, for the next page.
  before?: PageCursor;
  limit: number;
}

export interface CaseRepository {
  create(subjectType: SubjectType, subjectId: string, status: CaseStatus): Promise<VerificationCase>;
  find(id: string): Promise<VerificationCase | null>;
  // The subject's open case, or their latest closed one if none is open.
  latestFor(subjectId: string): Promise<VerificationCase | null>;
  // Locks the case row until the transaction ends, so two people can't move it at once.
  lock(id: string): Promise<void>;
  update(id: string, changes: CaseChanges): Promise<VerificationCase>;
  list(filter: CaseFilter): Promise<VerificationCase[]>;
  countByStatus(officerId?: string): Promise<Map<CaseStatus, number>>;
  activeCountByOfficer(statuses: CaseStatus[]): Promise<Map<string, number>>;
  // Cases waiting on the provider whose correction window has closed.
  overdue(now: Date): Promise<VerificationCase[]>;

  listDocuments(caseId: string): Promise<CaseDocument[]>;
  addDocument(
    caseId: string,
    document: Pick<CaseDocument, 'kind' | 'key' | 'contentType' | 'size' | 'fileName'>,
  ): Promise<CaseDocument>;
  removeDocument(caseId: string, documentId: string): Promise<CaseDocument | null>;
  reviewDocument(
    caseId: string,
    documentId: string,
    review: { status: 'accepted' | 'replace'; note: string | null; at: Date },
  ): Promise<CaseDocument | null>;
  documentKinds(caseId: string): Promise<DocumentKind[]>;

  addEntry(
    caseId: string,
    entry: { authorId: string | null; kind: string; body?: string | null; at: Date },
  ): Promise<void>;
  listEntries(caseId: string): Promise<CaseEntry[]>;

  listEvidence(caseId: string): Promise<CaseEvidence[]>;
  addEvidence(
    caseId: string,
    evidence: Pick<CaseEvidence, 'key' | 'contentType' | 'size' | 'label'>,
  ): Promise<CaseEvidence>;
  removeEvidence(caseId: string, evidenceId: string): Promise<CaseEvidence | null>;

  // ID number fingerprints (as hex) on cases changed since the given time, or on all cases.
  idNumberKeys(since: Date | null): Promise<string[]>;
  // Whose cases carry each of these fingerprints.
  idNumberHolders(keys: string[]): Promise<{ key: string; userId: string }[]>;
}

export interface OfficerRepository {
  find(userId: string): Promise<FieldOfficer | null>;
  list(): Promise<FieldOfficer[]>;
  save(officer: Omit<FieldOfficer, 'createdAt'>): Promise<FieldOfficer>;
}
