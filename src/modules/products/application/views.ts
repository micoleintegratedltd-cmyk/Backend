import { SHOP_CATEGORY_NAMES } from '../../vendors/index.js';
import { missingForReview, stockLevel, type Product, type ProductStatus } from '../domain/product.js';
import type { ProductService } from './product-service.js';

const images = (service: ProductService, product: Product) =>
  Promise.all(product.images.map(async (image) => ({ id: image.id, url: await service.fileUrl(image.key) })));

// The average star rating to one decimal place, or null before the first review.
const ratingOf = (product: Product) => ({
  average: product.ratingCount > 0 ? Math.round((product.ratingSum / product.ratingCount) * 10) / 10 : null,
  count: product.ratingCount,
});

const category = (product: Product) =>
  product.category ? { slug: product.category, name: SHOP_CATEGORY_NAMES[product.category] } : null;

// The vendor's view: everything, including review notes and what's missing.
export const toProductView = async (service: ProductService, product: Product) => ({
  id: product.id,
  name: product.name,
  category: category(product),
  description: product.description,
  specifications: product.specifications,
  sku: product.sku,
  priceKobo: product.priceKobo,
  stock: product.stock,
  lowStockAt: product.lowStockAt,
  stockLevel: stockLevel(product),
  status: product.status,
  reviewNote: product.reviewNote,
  submittedAt: product.submittedAt,
  reviewedAt: product.reviewedAt,
  publishedAt: product.publishedAt,
  missingForReview: missingForReview(product),
  images: await images(service, product),
  updatedAt: product.updatedAt,
});

// What customers see.
export const toPublicProduct = async (service: ProductService, product: Product) => ({
  id: product.id,
  vendorId: product.vendorId,
  name: product.name,
  category: category(product),
  description: product.description,
  specifications: product.specifications,
  sku: product.sku,
  priceKobo: product.priceKobo,
  inStock: product.stock,
  rating: ratingOf(product),
  images: await images(service, product),
});

// The vendor dashboard: products by status and the ones running low.
export const toProductSummary = (counts: Map<ProductStatus, number>, alerts: Product[]) => ({
  counts: {
    active: counts.get('active') ?? 0,
    inactive: counts.get('inactive') ?? 0,
    inReview: counts.get('in_review') ?? 0,
    rejected: counts.get('rejected') ?? 0,
    drafts: counts.get('draft') ?? 0,
  },
  stockAlerts: alerts.map((product) => ({
    id: product.id,
    name: product.name,
    stock: product.stock,
    level: stockLevel(product),
  })),
});
