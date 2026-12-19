import { isUniqueViolation, type Database } from '../../../shared/database/index.js';
import { fromBigInt, newId } from '../../../shared/kernel/index.js';
import type {
  Prisma,
  Product as ProductRow,
  ProductImage as ImageRow,
} from '../../../generated/prisma/client.js';
import { SHOP_CATEGORY_SLUGS, type ShopCategory } from '../../vendors/index.js';
import { skuTaken } from '../domain/errors.js';
import type { Product, ProductImage, ProductStatus, Specification, StockLevel } from '../domain/product.js';
import type { ProductChanges, ProductRepository, ProductSearch } from '../domain/repositories.js';

const WITH_IMAGES = { images: { orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }] } };

const isCategory = (value: string | null): value is ShopCategory =>
  value !== null && (SHOP_CATEGORY_SLUGS as readonly string[]).includes(value);

const isSpecification = (value: unknown): value is Specification =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Specification).label === 'string' &&
  typeof (value as Specification).value === 'string';

const toImage = (row: ImageRow): ProductImage => ({ id: row.id, key: row.key, sortOrder: row.sortOrder });

const toProduct = (row: ProductRow & { images: ImageRow[] }): Product => {
  const specs: unknown[] = Array.isArray(row.specifications) ? row.specifications : [];
  return {
    id: row.id,
    vendorId: row.vendorId,
    name: row.name,
    category: isCategory(row.category) ? row.category : null,
    description: row.description,
    specifications: specs.filter(isSpecification),
    sku: row.sku,
    priceKobo: row.priceKobo === null ? null : fromBigInt(row.priceKobo),
    stock: row.stock,
    lowStockAt: row.lowStockAt,
    ratingSum: row.ratingSum,
    ratingCount: row.ratingCount,
    status: row.status,
    reviewNote: row.reviewNote,
    submittedAt: row.submittedAt,
    reviewedAt: row.reviewedAt,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    images: row.images.map(toImage),
  };
};

const data = (changes: ProductChanges): Prisma.ProductUncheckedUpdateInput => {
  const { priceKobo, specifications, ...rest } = changes;
  return {
    ...rest,
    ...(priceKobo !== undefined ? { priceKobo: priceKobo === null ? null : BigInt(priceKobo) } : {}),
    ...(specifications !== undefined
      ? { specifications: specifications.map(({ label, value }) => ({ label, value })) }
      : {}),
  };
};

// A duplicate SKU for the same vendor comes back from the database as a clear error.
async function withSku<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, 'products_sku_per_vendor') || isUniqueViolation(error, 'sku'))
      throw skuTaken();
    throw error;
  }
}

export class PrismaProductRepository implements ProductRepository {
  constructor(private readonly db: Database) {}

  async create(
    product: Pick<Product, 'vendorId' | 'name'> & ProductChanges & { createdAt: Date },
  ): Promise<Product> {
    const { priceKobo, specifications, ...fields } = product;
    const row = await withSku(() =>
      this.db.client.product.create({
        data: {
          ...fields,
          id: newId(),
          priceKobo: priceKobo == null ? null : BigInt(priceKobo),
          specifications: (specifications ?? []).map(({ label, value }) => ({ label, value })),
        },
        include: WITH_IMAGES,
      }),
    );
    return toProduct(row);
  }

  async find(id: string): Promise<Product | null> {
    const row = await this.db.client.product.findUnique({ where: { id }, include: WITH_IMAGES });
    return row ? toProduct(row) : null;
  }

  async lock(id: string): Promise<Product | null> {
    await this.db.client.$queryRaw`SELECT id FROM products.products WHERE id = ${id}::uuid FOR UPDATE`;
    return this.find(id);
  }

