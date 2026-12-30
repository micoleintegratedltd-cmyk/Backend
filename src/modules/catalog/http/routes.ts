import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { CatalogService } from '../application/catalog-service.js';
import type { Category } from '../domain/catalog.js';
import type { ShopCategoryService } from '../application/shop-category-service.js';
import {
  toAdminCategory,
  toAdminService,
  toAdminShopCategory,
  toPublicCategory,
  withImage,
} from '../application/views.js';
import * as schema from './schemas.js';

const PUBLIC_CACHE = 'public, max-age=300';

// Public catalog reads, used by search, onboarding and preferences.
export function catalogRoutes(catalog: CatalogService, uploads: Uploads): Router {
  const router = Router();
  const view = (category: Category) => withImage(uploads, category, toPublicCategory(category));

  router.get('/categories', async (_req, res) => {
    const categories = await catalog.list();
    res.set('Cache-Control', PUBLIC_CACHE).json({ data: await Promise.all(categories.map(view)) });
  });

  router.get('/categories/:slug', async (req, res) => {
    const { slug } = schema.slugParam.parse(req.params);
    res.set('Cache-Control', PUBLIC_CACHE).json({ data: await view(await catalog.getBySlug(slug)) });
  });

  return router;
}

// Admin tools to add, rename, reorder and retire categories, services and shop categories.
export function adminCatalogRoutes(
  catalog: CatalogService,
  shopCategories: ShopCategoryService,
  guards: AuthGuards,
  uploads: Uploads,
): Router {
  const router = Router();
  const view = (category: Category) => withImage(uploads, category, toAdminCategory(category));
  router.use(guards.authenticate, guards.requireRole('admin'));

  router.get('/categories', async (_req, res) => {
    res.json({ data: await Promise.all((await catalog.list(true)).map(view)) });
  });

  router.post('/categories', async (req, res) => {
    const input = schema.createCategorySchema.parse(req.body);
    res.status(201).json({ data: await view(await catalog.createCategory(input)) });
  });

  router.patch('/categories/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const changes = schema.updateCategorySchema.parse(req.body);
    res.json({ data: await view(await catalog.updateCategory(id, changes)) });
  });

  // The category's picture: get an upload link, upload to it, then set the key here (or null to remove it).
  router.post('/categories/images/upload', async (req, res) => {
    const file = schema.imageUploadSchema.parse(req.body);
    res.status(201).json({ data: await catalog.beginImageUpload(currentAuth(req).userId, file) });
  });

  router.put('/categories/:id/image', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { key } = schema.categoryImageSchema.parse(req.body);
    res.json({ data: await view(await catalog.setImage(currentAuth(req).userId, id, key)) });
  });

  router.post('/categories/:id/services', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.createServiceSchema.parse(req.body);
    res.status(201).json({ data: toAdminService(await catalog.addService(id, input)) });
  });

  router.patch('/services/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const changes = schema.updateServiceSchema.parse(req.body);
    res.json({ data: toAdminService(await catalog.updateService(id, changes)) });
  });

  // Shop categories keep their slug for good; retiring one hides it from the shop and from vendors' choices.
  router.get('/shop-categories', async (_req, res) => {
    res.json({ data: (await shopCategories.list(true)).map(toAdminShopCategory) });
  });

  router.post('/shop-categories', async (req, res) => {
    const input = schema.createShopCategorySchema.parse(req.body);
    res.status(201).json({ data: toAdminShopCategory(await shopCategories.create(input)) });
  });

  router.patch('/shop-categories/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const changes = schema.updateShopCategorySchema.parse(req.body);
    res.json({ data: toAdminShopCategory(await shopCategories.update(id, changes)) });
  });

  return router;
}
