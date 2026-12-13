import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { NEAR, nextPhone, postProject, projectPhoto, readyCustomer } from '../../helpers/marketplace.js';

describe('projects and requests (PJ1–PJ8, RQ1–RQ2, R1–R3)', () => {
  let h: Harness;
  const plumbers: SignedInUser[] = [];
  let carpenter: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    const admin = await signInAdmin(h);
    for (const [i, point] of NEAR.entries()) {
      const { artisan } = await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: `Plumber ${i + 1}`, point, phone: nextPhone(), skipKyc: false },
        admin,
      );
      plumbers.push(artisan);
    }
    carpenter = (
      await verifiedArtisan(h, { categorySlug: 'carpentry', point: NEAR[0], phone: nextPhone() }, admin)
    ).artisan;
  });
  afterAll(() => h.close());

  const inbox = (artisan: SignedInUser, status = 'pending') =>
    h.http.get(`/api/v1/artisans/me/requests?status=${status}`).set(bearer(artisan.accessToken)).expect(200);

  it('asks customers to finish setting up before they post', async () => {
    const fresh = await signUpVerified(h);
    const res = await postProject(h, fresh);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('setup_incomplete');
  });

  it('sends a posted project to the 4 best plumbers nearby and keeps the street hidden from them', async () => {
    const customer = await readyCustomer(h);
    const photo = await projectPhoto(h, customer);
    const posted = await postProject(h, customer, { attachments: [{ key: photo }] });
    expect(posted.status).toBe(201);
    const project = posted.body.data;
    expect(project).toMatchObject({
      kind: 'posted',
      status: 'open',
      title: 'Fix leaking kitchen sink',
      category: { slug: 'plumbing' },
      address: { area: 'Lekki Phase 1', line: 'Plot 14, Admiralty Way' },
      attachments: [{ kind: 'photo' }],
      matchRounds: 1,
      canFindMore: true,
    });
    expect(project.reference).toMatch(/^PJ-[0-9A-F]{8}$/);
    expect(project.requests).toHaveLength(4);
    expect(project.requests.every((r: { status: string }) => r.status === 'waiting')).toBe(true);
    const sentTo = project.requests.map((r: { provider: { id: string } }) => r.provider.id);
    expect(sentTo).not.toContain(carpenter.userId);

    const artisan = plumbers.find((p) => sentTo.includes(p.userId))!;
    const list = await inbox(artisan);
    const card = list.body.data.find((r: { title: string }) => r.title === 'Fix leaking kitchen sink');
    expect(card).toMatchObject({
      customer: { name: 'Amaka E****', state: 'Lagos' },
      area: 'Lekki Phase 1',
      photos: 1,
      viewed: false,
      budget: 'from_20k_to_50k',
    });
    expect(card.distanceKm).toBeGreaterThanOrEqual(0);

    const detail = await h.http
      .get(`/api/v1/artisans/me/requests/${card.id}`)
      .set(bearer(artisan.accessToken))
      .expect(200);
    expect(detail.body.data).toMatchObject({
      siteAccess: 'Gated estate, call on arrival',
      materials: 'client_buys',
      customer: { name: 'Amaka E****', projectsPosted: 1 },
      location: { exactAddressShared: false },
    });
    expect(JSON.stringify(detail.body.data)).not.toContain('Admiralty');
    expect((await inbox(artisan)).body.data.find((r: { id: string }) => r.id === card.id).viewed).toBe(true);
    await h.http
      .get(`/api/v1/artisans/me/requests/${card.id}`)
      .set(bearer(carpenter.accessToken))
      .expect(404);
  });

  it('hides why an artisan declined, and sends the project to new plumbers on request', async () => {
    const customer = await readyCustomer(h, 'Kemi Ade');
    const project = (await postProject(h, customer)).body.data;
    const first = project.requests.map((r: { provider: { id: string } }) => r.provider.id) as string[];
    const decliner = plumbers.find((p) => p.userId === first[0])!;
    const requestId = (await inbox(decliner)).body.data.find(
      (r: { title: string; customer: { name: string } }) => r.customer.name === 'Kemi A****',
    ).id;

    const noNote = await h.http
      .post(`/api/v1/artisans/me/requests/${requestId}/decline`)
      .set(bearer(decliner.accessToken))
      .send({ reason: 'other' });
    expect(noNote.status).toBe(422);
    await h.http
      .post(`/api/v1/artisans/me/requests/${requestId}/decline`)
      .set(bearer(decliner.accessToken))
      .send({ reason: 'fully_booked' })
      .expect(200);
    await h.http
      .post(`/api/v1/artisans/me/requests/${requestId}/decline`)
      .set(bearer(decliner.accessToken))
      .send({ reason: 'too_far' })
      .expect(409);

    const seen = await h.http
      .get(`/api/v1/projects/${project.id}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(
      seen.body.data.requests.find((r: { provider: { id: string } }) => r.provider.id === decliner.userId)
        .status,
    ).toBe('unavailable');
    expect(JSON.stringify(seen.body.data)).not.toContain('fully_booked');

    const rematched = await h.http
      .post(`/api/v1/projects/${project.id}/rematch`)
      .set(bearer(customer.accessToken))
      .expect(200);
    const waiting = rematched.body.data.requests.filter((r: { status: string }) => r.status === 'waiting');
    expect(waiting).toHaveLength(1);
    expect(first).not.toContain(waiting[0].provider.id);
    expect(rematched.body.data.matchRounds).toBe(2);

    const exhausted = await h.http
      .post(`/api/v1/projects/${project.id}/rematch`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(
      exhausted.body.data.requests.filter((r: { status: string }) => r.status === 'waiting'),
    ).toHaveLength(0);
  });

  it('sends a direct request to one chosen artisan, and refuses artisans who are not listed', async () => {
    const customer = await readyCustomer(h, 'Tunde Bello');
    const res = await postProject(h, customer, { providerId: plumbers[2]!.userId, title: null });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ kind: 'direct', title: 'Plumbing', canFindMore: false });
    expect(res.body.data.requests).toMatchObject([
      { provider: { id: plumbers[2]!.userId }, status: 'waiting' },
    ]);

    const unlisted = await signUpVerified(h, { role: 'artisan' });
    const refused = await postProject(h, customer, { providerId: unlisted.userId });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('provider_unavailable');
  });

  it('lets the customer edit and cancel, and takes a cancelled project off artisans’ lists', async () => {
    const customer = await readyCustomer(h, 'Ngozi Obi');
    const project = (await postProject(h, customer, { providerId: plumbers[1]!.userId })).body.data;
    const edited = await h.http
      .patch(`/api/v1/projects/${project.id}`)
      .set(bearer(customer.accessToken))
      .send({ budget: 'above_100k', timeSlot: 'evening' })
      .expect(200);
    expect(edited.body.data).toMatchObject({ budget: 'above_100k', timeSlot: 'evening' });

    await h.http.post(`/api/v1/projects/${project.id}/cancel`).set(bearer(customer.accessToken)).expect(200);
    const pending = await inbox(plumbers[1]!);
    expect(
      pending.body.data.find((r: { customer: { name: string } }) => r.customer.name === 'Ngozi O****'),
    ).toBeUndefined();
    await h.http
      .patch(`/api/v1/projects/${project.id}`)
      .set(bearer(customer.accessToken))
      .send({ budget: 'open' })
      .expect(409);

    const list = await h.http.get('/api/v1/projects').set(bearer(customer.accessToken)).expect(200);
    expect(list.body.data).toMatchObject([
      { id: project.id, status: 'cancelled', providers: { sent: 0, accepted: 0 } },
    ]);
  });

  it('lets an artisan accept a request only once', async () => {
    const customer = await readyCustomer(h, 'Bisi Ola');
    const project = (await postProject(h, customer, { providerId: plumbers[3]!.userId })).body.data;
    const requestId = (await inbox(plumbers[3]!)).body.data.find(
      (r: { customer: { name: string } }) => r.customer.name === 'Bisi O****',
    ).id;
    const accepted = await h.container.projects.api.acceptRequest(plumbers[3]!.userId, requestId);
    expect(accepted.project.id).toBe(project.id);
    await expect(
      h.container.projects.api.acceptRequest(plumbers[3]!.userId, requestId),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      h.container.projects.api.acceptRequest(plumbers[0]!.userId, requestId),
    ).rejects.toMatchObject({ status: 404 });
  });
});
