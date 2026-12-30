import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EmailSmsSender } from '../../../src/shared/sms/index.js';
import { InMemoryMailer } from '../../doubles/in-memory-mailer.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signUpVerified, verifyPhone } from '../../helpers/identity.js';

describe('when a text message cannot be sent', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('says SMS is unavailable and lets the person try the phone code again straight away', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    h.sms.fail();

    const failed = await h.http
      .post('/api/v1/auth/phone')
      .set(auth)
      .send({ phone: '08031112222' })
      .expect(503);
    expect(failed.body.code).toBe('sms_unavailable');
    const me = await h.http.get('/api/v1/auth/me').set(auth).expect(200);
    expect(me.body.data.phone).toBeNull();

    h.sms.clear();
    await h.http.post('/api/v1/auth/phone').set(auth).send({ phone: '08031112222' }).expect(202);
    const code = h.sms.lastCodeFor('+2348031112222');
    await h.http.post('/api/v1/auth/phone/verify').set(auth).send({ code }).expect(200);
  });

  it('leaves a sign-in waiting on its SMS step ready for another try', async () => {
    const user = await signUpVerified(h);
    await verifyPhone(h, user, '08032223333');
    await h.http.put('/api/v1/auth/two-step/sms').set(bearer(user.accessToken)).send({ enabled: true });

    const login = await h.http
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const { challengeToken } = login.body.data as { challengeToken: string };

    h.sms.fail();
    const failed = await h.http.post('/api/v1/auth/login/two-step/sms').send({ challengeToken }).expect(503);
    expect(failed.body.code).toBe('sms_unavailable');

    h.sms.clear();
    await h.http.post('/api/v1/auth/login/two-step/sms').send({ challengeToken }).expect(200);
    const code = h.sms.lastCodeFor('+2348032223333');
    const done = await h.http
      .post('/api/v1/auth/login/two-step/verify')
      .send({ challengeToken, method: 'sms', code })
      .expect(200);
    expect(done.body.data.status).toBe('authenticated');
  });
});

describe('sending codes by email on a test server', () => {
  it('emails codes to the account and drops notices', async () => {
    const mailer = new InMemoryMailer();
    const sender = new EmailSmsSender(
      mailer,
      (userId) => Promise.resolve(userId === 'u1' ? 'ada@example.com' : null),
      pino({ level: 'silent' }),
    );

    await sender.send({ to: '+2348030000000', body: 'Your code is 123456', userId: 'u1', kind: 'code' });
    await sender.send({ to: '+2348030000000', body: 'Job update', userId: 'u1', kind: 'notice' });

    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: 'ada@example.com' });
    expect(mailer.sent[0]!.text).toContain('123456');
    await expect(
      sender.send({ to: '+2348030000000', body: 'Your code is 1', userId: 'nobody', kind: 'code' }),
    ).rejects.toMatchObject({ code: 'sms_unavailable' });

    // An email the mail service refuses is the same as a text that can't be sent.
    const refusing = new EmailSmsSender(
      { send: () => Promise.reject(new Error('Resend rejected the email')) },
      () => Promise.resolve('ada@example.com'),
      pino({ level: 'silent' }),
    );
    await expect(
      refusing.send({ to: '+2348030000000', body: 'Your code is 1', userId: 'u1', kind: 'code' }),
    ).rejects.toMatchObject({ code: 'sms_unavailable' });
  });
});
