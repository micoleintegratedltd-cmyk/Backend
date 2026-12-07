import { Router } from 'express';
import type { AuthGuards } from '../../identity/index.js';
import type { CatalogService } from '../application/catalog-service.js';
import { toAdminCategory, toAdminService, toPublicCategory } from '../application/views.js';
import * as schema from './schemas.js';

const PUBLIC_CACHE = 'public, max-age=300';

/** Public catalog reads used by search, onboarding and preferences. */
export function catalogRoutes(catalog: CatalogService): Router {
  const router = Router();

  router.get('/categories', async (_req, res) => {
    const categories = await catalog.list();
    res.set('Cache-Control', PUBLIC_CACHE).json({ data: categories.map(toPublicCategory) });
  });

  router.get('/categories/:slug', async (req, res) => {
    const { slug } = schema.slugParam.parse(req.params);
    res.set('Cache-Control', PUBLIC_CACHE).json({ data: toPublicCategory(await catalog.getBySlug(slug)) });
  });

  return router;
}

/** Admin curation: add, rename, reorder and retire categories and services. */
export function adminCatalogRoutes(catalog: CatalogService, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('admin'));

  router.get('/categories', async (_req, res) => {
    res.json({ data: (await catalog.list(true)).map(toAdminCategory) });
  });

  router.post('/categories', async (req, res) => {
    const input = schema.createCategorySchema.parse(req.body);
    res.status(201).json({ data: toAdminCategory(await catalog.createCategory(input)) });
  });

  router.patch('/categories/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const changes = schema.updateCategorySchema.parse(req.body);
    res.json({ data: toAdminCategory(await catalog.updateCategory(id, changes)) });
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

  return router;
}
