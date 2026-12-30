import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { addCaseDocument, fieldOfficer } from '../../helpers/verification.js';

describe('ID, CAC number and address on a verification application', () => {
  let h: Harness;
  let admin: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
  });
  afterAll(() => h.close());

  const details = {
    idType: 'nin',
    idNumber: '12345678901',
    cacNumber: 'rc 1234567',
    address: '12 Allen Avenue, Ikeja, Lagos',
  };
  const put = (owner: SignedInUser, body: object) =>
    h.http.put('/api/v1/verification/me/details').set(bearer(owner.accessToken)).send(body);

  it('keeps the details encrypted and only ever shows the last four of the ID', async () => {
    const { owner } = await liveBusiness(h);
    expect((await put(owner, { ...details, idNumber: '12 34' })).status).toBe(422);
    expect((await put(owner, { ...details, cacNumber: '1234567' })).status).toBe(422);

    // Giving details first opens the draft application.
    const draft = (await put(owner, details).expect(200)).body.data;
    expect(draft).toMatchObject({
      status: 'draft',
      details: { idType: 'nin', idEnding: '8901', cacNumber: 'RC1234567', address: details.address },
    });
    expect(JSON.stringify(draft)).not.toContain('12345678901');

    const row = await h.container.db.prisma.verificationCase.findFirstOrThrow({ where: { id: draft.id } });
    expect(row.detailsCipher).not.toBeNull();
    expect(Buffer.from(row.detailsCipher!).toString('latin1')).not.toContain('12345678901');

    // A business name with no CAC number yet is fine.
    const updated = (
      await put(owner, {
        ...details,
        cacNumber: null,
        idType: 'drivers_licence',
        idNumber: 'ABC12345XY',
      }).expect(200)
    ).body.data;
    expect(updated.details).toMatchObject({ idType: 'drivers_licence', idEnding: '45XY', cacNumber: null });

    await put(owner, details).expect(200);
    for (const kind of ['owner_id', 'business_proof', 'location_proof'])
      await addCaseDocument(h, owner, kind);
    const sent = await h.http
      .post('/api/v1/verification/me/submit')
      .set(bearer(owner.accessToken))
      .expect(200);
    const caseId = sent.body.data.id as string;

    // Admin and the field officer see the same masked details.
    const forAdmin = await h.http
      .get(`/api/v1/admin/verification/cases/${caseId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(forAdmin.body.data.details).toEqual({
      idType: 'nin',
      idEnding: '8901',
      cacNumber: 'RC1234567',
      address: details.address,
    });
    const officer = await fieldOfficer(h, admin);
    const assigned = await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/field-check`)
      .set(bearer(admin.accessToken))
      .send({ needed: true })
      .expect(200);
    expect(assigned.body.data.officer).toMatchObject({ id: officer.userId });
    const forOfficer = await h.http
      .get(`/api/v1/officer/cases/${caseId}`)
      .set(bearer(officer.accessToken))
      .expect(200);
    expect(forOfficer.body.data.details).toMatchObject({ idEnding: '8901', cacNumber: 'RC1234567' });
    expect(JSON.stringify(forOfficer.body.data)).not.toContain('12345678901');

    // Once sent, the details are locked like the documents.
    expect((await put(owner, details)).body.code).toBe('case_status');
  });

  it('only takes details from business applicants', async () => {
    const customer = await signUpVerified(h);
    expect((await put(customer, details)).body.code).toBe('role_required');
  });
});
