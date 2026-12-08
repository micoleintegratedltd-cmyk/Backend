export type SetupStepKey = 'account' | 'location' | 'phone' | 'notifications';
export type OnboardingStepKey = 'location' | 'profile' | 'preferences' | 'notifications' | 'security';

export interface SetupFacts {
  termsAccepted: boolean;
  hasAddress: boolean;
  phoneVerified: boolean;
  notificationsConfigured: boolean;
  profileSaved: boolean;
  preferencesSaved: boolean;
  twoStepEnabled: boolean;
  onboardingCompleted: boolean;
}

export interface SetupProgress {
  steps: { key: SetupStepKey; label: string; required: boolean; done: boolean }[];
  requiredDone: number;
  requiredTotal: number;
  percent: number;
  readyToPost: boolean;
  onboarding: { completed: boolean; steps: Record<OnboardingStepKey, boolean> };
}

// The "Finish setting up to post a project" checklist, plus where the customer is in the onboarding steps.
export function setupProgress(facts: SetupFacts): SetupProgress {
  const steps = [
    {
      key: 'account',
      label: 'Account created and terms accepted',
      required: true,
      done: facts.termsAccepted,
    },
    { key: 'location', label: 'Add your location', required: true, done: facts.hasAddress },
    { key: 'phone', label: 'Verify your phone number', required: true, done: facts.phoneVerified },
    {
      key: 'notifications',
      label: 'Choose notifications (optional)',
      required: false,
      done: facts.notificationsConfigured,
    },
  ] satisfies SetupProgress['steps'];

  const required = steps.filter((step) => step.required);
  const requiredDone = required.filter((step) => step.done).length;

  return {
    steps,
    requiredDone,
    requiredTotal: required.length,
    percent: Math.round((requiredDone / required.length) * 100),
    readyToPost: requiredDone === required.length,
    onboarding: {
      completed: facts.onboardingCompleted,
      steps: {
        location: facts.hasAddress,
        profile: facts.profileSaved,
        preferences: facts.preferencesSaved,
        notifications: facts.notificationsConfigured,
        security: facts.twoStepEnabled || facts.onboardingCompleted,
      },
    },
  };
}
