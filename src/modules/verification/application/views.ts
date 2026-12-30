import { firstName, shortRef } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { IdentityApi } from '../../identity/index.js';
import {
  type CaseDocument,
  type CaseEntry,
  type CaseEvidence,
  detailsView,
  type DocumentKind,
  type VerificationCase,
} from '../domain/case.js';
import { checklistView } from '../domain/checklist.js';
import type { SubjectDetails } from './subjects.js';

export interface ViewDeps {
  uploads: Uploads;
  identity: IdentityApi;
}

export const caseReference = (verification: Pick<VerificationCase, 'id'>) => shortRef('VC', verification.id);

const nameOf = async (identity: IdentityApi, userId: string | null) =>
  userId ? ((await identity.getUser(userId))?.fullName ?? null) : null;

async function documentViews(uploads: Uploads, documents: CaseDocument[]) {
  return Promise.all(
    documents.map(async (doc) => ({
      id: doc.id,
      kind: doc.kind,
      fileName: doc.fileName,
      contentType: doc.contentType,
      size: doc.size,
      status: doc.status,
      note: doc.note,
      url: await uploads.downloadUrl(doc.key),
      createdAt: doc.createdAt,
    })),
  );
}

async function evidenceViews(uploads: Uploads, evidence: CaseEvidence[]) {
  return Promise.all(
    evidence.map(async (file) => ({
      id: file.id,
      label: file.label,
      contentType: file.contentType,
      size: file.size,
      url: await uploads.downloadUrl(file.key),
      createdAt: file.createdAt,
    })),
  );
}

const timeline = (entries: CaseEntry[]) =>
  entries.map((entry) => ({ kind: entry.kind, at: entry.createdAt }));

const decisionView = (verification: VerificationCase) =>
  verification.decision
    ? {
        decision: verification.decision,
        reason: verification.decisionReason,
        decidedAt: verification.decidedAt,
        dueAt: verification.dueAt,
      }
    : null;

// What the provider sees: their documents, where the case is, the visit with the officer's first name, and
// the outcome. Officer notes and checks stay with AskMico.
export async function toApplicantView(
  deps: ViewDeps,
  verification: VerificationCase | null,
  documents: CaseDocument[],
  entries: CaseEntry[],
  required: DocumentKind[],
) {
  if (!verification) {
    return { status: 'not_started', requiredDocuments: required, documents: [] };
  }
  const officer = await nameOf(deps.identity, verification.officerId);
  const kinds = new Set(documents.filter((doc) => doc.status !== 'replace').map((doc) => doc.kind));
  return {
    id: verification.id,
    reference: caseReference(verification),
    status: verification.status,
    requiredDocuments: required,
    missingDocuments: required.filter((kind) => !kinds.has(kind)),
    documents: await documentViews(deps.uploads, documents),
    details: detailsView(verification.details),
    fieldCheck: verification.fieldCheck,
    visit: verification.visit.startsAt
      ? {
          startsAt: verification.visit.startsAt,
          endsAt: verification.visit.endsAt,
          message: verification.visit.message,
          status: verification.visit.status,
          officer: officer ? { firstName: firstName(officer), role: 'AskMico verification officer' } : null,
        }
      : null,
    outcome: decisionView(verification),
    dueAt: verification.dueAt,
    submittedAt: verification.submittedAt,
    timeline: timeline(entries),
  };
}

// A row in admin's or the officer's case list.
export async function toCaseRow(deps: ViewDeps, verification: VerificationCase, subject: SubjectDetails) {
  return {
    id: verification.id,
    reference: caseReference(verification),
    subjectType: verification.subjectType,
    subjectId: verification.subjectId,
    name: subject.name,
    area: subject.area,
    state: subject.state,
    status: verification.status,
    // The provider's category advises a field visit.
    fieldCheckSuggested: subject.fieldCheckRequired,
    licenceRequired: subject.licenceRequired,
    officer: verification.officerId
      ? { id: verification.officerId, name: await nameOf(deps.identity, verification.officerId) }
      : null,
    visitStartsAt: verification.visit.startsAt,
    findingTitle: verification.findingTitle,
    submittedAt: verification.submittedAt,
    updatedAt: verification.updatedAt,
  };
}

// Everything on a case, for admin and for the officer it is assigned to.
export async function toCaseView(
  deps: ViewDeps,
  verification: VerificationCase,
  subject: SubjectDetails,
  documents: CaseDocument[],
  evidence: CaseEvidence[],
  entries: CaseEntry[],
) {
  return {
    ...(await toCaseRow(deps, verification, subject)),
    subject: {
      name: subject.name,
      ownerName: subject.ownerName,
      category: subject.category,
      services: subject.services,
      address: subject.address,
      state: subject.state,
      area: subject.area,
      point: subject.point,
      // Customers never get the provider's number, and neither do officers: visits are arranged in the app.
      contactRoute: 'in_app',
    },
    // What the applicant gave: the ID type and its last four characters, the CAC number and the address.
    details: detailsView(verification.details),
    fieldCheck: verification.fieldCheck,
    instructions: verification.instructions,
    assignedAt: verification.assignedAt,
    documents: [
      ...(await documentViews(deps.uploads, documents)),
      ...subject.filedDocuments.map((doc) => ({ ...doc, status: 'on_file' })),
    ],
    visit: verification.visit,
    // What to check on site, with a hint for each and what the officer recorded so far.
    checklist: checklistView(verification.subjectType, verification.checks),
    checks: verification.checks,
    notes: verification.notes,
    finding: verification.finding,
    evidence: await evidenceViews(deps.uploads, evidence),
    evidenceSubmittedAt: verification.evidenceSubmittedAt,
    outcome: decisionView(verification),
    dueAt: verification.dueAt,
    history: await Promise.all(
      entries.map(async (entry) => ({
        kind: entry.kind,
        body: entry.body,
        by: await nameOf(deps.identity, entry.authorId),
        at: entry.createdAt,
      })),
    ),
  };
}
