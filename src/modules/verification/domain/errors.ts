import { ConflictError, DomainRuleError, ForbiddenError } from '../../../shared/kernel/index.js';
import { MAX_DOCUMENTS } from './case.js';

const required = (missing: string[]) => missing.map((path) => ({ path, message: 'Required.' }));

export const wrongStatus = (doing: string) =>
  new ConflictError('case_status', `This case can't ${doing} right now.`);

export const documentsMissing = (missing: string[]) =>
  new DomainRuleError(
    'documents_missing',
    'Upload every required document before you apply.',
    required(missing),
  );

export const documentsNeedReplacing = () =>
  new DomainRuleError(
    'documents_need_replacing',
    'Replace the documents AskMico flagged before you send your application again.',
  );

export const tooManyDocuments = () =>
  new DomainRuleError('document_limit', `You can upload up to ${MAX_DOCUMENTS} documents.`);

export const pageNotLive = () =>
  new DomainRuleError(
    'page_not_live',
    'Publish your business page or store before you apply for verification.',
  );

export const notApplicant = () =>
  new ForbiddenError('role_required', 'Only businesses apply for verification here.');

export const officerRoleClash = () =>
  new DomainRuleError(
    'role_clash',
    'This account works on AskMico as a provider, so it cannot verify other providers.',
  );

export const notAnOfficer = () =>
  new DomainRuleError('not_an_officer', 'Pick an active field verification officer.');

export const reasonRequired = () =>
  new DomainRuleError('reason_required', 'Say why, so the provider knows what to do next.', [
    { path: 'reason', message: 'Required for this decision.' },
  ]);

export const findingsIncomplete = (missing: string[]) =>
  new DomainRuleError(
    'findings_incomplete',
    'Add your notes and at least one photo before you submit.',
    required(missing),
  );

export const visitNotConfirmed = () =>
  new ConflictError(
    'visit_not_confirmed',
    'Wait for the provider to confirm the visit time before you start.',
  );

export const tooMuchEvidence = (max: number) =>
  new DomainRuleError('evidence_limit', `A case can hold up to ${max} evidence files.`);

export const checksNotOnList = (items: string[]) =>
  new DomainRuleError(
    'check_not_on_list',
    "Some checks aren't on this case's checklist, or their result doesn't fit.",
    items.map((item) => ({ path: `checks.${item}`, message: 'Not on the checklist for this case.' })),
  );
