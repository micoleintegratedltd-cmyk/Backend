import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalog } from '../../../src/modules/catalog/index.js';
import { JPEG, PDF, PNG } from '../../doubles/in-memory-object-storage.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signUpVerified, verifyPhone, type SignedInUser } from '../../helpers/identity.js';

describe('customer profile, preferences, notifications and account (O4–O7, CA1)', () => {
  let h: Harness;
  let user: SignedInUser;
  let auth: { Authorization: string };

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    await seedCatalog(h.container.db.prisma);
    user = await signUpVerified(h);
    auth = bearer(user.accessToken);
  });
  afterAll(() => h.close());

  const uploadPhoto = async (body: Buffer, contentType = 'image/jpeg') => {
    const ticket = await h.http
      .post('/api/v1/customers/me/profile/photo/upload')
      .set(auth)
      .send({ contentType, size: body.length })
      .expect(201);
    h.storage.put(ticket.body.data.key, body, contentType);
    return ticket.body.data as { key: string; url: string; headers: Record<string, string> };
  };

  it('saves basic details, renames the account and encrypts date of birth and gender', async () => {
    const res = await h.http
      .patch('/api/v1/customers/me/profile')
      .set(auth)
      .send({
        fullName: 'Amaka Obi',
        dateOfBirth: '1994-03-12',
        gender: 'female',
        preferredLanguage: 'english',
        otherLanguages: ['pidgin', 'igbo', 'pidgin'],
      })
      .expect(200);
    expect(res.body.data).toMatchObject({
      fullName: 'Amaka Obi',
      dateOfBirth: '1994-03-12',
      gender: 'female',
      otherLanguages: ['pidgin', 'igbo'],
    });

    const me = await h.http.get('/api/v1/auth/me').set(auth).expect(200);
    expect(JSON.stringify(me.body.data)).toContain('Amaka Obi');

    const row = await h.container.db.prisma.customerProfile.findUniqueOrThrow({
      where: { userId: user.userId },
    });
    expect(Buffer.from(row.dateOfBirthCipher!).toString('latin1')).not.toContain('1994');
  });

  it('refuses under-18s and empty updates', async () => {
    const young = await h.http
      .patch('/api/v1/customers/me/profile')
      .set(auth)
      .send({ dateOfBirth: '2015-01-01' })
      .expect(422);
    expect(young.body.code).toBe('too_young');
    await h.http.patch('/api/v1/customers/me/profile').set(auth).send({}).expect(422);
  });

  it('uploads a photo through a signed URL and swaps out the old one', async () => {
    const first = await uploadPhoto(JPEG);
    expect(first.key).toMatch(new RegExp(`^customers/avatars/${user.userId}/.+\\.jpg$`));
    expect(first.headers['Content-Length']).toBe(String(JPEG.length));

    const attached = await h.http
      .put('/api/v1/customers/me/profile/photo')
      .set(auth)
      .send({ key: first.key })
      .expect(200);
    expect(attached.body.data.photoUrl).toContain(first.key);

    const second = await uploadPhoto(PNG, 'image/png');
    await h.http.put('/api/v1/customers/me/profile/photo').set(auth).send({ key: second.key }).expect(200);
    expect(h.storage.deleted).toContain(first.key);

    await h.http.delete('/api/v1/customers/me/profile/photo').set(auth).expect(204);
    const profile = await h.http.get('/api/v1/customers/me/profile').set(auth).expect(200);
    expect(profile.body.data.photoUrl).toBeNull();
  });

  it('rejects oversized, wrong-type, disguised and foreign uploads', async () => {
    const big = await h.http
      .post('/api/v1/customers/me/profile/photo/upload')
      .set(auth)
      .send({ contentType: 'image/jpeg', size: 6 * 1024 * 1024 })
      .expect(422);
    expect(big.body.code).toBe('upload_invalid');
    await h.http
      .post('/api/v1/customers/me/profile/photo/upload')
      .set(auth)
      .send({ contentType: 'image/gif', size: 100 })
      .expect(422);

    const disguised = await uploadPhoto(PDF);
    const res = await h.http
      .put('/api/v1/customers/me/profile/photo')
      .set(auth)
      .send({ key: disguised.key })
      .expect(422);
    expect(res.body.code).toBe('upload_invalid');
    expect(h.storage.objects.has(disguised.key)).toBe(false);

    const missing = `customers/avatars/${user.userId}/${crypto.randomUUID()}.jpg`;
    const notFound = await h.http
      .put('/api/v1/customers/me/profile/photo')
      .set(auth)
      .send({ key: missing })
      .expect(422);
    expect(notFound.body.code).toBe('upload_not_found');

    const someoneElse = await signUpVerified(h);
    const foreign = await h.http
      .put('/api/v1/customers/me/profile/photo')
      .set(bearer(someoneElse.accessToken))
      .send({ key: (await uploadPhoto(JPEG)).key })
      .expect(422);
    expect(foreign.body.code).toBe('upload_invalid');
  });

  it('stores service preferences against active categories only', async () => {
    const categories = (await h.http.get('/api/v1/catalog/categories').expect(200)).body.data;
    const [plumbing, electrical] = categories;
    const res = await h.http
      .put('/api/v1/customers/me/preferences')
      .set(auth)
      .send({
        categoryIds: [electrical.id, plumbing.id],
        providerTypes: ['individual_artisan'],
        budgetBand: 'from_20k_to_50k',
      })
      .expect(200);
    expect(res.body.data).toMatchObject({
      categories: [{ name: 'Electrical' }, { name: 'Plumbing' }],
      providerTypes: ['individual_artisan'],
      budgetBand: 'from_20k_to_50k',
    });

    const unknown = await h.http
      .put('/api/v1/customers/me/preferences')
      .set(auth)
      .send({ categoryIds: [crypto.randomUUID()] })
      .expect(422);
    expect(unknown.body.code).toBe('category_unavailable');

    await h.container.db.prisma.category.update({ where: { id: electrical.id }, data: { active: false } });
    const after = await h.http.get('/api/v1/customers/me/preferences').set(auth).expect(200);
    expect(after.body.data.categories.map((c: { name: string }) => c.name)).toEqual(['Plumbing']);
  });

  it('saves notification channels and validates quiet hours', async () => {
    const defaults = await h.http.get('/api/v1/customers/me/notifications').set(auth).expect(200);
    expect(defaults.body.data).toMatchObject({ inApp: true, whatsapp: false, configured: false });

    await h.http
      .put('/api/v1/customers/me/notifications')
      .set(auth)
      .send({
        inApp: true,
        email: false,
        sms: true,
        whatsapp: true,
        quietHours: { enabled: true, from: '22:00', to: '22:00' },
      })
      .expect(422);

    const saved = await h.http
      .put('/api/v1/customers/me/notifications')
      .set(auth)
      .send({
        inApp: true,
        email: false,
        sms: true,
        whatsapp: true,
        quietHours: { enabled: true, from: '22:00', to: '07:00' },
      })
      .expect(200);
    expect(saved.body.data).toMatchObject({
      email: false,
      whatsapp: true,
      quietHours: { enabled: true, from: '22:00', to: '07:00' },
      configured: true,
    });
  });

  it('completes onboarding and summarises the account', async () => {
    const categories = (await h.http.get('/api/v1/catalog/categories').expect(200)).body.data;
    await verifyPhone(h, user);
    await h.http
      .post('/api/v1/customers/me/addresses')
      .set(auth)
      .send({ state: 'Lagos', area: 'Lekki Phase 1', line: '12 Admiralty Way' })
      .expect(201);
    await h.http
      .put('/api/v1/customers/me/preferences')
      .set(auth)
      .send({ categoryIds: [categories[0].id] })
      .expect(200);

    const done = await h.http.post('/api/v1/customers/me/onboarding/complete').set(auth).expect(200);
    expect(done.body.data.onboarding).toMatchObject({
      completed: true,
      steps: { location: true, preferences: true, security: true, profile: false },
    });

    const account = await h.http.get('/api/v1/customers/me/account').set(auth).expect(200);
    expect(account.body.data).toMatchObject({
      fullName: 'Amaka Eze',
      email: user.email,
      phoneVerified: true,
      addresses: { count: 1, default: { label: 'Home', area: 'Lekki Phase 1' } },
      servicePreferences: [{ name: 'Plumbing' }],
      notifications: { configured: false },
      security: { twoStepEnabled: false, loginAlerts: true },
    });
    expect(account.body.data.phone).toContain('•••');
    expect(JSON.stringify(account.body.data)).not.toContain('Admiralty');
  });
});
