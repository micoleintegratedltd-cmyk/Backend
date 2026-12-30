import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { DiscoveryServices } from '../application/services.js';
import * as schema from './schemas.js';

// /discovery: search, artisan profiles, comparing, saved artisans and recent searches.
export function discoveryRoutes(services: DiscoveryServices, guards: AuthGuards): Router {
  const router = Router();
  const customer = [guards.authenticate, guards.requireRole('customer')];

  router.get('/search', guards.optionalAuth, async (req, res) => {
    const input = schema.searchQuery.parse(req.query);
    res.json({ data: await services.search.search(input, req.auth) });
  });

  // Providers AskMico features on the landing page, in admin's order.
  router.get('/featured', async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json({ data: await services.featured.cards() });
  });

  router.get('/recent-searches', ...customer, async (req, res) => {
    res.json({ data: await services.search.recentSearches(currentAuth(req).userId) });
  });

  router.delete('/recent-searches', ...customer, async (req, res) => {
    await services.search.clearRecentSearches(currentAuth(req).userId);
    res.status(204).end();
  });

  // How often the signed-in provider's page was opened and how often they showed up in search.
  router.get('/me/stats', guards.authenticate, guards.requireProvider, async (req, res) => {
    const { days } = schema.statsQuery.parse(req.query);
    res.json({ data: await services.pageStats.lastDays(currentAuth(req).userId, days) });
  });

  router.get('/providers/:id', guards.optionalAuth, async (req, res) => {
    const { id } = schema.providerParam.parse(req.params);
    res.json({ data: await services.providers.profile(id, req.auth) });
  });

  router.get('/compare', guards.optionalAuth, async (req, res) => {
    const { ids } = schema.compareQuery.parse(req.query);
    res.json({ data: await services.providers.compare(ids, req.auth) });
  });

  router.get('/saved', ...customer, async (req, res) => {
    const { category } = schema.savedQuery.parse(req.query);
    res.json({ data: await services.providers.listSaved(currentAuth(req), category ?? null) });
  });

  router.put('/saved/:id', ...customer, async (req, res) => {
    const { id } = schema.providerParam.parse(req.params);
    await services.providers.save(currentAuth(req).userId, id);
    res.status(204).end();
  });

  router.delete('/saved/:id', ...customer, async (req, res) => {
    const { id } = schema.providerParam.parse(req.params);
    await services.providers.unsave(currentAuth(req).userId, id);
    res.status(204).end();
  });

  return router;
}

// /admin/discovery: rebuild the whole search copy from the artisans' profiles, and pick featured providers.
export function adminDiscoveryRoutes(services: DiscoveryServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('catalog'));

  router.post('/rebuild', async (_req, res) => {
    res.json({ data: await services.projection.rebuild() });
  });

  router.get('/featured', async (_req, res) => {
    res.json({ data: await services.featured.cards() });
  });

  router.put('/featured', async (req, res) => {
    const { providerIds } = schema.featuredSchema.parse(req.body);
    res.json({ data: await services.featured.replace(currentAuth(req).userId, providerIds) });
  });

  return router;
}
