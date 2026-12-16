import type { FieldCipher } from '../../../shared/crypto/index.js';
import { fieldContext } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { approximate, newId, type GeoPoint } from '../../../shared/kernel/index.js';
import type { Address } from '../domain/address.js';
import { DEFAULT_NOTIFICATIONS, type NotificationSettings } from '../domain/notifications.js';
import type { CustomerProfile, Gender } from '../domain/profile.js';
import type { CustomerRepository, NewAddress, ProfileChanges } from '../domain/repositories.js';
import type {
  CustomerAddress as AddressRow,
  CustomerProfile as ProfileRow,
  NotificationSettings as NotificationRow,
} from '../../../generated/prisma/client.js';

const DOB = 'customers.profiles.date_of_birth';
const GENDER = 'customers.profiles.gender';
const LINE = 'customers.addresses.line';
const LANDMARK = 'customers.addresses.landmark';
const COORDINATES = 'customers.addresses.coordinates';

// Saves and loads customer data. Personal fields are encrypted and tied to their row and column.
export class PrismaCustomerRepository implements CustomerRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async ensureProfile(userId: string): Promise<CustomerProfile> {
    await this.db.client.customerProfile.createMany({ data: [{ userId }], skipDuplicates: true });
    return this.toProfile(await this.db.client.customerProfile.findUniqueOrThrow({ where: { userId } }));
  }

  async hasProfile(userId: string): Promise<boolean> {
    return (await this.db.client.customerProfile.count({ where: { userId } })) > 0;
  }

  async updateProfile(userId: string, changes: ProfileChanges): Promise<CustomerProfile> {
    const { dateOfBirth, gender, ...plain } = changes;
    const data = {
      ...plain,
      ...(dateOfBirth !== undefined
        ? { dateOfBirthCipher: this.cipher.encryptNullable(dateOfBirth, fieldContext(DOB, userId)) }
        : {}),
      ...(gender !== undefined
        ? { genderCipher: this.cipher.encryptNullable(gender, fieldContext(GENDER, userId)) }
        : {}),
    };
    await this.ensureProfile(userId);
    return this.toProfile(await this.db.client.customerProfile.update({ where: { userId }, data }));
  }

  async listAddresses(userId: string): Promise<Address[]> {
    const rows = await this.db.client.customerAddress.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map((row) => this.toAddress(row));
  }

  async findAddress(userId: string, addressId: string): Promise<Address | null> {
    const row = await this.db.client.customerAddress.findFirst({ where: { id: addressId, userId } });
    return row ? this.toAddress(row) : null;
  }

  async findDefaultAddress(userId: string): Promise<Address | null> {
    const row = await this.db.client.customerAddress.findFirst({ where: { userId, isDefault: true } });
    return row ? this.toAddress(row) : null;
  }

  countAddresses(userId: string): Promise<number> {
    return this.db.client.customerAddress.count({ where: { userId } });
  }

  async createAddress(userId: string, address: NewAddress, isDefault: boolean): Promise<Address> {
    const id = newId();
    const row = await this.db.client.customerAddress.create({
      data: { id, userId, isDefault, ...this.addressColumns(id, address) },
    });
    return this.toAddress(row);
  }

  async updateAddress(address: Address): Promise<Address> {
    const row = await this.db.client.customerAddress.update({
      where: { id: address.id },
      data: this.addressColumns(address.id, address),
    });
    return this.toAddress(row);
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    await this.db.client.customerAddress.deleteMany({ where: { id: addressId, userId } });
  }

  async setDefaultAddress(userId: string, addressId: string): Promise<void> {
    await this.db.client.customerAddress.updateMany({
      where: { userId, isDefault: true, NOT: { id: addressId } },
      data: { isDefault: false },
    });
    await this.db.client.customerAddress.updateMany({
      where: { userId, id: addressId },
      data: { isDefault: true },
    });
  }

  async getNotifications(userId: string): Promise<NotificationSettings> {
    const row = await this.db.client.notificationSettings.findUnique({ where: { userId } });
    return row ? toNotifications(row) : DEFAULT_NOTIFICATIONS;
  }

  async saveNotifications(userId: string, settings: NotificationSettings): Promise<NotificationSettings> {
    const data = {
      inApp: settings.inApp,
      email: settings.email,
      sms: settings.sms,
      whatsapp: settings.whatsapp,
      quietHoursEnabled: settings.quietHours.enabled,
      quietFrom: settings.quietHours.from,
      quietTo: settings.quietHours.to,
      configuredAt: settings.configuredAt,
    };
    await this.db.client.notificationSettings.createMany({
      data: [{ userId, ...data }],
      skipDuplicates: true,
    });
    return toNotifications(await this.db.client.notificationSettings.update({ where: { userId }, data }));
  }

  async lockProfile(userId: string): Promise<void> {
    // Prisma can't do SELECT ... FOR UPDATE, so we lock the row with a parameterised raw query.
    await this.db.client
      .$executeRaw`SELECT 1 FROM customers.profiles WHERE user_id = ${userId}::uuid FOR UPDATE`;
  }

  private addressColumns(id: string, address: NewAddress) {
    const rounded = address.coordinates ? approximate(address.coordinates) : null;
    return {
      label: address.label,
      state: address.state,
      area: address.area,
      lineCipher: this.cipher.encrypt(address.line, fieldContext(LINE, id)),
      landmarkCipher: this.cipher.encryptNullable(address.landmark, fieldContext(LANDMARK, id)),
      coordinatesCipher: address.coordinates
        ? this.cipher.encrypt(JSON.stringify(address.coordinates), fieldContext(COORDINATES, id))
        : null,
      approxLatitude: rounded?.latitude ?? null,
      approxLongitude: rounded?.longitude ?? null,
    };
  }

  private toProfile(row: ProfileRow): CustomerProfile {
    return {
      userId: row.userId,
      dateOfBirth: this.cipher.decryptNullable(row.dateOfBirthCipher, fieldContext(DOB, row.userId)),
      gender: this.cipher.decryptNullable(
        row.genderCipher,
        fieldContext(GENDER, row.userId),
      ) as Gender | null,
      preferredLanguage: row.preferredLanguage,
      otherLanguages: row.otherLanguages,
      photoKey: row.photoKey,
      preferredCategoryIds: row.preferredCategoryIds,
      providerTypes: row.providerTypes,
      budgetBand: row.budgetBand,
      profileSavedAt: row.profileSavedAt,
      preferencesSavedAt: row.preferencesSavedAt,
      onboardingCompletedAt: row.onboardingCompletedAt,
    };
  }

  private toAddress(row: AddressRow): Address {
    const coordinates = this.cipher.decryptNullable(row.coordinatesCipher, fieldContext(COORDINATES, row.id));
    return {
      id: row.id,
      userId: row.userId,
      label: row.label,
      state: row.state,
      area: row.area,
      line: this.cipher.decrypt(row.lineCipher, fieldContext(LINE, row.id)),
      landmark: this.cipher.decryptNullable(row.landmarkCipher, fieldContext(LANDMARK, row.id)),
      coordinates: coordinates ? (JSON.parse(coordinates) as GeoPoint) : null,
      isDefault: row.isDefault,
      createdAt: row.createdAt,
    };
  }
}

function toNotifications(row: NotificationRow): NotificationSettings {
  return {
    inApp: row.inApp,
    email: row.email,
    sms: row.sms,
    whatsapp: row.whatsapp,
    quietHours: { enabled: row.quietHoursEnabled, from: row.quietFrom, to: row.quietTo },
    configuredAt: row.configuredAt,
  };
}
