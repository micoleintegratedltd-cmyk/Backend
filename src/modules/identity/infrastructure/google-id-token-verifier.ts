import { OAuth2Client } from 'google-auth-library';
import { UnauthorizedError } from '../../../shared/kernel/index.js';
import type { GoogleIdentity, GoogleIdTokenVerifier } from '../application/ports.js';

/** Verifies Google ID tokens (signature, audience, issuer, expiry) with Google's public keys. */
export class GoogleAuthLibraryVerifier implements GoogleIdTokenVerifier {
  private readonly client = new OAuth2Client();

  constructor(private readonly clientIds: string[]) {}

  async verify(idToken: string): Promise<GoogleIdentity> {
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: this.clientIds });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email) throw new Error('Google token is missing subject or email.');
      return {
        subject: payload.sub,
        email: payload.email,
        emailVerified: payload.email_verified === true,
        fullName: payload.name ?? payload.email.split('@')[0]!,
      };
    } catch {
      throw new UnauthorizedError(
        'invalid_google_token',
        'We could not verify your Google sign-in. Try again.',
      );
    }
  }
}
