import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Mailer } from '../../../shared/mail/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { SubscriptionsApi } from '../../subscriptions/index.js';
import type { ChangeLog, RoleRepository, StaffRepository } from '../domain/repositories.js';
import { PrismaChangeLog } from '../infrastructure/prisma-change-log.js';
import { PrismaPermissionRequestRepository } from '../infrastructure/prisma-permission-request-repository.js';
import { PrismaRoleRepository } from '../infrastructure/prisma-role-repository.js';
import { PrismaStaffRepository } from '../infrastructure/prisma-staff-repository.js';
import { PrismaAssignmentRepository } from '../infrastructure/prisma-assignment-repository.js';
import { PrismaReportRepository } from '../infrastructure/prisma-report-repository.js';
import { PrismaSubmissionRepository } from '../infrastructure/prisma-submission-repository.js';
import { PrismaNoteRepository } from '../infrastructure/prisma-note-repository.js';
import { AccessService } from './access-service.js';
import { ChatStaffService } from './chat-staff-service.js';
import { FinanceReport } from './finance-report.js';
import { FinanceService } from './finance-service.js';
import { AssignmentService } from './assignment-service.js';
import { ReviewService } from './review-service.js';
import { StaffWorkService } from './staff-work-service.js';
import { JoiningService } from './joining-service.js';
import { PermissionRequestService } from './permission-request-service.js';
import { RoleService } from './role-service.js';
import { StaffService } from './staff-service.js';

export interface AgenciesDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  logger: Logger;
  uploads: Uploads;
  mailer: Mailer;
  rateLimiter: RateLimiter;
  appUrl: string;
  identity: IdentityApi;
  businesses: BusinessesApi;
  subscriptions: SubscriptionsApi;
  jobs: JobsApi;
  payments: PaymentsApi;
}

export interface AgenciesServices {
  businesses: BusinessesApi;
  roleRepo: RoleRepository;
  staffRepo: StaffRepository;
  changes: ChangeLog;
  access: AccessService;
  roles: RoleService;
  staff: StaffService;
  joining: JoiningService;
  requests: PermissionRequestService;
  assigning: AssignmentService;
  work: StaffWorkService;
  reviews: ReviewService;
  finance: FinanceService;
  financeReport: FinanceReport;
  chatStaff: ChatStaffService;
}

export function createAgenciesServices(deps: AgenciesDependencies): AgenciesServices {
  const {
    db,
    crypto,
    clock,
    events,
    logger,
    uploads,
    mailer,
    appUrl,
    identity,
    businesses,
    subscriptions,
    jobs,
    payments,
  } = deps;
  const roleRepo = new PrismaRoleRepository(db);
  const staffRepo = new PrismaStaffRepository(db, crypto.cipher, crypto.blindIndex);
  const changes = new PrismaChangeLog(db);
  const requestRepo = new PrismaPermissionRequestRepository(db);
  const assignments = new PrismaAssignmentRepository(db);
  const submissions = new PrismaSubmissionRepository(db);
  const reports = new PrismaReportRepository(db);
  const assigning = new AssignmentService({
    db,
    jobs,
    staff: staffRepo,
    roles: roleRepo,
    assignments,
    events,
    clock,
    logger,
  });
  return {
    chatStaff: new ChatStaffService({ jobs, staff: staffRepo, roles: roleRepo, assignments }),
    businesses,
    roleRepo,
    staffRepo,
    changes,
    access: new AccessService({ identity, roles: roleRepo, staff: staffRepo, clock }),
    roles: new RoleService({ db, roles: roleRepo, staff: staffRepo, changes, clock }),
    staff: new StaffService({
      db,
      staff: staffRepo,
      roles: roleRepo,
      requests: requestRepo,
      changes,
      identity,
      businesses,
      subscriptions,
      mailer,
      rateLimiter: deps.rateLimiter,
      clock,
      appUrl,
    }),
    joining: new JoiningService({
      db,
      staff: staffRepo,
      roles: roleRepo,
      changes,
      identity,
      businesses,
      uploads,
      clock,
      events,
    }),
    requests: new PermissionRequestService({ db, requests: requestRepo, staff: staffRepo, changes, clock }),
    assigning,
    work: new StaffWorkService({
      db,
      jobs,
      staff: staffRepo,
      roles: roleRepo,
      assignments,
      submissions,
      reports,
      assigning,
      events,
      clock,
    }),
    reviews: new ReviewService({
      db,
      jobs,
      staff: staffRepo,
      assignments,
      submissions,
      reports,
      assigning,
      events,
      clock,
    }),
    finance: new FinanceService({ payments, notes: new PrismaNoteRepository(db), assigning, events, clock }),
    financeReport: new FinanceReport({ payments, jobs, clock }),
  };
}
