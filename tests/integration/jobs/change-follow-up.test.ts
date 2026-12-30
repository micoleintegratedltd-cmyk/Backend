import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, jobPhoto, viewJob, workingJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe("a declined change: the artisan's note and settling the held fare", () => {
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

  it('lets the artisan explain with photos once, before AskMico settles the held fare', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await workingJob(h, customer, artisan);

    // A change the customer asked for and then declined can't be followed up by the artisan.
    await act(h, customer, jobId, '/changes', { description: 'Also fix the bathroom tap.' }).expect(201);
    const small = (await viewJob(h, artisan, jobId)).changes[0].id as string;
    await act(h, artisan, jobId, `/changes/${small}/price`, {
      charges: [{ kind: 'workmanship', label: 'Bathroom tap', amountKobo: 300_000 }],
    }).expect(200);
    await act(h, customer, jobId, `/changes/${small}/decline`, { reason: 'too_expensive' }).expect(200);
    const notMine = await act(h, artisan, jobId, `/changes/${small}/follow-up`, {
      note: 'The tap really does need replacing.',
    });
    expect(notMine.body.code).toBe('follow_up_not_allowed');

    // A big change the artisan found, checked by AskMico and declined: the fare is held.
    await act(h, artisan, jobId, '/changes', {
      description: 'The main pipe is rusted through.',
      charges: [{ kind: 'workmanship', label: 'Replace main pipe', amountKobo: 1_500_000 }],
      photos: [await jobPhoto(h, artisan, jobId)],
    }).expect(201);
    const big = (await viewJob(h, customer, jobId)).changes[1].id as string;
    await h.http
      .post(`/api/v1/admin/jobs/changes/${big}/review`)
      .set(bearer(admin.accessToken))
      .send({ approve: true })
      .expect(200);
    const evidence = await jobPhoto(h, artisan, jobId);
    // Still open, so nothing to follow up yet.
    expect(
      (await act(h, artisan, jobId, `/changes/${big}/follow-up`, { note: 'Too early for this.' })).status,
    ).toBe(409);
    await act(h, customer, jobId, `/changes/${big}/decline`, { reason: 'too_expensive' }).expect(200);

    expect((await act(h, artisan, jobId, `/changes/${big}/follow-up`, { note: 'short' })).status).toBe(422);
    expect(
      (await act(h, customer, jobId, `/changes/${big}/follow-up`, { note: 'I am the customer here.' }))
        .status,
    ).toBe(403);
    const followed = (
      await act(h, artisan, jobId, `/changes/${big}/follow-up`, {
        note: 'I opened the wall and the pipe was rusted through. Photos attached.',
        photos: [evidence],
      }).expect(200)
    ).body.data;
    expect(followed.changes[1]).toMatchObject({
      status: 'declined',
      heldKobo: 500_000,
      followUp: { note: 'I opened the wall and the pipe was rusted through. Photos attached.' },
    });
    expect(followed.files.map((file: { purpose: string }) => file.purpose)).toContain('change_follow_up');
    expect(followed.timeline.at(-1)).toMatchObject({ type: 'change_follow_up', data: { photos: 1 } });

    // Admin sees the note next to the held fare.
    const queue = await h.http.get('/api/v1/admin/jobs/changes').set(bearer(admin.accessToken)).expect(200);
    expect(queue.body.data.find((item: { id: string }) => item.id === big).followUp).toMatchObject({
      note: expect.stringContaining('rusted through'),
    });

    // Only once.
    const again = await act(h, artisan, jobId, `/changes/${big}/follow-up`, {
      note: 'One more thing to add.',
    });
    expect(again.body.code).toBe('follow_up_not_allowed');
  });

  // A big change the artisan found, checked by AskMico and declined by the customer, so the fare is held.
  async function heldFare() {
    const customer = await readyCustomer(h);
    const { jobId } = await workingJob(h, customer, artisan);
    await act(h, artisan, jobId, '/changes', {
      description: 'The main pipe is rusted through.',
      charges: [{ kind: 'workmanship', label: 'Replace main pipe', amountKobo: 1_500_000 }],
      photos: [await jobPhoto(h, artisan, jobId)],
    }).expect(201);
    const changeId = (await viewJob(h, customer, jobId)).changes[0].id as string;
    await h.http
      .post(`/api/v1/admin/jobs/changes/${changeId}/review`)
      .set(bearer(admin.accessToken))
      .send({ approve: true })
      .expect(200);
    await act(h, customer, jobId, `/changes/${changeId}/decline`, { reason: 'too_expensive' }).expect(200);
    return { customer, jobId, changeId };
  }

  const settle = (changeId: string, body: object) =>
    h.http.post(`/api/v1/admin/jobs/changes/${changeId}/settle`).set(bearer(admin.accessToken)).send(body);

  it('lets AskMico split the held fare: the artisan keeps a visit fee and the customer gets the rest', async () => {
    const { customer, jobId, changeId } = await heldFare();
    expect(await h.container.payments.api.escrowBalance(jobId)).toBe(500_000);
    const earnedBefore = (await h.container.payments.api.earnings(artisan.userId, new Date(0))).earnedKobo;

    await settle(changeId, { outcome: 'split' }).expect(422);
    expect((await settle(changeId, { outcome: 'split', providerKobo: 600_000 })).body.code).toBe(
      'split_too_large',
    );
    const settled = await settle(changeId, { outcome: 'split', providerKobo: 200_000 }).expect(200);
    expect(settled.body.data).toMatchObject({
      heldOutcome: 'split',
      heldSettled: { providerKobo: 200_000, customerKobo: 300_000 },
    });
    expect(await h.container.payments.api.escrowBalance(jobId)).toBe(0);
    const earnedAfter = (await h.container.payments.api.earnings(artisan.userId, new Date(0))).earnedKobo;
    expect(earnedAfter - earnedBefore).toBe(200_000);

    const view = await viewJob(h, customer, jobId);
    expect(view.timeline.at(-1)).toMatchObject({
      type: 'held_fare_settled',
      data: { outcome: 'split', providerKobo: 200_000, customerKobo: 300_000 },
    });
    expect((await settle(changeId, { outcome: 'customer' })).body.code).toBe('change_not_open');
  });
});
