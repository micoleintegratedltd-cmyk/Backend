import { needsIdBack, type ArtisanDocument } from './documents.js';
import { kycAllowsSubmission, type KycCheck } from './kyc.js';
import { missingBasicProfileFields, type ArtisanProfile } from './profile.js';
import { missingVerificationFields, type VerificationInfo } from './verification.js';

export interface ApplicationFacts {
  profile: ArtisanProfile;
  verification: VerificationInfo;
  phoneVerified: boolean;
  kyc: KycCheck | null;
  documents: ArtisanDocument[];
}

export interface Section {
  complete: boolean;
  missing: string[];
}

export interface ApplicationSections {
  basicProfile: Section;
  verification: Section;
  documents: Section;
}

const section = (missing: string[]): Section => ({ complete: missing.length === 0, missing });

// The review screen has three parts: the public profile, the personal details, and the documents with the
// selfie check.
export function applicationSections(facts: ApplicationFacts): ApplicationSections {
  const verificationMissing = missingVerificationFields(facts.verification);
  if (!facts.phoneVerified) verificationMissing.push('phone');

  const kinds = new Set(facts.documents.map((doc) => doc.kind));
  const documentsMissing: string[] = [];
  if (!facts.verification.idType) documentsMissing.push('idType');
  if (!kinds.has('id_front')) documentsMissing.push('id_front');
  if (needsIdBack(facts.verification.idType) && !kinds.has('id_back')) documentsMissing.push('id_back');
  if (!kycAllowsSubmission(facts.kyc)) documentsMissing.push('selfie');

  return {
    basicProfile: section(missingBasicProfileFields(facts.profile)),
    verification: section(verificationMissing),
    documents: section(documentsMissing),
  };
}

export const sectionList = (sections: ApplicationSections): Section[] => [
  sections.basicProfile,
  sections.verification,
  sections.documents,
];

export const allComplete = (sections: ApplicationSections): boolean =>
  sectionList(sections).every((s) => s.complete);

export type StepState = 'done' | 'in_progress' | 'action_needed' | 'not_started';

// The four steps a new artisan sees on their home screen.
export function onboardingSteps(facts: ApplicationFacts) {
  const sections = applicationSections(facts);
  const kyc = facts.kyc?.status;
  const status = facts.profile.status;
  const steps: { key: string; label: string; state: StepState }[] = [
    { key: 'email', label: 'Email verified', state: 'done' },
    {
      key: 'basic_profile',
      label: 'Basic profile and service area',
      state: sections.basicProfile.complete ? 'done' : 'not_started',
    },
    {
      key: 'identity_check',
      label: 'Identity check with Smile ID',
      state:
        kyc === 'clear' || kyc === 'attention'
          ? 'done'
          : kyc === 'pending'
            ? 'in_progress'
            : kyc === 'block' || kyc === 'error'
              ? 'action_needed'
              : 'not_started',
    },
    {
      key: 'documents_review',
      label: 'Documents review',
      state:
        status === 'approved'
          ? 'done'
          : status === 'submitted'
            ? 'in_progress'
            : status === 'rejected'
              ? 'action_needed'
              : 'not_started',
    },
  ];
  const done = steps.filter((step) => step.state === 'done').length;
  return { steps, done, total: steps.length, percent: Math.round((done / steps.length) * 100) };
}
