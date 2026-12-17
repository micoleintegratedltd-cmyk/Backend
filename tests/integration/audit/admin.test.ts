import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, openJob, paidJob, quoteBody } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe('admin back office', () => {
  let h: Harness;
  let admin: SignedInUser;
  let artisan: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
    ({ artisan } = await verifiedArtisan(
      h,
      { categorySlug: 'plumbing', fullName: 'Tunde Plumber', point: NEAR[0], phone: nextPhone() },
      admin,
    ));
  });
  afterAll(() => h.close());

  const asAdmin = (url: string) => h.http.get(`/api/v1${url}`).set(bearer(admin.accessToken));

  it('finds a booking by its reference and shows the whole thing to an admin only', async () => {
    const customer = await readyCustomer(h, 'Chiamaka Obi');
    const { jobId } = await paidJob(h, customer, artisan);
    const reference = `JB-${jobId.replaceAll('-', '').slice(-8).toUpperCase()}`;

    const found = await asAdmin(`/admin/jobs?reference=${reference}`).expect(200);
    expect(found.body.data).toHaveLength(1);
    expect(found.body.data[0]).toMatchObject({
      id: jobId,
      reference,
      status: 'scheduling',
      customer: { id: customer.userId, name: 'Chiamaka Obi' },
      provider: { id: artisan.userId, name: 'Tunde Plumber' },
      escrowKobo: 3_000_000,
    });
    const byTail = await asAdmin(`/admin/jobs?reference=${reference.slice(-8).toLowerCase()}`).expect(200);
    expect(byTail.body.data.map((job: { id: string }) => job.id)).toEqual([jobId]);
    const byStatus = await asAdmin('/admin/jobs?status=scheduling').expect(200);
    expect(byStatus.body.data.map((job: { id: string }) => job.id)).toContain(jobId);
    expect((await asAdmin('/admin/jobs?status=completed').expect(200)).body.data).toEqual([]);
    await asAdmin('/admin/jobs?reference=JB-NOTHEX!!').expect(422);

    const view = (await asAdmin(`/admin/jobs/${jobId}`).expect(200)).body.data;
    expect(view).toMatchObject({
      reference,
      customer: { name: 'Chiamaka Obi', email: expect.any(String) },
      provider: { id: artisan.userId, card: { id: artisan.userId } },
      project: { exactAddressShared: true, address: expect.anything() },
      money: { escrowKobo: 3_000_000, payments: [{ status: 'succeeded', amountKobo: 3_000_000 }] },
    });
    expect(view.timeline.map((item: { type: string }) => item.type)).toEqual(
      expect.arrayContaining(['quote_sent', 'quote_accepted']),
    );
    expect(view).not.toHaveProperty('actions');
    expect(view).not.toHaveProperty('you');

    await h.http.get('/api/v1/admin/jobs').set(bearer(customer.accessToken)).expect(403);
    await h.http.get(`/api/v1/admin/jobs/${jobId}`).set(bearer(artisan.accessToken)).expect(403);
  });

  it('lists transactions for admins only, filtered by status', async () => {
    const payer = await readyCustomer(h, 'Bola Ade');
    const { job } = await openJob(h, payer, artisan);
    const quoted = (await act(h, artisan, job.id, '/quotes', quoteBody(h)).expect(201)).body.data;
    const accepted = (await act(h, payer, job.id, `/quotes/${quoted.quotes[0].id}/accept`).expect(200)).body
      .data;
    const unpaidId: string = accepted.money.payment.id;
    const { jobId: paidJobId } = await paidJob(h, await readyCustomer(h, 'Kemi Bello'), artisan);

    const pending = (await asAdmin('/admin/payments/transactions?status=pending').expect(200)).body.data;
    expect(pending).toContainEqual(
      expect.objectContaining({ id: unpaidId, payerId: payer.userId, status: 'pending' }),
    );
    expect(pending.map((p: { status: string }) => p.status)).not.toContain('succeeded');
    const paid = (await asAdmin('/admin/payments/transactions?status=succeeded').expect(200)).body.data;
    expect(paid.map((p: { jobId: string }) => p.jobId)).toContain(paidJobId);
    expect(paid.map((p: { id: string }) => p.id)).not.toContain(unpaidId);
    await asAdmin('/admin/payments/transactions?status=submitted').expect(422);

    await asAdmin('/admin/payments/escrow-account').expect(404);
    await asAdmin('/admin/payments/transfers').expect(404);
    await h.http.get('/api/v1/admin/payments/transactions').set(bearer(payer.accessToken)).expect(403);
    await h.http.get('/api/v1/admin/decisions').set(bearer(payer.accessToken)).expect(403);
  });
});
