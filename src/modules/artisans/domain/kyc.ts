export const KYC_OUTCOMES = ['clear', 'attention', 'block', 'error'] as const;
export type KycOutcome = (typeof KYC_OUTCOMES)[number];
export type KycStatus = 'pending' | KycOutcome;

export interface KycCheck {
  id: string;
  userId: string;
  smileJobId: string | null;
  status: KycStatus;
  reason: string | null;
  message: string | null;
  ninMask: string;
  submittedAt: Date;
  completedAt: Date | null;
}

export const isKycOutcome = (value: unknown): value is KycOutcome =>
  typeof value === 'string' && (KYC_OUTCOMES as readonly string[]).includes(value);

// Results that let the application move forward: a pass, or a flag for a person to look at.
export const kycAllowsSubmission = (check: KycCheck | null): boolean =>
  check !== null && (check.status === 'pending' || check.status === 'clear' || check.status === 'attention');

// Shows the first four and last three digits, like "4928 •••• 354", the way the review screen displays it.
export const maskNin = (nin: string): string => `${nin.slice(0, 4)} •••• ${nin.slice(-3)}`;

export const isValidNin = (nin: string): boolean => /^\d{11}$/.test(nin);
