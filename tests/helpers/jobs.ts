import { JPEG } from '../doubles/in-memory-object-storage.js';
import type { Harness } from './harness.js';
import { bearer, type SignedInUser } from './identity.js';
import { postProject } from './marketplace.js';
import { payByCheckout } from './payments.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const inDays = (h: Harness, days: number) =>
  new Date(h.clock.now().getTime() + days * DAY_MS).toISOString().slice(0, 10);

// ₦25,000 workmanship and a ₦5,000 transport fare: ₦30,000 in all.
export const quoteBody = (h: Harness, overrides: Record<string, unknown> = {}) => ({
  charges: [
    { kind: 'workmanship', label: 'Workmanship', amountKobo: 2_500_000 },
    { kind: 'transport', label: 'Transport fare', amountKobo: 500_000 },
  ],
  materials: [{ name: '1/2 inch PVC pipe', quantity: 2, unit: 'lengths' }],
  validUntil: inDays(h, 7),
  durationDays: 1,
  warrantyMonths: 3,
  approach: 'Replace the leaking trap and reseal the joints.',
  ...overrides,
});

export const jobUrl = (jobId: string, path = '') => `/api/v1/jobs/${jobId}${path}`;

// The job as the API returns it. Tests check its fields loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JobView = Record<string, any>;

export const viewJob = async (h: Harness, user: SignedInUser, jobId: string) =>
  (await h.http.get(jobUrl(jobId)).set(bearer(user.accessToken)).expect(200)).body.data as JobView;

export const act = (h: Harness, user: SignedInUser, jobId: string, path: string, body: object = {}) =>
  h.http.post(jobUrl(jobId, path)).set(bearer(user.accessToken)).send(body);

// Uploads a photo to a job, the way the apps do.
export async function jobPhoto(h: Harness, user: SignedInUser, jobId: string): Promise<string> {
  const ticket = await act(h, user, jobId, '/files/upload', {
    contentType: 'image/jpeg',
    size: JPEG.length,
  }).expect(201);
  h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
  return ticket.body.data.key as string;
}

// Sends a project straight to one artisan, who accepts it and opens a job.
export async function openJob(h: Harness, customer: SignedInUser, artisan: SignedInUser) {
  const project = (await postProject(h, customer, { providerId: artisan.userId })).body.data;
  const inbox = await h.http.get('/api/v1/artisans/me/requests').set(bearer(artisan.accessToken)).expect(200);
  const request = inbox.body.data.find((item: { title: string; id: string }) => item.title === project.title);
  const job = await h.http
    .post('/api/v1/jobs')
    .set(bearer(artisan.accessToken))
    .send({ requestId: request.id })
    .expect(201);
  return { project, job: job.body.data };
}

// Opens a job, has the customer accept the ₦30,000 quote and pay it into escrow.
export async function paidJob(h: Harness, customer: SignedInUser, artisan: SignedInUser) {
  const { project, job } = await openJob(h, customer, artisan);
  const quoted = (await act(h, artisan, job.id, '/quotes', quoteBody(h)).expect(201)).body.data;
  const accepted = (await act(h, customer, job.id, `/quotes/${quoted.quotes[0].id}/accept`).expect(200)).body
    .data;
  await payByCheckout(h, customer, accepted.money.payment.id);
  return { project, jobId: job.id as string };
}

// Takes a paid job through booking the visit and checking in.
export async function visitedJob(h: Harness, customer: SignedInUser, artisan: SignedInUser) {
  const paid = await paidJob(h, customer, artisan);
  const startsAt = new Date(h.clock.now().getTime() + DAY_MS);
  const proposed = (
    await act(h, customer, paid.jobId, '/visits', {
      startsAt,
      endsAt: new Date(startsAt.getTime() + 2 * 60 * 60 * 1000),
    }).expect(201)
  ).body.data;
  await act(h, artisan, paid.jobId, `/visits/${proposed.visit.proposals[0].id}/accept`).expect(200);
  await act(h, artisan, paid.jobId, '/visit/check-in').expect(200);
  return paid;
}

// Takes a job all the way to work in progress with one task.
export async function workingJob(h: Harness, customer: SignedInUser, artisan: SignedInUser) {
  const visited = await visitedJob(h, customer, artisan);
  await act(h, artisan, visited.jobId, '/quotes/keep').expect(200);
  await h.http
    .put(jobUrl(visited.jobId, '/tasks'))
    .set(bearer(artisan.accessToken))
    .send({ tasks: [{ title: 'Replace the trap' }] })
    .expect(200);
  await act(h, artisan, visited.jobId, '/start').expect(200);
  return visited;
}

// Takes a job to the point where the artisan has marked it done and the customer has 24 hours to answer.
export async function finishedJob(h: Harness, customer: SignedInUser, artisan: SignedInUser) {
  const working = await workingJob(h, customer, artisan);
  const [task] = (await viewJob(h, artisan, working.jobId)).tasks as { id: string }[];
  await h.http
    .patch(jobUrl(working.jobId, `/tasks/${task!.id}`))
    .set(bearer(artisan.accessToken))
    .send({ done: true })
    .expect(200);
  await act(h, artisan, working.jobId, '/complete', {
    photos: [await jobPhoto(h, artisan, working.jobId)],
  }).expect(200);
  return working;
}

// A job the customer has confirmed, so the artisan has been paid and both can leave reviews.
export async function completedJob(h: Harness, customer: SignedInUser, artisan: SignedInUser) {
  const finished = await finishedJob(h, customer, artisan);
  await act(h, customer, finished.jobId, '/confirm').expect(200);
  return finished;
}
