import { JPEG, PDF } from '../doubles/in-memory-object-storage.js';
import type { Harness } from './harness.js';
import { bearer, signUpVerified, type SignedInUser } from './identity.js';
import { NEAR } from './marketplace.js';

export const REQUIRED_DOCUMENTS = ['owner_id', 'business_proof', 'location_proof'] as const;

// Uploads one verification document for a business, the way the app does, and returns the applicant view.
export async function addCaseDocument(h: Harness, owner: SignedInUser, kind: string) {
  const auth = bearer(owner.accessToken);
  const ticket = await h.http
    .post('/api/v1/verification/me/documents/upload')
    .set(auth)
    .send({ contentType: 'application/pdf', size: PDF.length })
    .expect(201);
  h.storage.put(ticket.body.data.key, PDF, 'application/pdf');
  const res = await h.http
    .post('/api/v1/verification/me/documents')
    .set(auth)
    .send({ kind, key: ticket.body.data.key, fileName: `${kind}.pdf` })
    .expect(201);
  return res.body.data as { id: string; status: string } & Record<string, unknown>;
}

// Uploads the required documents and applies. Returns the case id.
export async function applyForVerification(h: Harness, owner: SignedInUser): Promise<string> {
  for (const kind of REQUIRED_DOCUMENTS) await addCaseDocument(h, owner, kind);
  const res = await h.http.post('/api/v1/verification/me/submit').set(bearer(owner.accessToken)).expect(200);
  return res.body.data.id as string;
}

// Signs up an account, has admin make it a field officer and switches its session to the officer role.
export async function fieldOfficer(
  h: Harness,
  admin: SignedInUser,
  setup: {
    basePoint?: { latitude: number; longitude: number } | null;
    areas?: string[];
    capacity?: number;
  } = {},
) {
  await h.container.db.prisma.rateLimit.deleteMany();
  const officer = await signUpVerified(h, { fullName: 'Tunde Officer' });
  await h.http
    .post('/api/v1/admin/verification/officers')
    .set(bearer(admin.accessToken))
    .send({
      email: officer.email,
      basePoint: setup.basePoint === undefined ? NEAR[0] : setup.basePoint,
      baseState: 'Lagos',
      areas: setup.areas ?? ['Lekki'],
      capacity: setup.capacity ?? 5,
    })
    .expect(201);
  await h.http
    .put('/api/v1/auth/session/role')
    .set(bearer(officer.accessToken))
    .send({ role: 'field_verifier' })
    .expect(200);
  return officer;
}

// Uploads one evidence photo to a case and returns it.
export async function addEvidence(h: Harness, officer: SignedInUser, caseId: string, label = 'Shop front') {
  const auth = bearer(officer.accessToken);
  const ticket = await h.http
    .post(`/api/v1/officer/cases/${caseId}/evidence/upload`)
    .set(auth)
    .send({ contentType: 'image/jpeg', size: JPEG.length })
    .expect(201);
  h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
  const res = await h.http
    .post(`/api/v1/officer/cases/${caseId}/evidence`)
    .set(auth)
    .send({ key: ticket.body.data.key, label })
    .expect(201);
  return res.body.data as { id: string; label: string; url: string };
}
