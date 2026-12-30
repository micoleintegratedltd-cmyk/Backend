import { shortRef } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { AgenciesApi } from '../../agencies/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import { ADMIN_ONLY_EVENTS, respondentOf, type Case, type CaseActor } from '../domain/case.js';
import type { CaseRepository } from '../domain/repositories.js';

// What the admin case view needs to name people and show the job's state.
export interface AdminViewDeps {
  cases: CaseRepository;
  uploads: Uploads;
  identity: Pick<IdentityApi, 'getUser'>;
  agencies: Pick<AgenciesApi, 'staffMember'>;
  jobs: Pick<JobsApi, 'get'>;
}

export const toCaseSummary = (item: Case) => ({
  id: item.id,
  reference: shortRef(item.kind === 'dispute' ? 'DS' : 'RP', item.id),
  kind: item.kind,
  jobId: item.jobId,
  status: item.status,
  // Who raised it, and who owes the answer while the status is awaiting_provider or awaiting_customer.
  openedBy: item.openedBy,
  respondent: item.kind === 'dispute' ? respondentOf(item) : null,
  reason: item.reason,
  amountKobo: item.amountKobo,
  respondBy: item.respondBy,
  outcome: item.outcome,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
});

// The full case with its timeline and evidence, as one side or AskMico sees it.
export async function toCaseView(cases: CaseRepository, uploads: Uploads, item: Case, viewer: CaseActor) {
  const [events, files, requests] = await Promise.all([
    cases.events(item.id),
    cases.files(item.id),
    cases.evidenceRequests(item.id),
  ]);
  const admin = viewer === 'admin';
  return {
    ...toCaseSummary(item),
    you: viewer,
    description: item.description,
    askedBy: item.askedBy,
    askedVia: item.askedVia,
    // The other side's answer. providerResponse is the same text, kept for apps that read the old name.
    response: item.providerResponse,
    providerResponse: item.providerResponse,
    respondedAt: item.respondedAt,
    decision: item.decidedAt
      ? {
          outcome: item.outcome,
          providerKobo: item.providerKobo,
          customerKobo: item.customerKobo,
          note: item.decisionNote,
          // Extra-money reports: what AskMico did about it (warn, pause_job, suspend or none).
          action: item.decisionAction,
          decidedAt: item.decidedAt,
          signed: item.signed,
        }
      : null,
    // Evidence AskMico asked for. Each side sees only what was asked of them; answering is adding an update.
    evidenceRequests: requests
      .filter((request) => admin || request.party === viewer)
      .map((request) => ({
        id: request.id,
        from: request.party,
        note: request.note,
        dueAt: request.dueAt,
        answeredAt: request.answeredAt,
        createdAt: request.createdAt,
      })),
    timeline: events
      .filter((event) => admin || !ADMIN_ONLY_EVENTS.has(event.type))
      .map((event) => ({
        type: event.type,
        actor: event.actor,
        note: event.note,
        at: event.createdAt,
      })),
    files: await Promise.all(
      files.map(async (file) => ({
        id: file.id,
        contentType: file.contentType,
        size: file.size,
        fromCustomer: file.uploadedBy === item.customerId,
        url: await uploads.downloadUrl(file.key),
        createdAt: file.createdAt,
      })),
    ),
    ...(admin ? { customerId: item.customerId, providerId: item.providerId, decidedBy: item.decidedBy } : {}),
  };
}

// The case as admins see it, with its owner, the agency staff member a report is about, and whether the job
// is paused.
export async function toAdminCaseView(deps: AdminViewDeps, item: Case) {
  const [view, owner, staff, job] = await Promise.all([
    toCaseView(deps.cases, deps.uploads, item, 'admin'),
    item.ownerId ? deps.identity.getUser(item.ownerId) : null,
    item.staffMemberId ? deps.agencies.staffMember(item.providerId, item.staffMemberId) : null,
    deps.jobs.get(item.jobId),
  ]);
  return {
    ...view,
    owner: item.ownerId ? { id: item.ownerId, name: owner?.fullName ?? null } : null,
    staffMember: staff ? { id: staff.id, name: staff.fullName, hasAccount: staff.userId !== null } : null,
    job: job ? { status: job.status, paused: job.paused } : null,
  };
}

// A row in the admin queue: the summary plus who owns it.
export const toAdminCaseRow = (item: Case) => ({ ...toCaseSummary(item), ownerId: item.ownerId });
