import type { Prisma } from '../../generated/prisma/client.js';
import { toBytes, type AuditSigner } from '../crypto/index.js';
import type { Database } from '../database/index.js';
import { newId, olderThan, type Clock, type PageCursor } from '../kernel/index.js';

export interface AdminDecisionInput {
  adminId: string;
  // What was decided, like "payments.transfer_confirmed".
  action: string;
  subjectType: string;
  subjectId: string;
  details: Record<string, unknown>;
}

export interface AdminDecision extends AdminDecisionInput {
  id: string;
  createdAt: Date;
  // Whether the stored record still matches its signature.
  intact: boolean;
}

// Keeps a signed record of admin decisions. Call it inside the decision's transaction, so the record and the
// decision are saved together or not at all.
export class DecisionLog {
  constructor(
    private readonly db: Database,
    private readonly signer: AuditSigner,
    private readonly clock: Clock,
  ) {}

  async record(input: AdminDecisionInput): Promise<void> {
    const id = newId();
    const createdAt = this.clock.now();
    const record = { id, ...input, decidedAt: createdAt.toISOString() };
    const signed = this.signer.sign(record);
    await this.db.client.adminDecision.create({
      data: {
        id,
        adminId: input.adminId,
        action: input.action,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        record: record as Prisma.InputJsonValue,
        signature: toBytes(signed.signature),
        signatureKeyId: signed.keyId,
        signatureAlgorithm: signed.algorithm,
        createdAt,
      },
    });
  }

  async list(filter: {
    subjectId?: string;
    adminId?: string;
    before?: PageCursor;
    limit: number;
  }): Promise<AdminDecision[]> {
    const rows = await this.db.client.adminDecision.findMany({
      where: { subjectId: filter.subjectId, adminId: filter.adminId, ...olderThan(filter.before) },
      // Ids are time-ordered, so they break ties between decisions made in the same instant.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map((row) => {
      const record = row.record as Record<string, unknown>;
      return {
        id: row.id,
        adminId: row.adminId,
        action: row.action,
        subjectType: row.subjectType,
        subjectId: row.subjectId,
        details: (record['details'] ?? {}) as Record<string, unknown>,
        createdAt: row.createdAt,
        intact: this.signer.verify(record, row.signature, row.signatureKeyId),
      };
    });
  }
}
