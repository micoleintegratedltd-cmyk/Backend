import type { PageCursor } from '../../../shared/kernel/index.js';
import type { EarlyPayout } from './early-payout.js';
import type { Job, JobStatus, Party, TeamMember } from './job.js';
import type { Quote } from './quote.js';
import type {
  ChangeRequest,
  FilePurpose,
  JobActivity,
  JobFile,
  JobTask,
  JobUpdate,
  VisitProposal,
  VisitStatus,
} from './work.js';

export type NewJob = Pick<
  Job,
  'projectId' | 'requestId' | 'customerId' | 'providerId' | 'title' | 'categoryId' | 'serviceId'
>;

export type JobChanges = Partial<
  Omit<Job, 'id' | 'projectId' | 'requestId' | 'customerId' | 'providerId' | 'team'>
>;

// A note admins keep on a booking. Only admins see it.
export interface JobAdminNote {
  id: string;
  jobId: string;
  authorId: string;
  body: string;
  createdAt: Date;
}

export interface JobNoteRepository {
  add(note: JobAdminNote): Promise<void>;
  // Newest first.
  list(jobId: string, limit: number): Promise<JobAdminNote[]>;
}

export interface ProviderJobStats {
  quotesSent: number;
  quotesWon: number;
  jobsCompleted: number;
}

export interface JobRepository {
  create(job: NewJob, at: Date): Promise<Job>;
  // First quotes the provider sent since the date, how many customers accepted, and jobs finished since then.
  providerStats(providerId: string, since: Date): Promise<ProviderJobStats>;
  // Jobs the user is on as customer or provider, and how many are still going.
  bookingCounts(userId: string): Promise<{ total: number; active: number }>;
  // The agency staff on the job, as the customer sees them.
  setTeam(jobId: string, team: TeamMember[]): Promise<void>;
  find(jobId: string): Promise<Job | null>;
  // A provider's jobs in these statuses, newest first; finished ones can be limited to when they finished.
  forProvider(
    providerId: string,
    filter: { statuses: JobStatus[]; completedFrom?: Date; completedTo?: Date; limit: number },
  ): Promise<Job[]>;
  // The provider's booked site visits that overlap this window, on any job.
  bookedVisits(providerId: string, from: Date, to: Date): Promise<{ startsAt: Date; endsAt: Date }[]>;
  // The job a provider took on for a project, if any.
  findForProject(projectId: string, providerId: string): Promise<Job | null>;
  lock(jobId: string): Promise<Job | null>;
  update(jobId: string, changes: JobChanges, at: Date): Promise<Job>;
  list(filter: {
    customerId?: string;
    providerId?: string;
    projectId?: string;
    statuses: JobStatus[];
  }): Promise<Job[]>;
  // Every job, for admins. idSuffix is the tail of the id that a JB- reference shows.
  search(filter: {
    statuses?: JobStatus[];
    idSuffix?: string;
    escalated?: boolean;
    before?: PageCursor;
    limit: number;
  }): Promise<Job[]>;
  // Jobs whose confirmation window has run out, oldest first.
  dueForRelease(now: Date, limit: number): Promise<string[]>;
  addActivity(activity: Omit<JobActivity, 'id'>): Promise<void>;
  activities(jobId: string): Promise<JobActivity[]>;
}

export type NewQuote = Omit<
  Quote,
  'id' | 'version' | 'status' | 'viewedAt' | 'respondedAt' | 'responseNote' | 'rejectReason' | 'flaggedLines'
>;

export interface QuoteRepository {
  // Saves the next version of the job's quote and marks an earlier one still waiting for an answer as replaced.
  create(quote: NewQuote): Promise<Quote>;
  find(quoteId: string): Promise<Quote | null>;
  lock(quoteId: string): Promise<Quote | null>;
  list(jobId: string): Promise<Quote[]>;
  latest(jobIds: string[]): Promise<Map<string, Quote>>;
  update(
    quoteId: string,
    changes: Partial<
      Pick<Quote, 'status' | 'viewedAt' | 'respondedAt' | 'responseNote' | 'rejectReason' | 'flaggedLines'>
    >,
  ): Promise<Quote>;
}

export interface VisitRepository {
  // Saves a suggested time and closes any earlier one still waiting for an answer.
  propose(visit: Omit<VisitProposal, 'id' | 'status' | 'respondedAt'>): Promise<VisitProposal>;
  lock(visitId: string): Promise<VisitProposal | null>;
  list(jobId: string): Promise<VisitProposal[]>;
  respond(visitId: string, status: VisitStatus, at: Date): Promise<VisitProposal>;
  // Who suggested the visit time still waiting for an answer, for each job.
  pendingProposers(jobIds: string[]): Promise<Map<string, Party>>;
}

export interface WorkRepository {
  replaceTasks(
    jobId: string,
    tasks: { title: string; estimateMinutes: number | null }[],
    at: Date,
  ): Promise<JobTask[]>;
  tasks(jobId: string): Promise<JobTask[]>;
  taskCounts(jobIds: string[]): Promise<Map<string, { done: number; total: number }>>;
  updateTask(taskId: string, changes: Pick<JobTask, 'doneAt' | 'note'>): Promise<JobTask>;
  addUpdate(update: Omit<JobUpdate, 'id'>): Promise<JobUpdate>;
  updates(jobId: string): Promise<JobUpdate[]>;
  addFiles(files: Omit<JobFile, 'id'>[]): Promise<void>;
  files(jobId: string, purposes?: FilePurpose[]): Promise<JobFile[]>;
}

export type NewChange = Pick<
  ChangeRequest,
  | 'jobId'
  | 'initiatedBy'
  | 'description'
  | 'status'
  | 'previousTotalKobo'
  | 'newTotalKobo'
  | 'charges'
  | 'materials'
  | 'note'
  | 'needsReview'
  | 'createdAt'
>;

export type ChangeChanges = Partial<Omit<ChangeRequest, 'id' | 'jobId' | 'initiatedBy' | 'createdAt'>>;

export interface ChangeRepository {
  create(change: NewChange): Promise<ChangeRequest>;
  lock(changeId: string): Promise<ChangeRequest | null>;
  list(jobId: string): Promise<ChangeRequest[]>;
  open(jobId: string): Promise<ChangeRequest | null>;
  openFor(jobIds: string[]): Promise<Map<string, ChangeRequest>>;
  update(changeId: string, changes: ChangeChanges): Promise<ChangeRequest>;
  // Changes waiting for AskMico: big price rises to check, and held transport fares to settle.
  // Oldest first; after the cursor for the next page.
  forAdmin(limit: number, after?: PageCursor): Promise<ChangeRequest[]>;
}

export interface ActivityInput {
  actor: Party;
  actorId: string | null;
  type: string;
  data?: Record<string, unknown>;
}

export interface EarlyPayoutRepository {
  create(
    payout: Pick<EarlyPayout, 'jobId' | 'providerId' | 'amountKobo' | 'reason' | 'createdAt'>,
  ): Promise<EarlyPayout>;
  // Newest first.
  list(jobId: string): Promise<EarlyPayout[]>;
  // The request waiting for the customer, locked until the transaction ends.
  lockOpen(jobId: string): Promise<EarlyPayout | null>;
  update(
    id: string,
    changes: Partial<Pick<EarlyPayout, 'status' | 'declineNote' | 'respondedAt'>>,
  ): Promise<EarlyPayout>;
}
