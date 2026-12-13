import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signUpVerified } from '../../helpers/identity.js';

describe('forgot and change password (D1–D5, AC4)', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  const forgot = (email: string) => h.http.post('/api/v1/auth/password/forgot').send({ email });

  it('answers the same for unknown emails and sends nothing', async () => {
    const res = await forgot('ghost@askmico.test').expect(202);
    expect(res.body.data.message).toContain('If the details match');
    const known = await forgot((await signUpVerified(h)).email).expect(202);
    expect(Object.keys(known.body.data)).toEqual(Object.keys(res.body.data));
    expect(res.body.data.resendAvailableAt).toBe(new Date(h.clock.now().getTime() + 60_000).toISOString());
    h.mailer.clear();
    await forgot('ghost@askmico.test').expect(202);
    expect(h.mailer.sent).toHaveLength(0);
  });

  it('emails a single-use reset link that works for 30 minutes', async () => {
    const user = await signUpVerified(h);
    await forgot(user.email).expect(202);
    const token = h.mailer.lastResetTokenFor(user.email);
    expect(token).toMatch(/^amk_pr_/);

    await h.http.post('/api/v1/auth/password/reset/check').send({ token }).expect(200);
    await h.http
      .post('/api/v1/auth/password/reset')
      .send({ token, newPassword: 'Brand9NewPass' })
      .expect(200);

    await h.http.post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD }).expect(401);
    await h.http
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'Brand9NewPass' })
      .expect(200);

    const reused = await h.http
      .post('/api/v1/auth/password/reset')
      .send({ token, newPassword: 'Another9Pass' })
      .expect(410);
    expect(reused.body.code).toBe('reset_link_expired');
    expect(h.mailer.to(user.email).some((m) => m.subject.includes('password was changed'))).toBe(true);
  });

  it('signs out every session after a reset', async () => {
    const user = await signUpVerified(h);
    await forgot(user.email).expect(202);
    await h.http
      .post('/api/v1/auth/password/reset')
      .send({ token: h.mailer.lastResetTokenFor(user.email), newPassword: 'Brand9NewPass' })
      .expect(200);
    await h.http.get('/api/v1/auth/me').set(bearer(user.accessToken)).expect(401);
    await h.http.post('/api/v1/auth/token/refresh').send({ refreshToken: user.refreshToken }).expect(401);
  });

  it('shows the expired-link state (D5) after 30 minutes', async () => {
    const user = await signUpVerified(h);
    await forgot(user.email).expect(202);
    h.clock.advance(30 * 60 + 1);
    const res = await h.http
      .post('/api/v1/auth/password/reset/check')
      .send({ token: h.mailer.lastResetTokenFor(user.email) })
      .expect(410);
    expect(res.body.code).toBe('reset_link_expired');
  });

  it('rejects unknown links, weak passwords and reused passwords', async () => {
    const user = await signUpVerified(h);
    await h.http
      .post('/api/v1/auth/password/reset/check')
      .send({ token: 'amk_pr_unknownunknownunknown' })
      .expect(400);

    await forgot(user.email).expect(202);
    const token = h.mailer.lastResetTokenFor(user.email);
    await h.http.post('/api/v1/auth/password/reset').send({ token, newPassword: 'weak' }).expect(422);
    const reused = await h.http
      .post('/api/v1/auth/password/reset')
      .send({ token, newPassword: PASSWORD })
      .expect(422);
    expect(reused.body.code).toBe('password_reused');
  });

  it('only sends one reset email a minute', async () => {
    const user = await signUpVerified(h);
    await forgot(user.email).expect(202);
    await forgot(user.email).expect(202);
    expect(h.mailer.to(user.email).filter((m) => m.tag === 'password_reset')).toHaveLength(1);
    h.clock.advance(61);
    await forgot(user.email).expect(202);
    expect(h.mailer.to(user.email).filter((m) => m.tag === 'password_reset')).toHaveLength(2);
  });

  it('changes the password, keeps this session and ends the others', async () => {
    const user = await signUpVerified(h);
    const other = await h.http
      .post('/api/v1/auth/login')
      .set('X-Device-Id', 'device-cccccccccccccccc')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);

    const wrong = await h.http
      .post('/api/v1/auth/password/change')
      .set(bearer(user.accessToken))
      .send({ currentPassword: 'Wr0ngPassword', newPassword: 'Brand9NewPass' })
      .expect(422);
    expect(wrong.body.code).toBe('current_password_incorrect');

    await h.http
      .post('/api/v1/auth/password/change')
      .set(bearer(user.accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'Brand9NewPass' })
      .expect(200);
    await h.http.get('/api/v1/auth/me').set(bearer(user.accessToken)).expect(200);
    await h.http.get('/api/v1/auth/me').set(bearer(other.body.data.session.accessToken)).expect(401);
  });
});
