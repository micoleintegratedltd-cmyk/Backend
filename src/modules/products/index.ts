import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createProductsServices, type ProductsDependencies } from './application/services.js';
import { adminProductRoutes, shopRoutes, vendorProductRoutes } from './http/routes.js';
import './domain/events.js';

export { PRODUCT_IMAGE_UPLOAD } from './application/product-service.js';

export interface ProductsModule {
  routes: RouteMount[];
}

export function createProductsModule(deps: ProductsDependencies & { guards: AuthGuards }): ProductsModule {
  const services = createProductsServices(deps);
  return {
    routes: [
      { path: '/vendors/me/products', router: vendorProductRoutes(services, deps.guards) },
      { path: '/admin/products', router: adminProductRoutes(services, deps.guards) },
      { path: '/shop', router: shopRoutes(services) },
    ],
  };
}
