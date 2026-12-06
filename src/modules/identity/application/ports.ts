export interface GoogleIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
}

/** Verifies a Google ID token from the client and returns the identity inside it. */
export interface GoogleIdTokenVerifier {
  verify(idToken: string): Promise<GoogleIdentity>;
}
