import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import { SHOP_CATEGORY_NAMES, SHOP_CATEGORY_SLUGS } from '../../vendors/index.js';
import { onSale } from '../domain/product.js';
import type { ProductSearch } from '../domain/repositories.js';
import type { ProductsServices } from '../application/services.js';
import { toProductSummary, toProductView, toPublicProduct } from '../application/views.js';
import * as schema from './schemas.js';

// /vendors/me/products: the vendor's products and inventory.
export function vendorProductRoutes(services: ProductsServices, guards: AuthGuards): Router {
  const router = Router();
  const { products, repo } = services;
  router.use(guards.authenticate, guards.requireRole('vendor'));
  const me = (req: Parameters<typeof currentAuth>[0]) => currentAuth(req).userId;
  const view = (product: Parameters<typeof toProductView>[1]) => toProductView(products, product);

  router.get('/', async (req, res) => {
    const { status, stock } = schema.listQuery.parse(req.query);
    const list = await repo.list(me(req), { statuses: status ? [status] : undefined, stock });
    res.json({ data: await Promise.all(list.map(view)) });
  });

  router.get('/summary', async (req, res) => {
    const [counts, low, out] = await Promise.all([
      repo.countByStatus(me(req)),
      repo.list(me(req), { stock: 'low' }),
      repo.list(me(req), { stock: 'out' }),
    ]);
    res.json({ data: toProductSummary(counts, [...out, ...low]) });
  });

  router.post('/', async (req, res) => {
    const input = schema.createSchema.parse(req.body);
    res.status(201).json({ data: await view(await products.create(me(req), input)) });
  });

  router.post('/images/upload', async (req, res) => {
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await products.beginImageUpload(me(req), file) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await view(await products.get(me(req), id)) });
  });

  router.patch('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await view(await products.update(me(req), id, schema.updateSchema.parse(req.body))) });
  });

  router.patch('/:id/stock', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await view(await products.update(me(req), id, schema.stockSchema.parse(req.body))) });
  });

  router.post('/:id/submit', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await view(await products.submit(me(req), id)) });
  });

  router.post('/:id/activate', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await view(await products.setActive(me(req), id, true)) });
  });

  router.post('/:id/deactivate', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await view(await products.setActive(me(req), id, false)) });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    await products.remove(me(req), id);
    res.status(204).end();
  });

  router.post('/:id/images', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { key } = schema.keySchema.parse(req.body);
    await products.addImage(me(req), id, key);
    res.status(201).json({ data: await view(await products.get(me(req), id)) });
  });

  router.delete('/:id/images/:imageId', async (req, res) => {
    const { id, imageId } = schema.imageParams.parse(req.params);
    await products.removeImage(me(req), id, imageId);
    res.status(204).end();
  });

  return router;
}

// /admin/products: the review queue.
export function adminProductRoutes(services: ProductsServices, guards: AuthGuards): Router {
  const router = Router();
  const { reviews, products } = services;
  router.use(guards.authenticate, guards.requireRole('admin'));

  router.get('/', async (req, res) => {
    const { limit } = schema.queueQuery.parse(req.query);
    const list = await reviews.queue(limit);
    res.json({
      data: await Promise.all(
        list.map(async (product) => ({
          ...(await toProductView(products, product)),
          vendorId: product.vendorId,
        })),
      ),
    });
  });

  router.post('/:id/approve', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await toProductView(products, await reviews.approve(currentAuth(req).userId, id)) });
  });

  router.post('/:id/reject', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { note } = schema.rejectSchema.parse(req.body);
    res.json({
      data: await toProductView(products, await reviews.reject(currentAuth(req).userId, id, note)),
    });
  });

  return router;
}

// /shop: store pages and product pages for customers. Nothing shows until the vendor is verified, and a
// product only while it is approved and in stock.
export function shopRoutes(services: ProductsServices): Router {
  const router = Router();
  const { products, repo, vendors } = services;

  // Products customers can buy, from stores they can see.
  const findOnSale = async (filter: Omit<ProductSearch, 'vendorIds'> & { vendorId?: string }) => {
    const found = await repo.search({
      ...filter,
      vendorIds: filter.vendorId ? [filter.vendorId] : undefined,
    });
    const open = await vendors.publicIds(found.map((product) => product.vendorId));
    return Promise.all(found.filter((p) => open.has(p.vendorId)).map((p) => toPublicProduct(products, p)));
  };

  router.get('/categories', (_req, res) => {
    res.json({ data: SHOP_CATEGORY_SLUGS.map((slug) => ({ slug, name: SHOP_CATEGORY_NAMES[slug] })) });
  });

  // The shop's front page: categories, new products and, with a location, stores nearby.
  router.get('/home', async (req, res) => {
    const { lat, lng } = schema.homeQuery.parse(req.query);
    const [latest, nearby] = await Promise.all([
      findOnSale({ limit: 12 }),
      lat !== undefined && lng !== undefined
        ? vendors.nearby({ latitude: lat, longitude: lng }, 25, 8)
        : Promise.resolve([]),
    ]);
    res.json({
      data: {
        categories: SHOP_CATEGORY_SLUGS.map((slug) => ({ slug, name: SHOP_CATEGORY_NAMES[slug] })),
        latest,
        nearbyStores: nearby,
      },
    });
  });

  router.get('/products', async (req, res) => {
    res.json({ data: await findOnSale(schema.searchQuery.parse(req.query)) });
  });

  router.get('/stores', async (req, res) => {
    const { lat, lng, radiusKm, limit } = schema.nearbyQuery.parse(req.query);
    res.json({ data: await vendors.nearby({ latitude: lat, longitude: lng }, radiusKm, limit) });
  });

  router.get('/stores/:vendorId', async (req, res) => {
    const { vendorId } = schema.vendorParam.parse(req.params);
    const store = await vendors.publicStore(vendorId);
    if (!store) throw new NotFoundError('Store');
    const list = await repo.onSale(vendorId);
    res.json({
      data: { ...store, products: await Promise.all(list.map((p) => toPublicProduct(products, p))) },
    });
  });

  router.get('/products/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const product = await repo.find(id);
    if (!product || !onSale(product) || !(await vendors.isPublic(product.vendorId))) {
      throw new NotFoundError('Product');
    }
    res.json({ data: await toPublicProduct(products, product) });
  });

  return router;
}
