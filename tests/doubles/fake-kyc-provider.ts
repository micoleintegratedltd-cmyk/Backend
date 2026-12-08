import { createHmac } from 'node:crypto';
import type { BiometricKycRequest, KycJobState, KycProvider } from '../../src/modules/artisans/index.js';

const API_KEY = 'smile-test-key';
const PARTNER_ID = '2024';

// Keeps track of submitted jobs and signs callbacks the same way Smile ID does.
export class FakeKycProvider implements KycProvider {
  readonly submitted: BiometricKycRequest[] = [];
  readonly states = new Map<string, KycJobState>();
  failNext = false;

  submitBiometricKyc(request: BiometricKycRequest): Promise<{ jobId: string }> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('smile id is down'));
    }
    this.submitted.push(request);
    const jobId = `job-${this.submitted.length}`;
    this.states.set(jobId, { complete: false, outcome: null });
    return Promise.resolve({ jobId });
  }

  jobState(jobId: string): Promise<KycJobState> {
    return Promise.resolve(this.states.get(jobId) ?? { complete: false, outcome: null });
  }

  verifyWebhook(signature: string, timestamp: string): boolean {
    return signature === FakeKycProvider.sign(timestamp);
  }

  finish(jobId: string, outcome: KycJobState['outcome']): void {
    this.states.set(jobId, { complete: true, outcome });
  }

  static sign(timestamp: string): string {
    return createHmac('sha256', API_KEY)
      .update(timestamp + PARTNER_ID + 'sid_request')
      .digest('base64');
  }

  clear(): void {
    this.submitted.length = 0;
    this.states.clear();
    this.failNext = false;
  }
}
