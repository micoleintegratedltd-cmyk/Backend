import { ConflictError, DomainRuleError } from '../../../shared/kernel/index.js';

export const cannotReportOwn = () =>
  new DomainRuleError('cannot_report_own', "You can't report your own account or something you posted.");

export const alreadyReported = () =>
  new ConflictError('already_reported', 'You have already reported this. Our team is looking at it.');

export const caseClosed = () => new ConflictError('case_closed', 'This case is closed.');

export const alreadyEscalated = () =>
  new ConflictError('already_escalated', 'This case is already escalated.');

export const contentNotRemovable = () =>
  new DomainRuleError(
    'content_not_removable',
    'There is no content to remove here. Restrict the account or dismiss the case instead.',
  );

export const notCaseAccount = () =>
  new DomainRuleError('not_case_account', 'Only the accounts this case is about can be restricted.');
