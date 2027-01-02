import {
  fieldContext,
  idNumberKey,
  type BlindIndex,
  type FieldCipher,
} from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { newId, updatedBefore } from '../../../shared/kernel/index.js';
import type {
  CaseDocument as DocumentRow,
  CaseEvidence as EvidenceRow,
  Prisma,
  VerificationCase as CaseRow,
} from '../../../generated/prisma/client.js';
import {
  CLOSED,
  type CaseDocument,
  type CaseEntry,
  type CaseEvidence,
  type ApplicantDetails,
  type CaseStatus,
  type Decision,
  type DocumentKind,
  type FieldCheck,
  type SubjectType,
  type VerificationCase,
} from '../domain/case.js';
import type { CaseChanges, CaseFilter, CaseRepository } from '../domain/repositories.js';

const CHECKS = 'verification.cases.checks';
const NOTES = 'verification.cases.notes';
const DETAILS = 'verification.cases.details';

const toDocument = (row: DocumentRow): CaseDocument => ({
  id: row.id,
  kind: row.kind,
  key: row.key,
  contentType: row.contentType,
  size: row.size,
  fileName: row.fileName,
  status: row.status,
  note: row.note,
  reviewedAt: row.reviewedAt,
  createdAt: row.createdAt,
});

const toEvidence = (row: EvidenceRow): CaseEvidence => ({
  id: row.id,
  key: row.key,
  contentType: row.contentType,
  size: row.size,
  label: row.label,
  createdAt: row.createdAt,
});

