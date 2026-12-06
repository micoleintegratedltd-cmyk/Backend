import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signUpVerified } from '../../helpers/identity.js';

describe('log in and sessions (A2–A4)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  const login = (body: Record<string, unknown>, deviceId = 'device-aaaaaaaaaaaaaaaa') =>
    h.http.post('/api/v1/auth/login').set('X-Device-Id', deviceId).send(body);

  it('logs in with the right password and returns opaque tokens', async () => {
    const user = await signUpVerified(h);
    const res = await login({ email: user.email, password: PASSWORD }).expect(200);
    expect(res.body.data.status).toBe('authenticated');
    expect(res.body.data.session.accessToken).toMatch(/^amk_at_[A-Za-z0-9_-]{43}$/);
    expect(res.body.data.session.refreshToken).toMatch(/^amk_rt_[A-Za-z0-9_-]{43}$/);
    expect(res.body.data.roleSelectionRequired).toBe(false);

    const stored = await h.container.db.prisma.session.findMany({ where: { userId: user.userId } });
    for (const row of stored) {
      expect(Buffer.from(row.accessTokenHash).toString('utf8')).not.toContain('amk_at');
    }
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const user = await signUpVerified(h);
    const wrong = await login({ email: user.email, password: 'Wr0ngPassword' }).expect(401);
    const unknown = await login({ email: 'ghost@askmico.test', password: 'Wr0ngPassword' }).expect(401);
    expect(wrong.body.code).toBe('invalid_credentials');
    expect(unknown.body.code).toBe('invalid_credentials');
    expect(wrong.body.detail).toBe(unknown.body.detail);
  });

  it('locks the account for 15 minutes after five wrong passwords', async () => {
    const user = await signUpVerified(h);
    for (let i = 0; i < 4; i++) await login({ email: user.email, password: 'Wr0ngPassword' }).expect(401);
    const locked = await login({ email: user.email, password: 'Wr0ngPassword' }).expect(423);
    expect(locked.body.code).toBe('account_locked');
    await login({ email: user.email, password: PASSWORD }).expect(423);

    h.clock.advance(15 * 60 + 1);
    await login({ email: user.email, password: PASSWORD }).expect(200);
  });

  it('rejects requests without a valid bearer token', async () => {
    await h.http.get('/api/v1/auth/me').expect(401);
    await h.http.get('/api/v1/auth/me').set(bearer('amk_at_not-a-real-token')).expect(401);
  });

  it('expires access tokens after 15 minutes but refreshes them', async () => {
    const user = await signUpVerified(h);
    h.clock.advance(15 * 60 + 1);
    await h.http.get('/api/v1/auth/me').set(bearer(user.accessToken)).expect(401);

    const refreshed = await h.http
      .post('/api/v1/auth/token/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(200);
    await h.http.get('/api/v1/auth/me').set(bearer(refreshed.body.data.accessToken)).expect(200);
  });

  it('rotates refresh tokens and kills the old access token', async () => {
    const user = await signUpVerified(h);
    const refreshed = await h.http
      .post('/api/v1/auth/token/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(200);
    expect(refreshed.body.data.refreshToken).not.toBe(user.refreshToken);
    await h.http.get('/api/v1/auth/me').set(bearer(user.accessToken)).expect(401);
    await h.http.get('/api/v1/auth/me').set(bearer(refreshed.body.data.accessToken)).expect(200);
  });

  it('treats a quick double refresh as a race, not theft', async () => {
    const user = await signUpVerified(h);
    const first = await h.http
      .post('/api/v1/auth/token/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(200);
    const second = await h.http
      .post('/api/v1/auth/token/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(409);
    expect(second.body.code).toBe('refresh_in_progress');
    await h.http.get('/api/v1/auth/me').set(bearer(first.body.data.accessToken)).expect(200);
  });

  it('revokes the whole session family when a rotated refresh token is reused later', async () => {
    const user = await signUpVerified(h);
    const refreshed = await h.http
      .post('/api/v1/auth/token/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(200);
    h.clock.advance(30);
    await h.http.post('/api/v1/auth/token/refresh').send({ refreshToken: user.refreshToken }).expect(401);
    await h.http.get('/api/v1/auth/me').set(bearer(refreshed.body.data.accessToken)).expect(401);
    await h.http
      .post('/api/v1/auth/token/refresh')
      .send({ refreshToken: refreshed.body.data.refreshToken })
      .expect(401);
  });

  it('logs out one session, or every session', async () => {
    const user = await signUpVerified(h);
    const other = await login({ email: user.email, password: PASSWORD }, 'device-bbbbbbbbbbbbbbbb').expect(
      200,
    );

    await h.http.post('/api/v1/auth/logout').set(bearer(user.accessToken)).expect(204);
    await h.http.get('/api/v1/auth/me').set(bearer(user.accessToken)).expect(401);
    await h.http.get('/api/v1/auth/me').set(bearer(other.body.data.session.accessToken)).expect(200);

    await h.http.post('/api/v1/auth/logout-all').set(bearer(other.body.data.session.accessToken)).expect(204);
    await h.http.get('/api/v1/auth/me').set(bearer(other.body.data.session.accessToken)).expect(401);
  });

  it('asks a multi-role user to choose an account type (A2b), then switches roles', async () => {
    const user = await signUpVerified(h, { role: 'customer' });
    await h.http
      .post('/api/v1/auth/roles')
      .set(bearer(user.accessToken))
      .send({ role: 'artisan' })
      .expect(201);

    const res = await login({ email: user.email, password: PASSWORD }).expect(200);
    expect(res.body.data.roleSelectionRequired).toBe(true);
    expect(res.body.data.session.activeRole).toBeNull();
    expect(res.body.data.user.roles.sort()).toEqual(['artisan', 'customer']);

    const token = res.body.data.session.accessToken;
    await h.http.put('/api/v1/auth/session/role').set(bearer(token)).send({ role: 'artisan' }).expect(200);
    const me = await h.http.get('/api/v1/auth/me').set(bearer(token)).expect(200);
    expect(me.body.data.activeRole).toBe('artisan');

    await h.http.put('/api/v1/auth/session/role').set(bearer(token)).send({ role: 'vendor' }).expect(403);
    const direct = await login({ email: user.email, password: PASSWORD, role: 'customer' }).expect(200);
    expect(direct.body.data.session.activeRole).toBe('customer');
  });

  it('keeps the role across a refresh', async () => {
    const user = await signUpVerified(h, { role: 'artisan' });
    const refreshed = await h.http
      .post('/api/v1/auth/token/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(200);
    expect(refreshed.body.data.activeRole).toBe('artisan');
  });
});
