import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, seedLegalDocuments, signUpVerified } from '../../helpers/identity.js';

describe('terms acceptance (B7, O1) and support (E1)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('lists the current documents publicly', async () => {
    await seedLegalDocuments(h);
    const res = await h.http.get('/api/v1/legal/documents').expect(200);
    expect(res.body.data.map((d: { kind: string }) => d.kind).sort()).toEqual([
      'community_guidelines',
      'escrow_payments',
      'privacy_policy',
      'terms_of_service',
    ]);
  });

  it('refuses to accept a document that was never opened', async () => {
    const docs = await seedLegalDocuments(h);
    const user = await signUpVerified(h);
    const res = await h.http
      .post('/api/v1/legal/accept')
      .set(bearer(user.accessToken))
      .send({ documentIds: [docs[0]!.id] })
      .expect(422);
    expect(res.body.code).toBe('document_not_opened');
  });

  it('records opens and acceptances, signs each one, and reports when setup can continue', async () => {
    const docs = await seedLegalDocuments(h);
    const user = await signUpVerified(h);
    const required = docs.filter((d) => d.required);

    const before = await h.http.get('/api/v1/legal/status').set(bearer(user.accessToken)).expect(200);
    expect(before.body.data.allRequiredAccepted).toBe(false);

    for (const doc of required) {
      await h.http.post(`/api/v1/legal/documents/${doc.id}/open`).set(bearer(user.accessToken)).expect(204);
    }
    const res = await h.http
      .post('/api/v1/legal/accept')
      .set(bearer(user.accessToken))
      .send({ documentIds: required.map((d) => d.id), marketingOptIn: true })
      .expect(200);
    expect(res.body.data.allRequiredAccepted).toBe(true);
    expect(res.body.data.marketingOptIn).toBe(true);

    const acceptance = await h.container.db.prisma.legalAcceptance.findFirstOrThrow({
      where: { userId: user.userId },
    });
    expect(acceptance.signatureAlgorithm).toBe('ML-DSA-65');
    expect(acceptance.signature).toHaveLength(3309);

    const identity = h.container.identity;
    expect(await identity.api.hasAcceptedRequiredTerms(user.userId)).toBe(true);
  });

  it('detects tampering with a stored acceptance record', async () => {
    const docs = await seedLegalDocuments(h);
    const user = await signUpVerified(h);
    const doc = docs[0]!;
    await h.http.post(`/api/v1/legal/documents/${doc.id}/open`).set(bearer(user.accessToken)).expect(204);
    await h.http
      .post('/api/v1/legal/accept')
      .set(bearer(user.accessToken))
      .send({ documentIds: [doc.id] })
      .expect(200);

    const row = await h.container.db.prisma.legalAcceptance.findFirstOrThrow({
      where: { userId: user.userId },
    });
    const signer = h.container.crypto.signer;
    expect(signer.verify(row.record, row.signature, row.signatureKeyId)).toBe(true);
    const forged = { ...(row.record as Record<string, unknown>), version: 99 };
    expect(signer.verify(forged, row.signature, row.signatureKeyId)).toBe(false);
  });

  it('accepts a support message, stores it encrypted and forwards it to the inbox', async () => {
    const res = await h.http
      .post('/api/v1/support/messages')
      .send({
        email: 'amaka@gmail.com',
        topic: 'no_verification_code',
        message: 'My code never arrived after signing up.',
      })
      .expect(202);
    expect(res.body.data.reference).toMatch(/^[0-9A-F]{8}$/);

    const row = await h.container.db.prisma.supportMessage.findFirstOrThrow();
    expect(Buffer.from(row.bodyCipher).toString('utf8')).not.toContain('never arrived');
    const forwarded = h.mailer.to('support@askmico.test')[0]!;
    expect(forwarded.replyTo).toBe('amaka@gmail.com');
    expect(forwarded.text).toContain('My code never arrived');
  });
});
