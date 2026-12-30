export type StaffStatus = 'invited' | 'pending' | 'active' | 'inactive' | 'removed' | 'declined';

// Why the owner deactivated or removed someone.
export const STAFF_EXIT_REASONS = [
  'on_leave',
  'not_enough_work',
  'performance',
  'conduct',
  'left_the_agency',
  'other',
] as const;
export type StaffExitReason = (typeof STAFF_EXIT_REASONS)[number];

// Why the invited person said no.
export const INVITE_DECLINE_REASONS = [
  'joined_another_agency',
  'not_interested',
  'wrong_person',
  'other',
] as const;
export type InviteDeclineReason = (typeof INVITE_DECLINE_REASONS)[number];

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface StaffMember {
  id: string;
  agencyId: string;
  userId: string | null;
  fullName: string;
  email: string;
  roleId: string;
  skills: string[];
  workingDays: Weekday[];
  status: StaffStatus;
  inviteExpiresAt: Date | null;
  idDocumentKey: string | null;
  acceptedAt: Date | null;
  activatedAt: Date | null;
  statusReason: string | null;
  statusNote: string | null;
  createdAt: Date;
}

// How long an invite link works.
export const INVITE_DAYS = 7;

// Staff who take up a place on the plan's staff limit. Removed staff don't.
export const COUNTED: StaffStatus[] = ['invited', 'pending', 'active', 'inactive'];
