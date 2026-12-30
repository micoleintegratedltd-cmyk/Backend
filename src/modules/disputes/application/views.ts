import { shortRef } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import { respondentOf, type Case, type CaseActor } from '../domain/case.js';
import type { CaseRepository } from '../domain/repositories.js';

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
  const [events, files] = await Promise.all([cases.events(item.id), cases.files(item.id)]);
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
          decidedAt: item.decidedAt,
          signed: item.signed,
        }
      : null,
    timeline: events.map((event) => ({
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
    ...(viewer === 'admin'
      ? { customerId: item.customerId, providerId: item.providerId, decidedBy: item.decidedBy }
      : {}),
  };
}
