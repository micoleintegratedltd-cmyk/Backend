import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, openJob, paidJob, quoteBody } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';
import { setEscrowAccount, submitTransfer } from '../../helpers/payments.js';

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
    await setEscrowAccount(h, admin);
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

  it('lists transactions with filters, and signs every bank-transfer decision', async () => {
    const customer = await readyCustomer(h, 'Bola Ade');
    const { job } = await openJob(h, customer, artisan);
    const quoted = (await act(h, artisan, job.id, '/quotes', quoteBody(h)).expect(201)).body.data;
    const accepted = (await act(h, customer, job.id, `/quotes/${quoted.quotes[0].id}/accept`).expect(200))
      .body.data;
    const paymentId: string = accepted.money.payment.id;
    expect((await submitTransfer(h, customer, paymentId)).status).toBe(200);

    const submitted = await asAdmin('/admin/payments/transactions?status=submitted').expect(200);
    expect(submitted.body.data).toEqual([
      expect.objectContaining({ id: paymentId, payerId: customer.userId, method: 'bank_transfer' }),
    ]);
    const cards = await asAdmin('/admin/payments/transactions?method=checkout').expect(200);
    expect(cards.body.data.map((p: { id: string }) => p.id)).not.toContain(paymentId);
    await asAdmin('/admin/payments/transactions?status=lost').expect(422);

    await h.http
      .post(`/api/v1/admin/payments/transfers/${paymentId}/reject`)
      .set(bearer(admin.accessToken))
      .send({ reason: 'The receipt is unreadable.' })
      .expect(200);
    expect((await submitTransfer(h, customer, paymentId)).status).toBe(200);
    await h.http
      .post(`/api/v1/admin/payments/transfers/${paymentId}/confirm`)
      .set(bearer(admin.accessToken))
      .expect(200);
    // A second confirm is refused and leaves no extra record.
    await h.http
      .post(`/api/v1/admin/payments/transfers/${paymentId}/confirm`)
      .set(bearer(admin.accessToken))
      .expect(409);

    const decisions = (await asAdmin(`/admin/decisions?subjectId=${paymentId}`).expect(200)).body.data;
    expect(decisions).toEqual([
      expect.objectContaining({
        action: 'payments.transfer_confirmed',
        adminId: admin.userId,
        subjectType: 'payment',
        details: expect.objectContaining({ jobId: job.id, amountKobo: 3_000_000 }),
        intact: true,
      }),
      expect.objectContaining({
        action: 'payments.transfer_rejected',
        details: expect.objectContaining({ reason: 'The receipt is unreadable.' }),
        intact: true,
      }),
    ]);

    // Changing a stored record breaks its signature, and the list says so.
    const stored = await h.container.db.prisma.adminDecision.findUniqueOrThrow({
      where: { id: decisions[1].id },
    });
    await h.container.db.prisma.adminDecision.update({
      where: { id: stored.id },
      data: { record: { ...(stored.record as Record<string, unknown>), adminId: customer.userId } },
    });
    const after = (await asAdmin(`/admin/decisions?subjectId=${paymentId}`).expect(200)).body.data;
    expect(after.map((d: { intact: boolean }) => d.intact)).toEqual([true, false]);

    await h.http.get('/api/v1/admin/decisions').set(bearer(customer.accessToken)).expect(403);
  });
});
