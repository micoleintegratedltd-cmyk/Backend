import { AUDIT_SIGNATURE_ALGORITHM, type AuditSigner } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { Mailer } from '../../../shared/mail/index.js';
import type { SmsSender } from '../../../shared/sms/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { kycNotPassed, notAwaitingReview } from '../domain/errors.js';
import type {
  ArtisanProfileRepository,
  DocumentRepository,
  KycRepository,
  ReviewRepository,
  StoredReview,
} from '../domain/repositories.js';
import { approvedEmail, rejectedEmail } from './emails.js';

export type ReviewDecision = 'approved' | 'rejected';

export interface ReviewServiceDeps {
  db: Database;
  profiles: ArtisanProfileRepository;
  kyc: KycRepository;
  kycRequired: boolean;
  documents: DocumentRepository;
  reviews: ReviewRepository;
  identity: IdentityApi;
  signer: AuditSigner;
  events: EventBus;
  mailer: Mailer;
  sms: SmsSender;
  clock: Clock;
  logger: Logger;
  appUrl: string;
}

// Lets admins review submitted applications. Every decision is saved as a signed record of exactly what was
// approved or rejected.
export class ReviewService {
  constructor(private readonly deps: ReviewServiceDeps) {}

  queue(status: 'submitted' | 'approved' | 'rejected' | 'draft', limit = 50) {
    return this.deps.profiles.listByStatus(status, limit);
  }

  history(userId: string): Promise<StoredReview[]> {
    return this.deps.reviews.list(userId);
  }

  // Checks a saved decision still matches its signature.
  verify(review: StoredReview): boolean {
    return this.deps.signer.verify(review.record, review.signature, review.signatureKeyId);
  }

  async decide(
    reviewerId: string,
    userId: string,
    decision: ReviewDecision,
    reason: string | null,
  ): Promise<StoredReview> {
    const { db, profiles, kyc, kycRequired, documents, reviews, signer, clock } = this.deps;
    const review = await db.transaction(async () => {
      const profile = await profiles.find(userId);
      if (!profile) throw new NotFoundError('Application');
      await profiles.lock(userId);
      const current = await profiles.find(userId);
      if (current?.status !== 'submitted') throw notAwaitingReview();

      const check = await kyc.latest(userId);
      const passed = check?.status === 'clear' || check?.status === 'attention';
      if (decision === 'approved' && kycRequired && !passed) throw kycNotPassed();

      const decidedAt = clock.now();
      const record = {
        type: 'artisan_application_review',
        version: 2,
        artisanId: userId,
        reviewerId,
        decision,
        reason,
        submittedAt: current.submittedAt?.toISOString() ?? null,
        identityCheckRequired: kycRequired,
        kyc: check ? { id: check.id, smileJobId: check.smileJobId, status: check.status } : null,
        documents: (await documents.list(userId)).map((doc) => ({
          id: doc.id,
          kind: doc.kind,
          key: doc.key,
          size: doc.size,
        })),
        decidedAt: decidedAt.toISOString(),
      };
      const signed = signer.sign(record);

      await profiles.update(userId, {
        status: decision,
        reviewedAt: decidedAt,
        verifiedAt: decision === 'approved' ? decidedAt : null,
        rejectionReason: decision === 'rejected' ? reason : null,
      });
      return reviews.add({
        userId,
        reviewerId,
        decision,
        reason,
        record,
        signature: signed.signature,
        signatureKeyId: signed.keyId,
        signatureAlgorithm: AUDIT_SIGNATURE_ALGORITHM,
        createdAt: decidedAt,
      });
    });

    // When the decision comes from a verification case, this waits for the case to be saved first.
    await this.deps.db.afterCommit(async () => {
      await this.deps.events.publish('artisans.listing_changed', { userId });
      await this.deps.events.publish('artisans.application_reviewed', {
        userId,
        reviewerId,
        decision,
        reason,
      });
      await this.notify(userId, decision, reason);
    });
    return review;
  }

  // Lets the artisan know by email and SMS. If sending fails, the decision still stands.
  private async notify(userId: string, decision: ReviewDecision, reason: string | null): Promise<void> {
    const user = await this.deps.identity.getUser(userId);
    if (!user) return;
    const firstName = user.fullName.split(' ')[0] ?? user.fullName;
    const url = `${this.deps.appUrl}/artisan/home`;
    const email =
      decision === 'approved'
        ? approvedEmail(user.email, firstName, url)
        : rejectedEmail(user.email, firstName, reason ?? 'See your application for details.', url);
    const text =
      decision === 'approved'
        ? 'AskMico: you are verified. Your verified badge is now live on your profile.'
        : 'AskMico: your application needs changes. Open the app to see what to update.';
    try {
      await this.deps.mailer.send(email);
      if (user.phoneVerified && user.phone)
        await this.deps.sms.send({ to: user.phone, body: text, userId, kind: 'notice' });
    } catch (error) {
      this.deps.logger.error({ err: error, userId }, 'could not notify artisan about review');
    }
  }
}
