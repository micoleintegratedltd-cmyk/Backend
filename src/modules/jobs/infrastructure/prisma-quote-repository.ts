import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId } from '../../../shared/kernel/index.js';
import type { Quote as QuoteRow } from '../../../generated/prisma/client.js';
import type { ChargeLine, MaterialLine, Quote, QuoteRejectReason } from '../domain/quote.js';
import type { NewQuote, QuoteRepository } from '../domain/repositories.js';
import { json } from './prisma-values.js';

const toQuote = (row: QuoteRow): Quote => ({
  ...row,
  charges: row.charges as unknown as ChargeLine[],
  materials: row.materials as unknown as MaterialLine[],
  totalKobo: fromBigInt(row.totalKobo),
  transportKobo: fromBigInt(row.transportKobo),
  validUntil: row.validUntil.toISOString().slice(0, 10),
  rejectReason: row.rejectReason as QuoteRejectReason | null,
});

export class PrismaQuoteRepository implements QuoteRepository {
  constructor(private readonly db: Database) {}

  async create(quote: NewQuote): Promise<Quote> {
    const client = this.db.client;
    const last = await client.quote.findFirst({
      where: { jobId: quote.jobId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    await client.quote.updateMany({
      where: { jobId: quote.jobId, status: 'sent' },
      data: { status: 'superseded' },
    });
    const row = await client.quote.create({
      data: {
        ...quote,
        id: newId(),
        version: (last?.version ?? 0) + 1,
        charges: json(quote.charges),
        materials: json(quote.materials),
        totalKobo: BigInt(quote.totalKobo),
        transportKobo: BigInt(quote.transportKobo),
        validUntil: new Date(`${quote.validUntil}T00:00:00Z`),
      },
    });
    return toQuote(row);
  }

  async find(quoteId: string): Promise<Quote | null> {
    const row = await this.db.client.quote.findUnique({ where: { id: quoteId } });
    return row ? toQuote(row) : null;
  }

  async lock(quoteId: string): Promise<Quote | null> {
    await this.db.client.$queryRaw`SELECT id FROM jobs.quotes WHERE id = ${quoteId}::uuid FOR UPDATE`;
    return this.find(quoteId);
  }

  async list(jobId: string): Promise<Quote[]> {
    const rows = await this.db.client.quote.findMany({ where: { jobId }, orderBy: { version: 'asc' } });
    return rows.map(toQuote);
  }

  async latest(jobIds: string[]): Promise<Map<string, Quote>> {
    if (jobIds.length === 0) return new Map();
    const rows = await this.db.client.quote.findMany({
      where: { jobId: { in: jobIds } },
      orderBy: [{ jobId: 'asc' }, { version: 'desc' }],
      distinct: ['jobId'],
    });
    return new Map(rows.map((row) => [row.jobId, toQuote(row)]));
  }

  async update(quoteId: string, changes: Parameters<QuoteRepository['update']>[1]): Promise<Quote> {
    return toQuote(await this.db.client.quote.update({ where: { id: quoteId }, data: changes }));
  }
}
