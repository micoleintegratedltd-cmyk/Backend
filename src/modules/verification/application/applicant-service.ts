import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import {
  MAX_DOCUMENTS,
  type ApplicantDetails,
  type CaseDocument,
  type DocumentKind,
  type SubjectType,
  type VerificationCase,
} from '../domain/case.js';
import {
  documentsMissing,
  documentsNeedReplacing,
  pageNotLive,
  tooManyDocuments,
  wrongStatus,
} from '../domain/errors.js';
import type { CaseRepository } from '../domain/repositories.js';
import type { Subjects } from './subjects.js';

export const CASE_DOCUMENT_UPLOAD: UploadKind = {
  prefix: 'verification/documents',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'application/pdf'],
};

// Statuses in which the provider can still change their documents and apply.
const EDITABLE = ['draft', 'needs_documents', 'review_required'] as const;
const isEditable = (verification: VerificationCase) =>
  (EDITABLE as readonly string[]).includes(verification.status);

export interface ApplicantServiceDeps {
  db: Database;
  cases: CaseRepository;
  subjects: Subjects;
  uploads: Uploads;
  events: EventBus;
  clock: Clock;
}

// The provider's side of verification: uploading documents, applying, and answering the officer's visit time.
export class ApplicantService {
  constructor(private readonly deps: ApplicantServiceDeps) {}

  current(userId: string): Promise<VerificationCase | null> {
    return this.deps.cases.latestFor(userId);
  }

  async documents(verification: VerificationCase): Promise<CaseDocument[]> {
    return this.deps.cases.listDocuments(verification.id);
  }

  beginUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(CASE_DOCUMENT_UPLOAD, userId, file);
  }

  // Attaches an uploaded document, opening a draft case the first time.
  async addDocument(
    userId: string,
    type: SubjectType,
    input: { kind: DocumentKind; key: string; fileName: string | null },
  ): Promise<CaseDocument> {
    const upload = await this.deps.uploads.confirm(CASE_DOCUMENT_UPLOAD, userId, input.key);
    return this.deps.db.transaction(async () => {
      const verification = await this.editableCase(userId, type);
      await this.deps.cases.lock(verification.id);
      if ((await this.deps.cases.listDocuments(verification.id)).length >= MAX_DOCUMENTS) {
        throw tooManyDocuments();
      }
      return this.deps.cases.addDocument(verification.id, {
        kind: input.kind,
        key: upload.key,
        contentType: upload.contentType,
        size: upload.size,
        fileName: input.fileName,
      });
    });
  }

  // The ID, CAC number and address the applicant gives with their documents. Opens a draft case the first time.
  async setDetails(userId: string, type: SubjectType, details: ApplicantDetails): Promise<VerificationCase> {
    return this.deps.db.transaction(async () => {
      const verification = await this.editableCase(userId, type);
      await this.deps.cases.lock(verification.id);
      return this.deps.cases.update(verification.id, { details });
    });
  }

  // Accepted documents stay; anything else can be taken back while the application can still change.
  async removeDocument(userId: string, documentId: string): Promise<void> {
    const verification = await this.deps.cases.latestFor(userId);
    if (!verification) throw new NotFoundError('Document');
    if (!isEditable(verification)) throw wrongStatus('change documents');
    const documents = await this.deps.cases.listDocuments(verification.id);
    const document = documents.find((doc) => doc.id === documentId);
    if (!document) throw new NotFoundError('Document');
    if (document.status === 'accepted') throw wrongStatus('remove an accepted document');
    await this.deps.cases.removeDocument(verification.id, documentId);
    await this.deps.uploads.discard(document.key);
  }

  // Sends the application to admin, the first time or again after a correction.
  async submit(userId: string): Promise<VerificationCase> {
    const { cases, clock } = this.deps;
    return this.deps.db.transaction(async () => {
      const verification = await cases.latestFor(userId);
      if (!verification || !isEditable(verification)) throw wrongStatus('be sent');
      await cases.lock(verification.id);
      if (!(await this.deps.subjects.isLive(verification.subjectType, userId))) throw pageNotLive();
      const documents = await cases.listDocuments(verification.id);
      if (documents.some((doc) => doc.status === 'replace')) throw documentsNeedReplacing();
      const kinds = new Set(documents.map((doc) => doc.kind));
      const required = await this.deps.subjects.requiredDocuments(verification.subjectType, userId);
      const missing = required.filter((kind) => !kinds.has(kind));
      if (missing.length > 0) throw documentsMissing(missing);

      const now = clock.now();
      await cases.addEntry(verification.id, {
        authorId: userId,
        kind: verification.status === 'draft' ? 'submitted' : 'resubmitted',
        at: now,
      });
      return cases.update(verification.id, { status: 'pending', submittedAt: now, dueAt: null });
    });
  }

  async confirmVisit(userId: string): Promise<VerificationCase> {
    return this.answerVisit(userId, 'visit_confirmed', null);
  }

  async askForAnotherTime(userId: string, note: string): Promise<VerificationCase> {
    return this.answerVisit(userId, 'visit_change_requested', note);
  }

  private async answerVisit(
    userId: string,
    type: 'visit_confirmed' | 'visit_change_requested',
    note: string | null,
  ): Promise<VerificationCase> {
    const { cases, clock, events } = this.deps;
    const updated = await this.deps.db.transaction(async () => {
      const verification = await cases.latestFor(userId);
      if (verification?.status !== 'visit_planned' || verification.visit.status !== 'proposed') {
        throw wrongStatus('take a reply about the visit');
      }
      await cases.lock(verification.id);
      await cases.addEntry(verification.id, { authorId: userId, kind: type, body: note, at: clock.now() });
      return cases.update(verification.id, {
        visit: { status: type === 'visit_confirmed' ? 'confirmed' : 'change_requested', reply: note },
      });
    });
    await events.publish('verification.activity', {
      caseId: updated.id,
      subjectId: updated.subjectId,
      subjectType: updated.subjectType,
      officerId: updated.officerId,
      type,
      note,
    });
    return updated;
  }

  private async editableCase(userId: string, type: SubjectType): Promise<VerificationCase> {
    const existing = await this.deps.cases.latestFor(userId);
    if (existing && isEditable(existing)) return existing;
    if (existing?.status === 'approved') throw wrongStatus('take new documents while you are verified');
    if (existing && existing.status !== 'rejected')
      throw wrongStatus('take new documents while it is checked');
    return this.deps.cases.create(type, userId, 'draft');
  }
}
