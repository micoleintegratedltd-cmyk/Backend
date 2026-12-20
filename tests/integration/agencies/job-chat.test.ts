import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activeStaff } from '../../helpers/agencies.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, type SignedInUser } from '../../helpers/identity.js';
import { paidJob } from '../../helpers/jobs.js';
import { connectLive } from '../../helpers/live.js';
import { readyCustomer } from '../../helpers/marketplace.js';

describe('agency staff in the job chat', () => {
  let h: Harness;
  let owner: SignedInUser;
  let customer: SignedInUser;
  let halima: SignedInUser;
  let halimaId: string;
  let jobId: string;
  let projectId: string;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    const agency = await liveBusiness(h, { role: 'agency', name: 'PrimeCare Facility Agency' });
    owner = agency.owner;
    customer = await readyCustomer(h);
    ({ member: halima, staffId: halimaId } = await activeStaff(h, owner, 'worker', 'Halima Bello', [
      agency.category.id,
    ]));
    const job = await paidJob(h, customer, owner);
    jobId = job.jobId;
    projectId = job.project.id;
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const inbox = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/conversations').set(as(user)).expect(200)).body.data as { id: string }[];
  const history = (user: SignedInUser, id: string) =>
    h.http.get(`/api/v1/conversations/${id}/messages`).set(as(user));
  const send = (user: SignedInUser, id: string, body: string) =>
    h.http.post(`/api/v1/conversations/${id}/messages`).set(as(user)).send({ body });
  const notices = async (user: SignedInUser) =>
    (
      (await h.http.get('/api/v1/notifications').set(as(user)).expect(200)).body.data as { type: string }[]
    ).filter((n) => n.type === 'new_message');
  const customerChat = async () =>
    (
      await h.http
        .post('/api/v1/conversations')
        .set(as(customer))
        .send({ projectId, providerId: owner.userId })
        .expect(200)
    ).body.data.id as string;
  const putOnJob = async () => {
    await h.http
      .post(`/api/v1/agency/jobs/${jobId}/team`)
      .set(as(owner))
      .send({ team: [{ staffId: halimaId, lead: true }] })
      .expect(201);
  };
  const acknowledge = () =>
    h.http.post(`/api/v1/agency/me/jobs/${jobId}/acknowledge`).set(as(halima)).expect(200);

  it('lets staff into the chat only once they have acknowledged the job', async () => {
    const id = await customerChat();
    await send(customer, id, 'Please come with a ladder.').expect(201);
    await history(halima, id).expect(404);

    await putOnJob();
    await history(halima, id).expect(404);
    expect(await inbox(halima)).toEqual([]);

    await acknowledge();
    const [row] = await inbox(halima);
    expect(row).toMatchObject({ id, kind: 'project', unread: 1, with: { id: customer.userId } });
    const messages = (await history(halima, id).expect(200)).body.data;
    expect(messages[0]).toMatchObject({ body: 'Please come with a ladder.', mine: false, staff: null });
  });

  it('shows the customer which staff member wrote, and tells the right people', async () => {
    const id = await customerChat();
    await putOnJob();
    await acknowledge();

    const sent = await send(halima, id, 'I will bring one. See you at 10.').expect(201);
    expect(sent.body.data).toMatchObject({ mine: true, staff: { firstName: 'Halima' } });
    const forCustomer = (await history(customer, id).expect(200)).body.data[0];
    expect(forCustomer).toMatchObject({ mine: false, staff: { firstName: 'Halima' } });
    const forOwner = (await history(owner, id).expect(200)).body.data[0];
    expect(forOwner).toMatchObject({ mine: false, staff: { firstName: 'Halima' } });

    // Staff writing tells the customer, not the agency owner.
    expect(await notices(customer)).toHaveLength(1);
    expect(await notices(owner)).toHaveLength(0);
    // The customer writing tells the owner and the staff on the job.
    await send(customer, id, 'Thank you.').expect(201);
    expect(await notices(owner)).toHaveLength(1);
    expect(await notices(halima)).toHaveLength(1);
  });

  it('delivers live to the owner and staff, with typing and one shared read marker', async () => {
    const id = await customerChat();
    await putOnJob();
    await acknowledge();
    const url = await h.liveUrl();
    const customerWs = await connectLive(url, customer.accessToken);
    const ownerWs = await connectLive(url, owner.accessToken);
    const staffWs = await connectLive(url, halima.accessToken);

    await send(customer, id, 'Is the team on the way?').expect(201);
    for (const socket of [ownerWs, staffWs]) {
      const frame = await socket.next('message.new');
      expect(frame.data.message).toMatchObject({ body: 'Is the team on the way?', mine: false });
    }

    await send(halima, id, 'Yes, 15 minutes away.').expect(201);
    // The customer's own message comes back to their devices first.
    expect((await customerWs.next('message.new')).data.message.mine).toBe(true);
    const toCustomer = await customerWs.next('message.new');
    expect(toCustomer.data.message.staff).toEqual({ firstName: 'Halima' });
    const toOwner = await ownerWs.next('message.new');
    expect(toOwner.data.message).toMatchObject({ body: 'Yes, 15 minutes away.', mine: false });

    staffWs.send({ type: 'typing', conversationId: id });
    expect((await customerWs.next('typing')).data.userId).toBe(halima.userId);
    expect((await ownerWs.next('typing')).data.userId).toBe(halima.userId);

    await send(customer, id, 'Great.').expect(201);
    await h.http.post(`/api/v1/conversations/${id}/read`).set(as(halima)).send({}).expect(204);
    await customerWs.next('message.read');
    const [ownerRow] = await inbox(owner);
    expect(ownerRow).toMatchObject({ id, unread: 0 });

    for (const socket of [customerWs, ownerWs, staffWs]) socket.close();
  });

  it('keeps out staff who are not on the job or whose role cannot work on jobs', async () => {
    const id = await customerChat();
    const { member: other } = await activeStaff(h, owner, 'worker', 'Bayo Ade');
    const { member: accountant } = await activeStaff(h, owner, 'accountant', 'Ada Okafor');
    await putOnJob();
    await acknowledge();
    for (const outsider of [other, accountant]) {
      await history(outsider, id).expect(404);
      await send(outsider, id, 'hello').expect(404);
      expect(await inbox(outsider)).toEqual([]);
      await h.http.post('/api/v1/conversations').set(as(outsider)).send({ projectId }).expect(404);
    }
  });

  it('lets staff start the chat for the agency, and takes it away when they leave the job', async () => {
    await putOnJob();
    await acknowledge();
    const opened = await h.http.post('/api/v1/conversations').set(as(halima)).send({ projectId }).expect(200);
    const id = opened.body.data.id as string;
    expect(await customerChat()).toBe(id);
    await send(halima, id, 'Hello, I am Halima from PrimeCare.').expect(201);

    const { team } = (await h.http.get(`/api/v1/agency/jobs/${jobId}`).set(as(owner)).expect(200)).body.data;
    const assignment = team.find((a: { staff: { id: string } }) => a.staff.id === halimaId);
    await h.http
      .post(`/api/v1/agency/jobs/${jobId}/team/${assignment.id}/release`)
      .set(as(owner))
      .expect(200);

    await history(halima, id).expect(404);
    expect(await inbox(halima)).toEqual([]);
    const forCustomer = (await history(customer, id).expect(200)).body.data[0];
    expect(forCustomer).toMatchObject({
      body: 'Hello, I am Halima from PrimeCare.',
      staff: { firstName: 'Halima' },
    });
  });
});
