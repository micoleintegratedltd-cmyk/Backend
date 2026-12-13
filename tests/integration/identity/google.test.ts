import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, newPerson, PASSWORD, signUpVerified } from '../../helpers/identity.js';

describe('continue with Google (C1, C2)', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  const googleUser = (
    overrides: Partial<{ subject: string; email: string; emailVerified: boolean; fullName: string }> = {},
  ) => ({
    subject: `g-${Math.random().toString(36).slice(2)}`,
    email: `seun.${Date.now()}@gmail.com`,
    emailVerified: true,
    fullName: 'Seun Badmus',
    ...overrides,
  });

  it('starts a sign-up for a new Google account and finishes it with a role (C2)', async () => {
    const identity = googleUser();
    const start = await h.http
      .post('/api/v1/auth/google')
      .send({ idToken: h.google.issue(identity) })
      .expect(200);
    expect(start.body.data).toMatchObject({
      status: 'registration_required',
      email: identity.email,
      fullName: 'Seun Badmus',
    });

    const done = await h.http
      .post('/api/v1/auth/google/complete')
      .send({
        registrationToken: start.body.data.registrationToken,
        role: 'artisan',
        phone: '08030004567',
        agreeToTerms: true,
      })
      .expect(201);
    expect(done.body.data.user).toMatchObject({
      emailVerified: true,
      roles: ['artisan'],
      passwordSet: false,
      phone: '+2348030004567',
    });

    await h.http
      .post('/api/v1/auth/google/complete')
      .send({ registrationToken: start.body.data.registrationToken, role: 'artisan', agreeToTerms: true })
      .expect(410);

    const again = await h.http
      .post('/api/v1/auth/google')
      .send({ idToken: h.google.issue(identity) })
      .expect(200);
    expect(again.body.data.status).toBe('authenticated');
  });

  it('links Google to an existing account with the same email', async () => {
    const user = await signUpVerified(h);
    const res = await h.http
      .post('/api/v1/auth/google')
      .send({ idToken: h.google.issue(googleUser({ email: user.email })) })
      .expect(200);
    expect(res.body.data.status).toBe('authenticated');
    expect(res.body.data.user.id).toBe(user.userId);
    expect(await h.container.db.prisma.oAuthIdentity.count({ where: { userId: user.userId } })).toBe(1);
  });

  it('verifies a pending email account when Google proves the address, dropping its unproven password', async () => {
    const person = newPerson();
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    const res = await h.http
      .post('/api/v1/auth/google')
      .send({ idToken: h.google.issue(googleUser({ email: person.email })) })
      .expect(200);
    expect(res.body.data.user).toMatchObject({ emailVerified: true, passwordSet: false });
    await h.http.post('/api/v1/auth/login').send({ email: person.email, password: PASSWORD }).expect(401);
  });

  it('refuses Google accounts whose email is unverified, and bad tokens', async () => {
    const res = await h.http
      .post('/api/v1/auth/google')
      .send({ idToken: h.google.issue(googleUser({ emailVerified: false })) })
      .expect(403);
    expect(res.body.code).toBe('google_email_unverified');
    await h.http
      .post('/api/v1/auth/google')
      .send({ idToken: 'x'.repeat(40) })
      .expect(401);
  });

  it('expires an unfinished Google sign-up after 15 minutes', async () => {
    const start = await h.http
      .post('/api/v1/auth/google')
      .send({ idToken: h.google.issue(googleUser()) })
      .expect(200);
    h.clock.advance(15 * 60 + 1);
    const res = await h.http
      .post('/api/v1/auth/google/complete')
      .send({ registrationToken: start.body.data.registrationToken, role: 'customer', agreeToTerms: true })
      .expect(410);
    expect(res.body.code).toBe('registration_expired');
  });

  it('lets a Google-only account set its first password with a code sent to its email', async () => {
    const start = await h.http
      .post('/api/v1/auth/google')
      .send({ idToken: h.google.issue(googleUser()) })
      .expect(200);
    const done = await h.http
      .post('/api/v1/auth/google/complete')
      .send({ registrationToken: start.body.data.registrationToken, role: 'customer', agreeToTerms: true })
      .expect(201);
    const auth = bearer(done.body.data.session.accessToken);
    const missing = await h.http
      .post('/api/v1/auth/password/change')
      .set(auth)
      .send({ newPassword: 'N3wPassword!' })
      .expect(422);
    expect(missing.body.code).toBe('setup_code_required');

    await h.http.post('/api/v1/auth/password/setup-code').set(auth).expect(202);
    await h.http
      .post('/api/v1/auth/password/change')
      .set(auth)
      .send({ newPassword: 'N3wPassword!', code: '000000' })
      .expect(422);
    const code = h.mailer.lastCodeFor(start.body.data.email, 'password_setup');
    await h.http
      .post('/api/v1/auth/password/change')
      .set(auth)
      .send({ newPassword: 'N3wPassword!', code })
      .expect(200);
    const again = await h.http.post('/api/v1/auth/password/setup-code').set(auth).expect(422);
    expect(again.body.code).toBe('password_already_set');
    await h.http
      .post('/api/v1/auth/login')
      .send({ email: start.body.data.email, password: 'N3wPassword!' })
      .expect(200);
  });
});
