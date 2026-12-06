import type { StoredBytes as Bytes } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type {
  CodePurpose,
  LoginChallengeRecord,
  LoginChallengeRepository,
  PasswordHistoryRepository,
  PasswordResetRecord,
  PasswordResetRepository,
  VerificationCodeRecord,
  VerificationCodeRepository,
} from '../domain/repositories.js';
import type { Role } from '../domain/roles.js';

export class PrismaVerificationCodeRepository implements VerificationCodeRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    userId: string;
    purpose: CodePurpose;
    codeHash: Bytes;
    expiresAt: Date;
    createdAt: Date;
  }) {
    await this.db.client.verificationCode.create({ data: input });
  }

  latest(userId: string, purpose: CodePurpose): Promise<VerificationCodeRecord | null> {
    return this.db.client.verificationCode.findFirst({
      where: { userId, purpose },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        codeHash: true,
        attempts: true,
        expiresAt: true,
        consumedAt: true,
        createdAt: true,
      },
    });
  }

  countSince(userId: string, purpose: CodePurpose, since: Date): Promise<number> {
    return this.db.client.verificationCode.count({ where: { userId, purpose, createdAt: { gte: since } } });
  }

  async incrementAttempts(id: string): Promise<number> {
    const row = await this.db.client.verificationCode.update({
      where: { id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    return row.attempts;
  }

  async consume(id: string, at: Date): Promise<boolean> {
    const { count } = await this.db.client.verificationCode.updateMany({
      where: { id, consumedAt: null },
      data: { consumedAt: at },
    });
    return count === 1;
  }

  async consumeAll(userId: string, purpose: CodePurpose, at: Date): Promise<void> {
    await this.db.client.verificationCode.updateMany({
      where: { userId, purpose, consumedAt: null },
      data: { consumedAt: at },
    });
  }
}

export class PrismaPasswordResetRepository implements PasswordResetRepository {
  constructor(private readonly db: Database) {}

  private readonly select = {
    id: true,
    userId: true,
    expiresAt: true,
    usedAt: true,
    createdAt: true,
  } as const;

  async create(input: { id: string; userId: string; tokenHash: Bytes; expiresAt: Date; createdAt: Date }) {
    await this.db.client.passwordReset.create({ data: input });
  }

  findByHash(hash: Bytes): Promise<PasswordResetRecord | null> {
    return this.db.client.passwordReset.findUnique({ where: { tokenHash: hash }, select: this.select });
  }

  latestForUser(userId: string): Promise<PasswordResetRecord | null> {
    return this.db.client.passwordReset.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: this.select,
    });
  }

  async markUsed(id: string, at: Date): Promise<boolean> {
    const { count } = await this.db.client.passwordReset.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    return count === 1;
  }

  async invalidateForUser(userId: string, at: Date): Promise<void> {
    await this.db.client.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: at } });
  }
}

export class PrismaPasswordHistoryRepository implements PasswordHistoryRepository {
  constructor(private readonly db: Database) {}

  async add(userId: string, hash: string, at: Date): Promise<void> {
    await this.db.client.passwordHistory.create({ data: { id: newId(), userId, hash, createdAt: at } });
  }

  async recent(userId: string, limit: number): Promise<string[]> {
    const rows = await this.db.client.passwordHistory.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { hash: true },
    });
    return rows.map((row) => row.hash);
  }
}

export class PrismaLoginChallengeRepository implements LoginChallengeRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    userId: string;
    tokenHash: Bytes;
    activeRole: Role | null;
    deviceHash: Bytes | null;
    expiresAt: Date;
  }) {
    await this.db.client.loginChallenge.create({ data: input });
  }

  findByHash(hash: Bytes): Promise<LoginChallengeRecord | null> {
    return this.db.client.loginChallenge.findUnique({
      where: { tokenHash: hash },
      select: {
        id: true,
        userId: true,
        activeRole: true,
        deviceHash: true,
        codeHash: true,
        codeSentAt: true,
        attempts: true,
        expiresAt: true,
        consumedAt: true,
      },
    });
  }

  async setCode(id: string, codeHash: Bytes, sentAt: Date): Promise<void> {
    await this.db.client.loginChallenge.update({ where: { id }, data: { codeHash, codeSentAt: sentAt } });
  }

  async incrementAttempts(id: string): Promise<number> {
    const row = await this.db.client.loginChallenge.update({
      where: { id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    return row.attempts;
  }

  async consume(id: string, at: Date): Promise<boolean> {
    const { count } = await this.db.client.loginChallenge.updateMany({
      where: { id, consumedAt: null },
      data: { consumedAt: at },
    });
    return count === 1;
  }
}
