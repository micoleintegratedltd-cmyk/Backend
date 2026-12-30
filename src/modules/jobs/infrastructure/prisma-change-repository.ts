import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newerThan, newId, type PageCursor } from '../../../shared/kernel/index.js';
import type { ChangeRequest as ChangeRow } from '../../../generated/prisma/client.js';
import type { ChargeLine, MaterialLine } from '../domain/quote.js';
import type { ChangeChanges, ChangeRepository, NewChange } from '../domain/repositories.js';
import {
  OPEN_CHANGE_STATUSES,
  type ChangeDeclineReason,
  type ChangeRequest,
  type HeldOutcome,
} from '../domain/work.js';
import { big, json, kobo } from './prisma-values.js';

const toChange = (row: ChangeRow): ChangeRequest => ({
  ...row,
  previousTotalKobo: fromBigInt(row.previousTotalKobo),
  newTotalKobo: kobo(row.newTotalKobo),
  heldKobo: kobo(row.heldKobo),
  heldProviderKobo: kobo(row.heldProviderKobo),
  charges: row.charges as unknown as ChargeLine[] | null,
  materials: row.materials as unknown as MaterialLine[] | null,
  declineReason: row.declineReason as ChangeDeclineReason | null,
  heldOutcome: row.heldOutcome as HeldOutcome | null,
});

const changeData = (changes: ChangeChanges) => {
  const { previousTotalKobo, newTotalKobo, heldKobo, heldProviderKobo, charges, materials, ...rest } =
    changes;
  return {
    ...rest,
    previousTotalKobo: big(previousTotalKobo) ?? undefined,
    newTotalKobo: big(newTotalKobo),
    heldKobo: big(heldKobo),
    heldProviderKobo: big(heldProviderKobo),
    charges: charges === undefined ? undefined : charges === null ? undefined : json(charges),
    materials: materials === undefined ? undefined : materials === null ? undefined : json(materials),
  };
};

export class PrismaChangeRepository implements ChangeRepository {
  constructor(private readonly db: Database) {}

  async create(change: NewChange): Promise<ChangeRequest> {
    const row = await this.db.client.changeRequest.create({
      data: {
        ...changeData(change),
        id: newId(),
        jobId: change.jobId,
        initiatedBy: change.initiatedBy,
        description: change.description,
        status: change.status,
        previousTotalKobo: BigInt(change.previousTotalKobo),
        createdAt: change.createdAt,
      },
    });
    return toChange(row);
  }

  async lock(changeId: string): Promise<ChangeRequest | null> {
    await this.db.client
      .$queryRaw`SELECT id FROM jobs.change_requests WHERE id = ${changeId}::uuid FOR UPDATE`;
    const row = await this.db.client.changeRequest.findUnique({ where: { id: changeId } });
    return row ? toChange(row) : null;
  }

  async list(jobId: string): Promise<ChangeRequest[]> {
    const rows = await this.db.client.changeRequest.findMany({
      where: { jobId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toChange);
  }

  async open(jobId: string): Promise<ChangeRequest | null> {
    const row = await this.db.client.changeRequest.findFirst({
      where: {
        jobId,
        status: { in: OPEN_CHANGE_STATUSES },
      },
    });
    return row ? toChange(row) : null;
  }

  async openFor(jobIds: string[]): Promise<Map<string, ChangeRequest>> {
    if (jobIds.length === 0) return new Map();
    const rows = await this.db.client.changeRequest.findMany({
      where: { jobId: { in: jobIds }, status: { in: OPEN_CHANGE_STATUSES } },
    });
    return new Map(rows.map((row) => [row.jobId, toChange(row)]));
  }

  async update(changeId: string, changes: ChangeChanges): Promise<ChangeRequest> {
    const row = await this.db.client.changeRequest.update({
      where: { id: changeId },
      data: changeData(changes),
    });
    return toChange(row);
  }

  async forAdmin(limit: number, after?: PageCursor): Promise<ChangeRequest[]> {
    const rows = await this.db.client.changeRequest.findMany({
      where: {
        AND: [
          { OR: [{ status: 'awaiting_review' }, { heldKobo: { gt: 0 }, settledAt: null }] },
          newerThan(after),
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toChange);
  }
}
