import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId } from '../../../shared/kernel/index.js';
import type { Invoice as InvoiceRow } from '../../../generated/prisma/client.js';
import type { PaidPlan } from '../domain/plan.js';
import type { InvoiceRepository, NewInvoice } from '../domain/repositories.js';
import type { Invoice, InvoiceStatus } from '../domain/subscription.js';

const paidPlan = (row: InvoiceRow): PaidPlan => {
  if (row.plan === 'premium' || row.plan === 'plus') return row.plan;
  throw new Error(`Invoice ${row.id} is for the free plan.`);
};

const toInvoice = (row: InvoiceRow): Invoice => ({
  ...row,
  plan: paidPlan(row),
  priceKobo: fromBigInt(row.priceKobo),
  creditKobo: fromBigInt(row.creditKobo),
  amountKobo: fromBigInt(row.amountKobo),
});

export class PrismaInvoiceRepository implements InvoiceRepository {
  constructor(private readonly db: Database) {}

  async create(invoice: NewInvoice): Promise<Invoice> {
    const row = await this.db.client.invoice.create({
      data: {
        ...invoice,
        id: newId(),
        priceKobo: BigInt(invoice.priceKobo),
        creditKobo: BigInt(invoice.creditKobo),
        amountKobo: BigInt(invoice.amountKobo),
      },
    });
    return toInvoice(row);
  }

  async find(invoiceId: string): Promise<Invoice | null> {
    const row = await this.db.client.invoice.findUnique({ where: { id: invoiceId } });
    return row ? toInvoice(row) : null;
  }

  async lock(invoiceId: string): Promise<Invoice | null> {
    await this.db.client
      .$queryRaw`SELECT id FROM subscriptions.invoices WHERE id = ${invoiceId}::uuid FOR UPDATE`;
    return this.find(invoiceId);
  }

  async update(
    invoiceId: string,
    changes: Partial<Pick<Invoice, 'status' | 'paymentId' | 'paidAt' | 'periodStart' | 'periodEnd'>>,
  ): Promise<Invoice> {
    const row = await this.db.client.invoice.update({ where: { id: invoiceId }, data: changes });
    return toInvoice(row);
  }

  async openFor(ownerId: string): Promise<Invoice | null> {
    const row = await this.db.client.invoice.findFirst({ where: { ownerId, status: 'open' } });
    return row ? toInvoice(row) : null;
  }

  async paidFor(ownerId: string, periodEnd: Date): Promise<Invoice | null> {
    const row = await this.db.client.invoice.findFirst({
      where: { ownerId, status: 'paid', periodEnd },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    });
    return row ? toInvoice(row) : null;
  }

  async listFor(ownerId: string, statuses: InvoiceStatus[], limit: number): Promise<Invoice[]> {
    const rows = await this.db.client.invoice.findMany({
      where: { ownerId, status: { in: statuses } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toInvoice);
  }
}
