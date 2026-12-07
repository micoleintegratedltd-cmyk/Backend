import { ageOn, isInNigeria, type Clock } from '../../../shared/kernel/index.js';
import { applicationLocked, outsideNigeria, tooYoung, verifiedDetailsLocked } from '../domain/errors.js';
import { kycAllowsSubmission } from '../domain/kyc.js';
import type {
  ArtisanProfileRepository,
  KycRepository,
  VerificationRepository,
} from '../domain/repositories.js';
import { MIN_ARTISAN_AGE, type VerificationInfo } from '../domain/verification.js';

export type VerificationInput = Partial<VerificationInfo>;

const CHECKED_FIELDS = ['firstName', 'lastName', 'dateOfBirth'] as const;

/** Private verification details (P2): legal names, date of birth, contact and workshop address. */
export class VerificationService {
  constructor(
    private readonly profiles: ArtisanProfileRepository,
    private readonly verifications: VerificationRepository,
    private readonly kyc: KycRepository,
    private readonly clock: Clock,
  ) {}

  get(userId: string): Promise<VerificationInfo> {
    return this.verifications.get(userId);
  }

  async update(userId: string, input: VerificationInput): Promise<VerificationInfo> {
    await assertEditable(this.profiles, userId);
    const current = await this.verifications.get(userId);

    const touchesChecked = CHECKED_FIELDS.some(
      (field) => input[field] !== undefined && input[field] !== current[field],
    );
    if (touchesChecked && kycAllowsSubmission(await this.kyc.latest(userId))) throw verifiedDetailsLocked();
    if (input.dateOfBirth && ageOn(input.dateOfBirth, this.clock.now()) < MIN_ARTISAN_AGE) throw tooYoung();
    if (input.workshop?.coordinates && !isInNigeria(input.workshop.coordinates)) throw outsideNigeria();

    return this.verifications.save(userId, { ...current, ...input });
  }
}

/** Verification details and documents are frozen while an application is being reviewed or once approved. */
export async function assertEditable(profiles: ArtisanProfileRepository, userId: string): Promise<void> {
  const profile = await profiles.ensure(userId);
  if (profile.status === 'submitted' || profile.status === 'approved') throw applicationLocked();
}
