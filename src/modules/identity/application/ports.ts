export interface GoogleIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
}

// Checks a Google ID token sent by the app and returns who it belongs to.
export interface GoogleIdTokenVerifier {
  verify(idToken: string): Promise<GoogleIdentity>;
}
