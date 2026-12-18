import { Router } from 'express';
import { partyOf, PROVIDER_ROLES } from '../../../shared/kernel/index.js';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { AuthGuards, IdentityApi } from '../../identity/index.js';
import type { ReviewService } from '../application/review-service.js';
import { toReviewView } from '../application/views.js';
import * as schema from './schemas.js';

// /reviews: leaving a review after a job, and reading an artisan's reviews.
export function reviewRoutes(
  reviews: ReviewService,
  deps: { guards: AuthGuards; uploads: Uploads; identity: IdentityApi },
): Router {
  const router = Router();
  const { guards, uploads, identity } = deps;
  const view = (review: Parameters<typeof toReviewView>[2]) => toReviewView(uploads, identity, review);

  // Anyone can read an artisan's reviews, signed in or not.
  router.get('/providers/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { limit, before } = schema.listQuery.parse(req.query);
    const [summary, list] = await reviews.forProvider(id, limit, before);
    res.json({ data: { summary, reviews: await Promise.all(list.map(view)) } });
  });

  router.use(guards.authenticate);

  router.post('/uploads', async (req, res) => {
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await reviews.beginUpload(currentAuth(req).userId, file) });
  });

  router.post('/', guards.requireRole('customer', ...PROVIDER_ROLES), async (req, res) => {
    const auth = currentAuth(req);
    const input =
      partyOf(auth.role) === 'provider'
        ? { ...schema.providerReviewSchema.parse(req.body), photos: [], voiceNote: null }
        : schema.customerReviewSchema.parse(req.body);
    const review = await reviews.post(auth.userId, input);
    res.status(201).json({ data: await view(review) });
  });

  router.get('/jobs/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    const list = await reviews.forJob(userId, id);
    const mine = list.find((review) => review.authorId === userId);
    const theirs = list.find((review) => review.authorId !== userId);
    res.json({
      data: { mine: mine ? await view(mine) : null, theirs: theirs ? await view(theirs) : null },
    });
  });

  return router;
}
