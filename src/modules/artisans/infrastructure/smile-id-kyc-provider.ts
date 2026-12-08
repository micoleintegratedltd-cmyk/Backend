import { createHmac, timingSafeEqual } from 'node:crypto';
import { Consent, SmileID } from '@smileid/usesmileid-nodejs';
import { ServiceUnavailableError } from '../../../shared/kernel/index.js';
import { isKycOutcome } from '../domain/kyc.js';
import type { BiometricKycRequest, KycJobState, KycProvider } from '../application/ports.js';

export interface SmileIdConfig {
  partnerId: string;
  apiKey: string;
  environment: 'sandbox' | 'production';
  callbackUrl: string;
  privacyPolicyUrl: string;
}

const jpeg = (data: Buffer, name: string) => ({ data, filename: `${name}.jpg`, contentType: 'image/jpeg' });

// Talks to Smile ID's V3 API through their official SDK. Nigerian NINs are checked with the NIN_V2 ID type.
export class SmileIdKycProvider implements KycProvider {
  private readonly client: SmileID;

  constructor(private readonly config: SmileIdConfig) {
    this.client = new SmileID({
      partnerId: config.partnerId,
      apiKey: config.apiKey,
      environment: config.environment,
      defaultCallbackUrl: config.callbackUrl,
    });
  }

  async submitBiometricKyc(request: BiometricKycRequest): Promise<{ jobId: string }> {
    const accepted = await this.client.biometricKyc.verify({
      country: 'NG',
      idType: 'NIN_V2',
      idNumber: request.nin,
      userId: request.userId,
      selfieImage: jpeg(request.selfie, 'selfie'),
      livenessImages: request.liveness.map((frame, index) => jpeg(frame, `liveness-${index + 1}`)),
      userDetails: {
        givenNames: request.givenNames,
        lastName: request.lastName,
        email: request.email,
        phoneNumber: request.phone,
      },
      partnerParams: { check_id: request.checkId },
      consent: Consent.granted({
        grantedAt: request.consentedAt,
        noticeLanguage: 'EN',
        noticePrivacyPolicyUrl: this.config.privacyPolicyUrl,
      }),
    });
    if (!accepted.isAccepted || !accepted.jobId) {
      throw new ServiceUnavailableError(
        'kyc_unavailable',
        'Identity checks are unavailable right now. Try again soon.',
      );
    }
    return { jobId: accepted.jobId };
  }

  async jobState(jobId: string): Promise<KycJobState> {
    const status = await this.client.verifications.retrieve(jobId);
    return { complete: status.isComplete, outcome: isKycOutcome(status.status) ? status.status : null };
  }

  // Smile ID signs callbacks as base64(HMAC-SHA256(api key, timestamp + partner id + "sid_request")).
  verifyWebhook(signature: string, timestamp: string): boolean {
    const expected = createHmac('sha256', this.config.apiKey)
      .update(timestamp + this.config.partnerId + 'sid_request')
      .digest();
    const given = Buffer.from(signature, 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}
