import { PDF } from '../doubles/in-memory-object-storage.js';
import type { Harness } from './harness.js';
import { bearer, signUpVerified, type SignedInUser } from './identity.js';

export type RoleKind = 'admin' | 'technician' | 'accountant' | 'worker';

// The agency's roles by kind, as the roles screen lists them.
export async function agencyRoles(h: Harness, owner: SignedInUser): Promise<Record<string, string>> {
  const res = await h.http.get('/api/v1/agency/roles').set(bearer(owner.accessToken)).expect(200);
  return Object.fromEntries(
    (res.body.data as { kind: string; name: string; id: string }[]).map((role) => [
      role.kind === 'custom' ? role.name : role.kind,
      role.id,
    ]),
  );
}

// The token from the last invite email sent to this address.
export function inviteToken(h: Harness, email: string): string {
  const message = h.mailer.to(email).findLast((m) => m.tag === 'agency_invite');
  const match = message?.text.match(/\/staff-invite\/([^\s]+)/);
  if (!match) throw new Error(`no invite email for ${email}`);
  return decodeURIComponent(match[1]!);
}

let people = 0;

// Invites someone with the given role. Returns the staff record and the email the invite went to.
export async function invite(
  h: Harness,
  by: SignedInUser,
  roleId: string,
  fullName = 'Halima Bello',
  skills: string[] = [],
) {
  people += 1;
  const email = `staff.${Date.now()}.${people}@gmail.com`;
  const res = await h.http
    .post('/api/v1/agency/staff')
    .set(bearer(by.accessToken))
    .send({ fullName, email, roleId, skills, workingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] })
    .expect(201);
  return { staffId: res.body.data.id as string, email };
}

// Signs up the invited person with their invited email, accepts the invite and switches to the staff role.
export async function join(h: Harness, email: string, fullName = 'Halima Bello'): Promise<SignedInUser> {
  await h.container.db.prisma.rateLimit.deleteMany();
  const person = await signUpVerified(h, { email, fullName });
  await h.http
    .post('/api/v1/agency-invites/accept')
    .set(bearer(person.accessToken))
    .send({ token: inviteToken(h, email) })
    .expect(200);
  await h.http
    .put('/api/v1/auth/session/role')
    .set(bearer(person.accessToken))
    .send({ role: 'agency_staff' })
    .expect(200);
  return person;
}

// The staff member uploads their ID document.
export async function uploadId(h: Harness, member: SignedInUser) {
  const ticket = await h.http
    .post('/api/v1/agency/me/id/upload')
    .set(bearer(member.accessToken))
    .send({ contentType: 'application/pdf', size: PDF.length })
    .expect(201);
  h.storage.put(ticket.body.data.key, PDF, 'application/pdf');
  await h.http
    .post('/api/v1/agency/me/id')
    .set(bearer(member.accessToken))
    .send({ key: ticket.body.data.key })
    .expect(201);
}

// The whole journey: invited, joined, ID uploaded and activated by the owner.
export async function activeStaff(
  h: Harness,
  owner: SignedInUser,
  kind: RoleKind,
  fullName = 'Halima Bello',
  skills: string[] = [],
) {
  const roles = await agencyRoles(h, owner);
  const { staffId, email } = await invite(h, owner, roles[kind]!, fullName, skills);
  const member = await join(h, email, fullName);
  await uploadId(h, member);
  await h.http.post(`/api/v1/agency/staff/${staffId}/activate`).set(bearer(owner.accessToken)).expect(200);
  return { member, staffId };
}
