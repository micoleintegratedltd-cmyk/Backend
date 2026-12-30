import type { Kobo } from '../../../shared/kernel/index.js';

export const JOB_STATUSES = [
  'quoting',
  'quoted',
  'awaiting_payment',
  'scheduling',
  'visit_booked',
  'visited',
  'revised_quoted',
  'awaiting_top_up',
  'ready',
  'in_progress',
  'awaiting_confirmation',
  'disputed',
  'completed',
  'cancelled',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export type Party = 'customer' | 'provider' | 'admin' | 'system';

// Jobs that are still being agreed, have money in escrow or are being worked on.
export const ACTIVE_STATUSES: JobStatus[] = JOB_STATUSES.filter(
  (status) => status !== 'completed' && status !== 'cancelled',
);

// Once paid, escrow holds the customer's money until the job ends.
export const PAID_STATUSES: JobStatus[] = [
  'scheduling',
  'visit_booked',
  'visited',
  'revised_quoted',
  'awaiting_top_up',
  'ready',
  'in_progress',
  'awaiting_confirmation',
  'disputed',
];

// Before the visit, the customer can walk away with all their money back.
export const FREE_CANCEL: JobStatus[] = [
  'quoting',
  'quoted',
  'awaiting_payment',
  'scheduling',
  'visit_booked',
];
// After the visit and before work starts, the artisan keeps the transport fare.
export const FARE_CANCEL: JobStatus[] = ['visited', 'revised_quoted', 'awaiting_top_up', 'ready'];

// The artisan can see the exact address once the customer has paid.
export const showsExactAddress = (status: JobStatus): boolean => PAID_STATUSES.includes(status);

// What AskMico can decide on a disputed job.
export type DisputeOutcome = 'release' | 'refund_minus_fare' | 'split';

// How long the customer has to confirm finished work before the money is released anyway.
export const CONFIRM_WINDOW_HOURS = 24;

// How the customer is getting the materials: bought through the AskMico shop or on their own.
export const MATERIALS_PLANS = ['shop', 'myself'] as const;
export type MaterialsPlan = (typeof MATERIALS_PLANS)[number];

// The customer can say how they are getting materials any time before the work is handed over.
export const MATERIALS_PLAN_STATUSES: JobStatus[] = [
  'quoted',
  'awaiting_payment',
  'scheduling',
  'visit_booked',
  'visited',
  'revised_quoted',
  'awaiting_top_up',
  'ready',
  'in_progress',
];

// The provider can set when the work will start once the visit is done and before work starts.
export const START_PLAN_STATUSES: JobStatus[] = ['visited', 'revised_quoted', 'awaiting_top_up', 'ready'];

// A change that adds more than this share of the agreed price is checked by AskMico first.
export const CHANGE_REVIEW_PERCENT = 10;

// Someone from an agency working on the job. Customers see first names only.
export interface TeamMember {
  firstName: string;
  lead: boolean;
}

export interface Job {
  id: string;
  projectId: string;
  requestId: string;
  customerId: string;
  providerId: string;
  title: string;
  categoryId: string;
  serviceId: string | null;
  status: JobStatus;
  agreedTotalKobo: Kobo | null;
  pendingTotalKobo: Kobo | null;
  transportKobo: Kobo | null;
  acceptedQuoteId: string | null;
  visitStartsAt: Date | null;
  visitEndsAt: Date | null;
  visitCheckedInAt: Date | null;
  visitFindings: string | null;
  visitExtraMaterials: string | null;
  team: TeamMember[];
  materialsPlan: MaterialsPlan | null;
  plannedStartAt: Date | null;
  startedAt: Date | null;
  completionRequestedAt: Date | null;
  completionNote: string | null;
  confirmBy: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelledBy: Party | null;
  cancelReason: string | null;
  escalatedAt: Date | null;
  escalatedBy: string | null;
  escalationReason: string | null;
  pausedAt: Date | null;
  pausedBy: string | null;
  pauseReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// An admin paused the job and it is still going. Closed jobs don't count as paused.
export const isPaused = (job: Pick<Job, 'pausedAt' | 'status'>): boolean =>
  job.pausedAt !== null && ACTIVE_STATUSES.includes(job.status);

export const partyOf = (job: Pick<Job, 'customerId' | 'providerId'>, userId: string): Party | null =>
  job.customerId === userId ? 'customer' : job.providerId === userId ? 'provider' : null;
