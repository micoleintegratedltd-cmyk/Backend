import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import { requestMeta } from '../../../shared/http/request-meta.js';
import { ForbiddenError, NotFoundError } from '../../../shared/kernel/index.js';
import type { IdentityServices } from '../application/services.js';
import { RATE_LIMITS } from '../application/policies.js';
import { toUserView } from '../application/views.js';
import type { AuthGuards } from './guards.js';
import * as schema from './schemas.js';

const ACCEPTED = { message: 'If the details match an account, we have sent the next step.' };

// /auth: sign-up, sign-in, sessions, passwords, phone and two-step settings.
export function authRoutes(services: IdentityServices, guards: AuthGuards, limiter: RateLimiter): Router {
  const router = Router();
  const { authenticate } = guards;

  router.post('/signup', limiter.middleware('signup', RATE_LIMITS.signup), async (req, res) => {
    const input = schema.signupSchema.parse(req.body);
    res.status(201).json({ data: await services.registration.signup(input) });
  });

  router.post('/email/verify', limiter.middleware('codes', RATE_LIMITS.codes), async (req, res) => {
    const input = schema.verifyEmailSchema.parse(req.body);
    res.json({ data: await services.registration.verifyEmail(input, requestMeta(req)) });
  });

  router.post('/email/resend', limiter.middleware('codes', RATE_LIMITS.codes), async (req, res) => {
    const input = schema.emailOnlySchema.parse(req.body);
    const dispatch = await services.registration.resendEmailCode(input);
    res.status(202).json({ data: dispatch ?? ACCEPTED });
  });

  router.post('/login', limiter.middleware('login', RATE_LIMITS.login), async (req, res) => {
    const input = schema.loginSchema.parse(req.body);
    res.json({ data: await services.login.login(input, requestMeta(req)) });
  });

  router.post('/login/two-step/sms', limiter.middleware('codes', RATE_LIMITS.codes), async (req, res) => {
    const input = schema.challengeSchema.parse(req.body);
    res.json({ data: await services.flow.sendChallengeSms(input.challengeToken) });
  });

  router.post('/login/two-step/verify', limiter.middleware('codes', RATE_LIMITS.codes), async (req, res) => {
    const input = schema.verifyChallengeSchema.parse(req.body);
    res.json({ data: await services.flow.verifyChallenge(input, requestMeta(req)) });
  });

  router.post('/google', limiter.middleware('login', RATE_LIMITS.login), async (req, res) => {
    const input = schema.googleSignInSchema.parse(req.body);
    res.json({ data: await services.google.signIn(input, requestMeta(req)) });
  });

  router.post('/google/complete', limiter.middleware('signup', RATE_LIMITS.signup), async (req, res) => {
    const input = schema.googleCompleteSchema.parse(req.body);
    res.status(201).json({ data: await services.google.completeRegistration(input, requestMeta(req)) });
  });

  router.post('/token/refresh', limiter.middleware('refresh', RATE_LIMITS.refresh), async (req, res) => {
    const input = schema.refreshSchema.parse(req.body);
    const { userId: _userId, ...session } = await services.sessions.refresh(
      input.refreshToken,
      requestMeta(req),
    );
    res.json({ data: session });
  });

  router.post('/logout', authenticate, async (req, res) => {
    await services.sessions.logout(currentAuth(req));
    res.status(204).end();
  });

  router.post('/logout-all', authenticate, async (req, res) => {
    await services.sessions.logoutEverywhere(currentAuth(req).userId, 'logout_all');
    res.status(204).end();
  });

  router.get('/me', authenticate, async (req, res) => {
    const auth = currentAuth(req);
    const user = await services.users.findById(auth.userId);
    if (!user) throw new NotFoundError('Account');
    const legal = await services.legal.status(auth.userId);
    res.json({
      data: { ...toUserView(user), activeRole: auth.role, termsAccepted: legal.allRequiredAccepted },
    });
  });

  router.put('/session/role', authenticate, async (req, res) => {
    const { role } = schema.roleSchema.parse(req.body);
    const auth = currentAuth(req);
    const user = await services.users.findById(auth.userId);
    if (!user?.hasRole(role))
      throw new ForbiddenError('role_not_held', 'This account does not have that role.');
    await services.sessions.setActiveRole(auth.sessionId, role);
    res.json({ data: { activeRole: role } });
  });

  router.post('/roles', authenticate, async (req, res) => {
    const { role } = schema.roleSchema.parse(req.body);
    res.status(201).json({
      data: { roles: await services.registration.addRole(currentAuth(req), role), activeRole: role },
    });
  });

  router.post(
    '/password/forgot',
    limiter.middleware('forgot', RATE_LIMITS.forgotPassword),
    async (req, res) => {
      const answer = await services.passwords.requestReset(schema.emailOnlySchema.parse(req.body));
      res.status(202).json({ data: { ...ACCEPTED, ...answer } });
    },
  );

  router.post(
    '/password/reset/check',
    limiter.middleware('forgot', RATE_LIMITS.forgotPassword),
    async (req, res) => {
      const { token } = schema.resetCheckSchema.parse(req.body);
      res.json({ data: await services.passwords.checkResetLink(token) });
    },
  );

  router.post(
    '/password/reset',
    limiter.middleware('forgot', RATE_LIMITS.forgotPassword),
    async (req, res) => {
      await services.passwords.resetPassword(schema.resetSchema.parse(req.body));
      res.json({ data: { message: 'Password updated. Log in with your new password.' } });
    },
  );

  router.post(
    '/password/setup-code',
    authenticate,
    limiter.middleware('codes', RATE_LIMITS.codes),
    async (req, res) => {
      res.status(202).json({ data: await services.passwords.sendSetupCode(currentAuth(req)) });
    },
  );

  router.post('/password/change', authenticate, async (req, res) => {
    await services.passwords.changePassword(currentAuth(req), schema.changePasswordSchema.parse(req.body));
    res.json({ data: { message: 'Password updated. Other devices were signed out.' } });
  });

  router.post('/phone', authenticate, limiter.middleware('codes', RATE_LIMITS.codes), async (req, res) => {
    const { phone, currentPassword } = schema.phoneSchema.parse(req.body);
    res.status(202).json({
      data: await services.phone.startVerification(currentAuth(req).userId, phone, currentPassword),
    });
  });

  router.post(
    '/phone/verify',
    authenticate,
    limiter.middleware('codes', RATE_LIMITS.codes),
    async (req, res) => {
      const { code } = schema.codeSchema.parse(req.body);
      res.json({ data: await services.phone.confirm(currentAuth(req).userId, code) });
    },
  );

  router.get('/two-step', authenticate, async (req, res) => {
    res.json({ data: await services.twoStep.view(currentAuth(req).userId) });
  });

  router.put('/two-step/sms', authenticate, async (req, res) => {
    const input = schema.toggleWithPasswordSchema.parse(req.body);
    res.json({ data: await services.twoStep.setSms(currentAuth(req), input.enabled, input.password) });
  });

  router.post('/two-step/authenticator', authenticate, async (req, res) => {
    res.status(201).json({ data: await services.twoStep.beginAuthenticator(currentAuth(req)) });
  });

  router.post('/two-step/authenticator/confirm', authenticate, async (req, res) => {
    const { code } = schema.authenticatorConfirmSchema.parse(req.body);
    res.json({ data: await services.twoStep.confirmAuthenticator(currentAuth(req), code) });
  });

  router.delete('/two-step/authenticator', authenticate, async (req, res) => {
    const { password } = schema.passwordConfirmSchema.parse(req.body ?? {});
    res.json({ data: await services.twoStep.disableAuthenticator(currentAuth(req), password) });
  });

  router.put('/two-step/security-question', authenticate, async (req, res) => {
    const input = schema.securityQuestionSchema.parse(req.body);
    res.json({
      data: await services.twoStep.setSecurityQuestion(currentAuth(req), input.question, input.answer),
    });
  });

  router.put('/two-step/login-alerts', authenticate, async (req, res) => {
    const { enabled } = schema.toggleSchema.parse(req.body);
    res.json({ data: await services.twoStep.setLoginAlerts(currentAuth(req), enabled) });
  });

  return router;
}

