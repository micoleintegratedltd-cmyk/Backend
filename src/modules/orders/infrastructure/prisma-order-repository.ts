import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId, type Kobo } from '../../../shared/kernel/index.js';
import type { Order as OrderRow, OrderItem as ItemRow } from '../../../generated/prisma/client.js';
import type { Order, OrderStatus } from '../domain/order.js';
import type { NewOrder, OrderChanges, OrderEvent, OrderRepository } from '../domain/repositories.js';

const ADDRESS = 'orders.orders.address';
const RIDER_PHONE = 'orders.orders.rider_phone';
const RECEIVER_PHONE = 'orders.orders.receiver_phone';
const WITH_ITEMS = { items: { orderBy: { id: 'asc' as const } } };

// The delivery address and the rider's and receiver's phones are encrypted, bound to the order.
export class PrismaOrderRepository implements OrderRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async create(order: NewOrder): Promise<Order> {
    const id = newId();
    const { items, address, receiverPhone, itemsKobo, deliveryKobo, totalKobo, vatKobo, ...rest } = order;
    const row = await this.db.client.order.create({
      data: {
        ...rest,
        id,
        status: 'awaiting_payment',
        itemsKobo: BigInt(itemsKobo),
        deliveryKobo: BigInt(deliveryKobo),
        totalKobo: BigInt(totalKobo),
        vatKobo: BigInt(vatKobo),
        addressCipher: this.cipher.encryptNullable(address, fieldContext(ADDRESS, id)),
        receiverPhoneCipher: this.cipher.encryptNullable(receiverPhone, fieldContext(RECEIVER_PHONE, id)),
        items: { create: items.map((item) => ({ ...item, id: newId(), unitKobo: BigInt(item.unitKobo) })) },
      },
      include: WITH_ITEMS,
    });
    return this.toOrder(row);
  }

  // The counter row is made on first use, and the update locks it, so two payments never share a number.
  async nextReceiptNumber(): Promise<number> {
    const row = await this.db.client.receiptCounter.upsert({
      where: { id: 1 },
      create: { id: 1, last: 1n },
      update: { last: { increment: 1n } },
    });
    return Number(row.last);
  }

  async find(id: string): Promise<Order | null> {
    const row = await this.db.client.order.findUnique({ where: { id }, include: WITH_ITEMS });
    return row ? this.toOrder(row) : null;
  }

  async lock(id: string): Promise<Order | null> {
    await this.db.client.$queryRaw`SELECT id FROM orders.orders WHERE id = ${id}::uuid FOR UPDATE`;
    return this.find(id);
  }

  async update(id: string, changes: OrderChanges): Promise<Order> {
    const { address, riderPhone, ...rest } = changes;
    const row = await this.db.client.order.update({
      where: { id },
      data: {
        ...rest,
        ...(address !== undefined
          ? { addressCipher: this.cipher.encryptNullable(address, fieldContext(ADDRESS, id)) }
          : {}),
        ...(riderPhone !== undefined
          ? { riderPhoneCipher: this.cipher.encryptNullable(riderPhone, fieldContext(RIDER_PHONE, id)) }
          : {}),
      },
      include: WITH_ITEMS,
    });
    return this.toOrder(row);
  }

  async listForCustomer(
    customerId: string,
    statuses: OrderStatus[] | undefined,
    limit: number,
  ): Promise<Order[]> {
    const rows = await this.db.client.order.findMany({
      where: { customerId, status: statuses ? { in: statuses } : { not: 'unpaid' } },
      include: WITH_ITEMS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => this.toOrder(row));
  }

  countForCustomer(customerId: string, status: OrderStatus): Promise<number> {
    return this.db.client.order.count({ where: { customerId, status } });
  }

  async listForVendor(
    vendorId: string,
    statuses: OrderStatus[] | undefined,
    limit: number,
  ): Promise<Order[]> {
    const rows = await this.db.client.order.findMany({
      // Vendors never see orders that weren't paid.
      where: { vendorId, status: statuses ? { in: statuses } : { notIn: ['awaiting_payment', 'unpaid'] } },
      include: WITH_ITEMS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => this.toOrder(row));
  }

  async due(status: OrderStatus, column: 'holdUntil' | 'acceptBy' | 'confirmBy', now: Date, limit: number) {
    const rows = await this.db.client.order.findMany({
      where: { status, [column]: { lt: now } },
      select: { id: true },
      orderBy: { [column]: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.id);
  }

  async sales(
    vendorId: string,
    statuses: OrderStatus[],
    since: Date,
  ): Promise<{ totalKobo: Kobo; orders: number }> {
    const result = await this.db.client.order.aggregate({
      where: { vendorId, status: { in: statuses }, paidAt: { gte: since } },
      _sum: { totalKobo: true },
      _count: { _all: true },
    });
    return { totalKobo: fromBigInt(result._sum.totalKobo ?? 0n), orders: result._count._all };
  }

  async addEvent(orderId: string, event: OrderEvent): Promise<void> {
    await this.db.client.orderEvent.create({
      data: { ...event, id: newId(), orderId, data: JSON.parse(JSON.stringify(event.data)) as object },
    });
  }

  async events(orderId: string): Promise<OrderEvent[]> {
    const rows = await this.db.client.orderEvent.findMany({
      where: { orderId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      type: row.type,
      actor: row.actor as OrderEvent['actor'],
      actorId: row.actorId,
      data: (row.data ?? {}) as Record<string, unknown>,
      createdAt: row.createdAt,
    }));
  }

  private toOrder(row: OrderRow & { items: ItemRow[] }): Order {
    const {
      addressCipher,
      riderPhoneCipher,
      receiverPhoneCipher,
      items,
      itemsKobo,
      deliveryKobo,
      totalKobo,
      vatKobo,
      ...rest
    } = row;
    return {
      ...rest,
      itemsKobo: fromBigInt(itemsKobo),
      deliveryKobo: fromBigInt(deliveryKobo),
      totalKobo: fromBigInt(totalKobo),
      vatKobo: fromBigInt(vatKobo),
      receiverPhone: this.cipher.decryptNullable(receiverPhoneCipher, fieldContext(RECEIVER_PHONE, row.id)),
      address: this.cipher.decryptNullable(addressCipher, fieldContext(ADDRESS, row.id)),
      riderPhone: this.cipher.decryptNullable(riderPhoneCipher, fieldContext(RIDER_PHONE, row.id)),
      items: items.map((item) => ({
        id: item.id,
        productId: item.productId,
        name: item.name,
        sku: item.sku,
        imageKey: item.imageKey,
        unitKobo: fromBigInt(item.unitKobo),
        quantity: item.quantity,
      })),
    };
  }
}
