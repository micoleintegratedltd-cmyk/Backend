import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import {
  imagesFull,
  productIncomplete,
  storeNotLive,
  tooManyProducts,
  wrongProductStatus,
} from '../domain/errors.js';
import {
  MAX_IMAGES,
  MAX_PRODUCTS,
  missingForReview,
  REVIEWED_FIELDS,
  stockAlertFor,
  type Product,
  type ProductImage,
  type Specification,
} from '../domain/product.js';
import type { ProductChanges, ProductRepository } from '../domain/repositories.js';

export const PRODUCT_IMAGE_UPLOAD: UploadKind = {
  prefix: 'products/images',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'image/webp'],
};

export interface ProductInput {
  name?: string;
  category?: string | null;
  description?: string | null;
  specifications?: Specification[];
  sku?: string | null;
  priceKobo?: Kobo | null;
  stock?: number;
  lowStockAt?: number;
}

export interface ProductServiceDeps {
  db: Database;
  products: ProductRepository;
  vendors: VendorsApi;
  catalog: Pick<CatalogApi, 'checkShopCategories' | 'shopCategoryNames'>;
  uploads: Uploads;
  events: EventBus;
  clock: Clock;
}

// A changed field that admin checks. Specifications compare by content.
const changesReviewed = (current: Product, input: ProductInput) =>
  REVIEWED_FIELDS.some(
    (field) => input[field] !== undefined && JSON.stringify(input[field]) !== JSON.stringify(current[field]),
  );

// The vendor's products: drafts, sending them for review, editing, stock and price, photos, and removing them.
export class ProductService {
  constructor(private readonly deps: ProductServiceDeps) {}

  // One of the vendor's products. Someone else's, or a deleted one, is reported as not found.
  async get(vendorId: string, id: string): Promise<Product> {
    const product = await this.deps.products.find(id);
    if (product?.vendorId !== vendorId || product.status === 'deleted') throw new NotFoundError('Product');
    return product;
  }

  async create(vendorId: string, input: ProductInput & { name: string }): Promise<Product> {
    const { db, products, clock } = this.deps;
    await this.checkCategory(input);
    return db.transaction(async () => {
      const counts = await products.countByStatus(vendorId);
      const total = [...counts].filter(([status]) => status !== 'deleted').reduce((sum, [, n]) => sum + n, 0);
      if (total >= MAX_PRODUCTS) throw tooManyProducts();
      return products.create({ ...input, vendorId, status: 'draft', createdAt: clock.now() });
    });
  }

  // Edits save straight away. On a product customers can see, a change admin checks takes it off the shop
  // until admin approves it again; price, SKU and stock changes don't.
  async update(vendorId: string, id: string, input: ProductInput): Promise<Product> {
    const { db, products, clock } = this.deps;
    await this.get(vendorId, id);
    await this.checkCategory(input);
    const { before, after } = await db.transaction(async () => {
      const current = (await products.lock(id))!;
      const changes: ProductChanges = { ...input };
      if (['active', 'inactive'].includes(current.status) && changesReviewed(current, input)) {
        Object.assign(changes, { status: 'in_review', submittedAt: clock.now(), reviewNote: null });
      }
      const updated = await products.update(id, changes);
      if (updated.status === 'in_review' && current.status !== 'in_review') this.checkReady(updated);
      return { before: current, after: updated };
    });
    await this.alertOnStock(before, after);
    return after;
  }

  // Sends a draft, or a rejected product after fixing it, to admin.
  async submit(vendorId: string, id: string): Promise<Product> {
    const { db, products, vendors, clock } = this.deps;
    await this.get(vendorId, id);
    if (!(await vendors.verificationSubject(vendorId))?.live) throw storeNotLive();
    return db.transaction(async () => {
      const current = (await products.lock(id))!;
      if (!['draft', 'rejected'].includes(current.status)) throw wrongProductStatus('be sent for review');
      this.checkReady(current);
      return products.update(id, { status: 'in_review', submittedAt: clock.now() });
    });
  }

  // Hides a live product from customers, or puts it back. Neither needs admin.
  async setActive(vendorId: string, id: string, active: boolean): Promise<Product> {
    const { db, products } = this.deps;
    await this.get(vendorId, id);
    return db.transaction(async () => {
      const current = (await products.lock(id))!;
      const from = active ? 'inactive' : 'active';
      if (current.status !== from)
        throw wrongProductStatus(active ? 'be put back on sale' : 'be taken off sale');
      return products.update(id, { status: active ? 'active' : 'inactive' });
    });
  }

  // Removes it from the store. The row and its photos stay so past orders keep their copy.
  async remove(vendorId: string, id: string): Promise<void> {
    await this.get(vendorId, id);
    await this.deps.products.update(id, { status: 'deleted', deletedAt: this.deps.clock.now() });
  }

  beginImageUpload(vendorId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(PRODUCT_IMAGE_UPLOAD, vendorId, file);
  }

  // New photos on a product customers can see go back to admin, like any other big change.
  async addImage(vendorId: string, id: string, key: string): Promise<ProductImage> {
    const { db, products, uploads } = this.deps;
    await this.get(vendorId, id);
    const upload = await uploads.confirm(PRODUCT_IMAGE_UPLOAD, vendorId, key);
    return db.transaction(async () => {
      const current = (await products.lock(id))!;
      if (current.images.length >= MAX_IMAGES) throw imagesFull();
      const image = await products.addImage(id, upload.key);
      await this.photosChanged(current);
      return image;
    });
  }

  async removeImage(vendorId: string, id: string, imageId: string): Promise<void> {
    const { db, products } = this.deps;
    await this.get(vendorId, id);
    await db.transaction(async () => {
      const current = (await products.lock(id))!;
      if (!current.images.some((image) => image.id === imageId)) throw new NotFoundError('Photo');
      if (current.status !== 'draft' && current.images.length <= 1) throw productIncomplete(['images']);
      await products.removeImage(id, imageId);
      await this.photosChanged(current);
    });
  }

  fileUrl(key: string): Promise<string | null> {
    return this.deps.uploads.downloadUrl(key);
  }

  private async photosChanged(current: Product): Promise<void> {
    if (!['active', 'inactive'].includes(current.status)) return;
    await this.deps.products.update(current.id, {
      status: 'in_review',
      submittedAt: this.deps.clock.now(),
      reviewNote: null,
    });
  }

  private checkReady(product: Product): void {
    const missing = missingForReview(product);
    if (missing.length > 0) throw productIncomplete(missing);
  }

  // Tells the vendor once when stock drops to the alert level and again when it runs out.
  private async alertOnStock(before: Product, after: Product): Promise<void> {
    const now = stockAlertFor(before, after);
    if (!now) return;
    await this.deps.events.publish('products.stock_alert', {
      vendorId: after.vendorId,
      productId: after.id,
      name: after.name,
      stock: after.stock,
      level: now,
    });
  }

  // The product's shop category with its current name.
  async category(product: Product): Promise<{ slug: string; name: string } | null> {
    if (!product.category) return null;
    const names = await this.deps.catalog.shopCategoryNames();
    return { slug: product.category, name: names.get(product.category) ?? product.category };
  }

  private async checkCategory(input: ProductInput): Promise<void> {
    if (input.category) await this.deps.catalog.checkShopCategories([input.category], 'category');
  }
}
