import { Router } from 'express';
import type { AppConfig } from './config/index.js';
import { ARTISAN_PHOTO_UPLOAD, DOCUMENT_UPLOAD, PORTFOLIO_UPLOAD } from './modules/artisans/index.js';
import { AVATAR_UPLOAD } from './modules/customers/index.js';
import { CASE_UPLOAD } from './modules/disputes/index.js';
import { JOB_UPLOAD } from './modules/jobs/index.js';
import { MESSAGE_UPLOAD } from './modules/messaging/index.js';
import type { PaymentsApi } from './modules/payments/index.js';
import { ATTACHMENT_UPLOAD } from './modules/projects/index.js';
import { REVIEW_UPLOAD } from './modules/reviews/index.js';
import { LIVE_PATH } from './shared/live/index.js';
import type { UploadKind } from './shared/storage/index.js';

// Short cache, so a settings change shows up within a minute.
const PUBLIC_CACHE = 'public, max-age=60';

const UPLOADS: Record<string, UploadKind> = {
  customerAvatar: AVATAR_UPLOAD,
  artisanPhoto: ARTISAN_PHOTO_UPLOAD,
  portfolio: PORTFOLIO_UPLOAD,
  verificationDocument: DOCUMENT_UPLOAD,
  projectAttachment: ATTACHMENT_UPLOAD,
  jobFile: JOB_UPLOAD,
  disputeFile: CASE_UPLOAD,
  messageAttachment: MESSAGE_UPLOAD,
  reviewPhoto: REVIEW_UPLOAD,
};

// /config: the public settings the frontend needs before anyone signs in, like the Google client ID,
// the Payaza key, whether payments are on and the upload limits. Nothing here is a secret.
export function publicConfigRoutes(config: AppConfig, payments: PaymentsApi, pushEnabled: boolean): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.set('Cache-Control', PUBLIC_CACHE).json({
      data: {
        google: { clientIds: config.google.clientIds },
        payments: {
          currency: 'NGN',
          checkout: payments.checkoutAvailable(),
          payaza: config.payaza ? { publicKey: config.payaza.publicKey, mode: config.payaza.mode } : null,
        },
        units: { amounts: 'kobo', startingPrice: 'naira' },
        // The WebSocket for live messages, typing and unread counts, and whether push notifications are on.
        live: { path: LIVE_PATH },
        push: { enabled: pushEnabled },
        uploads: Object.fromEntries(
          Object.entries(UPLOADS).map(([name, kind]) => [
            name,
            { maxBytes: kind.maxBytes, contentTypes: kind.contentTypes },
          ]),
        ),
        supportEmail: config.mail.supportEmail,
        // Null until they are set on the server.
        supportWhatsapp: config.brand.whatsapp,
        logoUrl: config.brand.logoUrl,
      },
    });
  });

  return router;
}