// /legal: the current documents, and which ones the user has opened and accepted.
export function legalRoutes(services: IdentityServices, guards: AuthGuards): Router {
  const router = Router();

  router.get('/documents', async (_req, res) => {
    res.json({ data: await services.legal.publicDocuments() });
  });

  // One document with its full text. Older versions stay readable, so people can see what they accepted.
  router.get('/documents/:id', async (req, res) => {
    const { id } = schema.documentParamSchema.parse(req.params);
    res.json({ data: await services.legal.document(id) });
  });

  router.get('/status', guards.authenticate, async (req, res) => {
    res.json({ data: await services.legal.status(currentAuth(req).userId) });
  });

  router.post('/documents/:id/open', guards.authenticate, async (req, res) => {
    const { id } = schema.documentParamSchema.parse(req.params);
    await services.legal.recordOpened(currentAuth(req).userId, id);
    res.status(204).end();
  });

  router.post('/accept', guards.authenticate, async (req, res) => {
    const input = schema.acceptLegalSchema.parse(req.body);
    res.json({ data: await services.legal.accept(currentAuth(req).userId, input, requestMeta(req)) });
  });

  return router;
}

// /admin/legal: publishing new text for a document, as its next version.
export function adminLegalRoutes(services: IdentityServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('catalog'));

  router.post('/documents', async (req, res) => {
    const input = schema.publishLegalSchema.parse(req.body);
    res.status(201).json({ data: await services.legal.publish(input) });
  });

  return router;
}

// /support: the public contact form.
export function supportRoutes(services: IdentityServices, guards: AuthGuards, limiter: RateLimiter): Router {
  const router = Router();
  router.post(
    '/messages',
    limiter.middleware('support', RATE_LIMITS.support),
    guards.optionalAuth,
    async (req, res) => {
      const input = schema.supportSchema.parse(req.body);
      res.status(202).json({ data: await services.support.submit(input, req.auth?.userId ?? null) });
    },
  );
  return router;
}
