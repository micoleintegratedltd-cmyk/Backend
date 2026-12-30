import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { CatalogService } from '../application/catalog-service.js';
import type { CategoryGroupService } from '../application/category-group-service.js';
import type { Category, CategoryGroup } from '../domain/catalog.js';
import type { ShopCategoryService } from '../application/shop-category-service.js';
import {
  publicGroupOf,
  toAdminCategory,
  toAdminGroup,
  toAdminService,
  toAdminShopCategory,
  toPublicCategory,
  toPublicGroup,
  withImage,
} from '../application/views.js';
import * as schema from './schemas.js';

const PUBLIC_CACHE = 'public, max-age=300';

// Public catalog reads, used by search, onboarding and preferences.
export function catalogRoutes(
  catalog: CatalogService,
  groups: CategoryGroupService,
  uploads: Uploads,
): Router {
  const router = Router();
  const view = (category: Category, byId: Map<string, CategoryGroup>) =>
    withImage(uploads, category, { ...toPublicCategory(category), group: publicGroupOf(byId, category) });

  router.get('/categories', async (_req, res) => {
    const [categories, byId] = await Promise.all([catalog.list(), groups.byId()]);
    const data = await Promise.all(categories.map((category) => view(category, byId)));
    res.set('Cache-Control', PUBLIC_CACHE).json({ data });
  });

  router.get('/categories/:slug', async (req, res) => {
    const { slug } = schema.slugParam.parse(req.params);
    const [category, byId] = await Promise.all([catalog.getBySlug(slug), groups.byId()]);
    res.set('Cache-Control', PUBLIC_CACHE).json({ data: await view(category, byId) });
  });

  // The open groups in display order. Each category names its group, so the apps can put them together.
  router.get('/category-groups', async (_req, res) => {
    res.set('Cache-Control', PUBLIC_CACHE).json({ data: (await groups.list()).map(toPublicGroup) });
  });

  return router;
}

// Admin tools to add, rename, reorder and retire categories, their groups, services and shop categories.
export function adminCatalogRoutes(
  catalog: CatalogService,
  groups: CategoryGroupService,
  shopCategories: ShopCategoryService,
  guards: AuthGuards,
  uploads: Uploads,
): Router {
  const router = Router();
  const view = async (category: Category, byId?: Map<string, CategoryGroup>) =>
    withImage(uploads, category, toAdminCategory(category, byId ?? (await groups.byId())));
  router.use(guards.authenticate, guards.requireAdmin('catalog'));

  router.get('/categories', async (_req, res) => {
    const [categories, byId] = await Promise.all([catalog.list(true), groups.byId()]);
    res.json({ data: await Promise.all(categories.map((category) => view(category, byId))) });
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

  // Groups keep their slug for good; retiring one hides it from the apps but leaves its categories in place.
  router.get('/category-groups', async (_req, res) => {
    res.json({ data: (await groups.list(true)).map(toAdminGroup) });
  });

  router.post('/category-groups', async (req, res) => {
    const input = schema.createGroupSchema.parse(req.body);
    res.status(201).json({ data: toAdminGroup(await groups.create(input)) });
  });

  router.patch('/category-groups/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const changes = schema.updateGroupSchema.parse(req.body);
    res.json({ data: toAdminGroup(await groups.update(id, changes)) });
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
