import type { Weekday } from './staff.js';

export type AssignmentStatus = 'notified' | 'acknowledged' | 'declined' | 'expired' | 'released';

export interface Assignment {
  id: string;
  agencyId: string;
  jobId: string;
  staffId: string;
  lead: boolean;
  status: AssignmentStatus;
  declineReason: string | null;
  assignedBy: string;
  respondBy: Date;
  respondedAt: Date | null;
  createdAt: Date;
}

// Staff still on the job: told about it, or said yes.
export const LIVE: AssignmentStatus[] = ['notified', 'acknowledged'];

// Staff have this long to acknowledge or decline a new assignment.
export const RESPOND_HOURS = 2;

// Jobs the customer has paid for and that aren't finished: the ones staff can be put on.
export const STAFFABLE_JOB_STATUSES = [
  'scheduling',
  'visit_booked',
  'visited',
  'revised_quoted',
  'awaiting_top_up',
  'ready',
  'in_progress',
];

export interface WorkSubmission {
  id: string;
  agencyId: string;
  jobId: string;
  staffId: string;
  note: string | null;
  photoKeys: string[];
  status: 'pending' | 'approved' | 'returned';
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

export interface StaffReport {
  id: string;
  agencyId: string;
  jobId: string;
  staffId: string;
  body: string;
  createdAt: Date;
}

const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// The weekday in Lagos, to check a job's date against someone's working days.
export const lagosWeekday = (at: Date): Weekday =>
  DAYS[new Date(at.getTime() + LAGOS_OFFSET_MS).getUTCDay()]!;
