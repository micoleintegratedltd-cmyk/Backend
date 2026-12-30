import { ConflictError, DomainRuleError, ForbiddenError, formatNaira } from '../../../shared/kernel/index.js';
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

export const startInPast = () =>
  new DomainRuleError('start_in_past', 'Pick a start time in the future.', [
    { path: 'startsAt', message: 'Pick a time in the future.' },
  ]);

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

export const followUpNotAllowed = () =>
  new ConflictError(
    'follow_up_not_allowed',
    'You can add a note once, to a change of yours the customer declined, before AskMico decides.',
  );

export const cancelNotAllowed = () =>
  new ConflictError(
    'cancel_not_allowed',
    'Work has started, so the job can no longer be cancelled. Raise a dispute if something is wrong.',
  );

export const adminCancelNotAllowed = (status: JobStatus) =>
  new ConflictError(
    'cancel_not_allowed',
    `This booking is ${status.replaceAll('_', ' ')}, so it can't be cancelled here. Settle it through a dispute.`,
  );

export const jobPaused = () =>
  new ConflictError(
    'job_paused',
    'AskMico has paused this job while it looks into something. Nothing can change until it is resumed.',
  );

export const alreadyPaused = () => new ConflictError('already_paused', 'This booking is already paused.');

export const notPaused = () => new ConflictError('not_paused', 'This booking is not paused.');

export const notActive = () =>
  new ConflictError('job_closed', 'This booking is finished or cancelled, so it can no longer be paused.');

export const alreadyEscalated = () =>
  new ConflictError('already_escalated', 'This booking is already escalated.');

export const notEscalated = () => new ConflictError('not_escalated', 'This booking is not escalated.');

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

export const earlyPayoutNotOnPlan = () =>
  new ForbiddenError('plan_required', 'Early payout requests come with Business Plus.');

export const earlyPayoutTooLarge = (maxKobo: number) =>
  new DomainRuleError(
    'early_payout_too_large',
    `You can ask for up to ${formatNaira(maxKobo)}, half of what is in escrow now.`,
  );

export const earlyPayoutUsed = () =>
  new ConflictError('early_payout_used', 'This job already has an early payout request.');

export const noEarlyPayoutRequest = () =>
  new ConflictError('early_payout_not_open', 'There is no early payout request waiting for an answer.');
