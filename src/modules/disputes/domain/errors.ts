import {
  ConflictError,
  DomainRuleError,
  ForbiddenError,
  ValidationError,
} from '../../../shared/kernel/index.js';
import { MAX_CASE_FILES } from './case.js';

export const caseClosed = () =>
  new ConflictError('case_closed', 'This case has already been decided or withdrawn.');

export const wrongReason = () =>
  new ValidationError([{ path: 'reason', message: 'Pick a reason that fits your side of the job.' }]);

export const notYourCase = () =>
  new ForbiddenError('not_case_opener', 'Only whoever raised this dispute can withdraw it.');

export const caseNotReady = () =>
  new ConflictError(
    'case_not_ready',
    'Wait for the other side to respond, or for their 24 hours to run out.',
  );

export const alreadyResponded = () =>
  new ConflictError('already_responded', 'You have already responded to this dispute.');

export const wrongOutcome = () =>
  new DomainRuleError('wrong_outcome', 'That decision does not apply to this kind of case.', [
    { path: 'outcome', message: 'Pick a decision for this kind of case.' },
  ]);

export const tooManyFiles = () =>
  new DomainRuleError('file_limit', `You can add up to ${MAX_CASE_FILES} files.`);

export const caseExists = () =>
  new ConflictError('case_exists', 'There is already an open dispute for this job.');
