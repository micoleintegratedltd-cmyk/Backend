import type { Kobo } from '../../../shared/kernel/index.js';
import type { ChargeLine, MaterialLine } from './quote.js';
import type { Party } from './job.js';

export type VisitStatus = 'pending' | 'accepted' | 'declined' | 'superseded';

export interface VisitProposal {
  id: string;
  jobId: string;
  proposedBy: Party;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  status: VisitStatus;
  respondedAt: Date | null;
  createdAt: Date;
}

export interface JobTask {
  id: string;
  jobId: string;
  position: number;
  title: string;
  estimateMinutes: number | null;
  doneAt: Date | null;
  note: string | null;
  createdAt: Date;
}

// Every task counts the same, so progress is the share of tasks done.
export const progressPercent = (tasks: Pick<JobTask, 'doneAt'>[]): number =>
  tasks.length === 0 ? 0 : Math.round((tasks.filter((task) => task.doneAt).length / tasks.length) * 100);

export interface JobUpdate {
  id: string;
  jobId: string;
  authorId: string;
  note: string;
  createdAt: Date;
}

export const FILE_PURPOSES = [
  'visit_photo',
  'progress_photo',
  'task_photo',
  'completion_photo',
  'change_photo',
  'change_follow_up',
] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

export interface JobFile {
  id: string;
  jobId: string;
  uploadedBy: string;
  purpose: FilePurpose;
  key: string;
  contentType: string;
  size: number;
  taskId: string | null;
  updateId: string | null;
  changeRequestId: string | null;
  createdAt: Date;
}

export type ChangeStatus =
  | 'awaiting_price'
  | 'awaiting_review'
  | 'awaiting_customer'
  | 'awaiting_top_up'
  | 'applied'
  | 'declined'
  | 'rejected'
  | 'withdrawn';

export const OPEN_CHANGE_STATUSES: ChangeStatus[] = [
  'awaiting_price',
  'awaiting_review',
  'awaiting_customer',
  'awaiting_top_up',
];

export const CHANGE_DECLINE_REASONS = [
  'too_expensive',
  'not_needed',
  'want_second_opinion',
  'other',
] as const;
export type ChangeDeclineReason = (typeof CHANGE_DECLINE_REASONS)[number];

// Who AskMico gave the held money to: all to the artisan, all back to the customer, or split between them.
export const HELD_OUTCOMES = ['provider', 'customer', 'split'] as const;
export type HeldOutcome = (typeof HELD_OUTCOMES)[number];

export interface ChangeRequest {
  id: string;
  jobId: string;
  initiatedBy: Party;
  description: string;
  status: ChangeStatus;
  previousTotalKobo: Kobo;
  newTotalKobo: Kobo | null;
  charges: ChargeLine[] | null;
  materials: MaterialLine[] | null;
  note: string | null;
  needsReview: boolean;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  declineReason: ChangeDeclineReason | null;
  declineNote: string | null;
  heldKobo: Kobo | null;
  followUpNote: string | null;
  followUpAt: Date | null;
  heldOutcome: HeldOutcome | null;
  heldProviderKobo: Kobo | null;
  settledBy: string | null;
  settledAt: Date | null;
  respondedAt: Date | null;
  createdAt: Date;
}

export const extraOf = (change: Pick<ChangeRequest, 'newTotalKobo' | 'previousTotalKobo'>): Kobo =>
  (change.newTotalKobo ?? change.previousTotalKobo) - change.previousTotalKobo;

export interface JobActivity {
  id: string;
  jobId: string;
  actor: Party;
  actorId: string | null;
  type: string;
  data: Record<string, unknown>;
  createdAt: Date;
}
