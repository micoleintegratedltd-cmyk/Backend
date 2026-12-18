export type StaffStatus = 'invited' | 'pending' | 'active' | 'inactive' | 'removed';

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
  createdAt: Date;
}

// How long an invite link works.
export const INVITE_DAYS = 7;

// Staff who take up a place on the plan's staff limit. Removed staff don't.
export const COUNTED: StaffStatus[] = ['invited', 'pending', 'active', 'inactive'];
