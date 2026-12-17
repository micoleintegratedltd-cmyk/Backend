import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signUpVerified } from '../../helpers/identity.js';

describe('bank list', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  afterAll(() => h.close());

  it("uses the backup list while Payaza's own list fails, and goes back to Payaza when it works", async () => {
    await h.reset();
    const user = await signUpVerified(h);
    h.payaza.banksWork = false;

    const backup = await h.http.get('/api/v1/banking/banks').set(bearer(user.accessToken)).expect(200);
    expect(backup.body.data).toEqual([{ code: '000014', name: 'Access Bank' }]);
    const lookup = await h.http
      .post('/api/v1/banking/lookup')
      .set(bearer(user.accessToken))
      .send({ bankCode: '000014', accountNumber: '0690000031' })
      .expect(200);
    expect(lookup.body.data).toEqual({
      bankCode: '000014',
      bankName: 'Access Bank',
      accountName: 'TOLU ADE',
    });

    h.payaza.banksWork = true;
    const payaza = await h.http.get('/api/v1/banking/banks').set(bearer(user.accessToken)).expect(200);
    expect(payaza.body.data.map((b: { name: string }) => b.name)).toEqual(['GTBank', 'Zenith Bank']);
  });
});
