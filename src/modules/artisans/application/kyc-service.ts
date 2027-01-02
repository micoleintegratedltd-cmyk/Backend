import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import {
  AppError,
  ConflictError,
  newId,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
  type Clock,
} from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import {
  invalidSelfie,
  kycAlreadyPassed,
  kycInProgress,
  kycSwitchedOff,
  verificationIncomplete,
} from '../domain/errors.js';
import { isKycOutcome, isValidNin, maskNin, type KycCheck } from '../domain/kyc.js';
import type {
  ArtisanProfileRepository,
  KycRepository,
  VerificationRepository,
} from '../domain/repositories.js';
import { missingVerificationFields } from '../domain/verification.js';
import type { KycProvider } from './ports.js';
import { assertEditable } from './verification-service.js';

export interface KycInput {
  nin: string;
  selfieImage: string;
  livenessImages: string[];
}

export interface KycServiceDeps {
  profiles: ArtisanProfileRepository;
  verifications: VerificationRepository;
  kyc: KycRepository;
  // Null when the identity check is switched off.
  provider: KycProvider | null;
  identity: IdentityApi;
  rateLimiter: RateLimiter;
  events: EventBus;
  clock: Clock;
  logger: Logger;
}

const KYC_ATTEMPTS = { points: 3, windowSeconds: 24 * 60 * 60 };
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const WEBHOOK_MAX_SKEW_MS = 15 * 60 * 1000;

// Runs the identity check with Smile ID. The NIN and selfie go straight to Smile ID; we keep only a masked
// NIN and the result.
export class KycService {
  constructor(private readonly deps: KycServiceDeps) {}

  latest(userId: string): Promise<KycCheck | null> {
    return this.deps.kyc.latest(userId);
  }

  ninKeys(since: Date | null): Promise<string[]> {
    return this.deps.kyc.ninKeys(since);
  }

  ninHolders(keys: string[]): Promise<{ key: string; userId: string }[]> {
    return this.deps.kyc.ninHolders(keys);
  }

  async start(userId: string, input: KycInput): Promise<KycCheck> {
    const { profiles, verifications, kyc, provider, identity, clock } = this.deps;
    if (!provider) throw kycSwitchedOff();
    await assertEditable(profiles, userId);

    const latest = await kyc.latest(userId);
    if (latest?.status === 'pending') throw kycInProgress();
    if (latest?.status === 'clear' || latest?.status === 'attention') throw kycAlreadyPassed();

    if (!isValidNin(input.nin)) throw verificationIncomplete(['nin']);
    const info = await verifications.get(userId);
    const missing = missingVerificationFields(info);
    if (missing.length > 0) throw verificationIncomplete(missing);
    const user = await identity.getUser(userId);
    if (!user) throw new NotFoundError('Account');

    const selfie = decodeJpeg(input.selfieImage);
    const liveness = input.livenessImages.map(decodeJpeg);

    await this.deps.rateLimiter.consume(
      `kyc:${userId}`,
      KYC_ATTEMPTS,
      'You have tried the identity check too many times today. Try again tomorrow.',
    );

    const check = await kyc.create(
      {
        id: newId(),
        userId,
        status: 'pending',
        ninMask: maskNin(input.nin),
        submittedAt: clock.now(),
      },
      input.nin,
    );

    try {
      const { jobId } = await provider.submitBiometricKyc({
        checkId: check.id,
        userId,
        nin: input.nin,
        givenNames: info.firstName!,
        lastName: info.lastName!,
        email: user.email,
        phone: user.phoneVerified ? user.phone : null,
        selfie,
        liveness,
        consentedAt: clock.now(),
      });
      await kyc.attachJob(check.id, jobId);
      return { ...check, smileJobId: jobId };
    } catch (error) {
      await kyc.complete(check.id, {
        status: 'error',
        reason: 'submission_failed',
        message: null,
        completedAt: clock.now(),
      });
      if (error instanceof AppError) throw error;
      this.deps.logger.error({ err: error, checkId: check.id }, 'smile id submission failed');
      throw new ServiceUnavailableError(
        'kyc_unavailable',
        'Identity checks are unavailable right now. Try again in a few minutes.',
      );
    }
  }

  // Handles a result that Smile ID posts back to us. Their signature only covers the timestamp, not the body,
  // so we don't trust the body on its own: the check must be one we started, and Smile ID's status endpoint
  // must confirm the job finished.
  async handleWebhook(
    signature: string | undefined,
    timestamp: string | undefined,
    body: unknown,
  ): Promise<void> {
    const { kyc, provider, clock, events, logger } = this.deps;
    if (!provider || !signature || !timestamp || !provider.verifyWebhook(signature, timestamp))
      throw invalidWebhook();
    const sentAt = parseTimestamp(timestamp);
    if (!sentAt || Math.abs(clock.now().getTime() - sentAt.getTime()) > WEBHOOK_MAX_SKEW_MS)
      throw invalidWebhook();

    const payload = readPayload(body);
    const check =
      (payload.checkId ? await kyc.findById(payload.checkId) : null) ??
      (payload.jobId ? await kyc.findByJobId(payload.jobId) : null);
    if (!check) {
      logger.warn({ jobId: payload.jobId }, 'smile id webhook for an unknown check');
      return;
    }
    if (check.status !== 'pending') return;

    const jobId = check.smileJobId ?? payload.jobId;
    if (!jobId) throw new ConflictError('kyc_job_unknown', 'The identity check has no Smile ID job yet.');
    const state = await provider.jobState(jobId);
    if (!state.complete) throw new ConflictError('kyc_not_ready', 'Smile ID has not finished this job yet.');

    const status = state.outcome ?? payload.status ?? 'error';
    const updated = await kyc.complete(check.id, {
      status,
      reason: payload.reason,
      message: payload.message,
      completedAt: clock.now(),
    });
    if (updated)
      await events.publish('artisans.kyc_completed', { userId: check.userId, checkId: check.id, status });
  }
}

const invalidWebhook = () =>
  new UnauthorizedError('invalid_signature', 'The webhook signature is not valid.');

function decodeJpeg(base64: string): Buffer {
  const data = Buffer.from(base64.replace(/^data:image\/jpe?g;base64,/, ''), 'base64');
  if (data.length < 3 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) {
    throw invalidSelfie('Selfie images must be JPEG photos from the camera.');
  }
  if (data.length > MAX_IMAGE_BYTES) throw invalidSelfie('Each selfie image must be smaller than 2 MB.');
  return data;
}

// Smile ID doesn't document its timestamp format, so we accept ISO 8601 or a Unix time in seconds or
// milliseconds.
function parseTimestamp(value: string): Date | null {
  const numeric = /^\d+$/.test(value) ? Number(value) : null;
  const ms = numeric === null ? Date.parse(value) : numeric < 1e12 ? numeric * 1000 : numeric;
  return Number.isFinite(ms) ? new Date(ms) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (value: unknown, max = 200): string | null =>
  typeof value === 'string' && value.length > 0 ? value.slice(0, max) : null;

function readPayload(body: unknown) {
  const record = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const params = (
    typeof record.partner_params === 'object' && record.partner_params !== null ? record.partner_params : {}
  ) as Record<string, unknown>;
  return {
    checkId: UUID.test(text(params.check_id) ?? '') ? text(params.check_id) : null,
    jobId: text(record.job_id) ?? text(params.job_id),
    status: isKycOutcome(record.status) ? record.status : null,
    reason: text(record.reason),
    message: text(record.message),
  };
}
