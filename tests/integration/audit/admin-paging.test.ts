import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { paidJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

// Every admin list that pages with nextCursor.
const PAGED = [
  '/admin/jobs',
  '/admin/jobs/changes',
  '/admin/decisions',
  '/admin/payments/transactions',
  '/admin/payments/payouts',
  '/admin/verification/cases',
  '/admin/disputes',
  '/admin/orders/issues',
  '/admin/businesses/services',
];

describe('admin list paging', () => {
  let h: Harness;
  let admin: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
    const plumbers: SignedInUser[] = [];
    for (const [i, point] of NEAR.slice(0, 2).entries()) {
      const { artisan } = await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: `Tunde Plumber${i + 1}`, point, phone: nextPhone() },
        admin,
      );
      plumbers.push(artisan);
    }
    // Three paid bookings, two of them cancelled by admin so refunds and decisions pile up too.
    for (const [i, plumber] of [plumbers[0]!, plumbers[1]!, plumbers[0]!].entries()) {
      const { jobId } = await paidJob(h, await readyCustomer(h), plumber);
      if (i < 2)
        await get(`/admin/jobs/${jobId}/cancel`, 'post')
          .send({ reason: 'Cancelled while testing paging.' })
          .expect(200);
    }
  });
  afterAll(() => h.close());

  function get(path: string, method: 'get' | 'post' = 'get') {
    return h.http[method](`/api/v1${path}`).set(bearer(admin.accessToken));
  }

  // Follows nextCursor one row at a time and returns the ids in the order they came.
  async function pageThrough(path: string): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 50; page++) {
      const query: string = cursor ? `&cursor=${cursor}` : '';
      const res = await get(`${path}?limit=1${query}`).expect(200);
      ids.push(...(res.body.data as { id: string }[]).map((row) => row.id));
      cursor = res.body.nextCursor as string | null;
      if (!cursor) return ids;
    }
    throw new Error(`${path} never ran out of pages`);
  }

  const allAtOnce = async (path: string) =>
    ((await get(`${path}?limit=100`).expect(200)).body.data as { id: string }[]).map((row) => row.id);

  it.each(['/admin/jobs', '/admin/decisions', '/admin/payments/transactions', '/admin/verification/cases'])(
    '%s gives the same rows one page at a time as all at once',
    async (path) => {
      const all = await allAtOnce(path);
      expect(all.length).toBeGreaterThan(1);
      expect(await pageThrough(path)).toEqual(all);
    },
  );

  it('has no next page when the list fits', async () => {
    const res = await get('/admin/jobs?limit=100').expect(200);
    expect(res.body.data).toHaveLength(3);
    expect(res.body.nextCursor).toBeNull();
  });

  it.each(PAGED)('%s refuses a cursor it did not make', async (path) => {
    const res = await get(`${path}?cursor=not-a-cursor`).expect(422);
    expect(JSON.stringify(res.body)).toContain('Use the nextCursor from the previous page.');
  });
});