// Saves and loads verification cases. The applicant's details and the officer's checks and notes are
// encrypted and tied to their case.
export class PrismaCaseRepository implements CaseRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
    private readonly blindIndex: BlindIndex,
  ) {}

  async create(subjectType: SubjectType, subjectId: string, status: CaseStatus): Promise<VerificationCase> {
    const row = await this.db.client.verificationCase.create({
      data: { id: newId(), subjectType, subjectId, status },
    });
    return this.toCase(row);
  }

  async find(id: string): Promise<VerificationCase | null> {
    const row = await this.db.client.verificationCase.findUnique({ where: { id } });
    return row ? this.toCase(row) : null;
  }

  async latestFor(subjectId: string): Promise<VerificationCase | null> {
    const open = await this.db.client.verificationCase.findFirst({
      where: { subjectId, status: { notIn: CLOSED } },
    });
    const row =
      open ??
      (await this.db.client.verificationCase.findFirst({
        where: { subjectId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }));
    return row ? this.toCase(row) : null;
  }

  async lock(id: string): Promise<void> {
    // Prisma can't do SELECT ... FOR UPDATE, so we lock the row with a parameterised raw query.
    await this.db.client.$executeRaw`SELECT 1 FROM verification.cases WHERE id = ${id}::uuid FOR UPDATE`;
  }

  async update(id: string, changes: CaseChanges): Promise<VerificationCase> {
    const { visit, checks, notes, details, ...plain } = changes;
    const data: Prisma.VerificationCaseUpdateInput = { ...plain };
    if (visit) {
      if (visit.startsAt !== undefined) data.visitStartsAt = visit.startsAt;
      if (visit.endsAt !== undefined) data.visitEndsAt = visit.endsAt;
      if (visit.message !== undefined) data.visitMessage = visit.message;
      if (visit.status !== undefined) data.visitStatus = visit.status;
      if (visit.reply !== undefined) data.visitReply = visit.reply;
      if (visit.startedAt !== undefined) data.visitStartedAt = visit.startedAt;
    }
    if (checks !== undefined) {
      data.checksCipher = this.cipher.encrypt(JSON.stringify(checks), fieldContext(CHECKS, id));
    }
    if (details !== undefined) {
      data.detailsCipher = this.cipher.encryptNullable(
        details ? JSON.stringify(details) : null,
        fieldContext(DETAILS, id),
      );
      data.idNumberKey = details ? idNumberKey(this.blindIndex, details.idType, details.idNumber) : null;
    }
    if (notes !== undefined) data.notesCipher = this.cipher.encryptNullable(notes, fieldContext(NOTES, id));
    return this.toCase(await this.db.client.verificationCase.update({ where: { id }, data }));
  }

  async idNumberKeys(since: Date | null): Promise<string[]> {
    const client = this.db.client;
    // Details saved before fingerprints existed get theirs, without counting as a change to the case.
    const missing = await client.verificationCase.findMany({
      where: { idNumberKey: null, detailsCipher: { not: null } },
      take: 500,
    });
    for (const row of missing) {
      const details = this.toCase(row).details;
      if (!details) continue;
      await client.verificationCase.update({
        where: { id: row.id },
        data: {
          idNumberKey: idNumberKey(this.blindIndex, details.idType, details.idNumber),
          updatedAt: row.updatedAt,
        },
      });
    }
    const rows = await client.verificationCase.findMany({
      where: { idNumberKey: { not: null }, ...(since ? { updatedAt: { gte: since } } : {}) },
      select: { idNumberKey: true },
      distinct: ['idNumberKey'],
    });
    return rows.map((row) => Buffer.from(row.idNumberKey!).toString('hex'));
  }

  async idNumberHolders(keys: string[]): Promise<{ key: string; userId: string }[]> {
    if (keys.length === 0) return [];
    const rows = await this.db.client.verificationCase.findMany({
      where: { idNumberKey: { in: keys.map((key) => Buffer.from(key, 'hex')) } },
      select: { idNumberKey: true, subjectId: true },
      distinct: ['idNumberKey', 'subjectId'],
    });
    return rows.map((row) => ({ key: Buffer.from(row.idNumberKey!).toString('hex'), userId: row.subjectId }));
  }

  async list(filter: CaseFilter): Promise<VerificationCase[]> {
    const rows = await this.db.client.verificationCase.findMany({
      where: {
        ...(filter.statuses ? { status: { in: filter.statuses } } : {}),
        ...(filter.officerId ? { officerId: filter.officerId } : {}),
        ...updatedBefore(filter.before),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map((row) => this.toCase(row));
  }

  async countByStatus(officerId?: string): Promise<Map<CaseStatus, number>> {
    const groups = await this.db.client.verificationCase.groupBy({
      by: ['status'],
      where: officerId ? { officerId } : {},
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.status, group._count._all]));
  }

  async activeCountByOfficer(statuses: CaseStatus[]): Promise<Map<string, number>> {
    const groups = await this.db.client.verificationCase.groupBy({
      by: ['officerId'],
      where: { officerId: { not: null }, status: { in: statuses } },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.officerId!, group._count._all]));
  }

  async overdue(now: Date): Promise<VerificationCase[]> {
    const rows = await this.db.client.verificationCase.findMany({
      where: { status: { in: ['needs_documents', 'review_required', 'rework'] }, dueAt: { lt: now } },
      take: 100,
    });
    return rows.map((row) => this.toCase(row));
  }

  async listDocuments(caseId: string): Promise<CaseDocument[]> {
    const rows = await this.db.client.caseDocument.findMany({
      where: { caseId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toDocument);
  }

  async addDocument(
    caseId: string,
    document: Pick<CaseDocument, 'kind' | 'key' | 'contentType' | 'size' | 'fileName'>,
  ): Promise<CaseDocument> {
    return toDocument(
      await this.db.client.caseDocument.create({ data: { id: newId(), caseId, ...document } }),
    );
  }

  async removeDocument(caseId: string, documentId: string): Promise<CaseDocument | null> {
    const row = await this.db.client.caseDocument.findFirst({ where: { id: documentId, caseId } });
    if (!row) return null;
    await this.db.client.caseDocument.delete({ where: { id: row.id } });
    return toDocument(row);
  }

  async reviewDocument(
    caseId: string,
    documentId: string,
    review: { status: 'accepted' | 'replace'; note: string | null; at: Date },
  ): Promise<CaseDocument | null> {
    const row = await this.db.client.caseDocument.findFirst({ where: { id: documentId, caseId } });
    if (!row) return null;
    const updated = await this.db.client.caseDocument.update({
      where: { id: row.id },
      data: { status: review.status, note: review.note, reviewedAt: review.at },
    });
    return toDocument(updated);
  }

  async documentKinds(caseId: string): Promise<DocumentKind[]> {
    const rows = await this.db.client.caseDocument.findMany({
      where: { caseId, status: { not: 'replace' } },
      select: { kind: true },
      distinct: ['kind'],
    });
    return rows.map((row) => row.kind);
  }

  async addEntry(
    caseId: string,
    entry: { authorId: string | null; kind: string; body?: string | null; at: Date },
  ): Promise<void> {
    await this.db.client.caseEntry.create({
      data: {
        id: newId(),
        caseId,
        authorId: entry.authorId,
        kind: entry.kind,
        body: entry.body ?? null,
        createdAt: entry.at,
      },
    });
  }

  async listEntries(caseId: string): Promise<CaseEntry[]> {
    const rows = await this.db.client.caseEntry.findMany({
      where: { caseId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(({ id, authorId, kind, body, createdAt }) => ({ id, authorId, kind, body, createdAt }));
  }

  async listEvidence(caseId: string): Promise<CaseEvidence[]> {
    const rows = await this.db.client.caseEvidence.findMany({
      where: { caseId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toEvidence);
  }

  async addEvidence(
    caseId: string,
    evidence: Pick<CaseEvidence, 'key' | 'contentType' | 'size' | 'label'>,
  ): Promise<CaseEvidence> {
    return toEvidence(
      await this.db.client.caseEvidence.create({ data: { id: newId(), caseId, ...evidence } }),
    );
  }

  async removeEvidence(caseId: string, evidenceId: string): Promise<CaseEvidence | null> {
    const row = await this.db.client.caseEvidence.findFirst({ where: { id: evidenceId, caseId } });
    if (!row) return null;
    await this.db.client.caseEvidence.delete({ where: { id: row.id } });
    return toEvidence(row);
  }

  private toCase(row: CaseRow): VerificationCase {
    const checks = this.cipher.decryptNullable(row.checksCipher, fieldContext(CHECKS, row.id));
    const details = this.cipher.decryptNullable(row.detailsCipher, fieldContext(DETAILS, row.id));
    return {
      id: row.id,
      subjectType: row.subjectType,
      subjectId: row.subjectId,
      status: row.status,
      fieldCheck: row.fieldCheck,
      officerId: row.officerId,
      instructions: row.instructions,
      assignedAt: row.assignedAt,
      visit: {
        startsAt: row.visitStartsAt,
        endsAt: row.visitEndsAt,
        message: row.visitMessage,
        status: row.visitStatus,
        reply: row.visitReply,
        startedAt: row.visitStartedAt,
      },
      details: details ? (JSON.parse(details) as ApplicantDetails) : null,
      checks: checks ? (JSON.parse(checks) as FieldCheck[]) : [],
      notes: this.cipher.decryptNullable(row.notesCipher, fieldContext(NOTES, row.id)),
      finding: row.finding,
      findingTitle: row.findingTitle,
      evidenceSubmittedAt: row.evidenceSubmittedAt,
      decision: row.decision as Decision | null,
      decisionReason: row.decisionReason,
      dueAt: row.dueAt,
      submittedAt: row.submittedAt,
      decidedAt: row.decidedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
