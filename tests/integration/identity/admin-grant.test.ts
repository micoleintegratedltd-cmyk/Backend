import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantAdmin } from '../../../src/modules/identity/index.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, newPerson, signUpVerified } from '../../helpers/identity.js';

describe('granting the admin role', () => {
  let h: Harness;
  beforeAll(async () => {
    h = createHarness();
    await h.reset();
  });
  afterAll(() => h.close());

  const grant = (email: string) => grantAdmin(h.container.db.prisma, h.container.crypto.blindIndex, email);

  it('lets a verified account switch into the admin role', async () => {
    const user = await signUpVerified(h);
    const auth = bearer(user.accessToken);
    await h.http.put('/api/v1/auth/session/role').set(auth).send({ role: 'admin' }).expect(403);

    expect(await grant(`  ${user.email.toUpperCase()} `)).toEqual({
      outcome: 'granted',
      userId: user.userId,
    });
    expect(await grant(user.email)).toEqual({ outcome: 'already_admin', userId: user.userId });

    await h.http.put('/api/v1/auth/session/role').set(auth).send({ role: 'admin' }).expect(200);
    await h.http.get('/api/v1/admin/artisans').set(auth).expect(200);
  });

  it('refuses unknown and unverified accounts', async () => {
    expect(await grant('nobody@askmico.com')).toEqual({ outcome: 'not_found' });
    const person = newPerson();
    await h.http.post('/api/v1/auth/signup').send(person).expect(201);
    expect(await grant(person.email)).toEqual({ outcome: 'not_active' });
  });
});
