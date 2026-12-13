import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { totpCode } from '../../../src/shared/crypto/index.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, newPerson, PASSWORD, signUpVerified, verifyPhone } from '../../helpers/identity.js';

describe('account takeover protections', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('drops a password set by an unverified sign-up when the real owner continues with Google', async () => {
    const victimEmail = `owner.${Date.now()}@gmail.com`;
    await h.http
      .post('/api/v1/auth/signup')
      .send(newPerson({ email: victimEmail, password: 'Att4ckerPass', phone: '08035550000' }))
      .expect(201);

    const google = await h.http
      .post('/api/v1/auth/google')
      .send({
        idToken: h.google.issue({
          subject: 'g-owner',
          email: victimEmail,
          emailVerified: true,
          fullName: 'Real Owner',
        }),
      })
      .expect(200);
    expect(google.body.data.status).toBe('authenticated');
    expect(google.body.data.user).toMatchObject({ passwordSet: false, phone: null });

    const attacker = await h.http
      .post('/api/v1/auth/login')
      .send({ email: victimEmail, password: 'Att4ckerPass' })
      .expect(401);
    expect(attacker.body.code).toBe('invalid_credentials');
  });

  it('caps second-step guesses per account, even across fresh sign-in attempts', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    const setup = await h.http.post('/api/v1/auth/two-step/authenticator').set(auth).expect(201);
    await h.http
      .post('/api/v1/auth/two-step/authenticator/confirm')
      .set(auth)
      .send({ code: totpCode(setup.body.data.secret, h.clock.now()) })
      .expect(200);

    const guess = async () => {
      const challenge = await h.http
        .post('/api/v1/auth/login')
        .send({ email: user.email, password: PASSWORD })
        .expect(200);
      return h.http
        .post('/api/v1/auth/login/two-step/verify')
        .send({ challengeToken: challenge.body.data.challengeToken, method: 'totp', code: '000000' });
    };
    // Spread over half an hour so the per-email login limit (10 per 15 minutes) never kicks in.
    for (let i = 0; i < 10; i += 1) {
      if (i > 0 && i % 5 === 0) h.clock.advance(16 * 60);
      expect((await guess()).status).toBe(422);
    }
    h.clock.advance(16 * 60);
    const blocked = await guess();
    expect(blocked.status).toBe(429);
  });

  it('needs the password to change a phone number that receives sign-in codes', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    await verifyPhone(h, user, '08030004567');
    await h.http.put('/api/v1/auth/two-step/sms').set(auth).send({ enabled: true }).expect(200);

    const refused = await h.http
      .post('/api/v1/auth/phone')
      .set(auth)
      .send({ phone: '08039998888' })
      .expect(422);
    expect(refused.body.code).toBe('current_password_incorrect');
    const me = await h.http.get('/api/v1/auth/me').set(auth).expect(200);
    expect(me.body.data).toMatchObject({ phone: '+2348030004567', phoneVerified: true });

    h.clock.advance(61);
    await h.http
      .post('/api/v1/auth/phone')
      .set(auth)
      .send({ phone: '08039998888', currentPassword: PASSWORD })
      .expect(202);
  });

  it('keeps email addresses out of the rate limit table', async () => {
    const person = newPerson();
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    await h.http.post('/api/v1/auth/email/verify').send({ email: person.email, code: '000000' });
    const keys = await h.container.db.prisma.rateLimit.findMany({ select: { key: true } });
    expect(keys.length).toBeGreaterThan(0);
    for (const { key } of keys) expect(key).not.toContain(person.email);
  });
});
