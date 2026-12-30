import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JPEG } from '../../doubles/in-memory-object-storage.js';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, finishedJob, viewJob, workingJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe('disputes and extra-money reports', () => {
  let h: Harness;
  let admin: SignedInUser;
  let artisan: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
    artisan = (
      await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: 'Tunde Bakare', point: NEAR[0], phone: nextPhone() },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  const escrow = (jobId: string) => h.container.payments.api.escrowBalance(jobId);

  async function evidence(user: SignedInUser): Promise<string> {
    const ticket = await h.http
      .post('/api/v1/disputes/uploads')
      .set(bearer(user.accessToken))
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
    return ticket.body.data.key as string;
  }

  const dispute = (customer: SignedInUser, jobId: string, files: string[] = []) =>
    h.http.post('/api/v1/disputes').set(bearer(customer.accessToken)).send({
      jobId,
      reason: 'poor_quality',
      description: 'The sink still leaks every time the tap runs.',
      files,
    });

  const decide = (caseId: string, body: Record<string, unknown>) =>
    h.http
      .post(`/api/v1/admin/disputes/${caseId}/decide`)
      .set(bearer(admin.accessToken))
      .send({ note: 'Checked the photos from both sides.', ...body });

  it('freezes the money, hears the artisan, and splits it the way AskMico decides', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await finishedJob(h, customer, artisan);
    const opened = await dispute(customer, jobId, [await evidence(customer)]).expect(201);
    const caseId = opened.body.data.id as string;
    expect(opened.body.data).toMatchObject({
      kind: 'dispute',
      status: 'awaiting_provider',
      reference: expect.stringMatching(/^DS-/),
      files: [{ fromCustomer: true }],
    });
    expect((await viewJob(h, customer, jobId)).status).toBe('disputed');
    expect((await dispute(customer, jobId)).body.code).toBe('case_exists');

    // Nothing moves while the artisan still has time to respond.
    expect((await decide(caseId, { outcome: 'release' })).body.code).toBe('case_not_ready');

    const mine = await h.http.get('/api/v1/disputes').set(bearer(artisan.accessToken)).expect(200);
    expect(mine.body.data.map((item: { id: string }) => item.id)).toContain(caseId);
    const answered = await h.http
      .post(`/api/v1/disputes/${caseId}/respond`)
      .set(bearer(artisan.accessToken))
      .send({
        response: 'The leak is from a different pipe the customer did not show me.',
        files: [await evidence(artisan)],
      })
      .expect(200);
    expect(answered.body.data).toMatchObject({ status: 'under_review', you: 'provider' });
    expect(answered.body.data.files).toHaveLength(2);

    // The customer adds to their side, and AskMico sees the whole case.
    const added = await h.http
      .post(`/api/v1/disputes/${caseId}/updates`)
      .set(bearer(customer.accessToken))
      .send({ note: 'Here is the pipe again after it leaked overnight.', files: [await evidence(customer)] })
      .expect(201);
    expect(added.body.data.files).toHaveLength(3);
    const seen = await h.http
      .get(`/api/v1/admin/disputes/${caseId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(seen.body.data).toMatchObject({ id: caseId, status: 'under_review' });
    expect(seen.body.data.timeline.map((item: { type: string }) => item.type)).toEqual([
      'dispute_opened',
      'provider_responded',
      'update',
    ]);

    expect((await decide(caseId, { outcome: 'upheld' })).status).toBe(422);
    expect((await decide(caseId, { outcome: 'split', providerKobo: 9_000_000 })).body.code).toBe(
      'split_too_large',
    );
    const decided = await decide(caseId, { outcome: 'split', providerKobo: 2_000_000 }).expect(200);
    expect(decided.body.data).toMatchObject({
      status: 'resolved',
      decision: { outcome: 'split', providerKobo: 2_000_000, customerKobo: 1_000_000, signed: true },
    });
    expect(decided.body.data.timeline.map((item: { type: string }) => item.type)).toEqual([
      'dispute_opened',
      'provider_responded',
      'update',
      'decided',
    ]);
    // Both sides see the decision, without the admin-only fields.
    const theirs = await h.http
      .get(`/api/v1/disputes/${caseId}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(theirs.body.data).toMatchObject({
      you: 'customer',
      status: 'resolved',
      decision: { outcome: 'split', providerKobo: 2_000_000, customerKobo: 1_000_000 },
    });
    expect(theirs.body.data).not.toHaveProperty('decidedBy');
    expect(await escrow(jobId)).toBe(0);
    expect((await viewJob(h, customer, jobId)).status).toBe('completed');
    expect((await decide(caseId, { outcome: 'release' })).body.code).toBe('case_closed');

    // The stored decision checks out against AskMico's signing key.
    const row = await h.container.db.prisma.disputeCase.findUniqueOrThrow({ where: { id: caseId } });
    expect(h.container.crypto.signer.verify(row.record, row.signature!, row.signatureKeyId!)).toBe(true);
    expect(
      h.container.crypto.signer.verify(
        { ...(row.record as object), providerKobo: 3_000_000 },
        row.signature!,
        row.signatureKeyId!,
      ),
    ).toBe(false);
  });

  it("goes to AskMico when the artisan doesn't respond in 24 hours, and can refund all but the fare", async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await finishedJob(h, customer, artisan);
    const caseId = (await dispute(customer, jobId).expect(201)).body.data.id as string;
    try {
      h.clock.advance(25 * 3600);
      await h.container.sweep();
    } finally {
      h.clock.reset();
    }
    const refunded = await decide(caseId, { outcome: 'refund_minus_fare' }).expect(200);
    expect(refunded.body.data).toMatchObject({
      decision: { providerKobo: 500_000, customerKobo: 2_500_000 },
    });
    expect(refunded.body.data.timeline.map((item: { type: string }) => item.type)).toContain(
      'provider_did_not_respond',
    );
    expect(await viewJob(h, customer, jobId)).toMatchObject({
      status: 'cancelled',
      money: { escrowKobo: 0 },
    });
  });

  it('can be raised while work is going on, dropping any open change', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await workingJob(h, customer, artisan);
    await act(h, customer, jobId, '/changes', { description: 'Also fix the bathroom tap.' }).expect(201);
    const caseId = (await dispute(customer, jobId).expect(201)).body.data.id as string;
    expect((await viewJob(h, customer, jobId)).changes[0].status).toBe('withdrawn');

    await h.http
      .post(`/api/v1/disputes/${caseId}/respond`)
      .set(bearer(artisan.accessToken))
      .send({ response: 'Happy to finish the work as agreed.' })
      .expect(200);
    await decide(caseId, { outcome: 'release' }).expect(200);
    expect(await viewJob(h, artisan, jobId)).toMatchObject({ status: 'completed', money: { escrowKobo: 0 } });
  });

  it('keeps extra-money reports between the customer and AskMico', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await workingJob(h, customer, artisan);
    const report = await h.http
      .post('/api/v1/disputes/reports')
      .set(bearer(customer.accessToken))
      .send({
        jobId,
        askedBy: 'Tunde, the plumber',
        amountKobo: 1_000_000,
        askedVia: 'whatsapp',
        details: 'He asked for ₦10,000 cash on WhatsApp before he would continue.',
        files: [await evidence(customer)],
      })
      .expect(201);
    const caseId = report.body.data.id as string;
    expect(report.body.data).toMatchObject({
      kind: 'extra_money',
      status: 'under_review',
      amountKobo: 1_000_000,
    });

    // The artisan can't see the report, and the job carries on.
    await h.http.get(`/api/v1/disputes/${caseId}`).set(bearer(artisan.accessToken)).expect(404);
    const theirs = await h.http.get('/api/v1/disputes').set(bearer(artisan.accessToken)).expect(200);
    expect(theirs.body.data.map((item: { id: string }) => item.id)).not.toContain(caseId);
    expect((await viewJob(h, customer, jobId)).status).toBe('in_progress');

    const queue = await h.http
      .get('/api/v1/admin/disputes?kind=extra_money&status=under_review')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(queue.body.data.map((item: { id: string }) => item.id)).toContain(caseId);
    await h.http
      .post(`/api/v1/admin/disputes/${caseId}/notes`)
      .set(bearer(admin.accessToken))
      .send({ note: 'Called the artisan, who admitted it.' })
      .expect(201);
    expect((await decide(caseId, { outcome: 'release' })).status).toBe(422);
    const upheld = await decide(caseId, { outcome: 'upheld' }).expect(200);
    expect(upheld.body.data).toMatchObject({
      status: 'resolved',
      decision: { outcome: 'upheld', signed: true },
    });
    expect(upheld.body.data.timeline.map((item: { type: string }) => item.type)).toEqual([
      'report_sent',
      'admin_note',
      'decided',
    ]);
  });

  it('only lets the two sides of the job open a case about it, each with their own reasons', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await finishedJob(h, customer, artisan);
    const stranger = await readyCustomer(h);
    await dispute(stranger, jobId).expect(404);
    await h.http
      .post('/api/v1/disputes')
      .set(bearer(artisan.accessToken))
      .send({ jobId, reason: 'poor_quality', description: 'Trying a customer reason as the artisan.' })
      .expect(422);
  });
});
