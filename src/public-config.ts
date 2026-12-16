import { Router } from 'express';
import type { AppConfig } from './config/index.js';
import { ARTISAN_PHOTO_UPLOAD, DOCUMENT_UPLOAD, PORTFOLIO_UPLOAD } from './modules/artisans/index.js';
import { AVATAR_UPLOAD } from './modules/customers/index.js';
import { CASE_UPLOAD } from './modules/disputes/index.js';
import { JOB_UPLOAD } from './modules/jobs/index.js';
import { MESSAGE_UPLOAD } from './modules/messaging/index.js';
import { RECEIPT_UPLOAD, type PaymentsApi } from './modules/payments/index.js';
import { ATTACHMENT_UPLOAD } from './modules/projects/index.js';
import { REVIEW_UPLOAD } from './modules/reviews/index.js';
import type { UploadKind } from './shared/storage/index.js';

// Short cache, so a change like setting the escrow account shows up within a minute.
const PUBLIC_CACHE = 'public, max-age=60';

const UPLOADS: Record<string, UploadKind> = {
  customerAvatar: AVATAR_UPLOAD,
  artisanPhoto: ARTISAN_PHOTO_UPLOAD,
  portfolio: PORTFOLIO_UPLOAD,
  verificationDocument: DOCUMENT_UPLOAD,
  projectAttachment: ATTACHMENT_UPLOAD,
  jobFile: JOB_UPLOAD,
  paymentReceipt: RECEIPT_UPLOAD,
  disputeFile: CASE_UPLOAD,
  messageAttachment: MESSAGE_UPLOAD,
  reviewPhoto: REVIEW_UPLOAD,
};

// /config: the public settings the frontend needs before anyone signs in, like the Google client ID,
// the Payaza key, which ways to pay are on and the upload limits. Nothing here is a secret.
export function publicConfigRoutes(config: AppConfig, payments: PaymentsApi): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    res.set('Cache-Control', PUBLIC_CACHE).json({
      data: {
        google: { clientIds: config.google.clientIds },
        payments: {
          currency: 'NGN',
          ...(await payments.paymentOptions()),
          payaza: config.payaza ? { publicKey: config.payaza.publicKey, mode: config.payaza.mode } : null,
        },
        units: { amounts: 'kobo', startingPrice: 'naira' },
        uploads: Object.fromEntries(
          Object.entries(UPLOADS).map(([name, kind]) => [
            name,
            { maxBytes: kind.maxBytes, contentTypes: kind.contentTypes },
          ]),
        ),
        supportEmail: config.mail.supportEmail,
      },
    });
  });

  return router;
}
