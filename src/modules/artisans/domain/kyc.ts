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

/** A check that lets the application go forward: passed, or flagged for a human to look at. */
export const kycAllowsSubmission = (check: KycCheck | null): boolean =>
  check !== null && (check.status === 'pending' || check.status === 'clear' || check.status === 'attention');

/** Shows the first four and last three digits, e.g. "4928 •••• 354", as on the review screen (P4). */
export const maskNin = (nin: string): string => `${nin.slice(0, 4)} •••• ${nin.slice(-3)}`;

export const isValidNin = (nin: string): boolean => /^\d{11}$/.test(nin);
