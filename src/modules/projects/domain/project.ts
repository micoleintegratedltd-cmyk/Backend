import type { GeoPoint } from '../../../shared/kernel/index.js';

export const TIME_SLOTS = ['morning', 'afternoon', 'evening', 'flexible'] as const;
export type TimeSlot = (typeof TIME_SLOTS)[number];

export const PROJECT_BUDGETS = [
  'open',
  'under_20k',
  'from_20k_to_50k',
  'from_50k_to_100k',
  'above_100k',
] as const;
export type ProjectBudget = (typeof PROJECT_BUDGETS)[number];

export const DECLINE_REASONS = [
  'too_far',
  'fully_booked',
  'outside_skills',
  'budget_too_low',
  'other',
] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

export type AttachmentKind = 'photo' | 'video' | 'document' | 'voice_note';
export type ProjectStatus = 'open' | 'hired' | 'completed' | 'cancelled';

// The tabs on the customer's My projects screen.
export const PROJECT_TABS = {
  all: undefined,
  active: ['open', 'hired'],
  completed: ['completed'],
  cancelled: ['cancelled'],
} as const satisfies Record<string, ProjectStatus[] | undefined>;
export type ProjectTab = keyof typeof PROJECT_TABS;
export type RequestStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn';

// We send each project to this many artisans at a time, so customers only compare a few good quotes.
export const MATCH_SIZE = 4;
export const MAX_ATTACHMENTS = 10;

export interface ProjectAddress {
  state: string;
  area: string;
  line: string;
  landmark: string | null;
  coordinates: GeoPoint | null;
}

export interface Attachment {
  id: string;
  projectId: string;
  kind: AttachmentKind;
  key: string;
  contentType: string;
  size: number;
  durationSeconds: number | null;
  createdAt: Date;
}

export interface Project {
  id: string;
  customerId: string;
  kind: 'posted' | 'direct';
  status: ProjectStatus;
  categoryId: string;
  serviceId: string | null;
  title: string;
  description: string;
  siteAccess: string | null;
  preferredDate: string | null;
  timeSlot: TimeSlot;
  budget: ProjectBudget;
  state: string;
  area: string;
  // Rounded to about 110 m.
  approxPoint: GeoPoint | null;
  matchRounds: number;
  hiredProviderId: string | null;
  createdAt: Date;
}

export interface ProjectRequest {
  id: string;
  projectId: string;
  providerId: string;
  round: number;
  status: RequestStatus;
  distanceKm: number | null;
  declineReason: DeclineReason | null;
  declineNote: string | null;
  viewedAt: Date | null;
  respondedAt: Date | null;
  createdAt: Date;
}

export const attachmentKind = (contentType: string): AttachmentKind => {
  if (contentType.startsWith('image/')) return 'photo';
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'voice_note';
  return 'document';
};

const DAY_MS = 24 * 60 * 60 * 1000;

// A request is urgent when the customer wants the work within a day.
export function isUrgent(project: Pick<Project, 'preferredDate'>, now: Date): boolean {
  if (!project.preferredDate) return false;
  return new Date(`${project.preferredDate}T23:59:59+01:00`).getTime() - now.getTime() <= DAY_MS;
}
