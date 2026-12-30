import type { StoredBytes as Bytes } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { Email } from '../domain/email.js';
import type {
  DeviceRepository,
  LegalDocument,
  LegalRepository,
  OAuthRepository,
  SupportRepository,
  SupportTopic,
  TwoStepRepository,
  TwoStepSettings,
  LegalDocumentKind,
  LegalDocumentText,
} from '../domain/repositories.js';
import type { ContactCrypto } from './encrypted-contact.js';

const TOTP_SECRET = 'identity.two_step_settings.totp_secret';

export class PrismaTwoStepRepository implements TwoStepRepository {
  constructor(
    private readonly db: Database,
    private readonly contact: ContactCrypto,
  ) {}

  async get(userId: string): Promise<TwoStepSettings> {
    const row = await this.db.client.twoStepSettings.findUnique({ where: { userId } });
    return {
      smsEnabled: row?.smsEnabled ?? false,
      totpEnabled: row?.totpEnabled ?? false,
      totpSecret: row?.totpSecretCipher
        ? this.contact.decrypt(TOTP_SECRET, userId, row.totpSecretCipher)
        : null,
      totpLastStep: row?.totpLastStep ?? null,
      securityQuestion: row?.securityQuestion ?? null,
      securityAnswerHash: row?.securityAnswerHash ?? null,
      loginAlerts: row?.loginAlerts ?? true,
    };
  }

  async update(userId: string, changes: Partial<TwoStepSettings>): Promise<void> {
    const { totpSecret, ...rest } = changes;
    const data = {
      ...rest,
      ...(totpSecret !== undefined
        ? {
            totpSecretCipher:
              totpSecret === null ? null : this.contact.encrypt(TOTP_SECRET, userId, totpSecret),
          }
        : {}),
    };
    await this.db.client.twoStepSettings.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  }

