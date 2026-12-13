import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { totpCode } from '../../../src/shared/crypto/index.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signUpVerified, type SignedInUser } from '../../helpers/identity.js';

const PHONE = '+2348030004567';
const DEVICE_A = 'device-aaaaaaaaaaaaaaaa';
const DEVICE_B = 'device-bbbbbbbbbbbbbbbb';

describe('phone verification, two-step verification and login alerts (O7, AC1)', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  const login = (user: SignedInUser, deviceId: string) =>
    h.http
      .post('/api/v1/auth/login')
      .set('X-Device-Id', deviceId)
      .send({ email: user.email, password: PASSWORD });

  async function verifyPhone(user: SignedInUser) {
    await h.http
      .post('/api/v1/auth/phone')
      .set(bearer(user.accessToken))
      .send({ phone: '0803 000 4567' })
      .expect(202);
    await h.http
      .post('/api/v1/auth/phone/verify')
      .set(bearer(user.accessToken))
      .send({ code: h.sms.lastCodeFor(PHONE) })
      .expect(200);
  }

  it('verifies a phone number by SMS and blocks it for other accounts', async () => {
    const user = await signUpVerified(h);
    const start = await h.http
      .post('/api/v1/auth/phone')
      .set(bearer(user.accessToken))
      .send({ phone: '0803 000 4567' })
      .expect(202);
    expect(start.body.data.sentTo).toBe('+234 803 ••• 4567');
    await h.http
      .post('/api/v1/auth/phone/verify')
      .set(bearer(user.accessToken))
      .send({ code: h.sms.lastCodeFor(PHONE) })
      .expect(200);
    const me = await h.http.get('/api/v1/auth/me').set(bearer(user.accessToken)).expect(200);
    expect(me.body.data).toMatchObject({ phone: PHONE, phoneVerified: true });

    const other = await signUpVerified(h);
    const taken = await h.http
      .post('/api/v1/auth/phone')
      .set(bearer(other.accessToken))
      .send({ phone: PHONE })
      .expect(409);
    expect(taken.body.code).toBe('phone_taken');
  });

  it('requires a verified phone before SMS codes can be turned on', async () => {
    const user = await signUpVerified(h);
    const settings = await h.http.get('/api/v1/auth/two-step').set(bearer(user.accessToken)).expect(200);
    expect(settings.body.data).toMatchObject({
      sms: { enabled: false, phone: null, available: false },
      authenticatorApp: { enabled: false },
      securityQuestion: { set: false },
    });
    const res = await h.http
      .put('/api/v1/auth/two-step/sms')
      .set(bearer(user.accessToken))
      .send({ enabled: true })
      .expect(422);
    expect(res.body.code).toBe('phone_not_verified');
  });

  it('challenges a new device with an SMS code and remembers a trusted device', async () => {
    const user = await signUpVerified(h);
    await verifyPhone(user);
    await h.http
      .put('/api/v1/auth/two-step/sms')
      .set(bearer(user.accessToken))
      .send({ enabled: true })
      .expect(200);

    const first = await login(user, DEVICE_A).expect(200);
    expect(first.body.data).toMatchObject({
      status: 'two_step_required',
      methods: ['sms'],
      phoneHint: '+234 803 ••• 4567',
    });
    const challengeToken = first.body.data.challengeToken;

    await h.http.post('/api/v1/auth/login/two-step/sms').send({ challengeToken }).expect(200);
    const wrong = await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({
        challengeToken,
        method: 'sms',
        code: '000000' === h.sms.lastCodeFor(PHONE) ? '111111' : '000000',
      })
      .expect(422);
    expect(wrong.body.code).toBe('incorrect_code');

    const ok = await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .set('X-Device-Id', DEVICE_A)
      .send({ challengeToken, method: 'sms', code: h.sms.lastCodeFor(PHONE), trustDevice: true })
      .expect(200);
    expect(ok.body.data.status).toBe('authenticated');

    await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({ challengeToken, method: 'sms', code: '123456' })
      .expect(410);
    expect((await login(user, DEVICE_A).expect(200)).body.data.status).toBe('authenticated');
    expect((await login(user, DEVICE_B).expect(200)).body.data.status).toBe('two_step_required');
  });

  it('sets up an authenticator app and rejects a replayed code', async () => {
    const user = await signUpVerified(h);
    const setup = await h.http
      .post('/api/v1/auth/two-step/authenticator')
      .set(bearer(user.accessToken))
      .expect(201);
    expect(setup.body.data.otpauthUri).toContain('otpauth://totp/AskMico');
    const secret: string = setup.body.data.secret;

    await h.http
      .post('/api/v1/auth/two-step/authenticator/confirm')
      .set(bearer(user.accessToken))
      .send({ code: totpCode(secret, h.clock.now()) })
      .expect(200);

    h.clock.advance(60);
    const challenge = await login(user, DEVICE_B).expect(200);
    expect(challenge.body.data.methods).toEqual(['totp']);
    const code = totpCode(secret, h.clock.now());
    await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({ challengeToken: challenge.body.data.challengeToken, method: 'totp', code })
      .expect(200);

    const replay = await login(user, DEVICE_B).expect(200);
    await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({ challengeToken: replay.body.data.challengeToken, method: 'totp', code })
      .expect(422);
  });

  it('accepts the security question as a fallback and needs the password to disable protection', async () => {
    const user = await signUpVerified(h);
    const setup = await h.http
      .post('/api/v1/auth/two-step/authenticator')
      .set(bearer(user.accessToken))
      .expect(201);
    await h.http
      .post('/api/v1/auth/two-step/authenticator/confirm')
      .set(bearer(user.accessToken))
      .send({ code: totpCode(setup.body.data.secret, h.clock.now()) })
      .expect(200);
    await h.http
      .put('/api/v1/auth/two-step/security-question')
      .set(bearer(user.accessToken))
      .send({ question: 'What town were you born in?', answer: 'Ikeja' })
      .expect(200);

    const challenge = await login(user, DEVICE_B).expect(200);
    expect(challenge.body.data.methods).toEqual(['totp', 'security_question']);
    await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({
        challengeToken: challenge.body.data.challengeToken,
        method: 'security_question',
        code: '  IKEJA ',
      })
      .expect(200);

    await h.http
      .delete('/api/v1/auth/two-step/authenticator')
      .set(bearer(user.accessToken))
      .send({ password: 'Wr0ngPassword' })
      .expect(422);
    const off = await h.http
      .delete('/api/v1/auth/two-step/authenticator')
      .set(bearer(user.accessToken))
      .send({ password: PASSWORD })
      .expect(200);
    expect(off.body.data.authenticatorApp.enabled).toBe(false);
  });

  it('locks a challenge after five wrong codes', async () => {
    const user = await signUpVerified(h);
    const setup = await h.http
      .post('/api/v1/auth/two-step/authenticator')
      .set(bearer(user.accessToken))
      .expect(201);
    await h.http
      .post('/api/v1/auth/two-step/authenticator/confirm')
      .set(bearer(user.accessToken))
      .send({ code: totpCode(setup.body.data.secret, h.clock.now()) })
      .expect(200);
    const { challengeToken } = (await login(user, DEVICE_B).expect(200)).body.data;
    for (let i = 0; i < 4; i++) {
      await h.http
        .post('/api/v1/auth/login/two-step/verify')
        .send({ challengeToken, method: 'totp', code: '000000' })
        .expect(422);
    }
    const last = await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({ challengeToken, method: 'totp', code: '000000' })
      .expect(410);
    expect(last.body.code).toBe('login_challenge_expired');
  });

  it('emails a login alert for a new device, but not for a known one or when alerts are off', async () => {
    const user = await signUpVerified(h);
    await login(user, DEVICE_A).expect(200);
    const alerts = () => h.mailer.to(user.email).filter((m) => m.subject.startsWith('New sign-in'));
    expect(alerts()).toHaveLength(1);

    await login(user, DEVICE_A).expect(200);
    expect(alerts()).toHaveLength(1);

    await h.http
      .put('/api/v1/auth/two-step/login-alerts')
      .set(bearer(user.accessToken))
      .send({ enabled: false })
      .expect(200);
    await login(user, DEVICE_B).expect(200);
    expect(alerts()).toHaveLength(1);
  });
});
