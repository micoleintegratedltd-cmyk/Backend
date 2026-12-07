import type { KycOutcome } from '../domain/kyc.js';

export interface BiometricKycRequest {
  checkId: string;
  userId: string;
  nin: string;
  givenNames: string;
  lastName: string;
  email: string;
  phone: string | null;
  selfie: Buffer;
  liveness: Buffer[];
  consentedAt: Date;
}

export interface KycJobState {
  complete: boolean;
  /** The provider's own verdict when its status endpoint reports one. */
  outcome: KycOutcome | null;
}

/** Identity verification provider (Smile ID Biometric KYC: NIN lookup plus selfie match). */
export interface KycProvider {
  submitBiometricKyc(request: BiometricKycRequest): Promise<{ jobId: string }>;
  jobState(jobId: string): Promise<KycJobState>;
  /** Checks the signature headers sent with a result webhook. */
  verifyWebhook(signature: string, timestamp: string): boolean;
}
