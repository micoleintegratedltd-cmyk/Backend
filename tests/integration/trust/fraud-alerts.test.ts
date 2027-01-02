import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantAdmin } from '../../../src/modules/identity/index.js';
import { KYC_BODY, verifiedArtisan } from '../../helpers/artisans.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signInAdmin, signInAdminWith, type SignedInUser } from '../../helpers/identity.js';
import { completedJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';
import { addBankAccount } from '../../helpers/payments.js';
import type { JsonView } from '../../helpers/trust.js';

interface AlertRow {
  id: string;
  reference: string;
  signal: string;
  type: string;
  risk: string;
  title: string;
  status: string;
  accounts: { id: string; name: string }[];
}

describe('fraud alerts', () => {
  let h: Harness;
  let admin: SignedInUser;
  let ops: SignedInUser;
  let first: SignedInUser;
  let second: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
    ops = await signInAdminWith(h, ['operations']);
    first = await artisanNamed('Tunde Bakare', 0);
    second = await artisanNamed('Musa Ibrahim', 1);
  });
  afterAll(() => h.close());

  async function artisanNamed(fullName: string, near: number) {
    const setup = { categorySlug: 'plumbing', fullName, point: NEAR[near], phone: nextPhone() };
    return (await verifiedArtisan(h, setup, admin)).artisan;
  }

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const sweep = () => h.container.trust.sweep();
  const alerts = async (status = 'active') =>
    (
      await h.http
        .get(`/api/v1/admin/trust/cases?type=fraud_alert&status=${status}&limit=100`)
        .set(as(ops))
        .expect(200)
    ).body.data as AlertRow[];
  const openAlerts = async (signal: string) => (await alerts()).filter((row) => row.signal === signal);
  const details = async (id: string) =>
    (await h.http.get(`/api/v1/admin/trust/cases/${id}`).set(as(ops)).expect(200)).body.data as JsonView;
  const act = (id: string, body: Record<string, unknown>) =>
    h.http.post(`/api/v1/admin/trust/cases/${id}/actions`).set(as(ops)).send(body);
  const idsOf = (row: AlertRow) => row.accounts.map((account) => account.id).sort();
  const sorted = (...users: SignedInUser[]) => users.map((user) => user.userId).sort();
  const reportAccount = (reporter: SignedInUser, accountId: string) =>
    h.http
      .post('/api/v1/reports')
      .set(as(reporter))
      .send({ targetType: 'account', targetId: accountId, reason: 'scam' })
      .expect(201);

  it('raises one alert for accounts sharing a bank account or a NIN, and a business giving the NIN joins it', async () => {
    await addBankAccount(h, first);
    await addBankAccount(h, second);
    await sweep();
    await sweep();

    const [bank] = await openAlerts('same_bank_account');
    expect(await openAlerts('same_bank_account')).toHaveLength(1);
    expect(bank).toMatchObject({
      type: 'fraud_alert',
      risk: 'high',
      status: 'open',
      title: 'Accounts share a bank account',
    });
    expect(bank!.reference).toMatch(/^FA-\d{4}$/);
    expect(idsOf(bank!)).toEqual(sorted(first, second));

    // Both artisans passed the identity check with the same NIN.
    const [nin] = await openAlerts('same_id_number');
    expect(await openAlerts('same_id_number')).toHaveLength(1);
    expect(idsOf(nin!)).toEqual(sorted(first, second));

    // A business owner who gives the same NIN for verification joins the open alert.
    const { owner } = await liveBusiness(h);
    await h.http
      .put('/api/v1/verification/me/details')
      .set(as(owner))
      .send({ idType: 'nin', idNumber: KYC_BODY.nin, cacNumber: null, address: '12 Allen Avenue, Ikeja' })
      .expect(200);
    await sweep();
    const [joined] = await openAlerts('same_id_number');
    expect(joined!.id).toBe(nin!.id);
    expect(idsOf(joined!)).toEqual(sorted(first, second, owner));

    const view = await details(nin!.id);
    expect(view).toMatchObject({
      kind: 'fraud_alert',
      target: null,
      signal: { code: 'same_id_number', title: 'Accounts share an ID number' },
    });
    expect(view.accounts.find((account: { id: string }) => account.id === owner.userId)).toMatchObject({
      status: 'active',
      related: { bookings: { total: 0, active: 0 }, openDisputes: 0, payouts: { count: 0, totalKobo: 0 } },
    });
  });

  it("shows each account's bookings and payouts from the last 30 days", async () => {
    const customer = await readyCustomer(h, 'Ngozi Obi');
    await completedJob(h, customer, first);
    const payouts = (await h.http.get('/api/v1/banking/payouts').set(as(first)).expect(200)).body.data as {
      amountKobo: number;
    }[];
    expect(payouts).toHaveLength(1);

    const [bank] = await openAlerts('same_bank_account');
    const account = (await details(bank!.id)).accounts.find((row: { id: string }) => row.id === first.userId);
    expect(account.related).toEqual({
      bookings: { total: 1, active: 0 },
      openDisputes: 0,
      payouts: { count: 1, totalKobo: payouts[0]!.amountKobo, failed: 0 },
    });
  });

  it('flags accounts that sign in from one device, leaving out admins', async () => {
    const device = 'shared-phone-0001-abcd';
    const chidi = await readyCustomer(h, 'Chidi Okafor');
    const bola = await readyCustomer(h, 'Bola Ade');
    const staff = await readyCustomer(h, 'Kemi Staff');
    for (const user of [chidi, bola, staff]) {
      await h.http
        .post('/api/v1/auth/login')
        .set('X-Device-Id', device)
        .send({ email: user.email, password: PASSWORD })
        .expect(200);
    }
    await grantAdmin(h.container.db.prisma, h.container.crypto.blindIndex, staff.email);
    await sweep();

    const [shared] = await openAlerts('same_device');
    expect(shared).toMatchObject({ title: 'Accounts signed in from one device' });
    expect(idsOf(shared!)).toEqual(sorted(chidi, bola));
  });

  it('raises an alert once three people report one account in a week, and again only after three more', async () => {
    const target = await readyCustomer(h, 'Sade Lawal');
    const reporters = await Promise.all(
      ['Ada One', 'Ada Two', 'Ada Three', 'Ada Four', 'Ada Five', 'Ada Six'].map((name) =>
        readyCustomer(h, name),
      ),
    );
    const manyReports = async () =>
      (await openAlerts('many_reports')).filter((row) => row.accounts[0]!.id === target.userId);

    await reportAccount(reporters[0]!, target.userId);
    await reportAccount(reporters[1]!, target.userId);
    await sweep();
    expect(await manyReports()).toHaveLength(0);

    await reportAccount(reporters[2]!, target.userId);
    await sweep();
    const [alert] = await manyReports();
    expect(alert).toMatchObject({ risk: 'high', title: 'Many reports about one account' });

    await act(alert!.id, {
      action: 'dismiss',
      finding: 'The reports were about a mix-up over a date.',
    }).expect(200);
    await sweep();
    expect(await manyReports()).toHaveLength(0);

    // Only people who report after the dismissal count towards a new alert.
    h.clock.advance(60);
    await reportAccount(reporters[3]!, target.userId);
    await reportAccount(reporters[4]!, target.userId);
    await sweep();
    expect(await manyReports()).toHaveLength(0);

    await reportAccount(reporters[5]!, target.userId);
    await sweep();
    const [again] = await manyReports();
    expect(again!.id).not.toBe(alert!.id);
  });

  it('brings a dismissed alert back only when a new account joins, and restricts just the accounts chosen', async () => {
    const [bank] = await openAlerts('same_bank_account');
    await act(bank!.id, {
      action: 'dismiss',
      finding: 'Two brothers share one account for their shop.',
    }).expect(200);
    await sweep();
    expect(await openAlerts('same_bank_account')).toHaveLength(0);
    expect((await alerts('closed')).map((row) => row.id)).toContain(bank!.id);

    const third = await artisanNamed('Emeka Nwosu', 2);
    await addBankAccount(h, third);
    await sweep();
    const [raised] = await openAlerts('same_bank_account');
    expect(raised!.id).not.toBe(bank!.id);
    expect(idsOf(raised!)).toEqual(sorted(first, second, third));

    await act(raised!.id, {
      action: 'restrict',
      finding: 'A new account joined a payout account that was already checked.',
      accountIds: [third.userId],
    }).expect(200);
    const me = async (user: SignedInUser) =>
      (await h.http.get('/api/v1/auth/me').set(as(user)).expect(200)).body.data as JsonView;
    expect((await me(third)).readOnly).toBe(true);
    expect((await me(first)).readOnly).toBe(false);
  });
});
