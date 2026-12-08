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
  // The provider's own result, when its status endpoint gives one.
  outcome: KycOutcome | null;
}

// Whoever checks an artisan's identity. Today that is Smile ID, which looks up the NIN and matches it to a
// selfie.
export interface KycProvider {
  submitBiometricKyc(request: BiometricKycRequest): Promise<{ jobId: string }>;
  jobState(jobId: string): Promise<KycJobState>;
  // Checks the signature headers that come with a result callback.
  verifyWebhook(signature: string, timestamp: string): boolean;
}
