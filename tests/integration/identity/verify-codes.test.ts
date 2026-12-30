import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeVerifyCodes } from '../../doubles/fake-verify-codes.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signUpVerified } from '../../helpers/identity.js';

// With Twilio Verify, Twilio makes and checks the codes; our own record still sets the limits.
describe('phone and sign-in codes through Twilio Verify', () => {
  const verify = new FakeVerifyCodes();
  let h: Harness;

  beforeAll(() => {
    h = createHarness({ textCodes: verify });
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('confirms a phone with the code Twilio sent, not one of ours', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    await h.http.post('/api/v1/auth/phone').set(auth).send({ phone: '08034445555' }).expect(202);
    expect(h.sms.sent).toHaveLength(0);

    const wrong = await h.http
      .post('/api/v1/auth/phone/verify')
      .set(auth)
      .send({ code: '999999' })
      .expect(422);
    expect(wrong.body.code).toBe('incorrect_code');
    await h.http
      .post('/api/v1/auth/phone/verify')
      .set(auth)
      .send({ code: verify.codeFor('+2348034445555') })
      .expect(200);
    const me = await h.http.get('/api/v1/auth/me').set(auth).expect(200);
    expect(me.body.data).toMatchObject({ phone: '+2348034445555', phoneVerified: true });
  });

  it('stops accepting tries once our limit is used up, even with the right code', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    await h.http.post('/api/v1/auth/phone').set(auth).send({ phone: '08035556666' }).expect(202);
    const right = verify.codeFor('+2348035556666');
    let last = 422;
    for (let i = 0; i < 10 && last === 422; i++) {
      const res = await h.http.post('/api/v1/auth/phone/verify').set(auth).send({ code: '000000' });
      last = res.status;
      if (res.status !== 422) expect(res.body.code).toBe('code_expired');
    }
    expect(last).not.toBe(422);
    await h.http.post('/api/v1/auth/phone/verify').set(auth).send({ code: right }).expect(410);
  });

  it('signs in with a Twilio code on the SMS step', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    await h.http.post('/api/v1/auth/phone').set(auth).send({ phone: '08036667777' }).expect(202);
    await h.http
      .post('/api/v1/auth/phone/verify')
      .set(auth)
      .send({ code: verify.codeFor('+2348036667777') })
      .expect(200);
    await h.http.put('/api/v1/auth/two-step/sms').set(auth).send({ enabled: true }).expect(200);

    const login = await h.http
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const { challengeToken } = login.body.data as { challengeToken: string };
    await h.http.post('/api/v1/auth/login/two-step/sms').send({ challengeToken }).expect(200);
    await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({ challengeToken, method: 'sms', code: '123123' })
      .expect(422);
    const done = await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({ challengeToken, method: 'sms', code: verify.codeFor('+2348036667777') })
      .expect(200);
    expect(done.body.data.status).toBe('authenticated');
  });
});
