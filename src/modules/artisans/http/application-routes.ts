import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { ArtisanServices } from '../application/services.js';
import { describeProfile, toDocumentView, toKycView, toReviewView } from '../application/views.js';
import type { ArtisanDocument } from '../domain/documents.js';
import * as schema from './schemas.js';

const documentViews = (services: ArtisanServices, documents: ArtisanDocument[]) =>
  Promise.all(documents.map(async (doc) => toDocumentView(doc, await services.documents.downloadUrl(doc))));

// /artisans/me/documents: the ID front and back, and trade certificates.
export function documentRoutes(services: ArtisanServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('artisan'));

  router.get('/', async (req, res) => {
    res.json({ data: await documentViews(services, await services.documents.list(currentAuth(req).userId)) });
  });

  router.post('/upload', async (req, res) => {
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await services.documents.beginUpload(currentAuth(req).userId, input) });
  });

  router.post('/', async (req, res) => {
    const { kind, key, fileName } = schema.documentSchema.parse(req.body);
    const document = await services.documents.attach(currentAuth(req).userId, kind, key, fileName);
    res.status(201).json({ data: (await documentViews(services, [document]))[0] });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    await services.documents.remove(currentAuth(req).userId, id);
    res.status(204).end();
  });

  return router;
}

// /artisans/me/application: look over the whole application, submit it, and follow it afterwards.
export function applicationRoutes(services: ArtisanServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('artisan'));

  router.get('/', async (req, res) => {
    res.json({ data: await services.applications.overview(currentAuth(req).userId) });
  });

  router.post('/submit', async (req, res) => {
    schema.submitSchema.parse(req.body);
    const { userId } = currentAuth(req);
    await services.applications.submit(userId);
    res.json({ data: await services.applications.overview(userId) });
  });

  return router;
}

// /admin/artisans: the queue of applications waiting for review, and the signed approve or reject decisions.
export function adminArtisanRoutes(services: ArtisanServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('providers'));

  router.get('/', async (req, res) => {
    const { status, limit } = schema.queueQuery.parse(req.query);
    const items = await services.reviews.queue(status, limit);
    const data = await Promise.all(
      items.map(async (item) => {
        const [user, category, kyc] = await Promise.all([
          services.identity.getUser(item.userId),
          item.categoryId ? services.catalog.getCategory(item.categoryId) : null,
          services.kyc.latest(item.userId),
        ]);
        return {
          userId: item.userId,
          fullName: user?.fullName ?? null,
          trade: category?.name ?? null,
          status: item.status,
          submittedAt: item.submittedAt,
          kycStatus: kyc?.status ?? null,
        };
      }),
    );
    res.json({ data });
  });

  router.get('/:userId', async (req, res) => {
    const { userId } = schema.userIdParam.parse(req.params);
    const profile = await services.repo.find(userId);
    if (!profile) throw new NotFoundError('Application');
    const [overview, publicProfile, verification, documents, kyc, reviews] = await Promise.all([
      services.applications.overview(userId),
      describeProfile(services, profile),
      services.verification.get(userId),
      services.documents.list(userId),
      services.kyc.latest(userId),
      services.reviews.history(userId),
    ]);
    res.json({
      data: {
        userId,
        ...overview,
        profile: publicProfile,
        verification,
        documents: await documentViews(services, documents),
        kyc: kyc ? toKycView(kyc) : null,
        reviews: reviews.map((review) => toReviewView(review, services.reviews.verify(review))),
      },
    });
  });

  router.post('/:userId/review', async (req, res) => {
    const { userId } = schema.userIdParam.parse(req.params);
    const { decision, reason } = schema.reviewSchema.parse(req.body);
    const review = await services.reviews.decide(currentAuth(req).userId, userId, decision, reason);
    res.status(201).json({ data: toReviewView(review, services.reviews.verify(review)) });
  });

  return router;
}
