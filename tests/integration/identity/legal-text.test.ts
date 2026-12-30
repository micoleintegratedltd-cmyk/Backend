import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import {
  acceptRequiredTerms,
  bearer,
  seedLegalDocuments,
  signInAdmin,
  signUpVerified,
  type SignedInUser,
} from '../../helpers/identity.js';

const BODY = `1. Who we are\nAskMico connects customers with verified artisans and holds payments in escrow until the work is done.\n`;

describe('legal documents with their full text', () => {
  let h: Harness;
  let admin: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    await seedLegalDocuments(h);
    admin = await signInAdmin(h);
  });
  afterAll(() => h.close());

  const publish = (user: SignedInUser, body: object) =>
    h.http.post('/api/v1/admin/legal/documents').set(bearer(user.accessToken)).send(body);
  const terms = async () =>
    (
      (await h.http.get('/api/v1/legal/documents').expect(200)).body.data as {
        id: string;
        kind: string;
        version: number;
      }[]
    ).find((doc) => doc.kind === 'terms_of_service')!;

  it('publishes new text as the next version, which everyone has to accept again', async () => {
    const user = await signUpVerified(h);
    await acceptRequiredTerms(h, user);
    const before = await terms();
    expect((await h.http.get(`/api/v1/legal/documents/${before.id}`).expect(200)).body.data.body).toBeNull();

    const input = {
      kind: 'terms_of_service',
      title: 'Terms of Service',
      summary: 'How AskMico works, what you agree to and how escrow protects you.',
      body: BODY,
      required: true,
    };
    expect((await publish(user, input)).status).toBe(403);
    expect((await publish(admin, { ...input, body: 'Too short' })).status).toBe(422);
    const published = (await publish(admin, input).expect(201)).body.data;
    expect(published).toMatchObject({
      kind: 'terms_of_service',
      version: before.version + 1,
      body: BODY.trim(),
    });

    const now = await terms();
    expect(now).toMatchObject({ id: published.id, version: before.version + 1 });
    expect(now).not.toHaveProperty('body');
    expect((await h.http.get(`/api/v1/legal/documents/${now.id}`).expect(200)).body.data.body).toBe(
      BODY.trim(),
    );
    // The old version can still be read.
    expect((await h.http.get(`/api/v1/legal/documents/${before.id}`).expect(200)).body.data.version).toBe(
      before.version,
    );

    const status = await h.http.get('/api/v1/legal/status').set(bearer(user.accessToken)).expect(200);
    expect(status.body.data.allRequiredAccepted).toBe(false);
    await acceptRequiredTerms(h, user);
    const again = await h.http.get('/api/v1/legal/status').set(bearer(user.accessToken)).expect(200);
    expect(again.body.data.allRequiredAccepted).toBe(true);
  });
});
