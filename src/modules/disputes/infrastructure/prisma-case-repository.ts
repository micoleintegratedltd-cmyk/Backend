import { toBytes } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId, olderThan, type PageCursor } from '../../../shared/kernel/index.js';
import type { DisputeCase as CaseRow, Prisma } from '../../../generated/prisma/client.js';
import type {
  AskedVia,
  Case,
  CaseActor,
  CaseEvent,
  CaseFile,
  CaseKind,
  CaseParty,
  CaseStatus,
  DecisionAction,
  EvidenceRequest,
} from '../domain/case.js';
import type { CaseChanges, CaseRepository, NewCase } from '../domain/repositories.js';

const kobo = (value: bigint | null) => (value === null ? null : fromBigInt(value));
const big = (value: number | null | undefined) =>
  value === undefined ? undefined : value === null ? null : BigInt(value);

const toCase = (row: CaseRow): Case => ({
  id: row.id,
  kind: row.kind,
  jobId: row.jobId,
  customerId: row.customerId,
  providerId: row.providerId,
  status: row.status,
  openedBy: row.openedBy,
  reason: row.reason,
  description: row.description,
  amountKobo: kobo(row.amountKobo),
  askedBy: row.askedBy,
  askedVia: row.askedVia as AskedVia | null,
  respondBy: row.respondBy,
  providerResponse: row.providerResponse,
  respondedAt: row.respondedAt,
  outcome: row.outcome,
  providerKobo: kobo(row.providerKobo),
  customerKobo: kobo(row.customerKobo),
  decisionNote: row.decisionNote,
  decidedBy: row.decidedBy,
  decidedAt: row.decidedAt,
  decisionAction: row.decisionAction as DecisionAction | null,
  ownerId: row.ownerId,
  staffMemberId: row.staffMemberId,
  signed: row.signature !== null,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export class PrismaCaseRepository implements CaseRepository {
  constructor(private readonly db: Database) {}

  async create(item: NewCase): Promise<Case> {
    const row = await this.db.client.disputeCase.create({
      data: { ...item, id: newId(), amountKobo: big(item.amountKobo), updatedAt: item.createdAt },
    });
    return toCase(row);
  }

  async find(caseId: string): Promise<Case | null> {
    const row = await this.db.client.disputeCase.findUnique({ where: { id: caseId } });
    return row ? toCase(row) : null;
  }

  async lock(caseId: string): Promise<Case | null> {
    await this.db.client.$queryRaw`SELECT id FROM disputes.cases WHERE id = ${caseId}::uuid FOR UPDATE`;
    return this.find(caseId);
  }

  async update(caseId: string, changes: CaseChanges, at: Date): Promise<Case> {
    const { providerKobo, customerKobo, record, signature, ...rest } = changes;
    const row = await this.db.client.disputeCase.update({
      where: { id: caseId },
      data: {
        ...rest,
        providerKobo: big(providerKobo),
        customerKobo: big(customerKobo),
        record: record as Prisma.InputJsonValue | undefined,
        ...(signature
          ? {
              signature: toBytes(signature.signature),
              signatureKeyId: signature.keyId,
              signatureAlgorithm: signature.algorithm,
            }
          : {}),
        updatedAt: at,
      },
    });
    return toCase(row);
  }

  async list(filter: {
    customerId?: string;
    providerId?: string;
    kinds?: CaseKind[];
    statuses?: CaseStatus[];
    ownerId?: string | null;
    before?: PageCursor;
    limit?: number;
  }): Promise<Case[]> {
    const rows = await this.db.client.disputeCase.findMany({
      where: {
        customerId: filter.customerId,
        providerId: filter.providerId,
        kind: filter.kinds ? { in: filter.kinds } : undefined,
        status: filter.statuses ? { in: filter.statuses } : undefined,
        ownerId: filter.ownerId,
        ...olderThan(filter.before),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit ?? 100,
    });
    return rows.map(toCase);
  }

  async openDisputeFor(jobId: string): Promise<Case | null> {
    const row = await this.db.client.disputeCase.findFirst({
      where: { jobId, kind: 'dispute', status: { notIn: ['resolved', 'withdrawn'] } },
    });
    return row ? toCase(row) : null;
  }

  async openCountFor(userId: string): Promise<number> {
    return this.db.client.disputeCase.count({
      where: {
        OR: [{ customerId: userId }, { providerId: userId }],
        status: { notIn: ['resolved', 'withdrawn'] },
      },
    });
  }

  async overdue(now: Date, limit: number): Promise<string[]> {
    const rows = await this.db.client.disputeCase.findMany({
      where: { status: { in: ['awaiting_provider', 'awaiting_customer'] }, respondBy: { lte: now } },
      orderBy: { respondBy: 'asc' },
      select: { id: true },
      take: limit,
    });
    return rows.map((row) => row.id);
  }

  async addEvent(event: Omit<CaseEvent, 'id'>): Promise<void> {
    await this.db.client.caseEvent.create({ data: { ...event, id: newId() } });
  }

  async events(caseId: string): Promise<CaseEvent[]> {
    const rows = await this.db.client.caseEvent.findMany({
      where: { caseId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({ ...row, actor: row.actor as CaseActor }));
  }

  async addFiles(files: Omit<CaseFile, 'id'>[]): Promise<void> {
    if (files.length === 0) return;
    await this.db.client.caseFile.createMany({ data: files.map((file) => ({ ...file, id: newId() })) });
  }

  files(caseId: string): Promise<CaseFile[]> {
    return this.db.client.caseFile.findMany({ where: { caseId }, orderBy: { createdAt: 'asc' } });
  }

  async addEvidenceRequest(request: Omit<EvidenceRequest, 'id' | 'answeredAt'>): Promise<EvidenceRequest> {
    return this.db.client.caseEvidenceRequest.create({ data: { ...request, id: newId() } });
  }

  evidenceRequests(caseId: string): Promise<EvidenceRequest[]> {
    return this.db.client.caseEvidenceRequest.findMany({
      where: { caseId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async answerEvidenceRequests(caseId: string, party: CaseParty, at: Date): Promise<void> {
    await this.db.client.caseEvidenceRequest.updateMany({
      where: { caseId, party, answeredAt: null },
      data: { answeredAt: at },
    });
  }
}
