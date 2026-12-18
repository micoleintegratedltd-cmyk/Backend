import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import {
  bearer,
  refreshSession,
  signInAdmin,
  signUpVerified,
  type SignedInUser,
} from '../../helpers/identity.js';
import { act, jobPhoto, jobUrl, openJob, quoteBody, viewJob, workingJob } from '../../helpers/jobs.js';
import { NEAR, postProject, readyCustomer } from '../../helpers/marketplace.js';
import { buyPlan, planOverview, verifiedBusiness } from '../../helpers/subscriptions.js';

const DAY_SECONDS = 24 * 60 * 60;

describe('what Premium and Plus include', () => {
  let h: Harness;
  let admin: SignedInUser;
  let customer: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
    customer = await readyCustomer(h);
  });
  afterAll(() => h.close());

  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(bearer(user.accessToken)).expect(200)).body.data as {
      type: string;
    }[];

  describe('reports and insights', () => {
    const report = (owner: SignedInUser, days = 30) =>
      h.http.get('/api/v1/insights/me').query({ days }).set(bearer(owner.accessToken));

    it('is only for Premium and Plus', async () => {
      const { owner } = await verifiedBusiness(h, admin);
      const free = await report(owner).expect(403);
      expect(free.body.code).toBe('plan_required');
      await h.http.get('/api/v1/insights/me').set(bearer(customer.accessToken)).expect(403);
      await h.http.get('/api/v1/insights/me').expect(401);

      await buyPlan(h, owner, 'premium');
      await report(owner).expect(200);
      await report(owner, 14).expect(422);
    });

    it('follows the business from search to leads, quotes and jobs', async () => {
      const { owner } = await verifiedBusiness(h, admin);
      await buyPlan(h, owner, 'premium');

      // Seen in search once and opened once.
      await h.http
        .get('/api/v1/discovery/search')
        .query({ q: 'oceanclean', lat: NEAR[0]!.latitude, lng: NEAR[0]!.longitude })
        .expect(200);
      await h.http
        .get(`/api/v1/discovery/providers/${owner.userId}`)
        .set(bearer(customer.accessToken))
        .expect(200);

      // One lead accepted and quoted, which the customer accepts; one declined.
      const { job } = await openJob(h, customer, owner);
      const quoted = (await act(h, owner, job.id, '/quotes', quoteBody(h)).expect(201)).body.data;
      await act(h, customer, job.id, `/quotes/${quoted.quotes[0].id}/accept`).expect(200);
      await h.container.db.prisma.rateLimit.deleteMany();
      const second = (
        await postProject(h, customer, { providerId: owner.userId, title: 'Unblock the drain' })
      ).body.data;
      const inbox = await h.http
        .get('/api/v1/artisans/me/requests')
        .set(bearer(owner.accessToken))
        .expect(200);
      const request = inbox.body.data.find((item: { title: string }) => item.title === second.title);
      await h.http
        .post(`/api/v1/artisans/me/requests/${request.id}/decline`)
        .set(bearer(owner.accessToken))
        .send({ reason: 'too_far' })
        .expect(200);

      const data = (await report(owner, 7).expect(200)).body.data;
      expect(data).toMatchObject({
        days: 7,
        page: { searchAppearances: 1, views: 1, viewRate: 100 },
        leads: { received: 2, accepted: 1, declined: 1, waiting: 0, acceptRate: 50 },
        quotes: { sent: 1, won: 1, winRate: 100 },
        jobsCompleted: 0,
        earnings: { earnedKobo: 0 },
      });
    });
  });

  describe('dedicated account manager', () => {
    it('lets admin give a Business Plus account a manager the business can see', async () => {
      const { owner } = await verifiedBusiness(h, admin);
      const manager = await signInAdmin(h);
      const assign = (managerId: string | null) =>
        h.http
          .put(`/api/v1/admin/subscriptions/${owner.userId}/manager`)
          .set(bearer(admin.accessToken))
          .send({ managerId });

      // On Free or Premium there is no manager to give.
      expect((await assign(manager.userId).expect(409)).body.code).toBe('plan_required');
      await buyPlan(h, owner, 'premium');
      expect((await assign(manager.userId).expect(409)).body.code).toBe('plan_required');

      await buyPlan(h, owner, 'plus');
      const ordinary = await signUpVerified(h);
      expect((await assign(ordinary.userId).expect(422)).body.code).toBe('not_an_admin');
      await h.http
        .put(`/api/v1/admin/subscriptions/${owner.userId}/manager`)
        .set(bearer(owner.accessToken))
        .send({ managerId: manager.userId })
        .expect(403);

      const given = (await assign(manager.userId).expect(200)).body.data;
      expect(given).toMatchObject({ plan: 'plus', accountManagerId: manager.userId });
      expect((await planOverview(h, owner)).accountManager).toEqual({
        name: 'Amaka Eze',
        email: manager.email,
      });
      expect((await notices(owner))[0]).toMatchObject({ type: 'account_manager' });
      expect((await notices(manager))[0]).toMatchObject({
        type: 'account_assigned',
        data: { ownerId: owner.userId },
      });

      const record = await h.http
        .get(`/api/v1/admin/decisions?subjectId=${owner.userId}`)
        .set(bearer(admin.accessToken))
        .expect(200);
      expect(record.body.data[0]).toMatchObject({
        action: 'subscriptions.manager_assigned',
        intact: true,
        details: { from: null, to: manager.userId },
      });

      await assign(null).expect(200);
      expect((await planOverview(h, owner)).accountManager).toBeNull();
    });

    it('loses the manager when the plan runs out', async () => {
      const { owner } = await verifiedBusiness(h, admin);
      const manager = await signInAdmin(h);
      await buyPlan(h, owner, 'plus');
      await h.http
        .put(`/api/v1/admin/subscriptions/${owner.userId}/manager`)
        .set(bearer(admin.accessToken))
        .send({ managerId: manager.userId })
        .expect(200);
      await h.http.post('/api/v1/subscriptions/me/cancel').set(bearer(owner.accessToken)).expect(200);

      for (let week = 0; week < 5; week += 1) {
        h.clock.advance(7 * DAY_SECONDS);
        await h.container.sweep();
        for (const user of [owner, admin]) await refreshSession(h, user);
      }
      const after = await planOverview(h, owner);
      expect(after).toMatchObject({ plan: 'free', accountManager: null });
      const rows = await h.http.get('/api/v1/admin/subscriptions').set(bearer(admin.accessToken)).expect(200);
      expect(rows.body.data[0]).toMatchObject({ status: 'ended', accountManagerId: null });
    });
  });

  describe('early payout requests', () => {
    const request = (owner: SignedInUser, jobId: string, amountKobo: number) =>
      act(h, owner, jobId, '/early-payout', {
        amountKobo,
        reason: 'Cement and tiles for the bathroom floor.',
      });

    it('lets a Plus business ask for part of the escrow, which moves only when the customer agrees', async () => {
      const { owner } = await verifiedBusiness(h, admin);
      await buyPlan(h, owner, 'plus');
      const { jobId } = await workingJob(h, customer, owner);
      expect((await viewJob(h, owner, jobId)).money.escrowKobo).toBe(3_000_000);

      const tooMuch = await request(owner, jobId, 1_600_000).expect(422);
      expect(tooMuch.body.code).toBe('early_payout_too_large');
      // Only the customer answers.
      await act(h, owner, jobId, '/early-payout/accept').expect(403);
      await act(h, customer, jobId, '/early-payout/accept').expect(409);

      const asked = (await request(owner, jobId, 1_500_000).expect(201)).body.data;
      expect(asked.earlyPayouts[0]).toMatchObject({ status: 'requested', amountKobo: 1_500_000 });
      expect((await notices(customer))[0]).toMatchObject({ type: 'early_payout_requested' });
      expect((await request(owner, jobId, 100_000).expect(409)).body.code).toBe('early_payout_used');

      const released = (await act(h, customer, jobId, '/early-payout/accept').expect(200)).body.data;
      expect(released.money.escrowKobo).toBe(1_500_000);
      expect(released.earlyPayouts[0]).toMatchObject({ status: 'released' });
      expect((await notices(owner))[0]).toMatchObject({ type: 'early_payout_released' });
      // One early payout per job.
      expect((await request(owner, jobId, 100_000).expect(409)).body.code).toBe('early_payout_used');

      // Finishing the job releases the rest, so the business gets the full price in two parts.
      const [task] = (await viewJob(h, owner, jobId)).tasks as { id: string }[];
      await h.http
        .patch(jobUrl(jobId, `/tasks/${task!.id}`))
        .set(bearer(owner.accessToken))
        .send({ done: true })
        .expect(200);
      await act(h, owner, jobId, '/complete', { photos: [await jobPhoto(h, owner, jobId)] }).expect(200);
      const done = (await act(h, customer, jobId, '/confirm').expect(200)).body.data;
      expect(done.money.escrowKobo).toBe(0);
      const earnings = await h.http
        .get('/api/v1/banking/earnings')
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(earnings.body.data.earnedKobo).toBe(3_000_000);
    });

    it('keeps the money in escrow when the customer declines, and drops an unanswered request', async () => {
      const { owner } = await verifiedBusiness(h, admin);
      await buyPlan(h, owner, 'plus');
      const { jobId } = await workingJob(h, customer, owner);

      await request(owner, jobId, 1_000_000).expect(201);
      const declined = (
        await act(h, customer, jobId, '/early-payout/decline', {
          note: 'Buy materials from the deposit.',
        }).expect(200)
      ).body.data;
      expect(declined.money.escrowKobo).toBe(3_000_000);
      expect(declined.earlyPayouts[0]).toMatchObject({
        status: 'declined',
        declineNote: 'Buy materials from the deposit.',
      });
      expect((await notices(owner))[0]).toMatchObject({ type: 'early_payout_declined' });

      // After a decline the business can ask once more. Finishing the work drops the unanswered request.
      await request(owner, jobId, 500_000).expect(201);
      const [task] = (await viewJob(h, owner, jobId)).tasks as { id: string }[];
      await h.http
        .patch(jobUrl(jobId, `/tasks/${task!.id}`))
        .set(bearer(owner.accessToken))
        .send({ done: true })
        .expect(200);
      const finished = (
        await act(h, owner, jobId, '/complete', { photos: [await jobPhoto(h, owner, jobId)] }).expect(200)
      ).body.data;
      expect(finished.earlyPayouts[0]).toMatchObject({ status: 'withdrawn', amountKobo: 500_000 });
      await act(h, customer, jobId, '/early-payout/accept').expect(409);
    });

    it('is only for Business Plus', async () => {
      const { owner } = await verifiedBusiness(h, admin);
      await buyPlan(h, owner, 'premium');
      const { jobId } = await workingJob(h, customer, owner);
      expect((await request(owner, jobId, 500_000).expect(403)).body.code).toBe('plan_required');
    });
  });
});
