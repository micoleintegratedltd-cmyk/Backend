import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Mailer } from '../../../shared/mail/index.js';
import type { CodeTexter } from '../../../shared/sms/index.js';
import type { UserRepository } from '../domain/repositories.js';
import { ContactCrypto } from '../infrastructure/encrypted-contact.js';
import {
  PrismaDeviceRepository,
  PrismaLegalRepository,
  PrismaOAuthRepository,
  PrismaSupportRepository,
  PrismaTwoStepRepository,
} from '../infrastructure/prisma-account-repositories.js';
import { PrismaSessionRepository } from '../infrastructure/prisma-session-repository.js';
import { PrismaAdminNoteRepository } from '../infrastructure/prisma-admin-note-repository.js';
import {
  PrismaLoginChallengeRepository,
  PrismaPasswordHistoryRepository,
  PrismaPasswordResetRepository,
  PrismaVerificationCodeRepository,
} from '../infrastructure/prisma-token-repositories.js';
import { PrismaUserRepository } from '../infrastructure/prisma-user-repository.js';
import { AccountAdminService } from './account-admin-service.js';
import { AuthenticationFlow } from './authentication-flow.js';
import { DeviceService } from './device-service.js';
import { GoogleAuthService } from './google-auth-service.js';
import { LegalService } from './legal-service.js';
import { LoginService } from './login-service.js';
import { PasswordService } from './password-service.js';
import { PhoneService } from './phone-service.js';
import type { GoogleIdTokenVerifier } from './ports.js';
import { RegistrationService } from './registration-service.js';
import { SessionService } from './session-service.js';
import { SupportService } from './support-service.js';
import { TwoStepService } from './two-step-service.js';
import { VerificationCodes } from './verification-codes.js';

export interface IdentityDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  logger: Logger;
  events: EventBus;
  rateLimiter: RateLimiter;
  mailer: Mailer;
  textCodes: CodeTexter;
  google: GoogleIdTokenVerifier;
  appUrl: string;
  supportEmail: string;
}

export interface IdentityServices {
  users: UserRepository;
  sessions: SessionService;
  flow: AuthenticationFlow;
  registration: RegistrationService;
  login: LoginService;
  google: GoogleAuthService;
  passwords: PasswordService;
  phone: PhoneService;
  twoStep: TwoStepService;
  legal: LegalService;
  support: SupportService;
  accountAdmin: AccountAdminService;
}

// Connects the identity repositories and services to each other.
export function createIdentityServices(deps: IdentityDependencies): IdentityServices {
  const { db, crypto, clock, logger, events, rateLimiter, mailer, textCodes } = deps;
  const contact = new ContactCrypto(crypto.cipher, crypto.blindIndex);

  const users = new PrismaUserRepository(db, contact);
  const twoStepRepo = new PrismaTwoStepRepository(db, contact);
  const history = new PrismaPasswordHistoryRepository(db);
  const codes = new VerificationCodes(new PrismaVerificationCodeRepository(db), crypto.otp, clock);
  const sessions = new SessionService(new PrismaSessionRepository(db), contact, clock);
  const devices = new DeviceService(new PrismaDeviceRepository(db), contact, clock);

  const flow = new AuthenticationFlow({
    db,
    users,
    twoStep: twoStepRepo,
    challenges: new PrismaLoginChallengeRepository(db),
    sessions,
    devices,
    passwords: crypto.passwords,
    otp: crypto.otp,
    mailer,
    textCodes,
    rateLimiter,
    clock,
    logger,
  });

  return {
    users,
    sessions,
    flow,
    registration: new RegistrationService({
      db,
      users,
      history,
      codes,
      flow,
      sessions,
      passwords: crypto.passwords,
      blindIndex: crypto.blindIndex,
      mailer,
      events,
      rateLimiter,
      clock,
      logger,
    }),
    login: new LoginService({
      users,
      flow,
      passwords: crypto.passwords,
      blindIndex: crypto.blindIndex,
      rateLimiter,
      clock,
    }),
    google: new GoogleAuthService({
      db,
      users,
      oauth: new PrismaOAuthRepository(db, contact),
      google: deps.google,
      flow,
      events,
      clock,
    }),
    passwords: new PasswordService({
      db,
      users,
      resets: new PrismaPasswordResetRepository(db),
      history,
      sessions,
      devices,
      passwords: crypto.passwords,
      codes,
      mailer,
      clock,
      logger,
      appUrl: deps.appUrl,
    }),
    phone: new PhoneService({
      db,
      users,
      twoStep: twoStepRepo,
      passwords: crypto.passwords,
      codes,
      textCodes,
      clock,
      logger,
    }),
    twoStep: new TwoStepService({ users, twoStep: twoStepRepo, passwords: crypto.passwords, clock }),
    legal: new LegalService({
      db,
      legal: new PrismaLegalRepository(db),
      users,
      signer: crypto.signer,
      clock,
    }),
    support: new SupportService({
      support: new PrismaSupportRepository(db, contact),
      mailer,
      supportEmail: deps.supportEmail,
      logger,
    }),
    accountAdmin: new AccountAdminService({
      users,
      notes: new PrismaAdminNoteRepository(db, crypto.cipher),
      sessions,
      events,
      clock,
    }),
  };
}
