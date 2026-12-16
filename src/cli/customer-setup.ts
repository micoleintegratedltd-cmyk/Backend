import { randomInt } from 'node:crypto';
import type { CapturingSms } from './capture.js';
import type { ApiCall } from './local-api.js';

// Gets a new customer ready to post projects, the way the app does: a Lagos address and a verified phone.
export async function setUpCustomer(call: ApiCall, sms: CapturingSms, token: string): Promise<void> {
  await call(
    'POST',
    '/customers/me/addresses',
    {
      label: 'Home',
      state: 'Lagos',
      area: 'Ikeja',
      line: '12 Test Street, Alausa',
      coordinates: { latitude: 6.6018, longitude: 3.3515 },
    },
    token,
  );
  const phone = `0803${randomInt(1_000_000, 9_999_999)}`;
  await call('POST', '/auth/phone', { phone }, token);
  await call('POST', '/auth/phone/verify', { code: sms.codeFor(`+234${phone.slice(1)}`) }, token);
}