  async list(
    vendorId: string,
    filter: { statuses?: ProductStatus[]; stock?: Exclude<StockLevel, 'in_stock'> },
  ): Promise<Product[]> {
    const rows = await this.db.client.product.findMany({
      where: {
        vendorId,
        status: filter.statuses ? { in: filter.statuses } : { not: 'deleted' },
        ...(filter.stock === 'out' ? { stock: { lte: 0 } } : {}),
      },
      include: WITH_IMAGES,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const products = rows.map(toProduct);
    // Low stock compares each product with its own alert level, so it is filtered here.
    return filter.stock === 'low' ? products.filter((p) => p.stock > 0 && p.stock <= p.lowStockAt) : products;
  }

  async listByStatus(statuses: ProductStatus[], limit: number): Promise<Product[]> {
    const rows = await this.db.client.product.findMany({
      where: { status: { in: statuses } },
      include: WITH_IMAGES,
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toProduct);
  }

  async onSale(vendorId: string): Promise<Product[]> {
    const rows = await this.db.client.product.findMany({
      where: { vendorId, status: 'active', stock: { gt: 0 } },
      include: WITH_IMAGES,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map(toProduct);
  }

  async countByStatus(vendorId: string): Promise<Map<ProductStatus, number>> {
    const rows = await this.db.client.product.groupBy({
      by: ['status'],
      _count: { _all: true },
      where: { vendorId },
    });
    return new Map(rows.map((row) => [row.status, row._count._all]));
  }

  async update(id: string, changes: ProductChanges): Promise<Product> {
    const row = await withSku(() =>
      this.db.client.product.update({ where: { id }, data: data(changes), include: WITH_IMAGES }),
    );
    return toProduct(row);
  }

  async addRating(id: string, rating: number): Promise<void> {
    await this.db.client.product.update({
      where: { id },
      data: { ratingSum: { increment: rating }, ratingCount: { increment: 1 } },
    });
  }

  async findMany(ids: string[]): Promise<Product[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.client.product.findMany({ where: { id: { in: ids } }, include: WITH_IMAGES });
    return rows.map(toProduct);
  }

  async take(id: string, quantity: number): Promise<Product | null> {
    const taken = await this.db.client.$executeRaw`
      UPDATE products.products SET stock = stock - ${quantity}, updated_at = now()
      WHERE id = ${id}::uuid AND status = 'active' AND stock >= ${quantity}`;
    return taken === 1 ? this.find(id) : null;
  }

  async giveBack(id: string, quantity: number): Promise<Product | null> {
    await this.db.client.$executeRaw`
      UPDATE products.products SET stock = stock + ${quantity}, updated_at = now() WHERE id = ${id}::uuid`;
    return this.find(id);
  }

  // Products on sale, matching words in the name or description, newest first.
  async search(filter: ProductSearch): Promise<Product[]> {
    const words = filter.q?.trim();
    const rows = await this.db.client.product.findMany({
      where: {
        status: 'active',
        stock: { gt: 0 },
        category: filter.category,
        vendorId: filter.vendorIds ? { in: filter.vendorIds } : undefined,
        priceKobo: {
          ...(filter.minKobo !== undefined ? { gte: BigInt(filter.minKobo) } : {}),
          ...(filter.maxKobo !== undefined ? { lte: BigInt(filter.maxKobo) } : {}),
        },
        ...(words
          ? {
              OR: [
                { name: { contains: words, mode: 'insensitive' as const } },
                { description: { contains: words, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      include: WITH_IMAGES,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(toProduct);
  }

  async addImage(id: string, key: string): Promise<ProductImage> {
    const last = await this.db.client.productImage.findFirst({
      where: { productId: id },
      orderBy: { sortOrder: 'desc' },
    });
    const row = await this.db.client.productImage.create({
      data: { id: newId(), productId: id, key, sortOrder: (last?.sortOrder ?? -1) + 1 },
    });
    return toImage(row);
  }

  async removeImage(id: string, imageId: string): Promise<ProductImage | null> {
    const row = await this.db.client.productImage.findFirst({ where: { id: imageId, productId: id } });
    if (!row) return null;
    await this.db.client.productImage.delete({ where: { id: imageId } });
    return toImage(row);
  }
}
