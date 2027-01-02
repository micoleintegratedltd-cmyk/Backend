import type { BlindIndex, FieldCipher } from '../../../shared/crypto/index.js';
import { fieldContext, idNumberKey } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { GeoPoint } from '../../../shared/kernel/index.js';
import type { KycCheck } from '../domain/kyc.js';
import type { KycRepository, VerificationRepository } from '../domain/repositories.js';
import { EMPTY_VERIFICATION, type Gender, type VerificationInfo } from '../domain/verification.js';
import type { KycCheck as KycRow } from '../../../generated/prisma/client.js';

const column = (name: string) => `artisans.verifications.${name}`;
const NIN_MASK = 'artisans.kyc_checks.nin_mask';

// Saves the artisan's private details. Each personal field is encrypted and tied to its column and user, so
// it can't be copied elsewhere.
export class PrismaVerificationRepository implements VerificationRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async get(userId: string): Promise<VerificationInfo> {
    const row = await this.db.client.artisanVerification.findUnique({ where: { userId } });
    if (!row) return EMPTY_VERIFICATION;
    const open = (name: string, blob: Uint8Array | null) =>
      this.cipher.decryptNullable(blob, fieldContext(column(name), userId));
    const line = open('workshop_line', row.workshopLineCipher);
    const coordinates = open('workshop_coordinates', row.workshopCoordinatesCipher);
    return {
      firstName: open('first_name', row.firstNameCipher),
      lastName: open('last_name', row.lastNameCipher),
      dateOfBirth: open('date_of_birth', row.dateOfBirthCipher),
      gender: open('gender', row.genderCipher) as Gender | null,
      alternatePhone: open('alternate_phone', row.alternatePhoneCipher),
      workshop:
        line && row.workshopState && row.workshopArea
          ? {
              state: row.workshopState,
              area: row.workshopArea,
              line,
              landmark: open('workshop_landmark', row.workshopLandmarkCipher),
              coordinates: coordinates ? (JSON.parse(coordinates) as GeoPoint) : null,
            }
          : null,
      idType: row.idType,
    };
  }

  async save(userId: string, info: VerificationInfo): Promise<VerificationInfo> {
    const seal = (name: string, value: string | null | undefined) =>
      this.cipher.encryptNullable(value, fieldContext(column(name), userId));
    const data = {
      firstNameCipher: seal('first_name', info.firstName),
      lastNameCipher: seal('last_name', info.lastName),
      dateOfBirthCipher: seal('date_of_birth', info.dateOfBirth),
      genderCipher: seal('gender', info.gender),
      alternatePhoneCipher: seal('alternate_phone', info.alternatePhone),
      workshopState: info.workshop?.state ?? null,
      workshopArea: info.workshop?.area ?? null,
      workshopLineCipher: seal('workshop_line', info.workshop?.line),
      workshopLandmarkCipher: seal('workshop_landmark', info.workshop?.landmark),
      workshopCoordinatesCipher: seal(
        'workshop_coordinates',
        info.workshop?.coordinates ? JSON.stringify(info.workshop.coordinates) : null,
      ),
      idType: info.idType,
    };
    await this.db.client.artisanVerification.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return info;
  }
}

export class PrismaKycRepository implements KycRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
    private readonly blindIndex: BlindIndex,
  ) {}

  async create(
    check: Omit<KycCheck, 'smileJobId' | 'completedAt' | 'reason' | 'message'>,
    nin: string,
  ): Promise<KycCheck> {
    const row = await this.db.client.kycCheck.create({
      data: {
        id: check.id,
        userId: check.userId,
        status: check.status,
        submittedAt: check.submittedAt,
        ninMaskCipher: this.cipher.encrypt(check.ninMask, fieldContext(NIN_MASK, check.id)),
        ninKey: idNumberKey(this.blindIndex, 'nin', nin),
      },
    });
    return this.toCheck(row);
  }

  async attachJob(checkId: string, smileJobId: string): Promise<void> {
    await this.db.client.kycCheck.update({ where: { id: checkId }, data: { smileJobId } });
  }

  async ninKeys(since: Date | null): Promise<string[]> {
    const rows = await this.db.client.kycCheck.findMany({
      where: { ninKey: { not: null }, ...(since ? { submittedAt: { gte: since } } : {}) },
      select: { ninKey: true },
      distinct: ['ninKey'],
    });
    return rows.map((row) => Buffer.from(row.ninKey!).toString('hex'));
  }

  async ninHolders(keys: string[]): Promise<{ key: string; userId: string }[]> {
    if (keys.length === 0) return [];
    const rows = await this.db.client.kycCheck.findMany({
      where: { ninKey: { in: keys.map((key) => Buffer.from(key, 'hex')) } },
      select: { ninKey: true, userId: true },
      distinct: ['ninKey', 'userId'],
    });
    return rows.map((row) => ({ key: Buffer.from(row.ninKey!).toString('hex'), userId: row.userId }));
  }

  async latest(userId: string): Promise<KycCheck | null> {
    const row = await this.db.client.kycCheck.findFirst({
      where: { userId },
      orderBy: { submittedAt: 'desc' },
    });
    return row ? this.toCheck(row) : null;
  }

  async findById(checkId: string): Promise<KycCheck | null> {
    const row = await this.db.client.kycCheck.findUnique({ where: { id: checkId } });
    return row ? this.toCheck(row) : null;
  }

  async findByJobId(smileJobId: string): Promise<KycCheck | null> {
    const row = await this.db.client.kycCheck.findUnique({ where: { smileJobId } });
    return row ? this.toCheck(row) : null;
  }

  async complete(
    checkId: string,
    result: { status: KycCheck['status']; reason: string | null; message: string | null; completedAt: Date },
  ): Promise<boolean> {
    const { count } = await this.db.client.kycCheck.updateMany({
      where: { id: checkId, status: 'pending' },
      data: result,
    });
    return count === 1;
  }

  private toCheck(row: KycRow): KycCheck {
    return {
      id: row.id,
      userId: row.userId,
      smileJobId: row.smileJobId,
      status: row.status,
      reason: row.reason,
      message: row.message,
      ninMask: this.cipher.decrypt(row.ninMaskCipher, fieldContext(NIN_MASK, row.id)),
      submittedAt: row.submittedAt,
      completedAt: row.completedAt,
    };
  }
}
