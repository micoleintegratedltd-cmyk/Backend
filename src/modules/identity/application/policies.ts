// Time limits and counts for the sign-up and sign-in flows. Times are in seconds unless the name says
// otherwise.
export const IDENTITY_POLICY = {
  accessTokenTtl: 15 * 60,
  refreshTokenTtl: 30 * 24 * 60 * 60,
  refreshReuseGrace: 10,
  sessionTouchInterval: 5 * 60,
  codeTtl: 10 * 60,
  codeMaxAttempts: 5,
  codeResendCooldown: 60,
  codeMaxPerHour: 5,
  resetLinkTtl: 30 * 60,
  resetResendCooldown: 60,
  challengeTtl: 10 * 60,
  challengeMaxAttempts: 5,
  trustedDeviceTtl: 30 * 24 * 60 * 60,
  pendingOAuthTtl: 15 * 60,
} as const;

export const RATE_LIMITS = {
  signup: { points: 10, windowSeconds: 60 * 60 },
  login: { points: 30, windowSeconds: 15 * 60 },
  loginPerEmail: { points: 10, windowSeconds: 15 * 60 },
  codes: { points: 30, windowSeconds: 15 * 60 },
  forgotPassword: { points: 10, windowSeconds: 60 * 60 },
  support: { points: 5, windowSeconds: 60 * 60 },
  refresh: { points: 60, windowSeconds: 15 * 60 },
  // Counted per account across every sign-in attempt, so starting new logins doesn't buy more guesses.
  twoStep: { points: 10, windowSeconds: 60 * 60 },
} as const;
