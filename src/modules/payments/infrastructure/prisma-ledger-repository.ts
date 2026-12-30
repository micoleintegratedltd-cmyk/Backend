import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId, type Kobo } from '../../../shared/kernel/index.js';
import { insufficientFunds } from '../domain/errors.js';
import { outgoingByAccount, type AccountRef, type JournalDraft, type PostingLine } from '../domain/ledger.js';
import type { LedgerRepository, StatementLine } from '../domain/repositories.js';

const keyOf = (account: AccountRef) => `${account.kind}:${account.ownerId}`;

export class PrismaLedgerRepository implements LedgerRepository {
  constructor(private readonly db: Database) {}

  post(draft: JournalDraft, lines: PostingLine[], at: Date): Promise<boolean> {
    return this.db.transaction(async () => {
      const client = this.db.client;
      const ids = await this.ensureAccounts(lines.map((line) => line.account));
      const outgoing = outgoingByAccount(lines);

      // Locks the accounts money leaves, always in the same order so two postings can't deadlock.
      const lockIds = [...outgoing.keys()].map((key) => ids.get(key)!).sort();
      for (const id of lockIds) {
        await client.$queryRaw`SELECT id FROM payments.ledger_accounts WHERE id = ${id}::uuid FOR UPDATE`;
      }

      const journalId = newId();
      const { count } = await client.ledgerJournal.createMany({
        data: [
          {
            id: journalId,
            kind: draft.kind,
            reference: draft.reference,
            jobId: draft.jobId,
            memo: draft.memo,
            createdAt: at,
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) return false;

      for (const { account, amount } of outgoing.values()) {
        if ((await this.balance(account)) < amount) throw insufficientFunds();
      }
      await client.ledgerEntry.createMany({
        data: lines.map((line) => ({
          id: newId(),
          journalId,
          accountId: ids.get(keyOf(line.account))!,
          amountKobo: BigInt(line.amount),
          createdAt: at,
        })),
      });
      return true;
    });
  }

  async balance(account: AccountRef): Promise<Kobo> {
    const { _sum } = await this.db.client.ledgerEntry.aggregate({
      _sum: { amountKobo: true },
      where: { account: { kind: account.kind, ownerId: account.ownerId } },
    });
    return fromBigInt(_sum.amountKobo ?? 0n);
  }

  balances(list: AccountRef[]): Promise<Kobo[]> {
    return Promise.all(list.map((account) => this.balance(account)));
  }

  async statement(
    account: AccountRef,
    range: { from: Date | null; to: Date | null; limit: number },
  ): Promise<StatementLine[]> {
    const rows = await this.db.client.ledgerEntry.findMany({
      where: {
        account: { kind: account.kind, ownerId: account.ownerId },
        createdAt: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) },
      },
      include: { journal: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: range.limit,
    });
    return rows.map((row) => ({
      journalId: row.journalId,
      kind: row.journal.kind,
      jobId: row.journal.jobId,
      memo: row.journal.memo,
      amount: fromBigInt(row.amountKobo),
      createdAt: row.createdAt,
    }));
  }

  async totals(account: AccountRef, range: { from: Date; to: Date }) {
    const where = {
      account: { kind: account.kind, ownerId: account.ownerId },
      createdAt: { gte: range.from, lte: range.to },
    };
    const [added, removed] = await Promise.all([
      this.db.client.ledgerEntry.aggregate({
        _sum: { amountKobo: true },
        where: { ...where, amountKobo: { gt: 0 } },
      }),
      this.db.client.ledgerEntry.aggregate({
        _sum: { amountKobo: true },
        where: { ...where, amountKobo: { lt: 0 } },
      }),
    ]);
    return {
      added: fromBigInt(added._sum.amountKobo ?? 0n),
      removed: Math.abs(fromBigInt(removed._sum.amountKobo ?? 0n)),
    };
  }

  // Raw SQL because Prisma can't group by a month worked out from a timestamp.
  async releasedByJob(providerId: string, range: { from: Date; to: Date }) {
    // Releases are the journals that pay this provider; the fee is the part of the same journal that went
    // to AskMico's revenue.
    const rows = await this.db.client.$queryRaw<{ job_id: string; earned: bigint; fee: bigint }[]>`
      SELECT j.job_id,
             COALESCE(SUM(e.amount_kobo) FILTER (WHERE a.kind = 'provider_payable' AND a.owner_id = ${providerId}::uuid), 0)::bigint AS earned,
             COALESCE(SUM(e.amount_kobo) FILTER (WHERE a.kind = 'platform_revenue'), 0)::bigint AS fee
      FROM payments.ledger_journals j
      JOIN payments.ledger_entries e ON e.journal_id = j.id AND e.amount_kobo > 0
      JOIN payments.ledger_accounts a ON a.id = e.account_id
      WHERE j.job_id IS NOT NULL
        AND j.created_at >= ${range.from} AND j.created_at <= ${range.to}
        AND EXISTS (
          SELECT 1 FROM payments.ledger_entries pe
          JOIN payments.ledger_accounts pa ON pa.id = pe.account_id
          WHERE pe.journal_id = j.id AND pe.amount_kobo > 0
            AND pa.kind = 'provider_payable' AND pa.owner_id = ${providerId}::uuid
        )
      GROUP BY j.job_id`;
    return rows.map((row) => ({
      jobId: row.job_id,
      earnedKobo: fromBigInt(row.earned),
      feeKobo: fromBigInt(row.fee),
    }));
  }

  async escrowTotal(jobIds: string[]): Promise<Kobo> {
    if (jobIds.length === 0) return 0;
    const { _sum } = await this.db.client.ledgerEntry.aggregate({
      _sum: { amountKobo: true },
      where: { account: { kind: 'escrow', ownerId: { in: jobIds } } },
    });
    return fromBigInt(_sum.amountKobo ?? 0n);
  }

  async monthly(account: AccountRef, range: { from: Date; to: Date }) {
    const rows = await this.db.client.$queryRaw<{ month: string; added: bigint }[]>`
      SELECT to_char(date_trunc('month', e.created_at AT TIME ZONE 'Africa/Lagos'), 'YYYY-MM') AS month,
             COALESCE(SUM(e.amount_kobo) FILTER (WHERE e.amount_kobo > 0), 0)::bigint AS added
      FROM payments.ledger_entries e
      JOIN payments.ledger_accounts a ON a.id = e.account_id
      WHERE a.kind = ${account.kind}::payments."LedgerAccountKind" AND a.owner_id = ${account.ownerId}::uuid
        AND e.created_at >= ${range.from} AND e.created_at <= ${range.to}
      GROUP BY 1 ORDER BY 1`;
    return rows.map((row) => ({ month: row.month, added: fromBigInt(row.added) }));
  }

  private async ensureAccounts(list: AccountRef[]): Promise<Map<string, string>> {
    const unique = new Map(list.map((account) => [keyOf(account), account]));
    const client = this.db.client;
    await client.ledgerAccount.createMany({
      data: [...unique.values()].map((account) => ({
        id: newId(),
        kind: account.kind,
        ownerId: account.ownerId,
      })),
      skipDuplicates: true,
    });
    const rows = await client.ledgerAccount.findMany({
      where: {
        OR: [...unique.values()].map((account) => ({ kind: account.kind, ownerId: account.ownerId })),
      },
    });
    return new Map(rows.map((row) => [`${row.kind}:${row.ownerId}`, row.id]));
  }
}
