import { randomInt } from 'node:crypto';
import type { CapturingSms } from './capture.js';
import type { ApiCall } from './local-api.js';

// A tiny valid PDF, so the ID upload passes the same file check the app's uploads go through.
const ID_PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 1)]);

interface Category {
  id: string;
  slug: string;
  services: { id: string }[];
}

// Takes a new artisan account through the whole application, the way the app does, and has an admin approve
// it. The artisan works across Lagos State, so any Lagos project can be matched to them.
export async function setUpProvider(
  call: ApiCall,
  sms: CapturingSms,
  artisan: { userId: string; token: string },
  admin: { email: string; password: string },
): Promise<void> {
  const { token } = artisan;
  const categories = (await call('GET', '/catalog/categories')) as unknown as Category[];
  const trade = categories.find((c) => c.slug === 'plumbing') ?? categories[0];
  if (!trade) throw new Error('The catalog is empty.');

  await call(
    'PATCH',
    '/artisans/me/profile',
    {
      bio: 'Test artisan for the frontend team. Takes any job in Lagos.',
      yearsOfExperience: 5,
      categoryId: trade.id,
      serviceIds: trade.services.slice(0, 3).map((s) => s.id),
      startingPrice: 15000,
      workingHours: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => ({
        day,
        opens: '08:00',
        closes: '18:00',
      })),
      baseState: 'Lagos',
      baseArea: 'Ikeja',
      basePoint: { latitude: 6.6018, longitude: 3.3515 },
      serviceAreas: ['Ikeja', 'Yaba', 'Lekki', 'Surulere'],
      travelStateWide: true,
    },
    token,
  );

  // A ready customer already verified a phone, and asking for another code so soon would be refused.
  const me = await call('GET', '/auth/me', undefined, token);
  if (!me['phoneVerified']) {
    const phone = `0803${randomInt(1_000_000, 9_999_999)}`;
    await call('POST', '/auth/phone', { phone }, token);
    await call('POST', '/auth/phone/verify', { code: sms.codeFor(`+234${phone.slice(1)}`) }, token);
  }

  await call(
    'PATCH',
    '/artisans/me/verification',
    {
      firstName: 'Test',
      lastName: 'Artisan',
      dateOfBirth: '1990-01-01',
      idType: 'nin_slip',
      workshop: { state: 'Lagos', area: 'Ikeja', line: 'Test workshop, Allen Avenue' },
    },
    token,
  );

  const ticket = (await call(
    'POST',
    '/artisans/me/documents/upload',
    { contentType: 'application/pdf', size: ID_PDF.length },
    token,
  )) as { key: string; url: string };
  const put = await fetch(ticket.url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: ID_PDF,
  });
  if (!put.ok) throw new Error(`Uploading the ID to storage failed: ${put.status} ${await put.text()}`);
  await call(
    'POST',
    '/artisans/me/documents',
    { kind: 'id_front', key: ticket.key, fileName: 'id.pdf' },
    token,
  );
  await call('POST', '/artisans/me/application/submit', { confirm: true }, token);

  const login = await call('POST', '/auth/login', { email: admin.email, password: admin.password });
  const adminToken = (login['session'] as { accessToken: string } | undefined)?.accessToken;
  if (!adminToken) throw new Error(`The admin sign-in did not finish: ${String(login['status'])}.`);
  await call('PUT', '/auth/session/role', { role: 'admin' }, adminToken);
  await call('POST', `/admin/artisans/${artisan.userId}/review`, { decision: 'approved' }, adminToken);
}
