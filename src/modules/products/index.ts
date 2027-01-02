import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createProductsServices, type ProductsDependencies } from './application/services.js';
import { adminProductRoutes, shopRoutes, vendorProductRoutes } from './http/routes.js';
import type { StockLine } from './application/stock-service.js';
import { onSale } from './domain/product.js';
import './domain/events.js';

export { PRODUCT_IMAGE_UPLOAD } from './application/product-service.js';
export type { StockLine } from './application/stock-service.js';

// A product as checkout needs it.
export interface CheckoutProduct {
  id: string;
  vendorId: string;
  name: string;
  sku: string | null;
  priceKobo: number | null;
  stock: number;
  coverKey: string | null;
  // Approved, in stock and from a store customers can see.
  onSale: boolean;
}

// What other modules can ask the products module.
export interface ProductsApi {
  forCheckout(productIds: string[]): Promise<CheckoutProduct[]>;
  // Takes stock for an order, all lines or none.
  reserve(lines: StockLine[]): Promise<void>;
  release(lines: StockLine[]): Promise<void>;
  imageUrl(key: string): Promise<string | null>;
  // Adds a customer's star rating from a review.
  addRating(productId: string, rating: number): Promise<void>;
  // Takes back a rating whose review AskMico hid.
  removeRating(productId: string, rating: number): Promise<void>;
  // A product as the trust and safety team sees it.
  describeProduct(id: string): Promise<{ id: string; vendorId: string; name: string; status: string } | null>;
  // Takes a product off the shop for good after a report.
  takeDownProduct(adminId: string, id: string, note: string): Promise<void>;
}

export interface ProductsModule {
  routes: RouteMount[];
  api: ProductsApi;
}

export function createProductsModule(deps: ProductsDependencies & { guards: AuthGuards }): ProductsModule {
  const services = createProductsServices(deps);
  const api: ProductsApi = {
    async forCheckout(productIds) {
      const list = await services.repo.findMany(productIds);
      const open = await deps.vendors.publicIds(list.map((product) => product.vendorId));
      return list.map((product) => ({
        id: product.id,
        vendorId: product.vendorId,
        name: product.name,
        sku: product.sku,
        priceKobo: product.priceKobo,
        stock: product.stock,
        coverKey: product.images[0]?.key ?? null,
        onSale: onSale(product) && open.has(product.vendorId),
      }));
    },
    reserve: async (lines) => {
      await services.stock.reserve(lines);
    },
    release: (lines) => services.stock.release(lines),
    imageUrl: (key) => services.products.fileUrl(key),
    addRating: (productId, rating) => services.repo.addRating(productId, rating),
    removeRating: (productId, rating) => services.repo.removeRating(productId, rating),
    async describeProduct(id) {
      const product = await services.repo.find(id);
      return product && product.status !== 'deleted'
        ? { id: product.id, vendorId: product.vendorId, name: product.name, status: product.status }
        : null;
    },
    async takeDownProduct(adminId, id, note) {
      const product = await services.repo.find(id);
      if (product && ['in_review', 'active', 'inactive'].includes(product.status)) {
        await services.reviews.takeDown(adminId, id, note);
      }
    },
  };
  return {
    api,
    routes: [
      { path: '/vendors/me/products', router: vendorProductRoutes(services, deps.guards) },
      { path: '/admin/products', router: adminProductRoutes(services, deps.guards) },
      { path: '/shop', router: shopRoutes(services) },
    ],
  };
}
