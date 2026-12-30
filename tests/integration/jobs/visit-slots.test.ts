import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, jobUrl, openJob, paidJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

const EVERY_DAY = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => ({
  day,
  opens: '08:00',
  closes: '18:00',
}));
const HOUR_MS = 60 * 60 * 1000;

describe('free site-visit times', () => {
  let h: Harness;
  let artisan: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    const admin = await signInAdmin(h);
    artisan = (
      await verifiedArtisan(
        h,
        {
          categorySlug: 'plumbing',
          fullName: 'Tunde Bakare',
          point: NEAR[0],
          phone: nextPhone(),
          workingHours: EVERY_DAY,
        },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  type Slot = { startsAt: string; endsAt: string };
  const slots = async (user: SignedInUser, jobId: string) =>
    (await h.http.get(jobUrl(jobId, '/visit-slots')).set(bearer(user.accessToken)).expect(200)).body.data as {
      timezone: string;
      slots: Slot[];
    };

  it("offers two-hour times in the provider's hours and drops ones already booked", async () => {
    const customer = await readyCustomer(h);
    const { job } = await openJob(h, customer, artisan);
    // Nothing to book until the job is paid.
    expect(
      (await h.http.get(jobUrl(job.id, '/visit-slots')).set(bearer(customer.accessToken))).body.code,
    ).toBe('job_wrong_stage');

    const first = await paidJob(h, customer, artisan);
    const offered = await slots(customer, first.jobId);
    expect(offered.timezone).toBe('Africa/Lagos');
    expect(offered.slots.length).toBeGreaterThan(20);
    const now = h.clock.now().getTime();
    for (const slot of offered.slots) {
      expect(new Date(slot.endsAt).getTime() - new Date(slot.startsAt).getTime()).toBe(2 * HOUR_MS);
      expect(new Date(slot.startsAt).getTime()).toBeGreaterThanOrEqual(now + 2 * HOUR_MS);
    }
    // The artisan sees the same list.
    expect((await slots(artisan, first.jobId)).slots).toEqual(offered.slots);

    // The customer picks one and the artisan accepts it.
    const picked = offered.slots[0]!;
    const proposed = (await act(h, customer, first.jobId, '/visits', picked).expect(201)).body.data;
    await act(h, artisan, first.jobId, `/visits/${proposed.visit.proposals[0].id}/accept`).expect(200);

    // Another customer's job with the same artisan no longer offers that time.
    const other = await readyCustomer(h, 'Ngozi Okafor');
    const second = await paidJob(h, other, artisan);
    const left = (await slots(other, second.jobId)).slots;
    expect(left.map((slot) => slot.startsAt)).not.toContain(picked.startsAt);
    expect(left).toHaveLength(offered.slots.length - 1);

    // Someone not on the job can't see its times.
    expect(
      (await h.http.get(jobUrl(first.jobId, '/visit-slots')).set(bearer(other.accessToken))).status,
    ).toBe(404);
  });

  it('uses Monday to Saturday, 8am to 6pm for a provider who never set working hours', async () => {
    const { owner } = await liveBusiness(h, {
      role: 'agency',
      fullName: 'Kemi Bello',
      name: 'No Hours Agency',
    });
    const customer = await readyCustomer(h, 'Bola Ade');
    const { jobId } = await paidJob(h, customer, owner);
    const offered = (await slots(customer, jobId)).slots;
    expect(offered.length).toBeGreaterThan(20);
    for (const slot of offered) {
      const start = new Date(new Date(slot.startsAt).getTime() + HOUR_MS);
      const end = new Date(new Date(slot.endsAt).getTime() + HOUR_MS);
      expect(start.getUTCDay()).not.toBe(0);
      expect(start.getUTCHours()).toBeGreaterThanOrEqual(8);
      expect(end.getUTCHours() + end.getUTCMinutes() / 60).toBeLessThanOrEqual(18);
    }
  });
});
