import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import {
  acceptRequiredTerms,
  bearer,
  seedLegalDocuments,
  signUpVerified,
  verifyPhone,
} from '../../helpers/identity.js';

const LEKKI = {
  label: 'Home',
  state: 'Lagos',
  area: 'Lekki Phase 1',
  line: '12 Admiralty Way',
  landmark: 'Opposite the mall',
  coordinates: { latitude: 6.447812, longitude: 3.472519 },
};

describe('customer location and setup (O3, CH2)', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('walks the setup checklist from new account to ready to post', async () => {
    await seedLegalDocuments(h);
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);

    const fresh = await h.http.get('/api/v1/customers/me/setup').set(auth).expect(200);
    expect(fresh.body.data).toMatchObject({
      requiredDone: 0,
      requiredTotal: 3,
      percent: 0,
      readyToPost: false,
    });
    expect(fresh.body.data.steps.map((s: { key: string }) => s.key)).toEqual([
      'account',
      'location',
      'phone',
      'notifications',
    ]);

    await acceptRequiredTerms(h, user);
    await h.http.post('/api/v1/customers/me/addresses').set(auth).send(LEKKI).expect(201);
    const partial = await h.http.get('/api/v1/customers/me/setup').set(auth).expect(200);
    expect(partial.body.data).toMatchObject({ requiredDone: 2, percent: 67, readyToPost: false });

    await verifyPhone(h, user);
    const ready = await h.http.get('/api/v1/customers/me/setup').set(auth).expect(200);
    expect(ready.body.data).toMatchObject({ requiredDone: 3, percent: 100, readyToPost: true });
    expect(await h.container.customers.api.isReadyToPost(user.userId)).toBe(true);
  });

  it('encrypts the exact address and keeps only a rounded point for matching', async () => {
    const user = await signUpVerified(h);
    const created = await h.http
      .post('/api/v1/customers/me/addresses')
      .set(bearer(user.accessToken))
      .send(LEKKI)
      .expect(201);
    expect(created.body.data).toMatchObject({ ...LEKKI, isDefault: true });

    const row = await h.container.db.prisma.customerAddress.findUniqueOrThrow({
      where: { id: created.body.data.id },
    });
    expect(Buffer.from(row.lineCipher).toString('latin1')).not.toContain('Admiralty');
    expect(row).toMatchObject({ area: 'Lekki Phase 1', approxLatitude: 6.448, approxLongitude: 3.473 });

    expect(await h.container.customers.api.getDefaultLocation(user.userId)).toEqual({
      state: 'Lagos',
      area: 'Lekki Phase 1',
      point: { latitude: 6.448, longitude: 3.473 },
    });
  });

  it('keeps exactly one default as addresses are added, switched and removed', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    const home = await h.http.post('/api/v1/customers/me/addresses').set(auth).send(LEKKI).expect(201);
    const office = await h.http
      .post('/api/v1/customers/me/addresses')
      .set(auth)
      .send({ ...LEKKI, label: 'Office', area: 'Victoria Island', line: '5 Ozumba Mbadiwe' })
      .expect(201);
    expect(office.body.data.isDefault).toBe(false);

    await h.http.put(`/api/v1/customers/me/addresses/${office.body.data.id}/default`).set(auth).expect(200);
    let list = await h.http.get('/api/v1/customers/me/addresses').set(auth).expect(200);
    expect(list.body.data.map((a: { label: string; isDefault: boolean }) => [a.label, a.isDefault])).toEqual([
      ['Office', true],
      ['Home', false],
    ]);

    await h.http.delete(`/api/v1/customers/me/addresses/${office.body.data.id}`).set(auth).expect(204);
    list = await h.http.get('/api/v1/customers/me/addresses').set(auth).expect(200);
    expect(list.body.data).toMatchObject([{ id: home.body.data.id, isDefault: true }]);
  });

  it('updates an address and rejects points outside Nigeria and unknown states', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    const home = await h.http.post('/api/v1/customers/me/addresses').set(auth).send(LEKKI).expect(201);

    const updated = await h.http
      .patch(`/api/v1/customers/me/addresses/${home.body.data.id}`)
      .set(auth)
      .send({ landmark: null, line: '14 Admiralty Way' })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      line: '14 Admiralty Way',
      landmark: null,
      area: 'Lekki Phase 1',
    });

    const london = await h.http
      .patch(`/api/v1/customers/me/addresses/${home.body.data.id}`)
      .set(auth)
      .send({ coordinates: { latitude: 51.5, longitude: -0.12 } })
      .expect(422);
    expect(london.body.code).toBe('location_unsupported');

    await h.http
      .post('/api/v1/customers/me/addresses')
      .set(auth)
      .send({ ...LEKKI, state: 'Atlantis' })
      .expect(422);
  });

  it('hides other customers addresses and caps the address book', async () => {
    const owner = await signUpVerified(h);
    const other = await signUpVerified(h);
    const home = await h.http
      .post('/api/v1/customers/me/addresses')
      .set(bearer(owner.accessToken))
      .send(LEKKI)
      .expect(201);
    await h.http
      .patch(`/api/v1/customers/me/addresses/${home.body.data.id}`)
      .set(bearer(other.accessToken))
      .send({ label: 'Mine now' })
      .expect(404);
    await h.http
      .delete(`/api/v1/customers/me/addresses/${home.body.data.id}`)
      .set(bearer(other.accessToken))
      .expect(404);

    for (let i = 1; i < 10; i += 1) {
      await h.http
        .post('/api/v1/customers/me/addresses')
        .set(bearer(owner.accessToken))
        .send({ ...LEKKI, label: `Place ${i}` })
        .expect(201);
    }
    const capped = await h.http
      .post('/api/v1/customers/me/addresses')
      .set(bearer(owner.accessToken))
      .send(LEKKI)
      .expect(422);
    expect(capped.body.code).toBe('address_limit');
  });

  it('gives a single default when two addresses are added at once', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    await Promise.all([
      h.http.post('/api/v1/customers/me/addresses').set(auth).send(LEKKI).expect(201),
      h.http
        .post('/api/v1/customers/me/addresses')
        .set(auth)
        .send({ ...LEKKI, label: 'Work' })
        .expect(201),
    ]);
    const list = await h.http.get('/api/v1/customers/me/addresses').set(auth).expect(200);
    expect(list.body.data.filter((a: { isDefault: boolean }) => a.isDefault)).toHaveLength(1);
  });

  it('is for customer sessions only', async () => {
    const artisan = await signUpVerified(h, { role: 'artisan' });
    const res = await h.http.get('/api/v1/customers/me/setup').set(bearer(artisan.accessToken)).expect(403);
    expect(res.body.code).toBe('role_required');
  });
});
