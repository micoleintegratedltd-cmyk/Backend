import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, newPerson, PASSWORD } from '../../helpers/identity.js';

describe('sign up and email verification (B1–B6)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('creates a pending account, emails a 6-digit code and masks the address', async () => {
    const person = newPerson({ email: 'seun.badmus@gmail.com', phone: '0803 000 4567' });
    const res = await h.http.post('/api/v1/auth/signup').send(person).expect(201);

    expect(res.body.data).toMatchObject({ emailHint: 's•••••s@gmail.com' });
    expect(new Date(res.body.data.codeExpiresAt).getTime() - Date.now()).toBeGreaterThan(9 * 60 * 1000);
    expect(h.mailer.lastCodeFor(person.email)).toMatch(/^\d{6}$/);

    const row = await h.container.db.prisma.user.findUniqueOrThrow({
      where: { id: res.body.data.userId },
      include: { roles: true },
    });
    expect(row.status).toBe('pending_verification');
    expect(row.roles.map((r) => r.role)).toEqual(['customer']);
    expect(Buffer.from(row.emailCipher).toString('utf8')).not.toContain('seun');
    expect(Buffer.from(row.phoneCipher!).toString('utf8')).not.toContain('4567');
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('rejects a duplicate email regardless of case', async () => {
    const person = newPerson();
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    const res = await h.http
      .post('/api/v1/auth/signup')
      .send({ ...person, email: person.email.toUpperCase() })
      .expect(409);
    expect(res.body.code).toBe('email_taken');
  });

  it('lists every broken password rule', async () => {
    const res = await h.http
      .post('/api/v1/auth/signup')
      .send(newPerson({ password: 'short' }))
      .expect(422);
    expect(res.body.errors.map((e: { message: string }) => e.message)).toEqual([
      'Use at least 8 characters.',
      'Include a number.',
      'Include an uppercase letter.',
    ]);
  });

  it('requires agreeing to the terms and a role that is open for sign-up', async () => {
    await h.http
      .post('/api/v1/auth/signup')
      .send(newPerson({ agreeToTerms: false }))
      .expect(422);
    await h.http
      .post('/api/v1/auth/signup')
      .send(newPerson({ role: 'admin' }))
      .expect(422);
  });

  it('verifies the code, activates the account and signs the user in', async () => {
    const person = newPerson({ role: 'artisan' });
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    const res = await h.http
      .post('/api/v1/auth/email/verify')
      .send({ email: person.email, code: h.mailer.lastCodeFor(person.email) })
      .expect(200);

    expect(res.body.data.status).toBe('authenticated');
    expect(res.body.data.session.activeRole).toBe('artisan');
    expect(res.body.data.user).toMatchObject({
      email: person.email,
      emailVerified: true,
      roles: ['artisan'],
    });

    const me = await h.http.get('/api/v1/auth/me').set(bearer(res.body.data.session.accessToken)).expect(200);
    expect(me.body.data).toMatchObject({ activeRole: 'artisan', termsAccepted: true });
  });

  it('counts down attempts on a wrong code and expires the code after five', async () => {
    const person = newPerson();
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    const right = h.mailer.lastCodeFor(person.email);
    const wrong = right === '000000' ? '111111' : '000000';

    const first = await h.http
      .post('/api/v1/auth/email/verify')
      .send({ email: person.email, code: wrong })
      .expect(422);
    expect(first.body).toMatchObject({
      code: 'incorrect_code',
      errors: [{ message: '4 attempts remaining.' }],
    });
    for (let i = 0; i < 3; i++)
      await h.http.post('/api/v1/auth/email/verify').send({ email: person.email, code: wrong });
    await h.http.post('/api/v1/auth/email/verify').send({ email: person.email, code: wrong }).expect(410);
    await h.http.post('/api/v1/auth/email/verify').send({ email: person.email, code: right }).expect(410);
  });

  it('expires codes after 10 minutes', async () => {
    const person = newPerson();
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    h.clock.advance(10 * 60 + 1);
    const res = await h.http
      .post('/api/v1/auth/email/verify')
      .send({ email: person.email, code: h.mailer.lastCodeFor(person.email) })
      .expect(410);
    expect(res.body.code).toBe('code_expired');
  });

  it('enforces the resend cooldown and invalidates the previous code', async () => {
    const person = newPerson();
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    const firstCode = h.mailer.lastCodeFor(person.email);

    const tooSoon = await h.http.post('/api/v1/auth/email/resend').send({ email: person.email }).expect(429);
    expect(Number(tooSoon.headers['retry-after'])).toBeGreaterThan(0);

    h.clock.advance(61);
    await h.http.post('/api/v1/auth/email/resend').send({ email: person.email }).expect(202);
    const secondCode = h.mailer.lastCodeFor(person.email);
    if (secondCode !== firstCode) {
      await h.http
        .post('/api/v1/auth/email/verify')
        .send({ email: person.email, code: firstCode })
        .expect(422);
    }
    await h.http
      .post('/api/v1/auth/email/verify')
      .send({ email: person.email, code: secondCode })
      .expect(200);
  });

  it('answers a resend for an unknown email without revealing it', async () => {
    const res = await h.http
      .post('/api/v1/auth/email/resend')
      .send({ email: 'nobody@askmico.test' })
      .expect(202);
    expect(res.body.data.message).toContain('If the details match');
    expect(h.mailer.sent).toHaveLength(0);
  });

  it('blocks login until the email is verified', async () => {
    const person = newPerson();
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    const res = await h.http
      .post('/api/v1/auth/login')
      .send({ email: person.email, password: PASSWORD })
      .expect(403);
    expect(res.body.code).toBe('email_not_verified');
  });

  it('publishes identity.user_registered for other modules', async () => {
    const seen: unknown[] = [];
    h.container.events.subscribe('identity.user_registered', (event) => {
      seen.push(event);
    });
    const person = newPerson({ role: 'artisan', fullName: 'Seun Badmus' });
    const res = await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    expect(seen).toContainEqual({ userId: res.body.data.userId, fullName: 'Seun Badmus', role: 'artisan' });
  });
});