  async claimTotpStep(userId: string, step: number): Promise<boolean> {
    const { count } = await this.db.client.twoStepSettings.updateMany({
      where: { userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1;
  }
}

export class PrismaDeviceRepository implements DeviceRepository {
  constructor(private readonly db: Database) {}

  find(userId: string, deviceHash: Bytes) {
    return this.db.client.userDevice.findUnique({
      where: { userId_deviceHash: { userId, deviceHash } },
      select: { id: true, trustedUntil: true },
    });
  }

  countForUser(userId: string): Promise<number> {
    return this.db.client.userDevice.count({ where: { userId } });
  }

  async record(input: {
    id: string;
    userId: string;
    deviceHash: Bytes;
    userAgent: string;
    at: Date;
  }): Promise<void> {
    await this.db.client.userDevice.upsert({
      where: { userId_deviceHash: { userId: input.userId, deviceHash: input.deviceHash } },
      create: {
        id: input.id,
        userId: input.userId,
        deviceHash: input.deviceHash,
        userAgent: input.userAgent,
        firstSeenAt: input.at,
        lastSeenAt: input.at,
      },
      update: { lastSeenAt: input.at, userAgent: input.userAgent },
    });
  }

  async trust(userId: string, deviceHash: Bytes, until: Date): Promise<void> {
    await this.db.client.userDevice.update({
      where: { userId_deviceHash: { userId, deviceHash } },
      data: { trustedUntil: until },
    });
  }

  async revokeTrust(userId: string): Promise<void> {
    await this.db.client.userDevice.updateMany({ where: { userId }, data: { trustedUntil: null } });
  }
}

export class PrismaOAuthRepository implements OAuthRepository {
  constructor(
    private readonly db: Database,
    private readonly contact: ContactCrypto,
  ) {}

  async findUserId(provider: string, subject: string): Promise<string | null> {
    const row = await this.db.client.oAuthIdentity.findUnique({
      where: { provider_subject: { provider, subject } },
      select: { userId: true },
    });
    return row?.userId ?? null;
  }

  async link(input: { id: string; userId: string; provider: string; subject: string }): Promise<void> {
    await this.db.client.oAuthIdentity.create({ data: input });
  }

  async createPending(input: {
    id: string;
    tokenHash: Bytes;
    provider: string;
    subject: string;
    email: Email;
    fullName: string;
    expiresAt: Date;
  }): Promise<void> {
    const { email, ...rest } = input;
    await this.db.client.pendingOAuthRegistration.create({
      data: {
        ...rest,
        emailCipher: this.contact.encrypt('identity.pending_oauth.email', input.id, email.value),
      },
    });
  }

  async findPending(tokenHash: Bytes) {
    const row = await this.db.client.pendingOAuthRegistration.findUnique({ where: { tokenHash } });
    if (!row) return null;
    return {
      id: row.id,
      provider: row.provider,
      subject: row.subject,
      email: Email.parse(this.contact.decrypt('identity.pending_oauth.email', row.id, row.emailCipher)),
      fullName: row.fullName,
      expiresAt: row.expiresAt,
    };
  }

  async deletePending(id: string): Promise<void> {
    await this.db.client.pendingOAuthRegistration.deleteMany({ where: { id } });
  }
}

const TEXT = {
  id: true,
  kind: true,
  version: true,
  title: true,
  summary: true,
  url: true,
  required: true,
  body: true,
  publishedAt: true,
} as const;

export class PrismaLegalRepository implements LegalRepository {
  constructor(private readonly db: Database) {}

  async currentDocuments(): Promise<LegalDocument[]> {
    const rows = await this.db.client.legalDocument.findMany({
      distinct: ['kind'],
      orderBy: [{ kind: 'asc' }, { version: 'desc' }],
      select: { id: true, kind: true, version: true, title: true, summary: true, url: true, required: true },
    });
    return rows;
  }

  findText(documentId: string): Promise<LegalDocumentText | null> {
    return this.db.client.legalDocument.findUnique({ where: { id: documentId }, select: TEXT });
  }

  latestOf(kind: LegalDocumentKind): Promise<LegalDocumentText | null> {
    return this.db.client.legalDocument.findFirst({
      where: { kind },
      orderBy: { version: 'desc' },
      select: TEXT,
    });
  }

  publish(document: LegalDocumentText): Promise<LegalDocumentText> {
    return this.db.client.legalDocument.create({ data: document, select: TEXT });
  }

  async recordView(userId: string, documentId: string, at: Date): Promise<void> {
    await this.db.client.legalDocumentView.createMany({
      data: [{ userId, documentId, firstOpenedAt: at }],
      skipDuplicates: true,
    });
  }

  async viewedDocumentIds(userId: string): Promise<Set<string>> {
    const rows = await this.db.client.legalDocumentView.findMany({
      where: { userId },
      select: { documentId: true },
    });
    return new Set(rows.map((row) => row.documentId));
  }

  async acceptedDocumentIds(userId: string): Promise<Set<string>> {
    const rows = await this.db.client.legalAcceptance.findMany({
      where: { userId },
      select: { documentId: true },
    });
    return new Set(rows.map((row) => row.documentId));
  }

  async createAcceptance(input: {
    id: string;
    userId: string;
    documentId: string;
    acceptedAt: Date;
    ip: string;
    userAgent: string;
    record: Record<string, unknown>;
    signature: Bytes;
    signatureKeyId: string;
    signatureAlgorithm: string;
  }): Promise<void> {
    await this.db.client.legalAcceptance.create({
      data: { ...input, record: input.record as Prisma.InputJsonObject },
    });
  }

  findAcceptance(userId: string, documentId: string) {
    return this.db.client.legalAcceptance.findUnique({
      where: { userId_documentId: { userId, documentId } },
      select: { record: true, signature: true, signatureKeyId: true },
    });
  }
}

export class PrismaSupportRepository implements SupportRepository {
  constructor(
    private readonly db: Database,
    private readonly contact: ContactCrypto,
  ) {}

  async create(input: {
    id: string;
    userId: string | null;
    email: Email;
    topic: SupportTopic;
    body: string;
  }): Promise<void> {
    await this.db.client.supportMessage.create({
      data: {
        id: input.id,
        userId: input.userId,
        topic: input.topic,
        emailCipher: this.contact.encrypt('identity.support_messages.email', input.id, input.email.value),
        bodyCipher: this.contact.encrypt('identity.support_messages.body', input.id, input.body),
      },
    });
  }
}
