import type { EventBus } from '../../../shared/events/index.js';
import type { Database } from '../../../shared/database/index.js';
import { ageOn, NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import {
  allComplete,
  applicationSections,
  onboardingSteps,
  sectionList,
  type ApplicationFacts,
} from '../domain/application.js';
import { applicationIncomplete, applicationLocked } from '../domain/errors.js';
import { profileCompleteness, type ArtisanProfile } from '../domain/profile.js';
import type {
  ArtisanProfileRepository,
  DocumentRepository,
  KycRepository,
  VerificationRepository,
} from '../domain/repositories.js';

export interface ApplicationServiceDeps {
  db: Database;
  profiles: ArtisanProfileRepository;
  verifications: VerificationRepository;
  kyc: KycRepository;
  documents: DocumentRepository;
  identity: IdentityApi;
  catalog: CatalogApi;
  clock: Clock;
  events: EventBus;
  kycRequired: boolean;
}

// Lets the artisan review and submit their application, see where it is after submitting, and track their
// onboarding progress.
export class ApplicationService {
  constructor(private readonly deps: ApplicationServiceDeps) {}

  async facts(
    userId: string,
  ): Promise<ApplicationFacts & { user: { fullName: string; phone: string | null } }> {
    const { profiles, verifications, kyc, documents, identity } = this.deps;
    const profile = await profiles.ensure(userId);
    const verification = await verifications.get(userId);
    const latestKyc = await kyc.latest(userId);
    const docs = await documents.list(userId);
    const user = await identity.getUser(userId);
    if (!user) throw new NotFoundError('Account');
    return {
      profile,
      verification,
      kyc: latestKyc,
      kycRequired: this.deps.kycRequired,
      documents: docs,
      phoneVerified: user.phoneVerified,
      user: { fullName: user.fullName, phone: user.phone },
    };
  }

  async overview(userId: string) {
    const facts = await this.facts(userId);
    const { profile, verification, kyc, documents, user } = facts;
    const sections = applicationSections(facts);
    const category = profile.categoryId ? await this.deps.catalog.getCategory(profile.categoryId) : null;
    return {
      status: profile.status,
      rejectionReason: profile.rejectionReason,
      identityCheckRequired: facts.kycRequired,
      sections,
      sectionsComplete: sectionList(sections).filter((s) => s.complete).length,
      canSubmit: allComplete(sections) && (profile.status === 'draft' || profile.status === 'rejected'),
      summary: {
        name: user.fullName,
        trade: category?.name ?? null,
        yearsOfExperience: profile.yearsOfExperience,
        serviceAreas:
          profile.serviceAreas.length > 0 ? profile.serviceAreas : profile.baseArea ? [profile.baseArea] : [],
        dateOfBirth: verification.dateOfBirth,
        age: verification.dateOfBirth ? ageOn(verification.dateOfBirth, this.deps.clock.now()) : null,
        phone: user.phone,
        nin: kyc?.ninMask ?? null,
        workshopAddress: verification.workshop
          ? `${verification.workshop.line}, ${verification.workshop.area}`
          : null,
        idType: verification.idType,
        selfie: kyc?.status ?? null,
        certificates: documents.filter((doc) => doc.kind === 'certificate').length,
      },
      timeline: timeline(profile),
    };
  }

  async submit(userId: string): Promise<ArtisanProfile> {
    const profile = await this.deps.db.transaction(async () => {
      await this.deps.profiles.ensure(userId);
      await this.deps.profiles.lock(userId);
      const facts = await this.facts(userId);
      if (facts.profile.status === 'submitted' || facts.profile.status === 'approved')
        throw applicationLocked();
      const sections = applicationSections(facts);
      if (!allComplete(sections)) {
        throw applicationIncomplete(sectionList(sections).flatMap((section) => section.missing));
      }
      return this.deps.profiles.update(userId, {
        status: 'submitted',
        submittedAt: this.deps.clock.now(),
        rejectionReason: null,
      });
    });
    await this.deps.events.publish('artisans.application_submitted', { userId });
    return profile;
  }

  async progress(userId: string) {
    const facts = await this.facts(userId);
    return {
      status: facts.profile.status,
      identityCheckRequired: facts.kycRequired,
      profileCompleteness: profileCompleteness(facts.profile),
      ...onboardingSteps(facts),
    };
  }
}

// The timeline the artisan sees after submitting: application received, then document review, then the
// verified badge.
function timeline(profile: ArtisanProfile) {
  const reviewed = profile.status === 'approved' || profile.status === 'rejected';
  return [
    {
      key: 'received',
      label: 'Application received',
      at: profile.submittedAt,
      state: profile.submittedAt ? 'done' : 'pending',
    },
    {
      key: 'document_review',
      label: 'Document review',
      at: profile.reviewedAt,
      state: reviewed ? 'done' : profile.status === 'submitted' ? 'in_progress' : 'pending',
    },
    {
      key: 'verified_badge',
      label: 'Verified badge',
      at: profile.verifiedAt,
      state:
        profile.status === 'approved' ? 'done' : profile.status === 'rejected' ? 'action_needed' : 'pending',
      note: 'Usually within 48 hours',
    },
  ];
}
