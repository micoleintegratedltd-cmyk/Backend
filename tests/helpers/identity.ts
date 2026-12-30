import { grantAdmin } from '../../src/modules/identity/index.js';
import type { AdminRole } from '../../src/shared/kernel/index.js';
import type { Harness } from './harness.js';

export const PASSWORD = 'Str0ngPassword';

export interface SignedInUser {
  userId: string;
  email: string;
  accessToken: string;
  refreshToken: string;
}

let counter = 0;

// Sign-up details that are different every time.
export function newPerson(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    role: 'customer',
    fullName: 'Amaka Eze',
    email: `amaka.${Date.now()}.${counter}@gmail.com`,
    password: PASSWORD,
    agreeToTerms: true,
    ...overrides,
  };
}

// Signs up an account, verifies it and returns its session.
export async function signUpVerified(
  h: Harness,
  overrides: Record<string, unknown> = {},
): Promise<SignedInUser> {
  const person = newPerson(overrides);
  const signup = await h.http.post('/api/v1/auth/signup').send(person).expect(201);
  const code = h.mailer.lastCodeFor(person.email);
  const verified = await h.http
    .post('/api/v1/auth/email/verify')
    .send({ email: person.email, code })
    .expect(200);
  return {
    userId: signup.body.data.userId,
    email: person.email,
    accessToken: verified.body.data.session.accessToken,
    refreshToken: verified.body.data.session.refreshToken,
  };
}

// The Authorization header for a session token.
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

// Adds version 1 of each legal document.
export async function seedLegalDocuments(h: Harness) {
  const docs = [
    { kind: 'terms_of_service', title: 'Terms of service', required: true },
    { kind: 'privacy_policy', title: 'Privacy policy', required: true },
    { kind: 'escrow_payments', title: 'Escrow & payments policy', required: true },
    { kind: 'community_guidelines', title: 'Community & dispute guidelines', required: false },
  ] as const;
  for (const doc of docs) {
    await h.container.db.prisma.legalDocument.create({
      data: {
        id: crypto.randomUUID(),
        kind: doc.kind,
        version: 1,
        title: doc.title,
        summary: `${doc.title} summary`,
        url: `https://askmico.com/legal/${doc.kind}/v1`,
        required: doc.required,
      },
    });
  }
  return h.container.db.prisma.legalDocument.findMany({ orderBy: { kind: 'asc' } });
}

// Signs up a verified account, makes it an admin and switches the session to the admin role.
export async function signInAdmin(h: Harness): Promise<SignedInUser> {
  const user = await signUpVerified(h);
  await grantAdmin(h.container.db.prisma, h.container.crypto.blindIndex, user.email);
  await h.http
    .put('/api/v1/auth/session/role')
    .set(bearer(user.accessToken))
    .send({ role: 'admin' })
    .expect(200);
  return user;
}

// An admin with only these admin roles instead of super admin. Roles count from the next request.
export async function signInAdminWith(h: Harness, roles: AdminRole[]): Promise<SignedInUser> {
  const user = await signInAdmin(h);
  await h.container.db.prisma.user.update({ where: { id: user.userId }, data: { adminRoles: roles } });
  return user;
}

// Opens and accepts every required legal document for a user.
export async function acceptRequiredTerms(h: Harness, user: SignedInUser) {
  if ((await h.container.db.prisma.legalDocument.count()) === 0) await seedLegalDocuments(h);
  // The current version of each document, as the app sees them.
  const current = await h.http.get('/api/v1/legal/documents').expect(200);
  const docs = (current.body.data as { id: string; required: boolean }[]).filter((doc) => doc.required);
  for (const doc of docs) {
    await h.http.post(`/api/v1/legal/documents/${doc.id}/open`).set(bearer(user.accessToken)).expect(204);
  }
  await h.http
    .post('/api/v1/legal/accept')
    .set(bearer(user.accessToken))
    .send({ documentIds: docs.map((doc) => doc.id) })
    .expect(200);
}

// Texts a code to the number and confirms it.
export async function verifyPhone(h: Harness, user: SignedInUser, phone = '08034567890') {
  await h.http.post('/api/v1/auth/phone').set(bearer(user.accessToken)).send({ phone }).expect(202);
  const code = h.sms.lastCodeFor(`+234${phone.slice(1)}`);
  await h.http.post('/api/v1/auth/phone/verify').set(bearer(user.accessToken)).send({ code }).expect(200);
}

// Access tokens are short-lived. After a test moves the clock on, this refreshes the session like the app does.
export async function refreshSession(h: Harness, user: SignedInUser): Promise<void> {
  const res = await h.http
    .post('/api/v1/auth/token/refresh')
    .send({ refreshToken: user.refreshToken })
    .expect(200);
  user.accessToken = res.body.data.accessToken;
  user.refreshToken = res.body.data.refreshToken;
}
