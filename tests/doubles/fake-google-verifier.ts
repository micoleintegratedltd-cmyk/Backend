import { UnauthorizedError } from '../../src/shared/kernel/index.js';
import type { GoogleIdentity, GoogleIdTokenVerifier } from '../../src/modules/identity/index.js';

/** Accepts ID tokens registered with `issue`, standing in for Google's signature check. */
export class FakeGoogleVerifier implements GoogleIdTokenVerifier {
  private readonly tokens = new Map<string, GoogleIdentity>();

  issue(identity: GoogleIdentity): string {
    const token = `google-test-token-${identity.subject}-${this.tokens.size}`;
    this.tokens.set(token, identity);
    return token;
  }

  verify(idToken: string): Promise<GoogleIdentity> {
    const identity = this.tokens.get(idToken);
    if (!identity) return Promise.reject(new UnauthorizedError('invalid_google_token', 'Bad token'));
    return Promise.resolve(identity);
  }
}
