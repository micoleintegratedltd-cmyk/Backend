import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { PDF } from '../../doubles/in-memory-object-storage.js';

describe('escrow account', () => {
  let h: Harness;
  let admin: SignedInUser;
  let customer: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
    customer = await signUpVerified(h);
  });
  afterAll(() => h.close());

  const setAccount = (user: SignedInUser, accountNumber: string) =>
    h.http
      .put('/api/v1/admin/payments/escrow-account')
      .set(bearer(user.accessToken))
      .send({ bankCode: '058', accountNumber });

  it('turns bank transfer off until an admin sets the account', async () => {
    const payment = await h.container.payments.api.request({
      jobId: randomUUID(),
      payerId: customer.userId,
      purpose: 'deposit',
      amountKobo: 1_000_000,
      description: 'Leak repair',
    });
    const view = await h.http
      .get(`/api/v1/payments/${payment.id}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(view.body.data.options).toEqual({ checkout: true, bankTransfer: null });

    const upload = await h.http
      .post('/api/v1/payments/receipts/upload')
      .set(bearer(customer.accessToken))
      .send({ contentType: 'application/pdf', size: PDF.length })
      .expect(503);
    expect(upload.body.code).toBe('bank_transfer_unavailable');

    const empty = await h.http
      .get('/api/v1/admin/payments/escrow-account')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(empty.body.data).toBeNull();
  });

  it('lets only an admin set the account, after checking it with the bank', async () => {
    await setAccount(customer, '9900482155').expect(403);

    const unknown = await setAccount(admin, '1111111111').expect(422);
    expect(unknown.body.code).toBe('bank_account_not_found');

    const saved = await setAccount(admin, '9900482155').expect(200);
    const expected = {
      bankCode: '058',
      bankName: 'GTBank',
      accountName: 'ASKMICO ESCROW LTD',
      accountNumber: '9900482155',
      updatedBy: admin.userId,
    };
    expect(saved.body.data).toMatchObject(expected);
    const read = await h.http
      .get('/api/v1/admin/payments/escrow-account')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(read.body.data).toMatchObject(expected);

    // The account number is stored encrypted, never as plain text.
    const row = await h.container.db.prisma.escrowAccount.findFirstOrThrow();
    expect(Buffer.from(row.accountNumberCipher).toString('utf8')).not.toContain('9900482155');
  });

  it('signs every change into the decision log', async () => {
    await setAccount(admin, '9900482155').expect(200);
    await setAccount(admin, '0987654321').expect(200);

    const decisions = (
      await h.http
        .get('/api/v1/admin/decisions?subjectId=00000000-0000-4000-8000-000000000001')
        .set(bearer(admin.accessToken))
        .expect(200)
    ).body.data;
    expect(decisions).toEqual([
      expect.objectContaining({
        action: 'payments.escrow_account_changed',
        adminId: admin.userId,
        details: { bankName: 'GTBank', lastFour: '4321', previous: { bankName: 'GTBank', lastFour: '2155' } },
        intact: true,
      }),
      expect.objectContaining({
        action: 'payments.escrow_account_changed',
        details: { bankName: 'GTBank', lastFour: '2155', previous: null },
        intact: true,
      }),
    ]);
  });
});
