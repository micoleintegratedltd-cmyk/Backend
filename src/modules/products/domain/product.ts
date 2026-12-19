import type { Kobo } from '../../../shared/kernel/index.js';
import type { ShopCategory } from '../../vendors/index.js';

export type ProductStatus = 'draft' | 'in_review' | 'active' | 'inactive' | 'rejected' | 'deleted';

export interface Specification {
  label: string;
  value: string;
}

export interface ProductImage {
  id: string;
  key: string;
  sortOrder: number;
}

export interface Product {
  id: string;
  vendorId: string;
  name: string;
  category: ShopCategory | null;
  description: string | null;
  specifications: Specification[];
  sku: string | null;
  priceKobo: Kobo | null;
  stock: number;
  lowStockAt: number;
  ratingSum: number;
  ratingCount: number;
  status: ProductStatus;
  reviewNote: string | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  // In order. The first one is the cover.
  images: ProductImage[];
}

export const MAX_IMAGES = 8;
export const MAX_PRODUCTS = 500;
export const MIN_DESCRIPTION_LENGTH = 20;

// Changes to these are checked by admin again; price and stock are not.
export const REVIEWED_FIELDS = ['name', 'category', 'description', 'specifications'] as const;

// What a product needs before it can go to admin.
export function missingForReview(product: Product): string[] {
  const missing: string[] = [];
  if (!product.category) missing.push('category');
  if ((product.description?.length ?? 0) < MIN_DESCRIPTION_LENGTH) missing.push('description');
  if (product.priceKobo === null) missing.push('priceKobo');
  if (!product.sku) missing.push('sku');
  if (product.images.length === 0) missing.push('images');
  return missing;
}

export type StockLevel = 'in_stock' | 'low' | 'out';

export const stockLevel = (product: Pick<Product, 'stock' | 'lowStockAt'>): StockLevel =>
  product.stock <= 0 ? 'out' : product.stock <= product.lowStockAt ? 'low' : 'in_stock';

// The alert to send when stock changes: once on reaching the alert level, once more on running out.
export function stockAlertFor(before: Product, after: Product): Exclude<StockLevel, 'in_stock'> | null {
  const level = stockLevel(after);
  return level === 'in_stock' || level === stockLevel(before) ? null : level;
}

// Customers see a product only when admin approved it and it is in stock. The store must be public too.
export const onSale = (product: Product) => product.status === 'active' && product.stock > 0;
