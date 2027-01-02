import type { Product, ProductImage, ProductStatus, StockLevel } from './product.js';

export type ProductChanges = Partial<
  Omit<Product, 'id' | 'vendorId' | 'createdAt' | 'updatedAt' | 'images' | 'ratingSum' | 'ratingCount'>
> & { deletedAt?: Date | null };

export interface ProductSearch {
  q?: string;
  category?: string;
  minKobo?: number;
  maxKobo?: number;
  vendorIds?: string[];
  limit: number;
}

export interface ProductRepository {
  create(
    product: Pick<Product, 'vendorId' | 'name'> & ProductChanges & { createdAt: Date },
  ): Promise<Product>;
  find(id: string): Promise<Product | null>;
  // Locks the row until the transaction ends.
  lock(id: string): Promise<Product | null>;
  list(
    vendorId: string,
    filter: { statuses?: ProductStatus[]; stock?: Exclude<StockLevel, 'in_stock'> },
  ): Promise<Product[]>;
  // Admin's review queue, oldest first.
  listByStatus(statuses: ProductStatus[], limit: number): Promise<Product[]>;
  // Products customers can buy from one store.
  onSale(vendorId: string): Promise<Product[]>;
  countByStatus(vendorId: string): Promise<Map<ProductStatus, number>>;
  update(id: string, changes: ProductChanges): Promise<Product>;
  addImage(id: string, key: string): Promise<ProductImage>;
  findMany(ids: string[]): Promise<Product[]>;
  addRating(id: string, rating: number): Promise<void>;
  removeRating(id: string, rating: number): Promise<void>;
  // Takes stock for an order, but only if enough is on sale. Returns the product after, or null if not.
  take(id: string, quantity: number): Promise<Product | null>;
  // Puts stock back from an order that didn't go ahead.
  giveBack(id: string, quantity: number): Promise<Product | null>;
  search(filter: ProductSearch): Promise<Product[]>;
  removeImage(id: string, imageId: string): Promise<ProductImage | null>;
}
