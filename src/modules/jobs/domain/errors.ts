import { ConflictError, DomainRuleError, formatNaira } from '../../../shared/kernel/index.js';
import type { JobStatus } from './job.js';

export const wrongStage = (status: JobStatus) =>
  new ConflictError('job_wrong_stage', `This can't be done while the job is ${status.replaceAll('_', ' ')}.`);

export const quoteNotOpen = () =>
  new ConflictError('quote_not_open', 'This quote has already been answered or replaced.');

export const quoteExpired = () =>
  new ConflictError('quote_expired', 'This quote has expired. Ask the artisan to send a new one.');

export const chargesMissing = (kinds: string[]) =>
  new DomainRuleError(
    'charges_missing',
    'Add the workmanship and the transport fare, even if the fare is zero.',
    kinds.map((kind) => ({ path: 'charges', message: `Add a ${kind} line.` })),
  );

export const validityInPast = () =>
  new DomainRuleError('valid_until_past', 'The quote must still be valid today or later.', [
    { path: 'validUntil', message: 'Pick today or a later date.' },
  ]);

export const visitNotOpen = () =>
  new ConflictError('visit_not_open', 'This visit time has already been answered or replaced.');

export const visitInPast = () =>
  new DomainRuleError('visit_in_past', 'Pick a visit time in the future.', [
    { path: 'startsAt', message: 'Pick a time in the future.' },
  ]);

export const ownProposal = () =>
  new ConflictError('own_proposal', 'Wait for the other side to answer the time you suggested.');

export const tasksRequired = () =>
  new DomainRuleError('tasks_required', 'Add at least one task before you start the job.');

export const tasksUnfinished = () =>
  new DomainRuleError('tasks_unfinished', 'Tick off every task before you mark the job done.');

export const photosRequired = () =>
  new DomainRuleError('photos_required', 'Add at least one photo of the finished work.', [
    { path: 'photos', message: 'Add a photo.' },
  ]);

export const checkInRequired = () => new ConflictError('check_in_required', 'Check in at the site first.');

export const changeOpen = () =>
  new ConflictError('change_open', 'Finish the change that is already open before starting another.');

export const changeNotOpen = () =>
  new ConflictError('change_not_open', 'This change has already been answered or closed.');

export const cancelNotAllowed = () =>
  new ConflictError(
    'cancel_not_allowed',
    'Work has started, so the job can no longer be cancelled. Raise a dispute if something is wrong.',
  );

export const jobHoldsMoney = () =>
  new ConflictError(
    'job_holds_money',
    'An artisan is booked and paid for this project. Cancel the job instead, so the money is sorted out.',
  );

export const splitTooLarge = (heldKobo: number) =>
  new DomainRuleError(
    'split_too_large',
    `The artisan's share can't be more than the ${formatNaira(heldKobo)} in escrow.`,
    [{ path: 'providerKobo', message: "Lower the artisan's share." }],
  );
