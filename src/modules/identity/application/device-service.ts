import type { StoredBytes as Bytes } from '../../../shared/crypto/index.js';
import type { RequestMeta } from '../../../shared/http/request-meta.js';
import { addSeconds, newId, type Clock } from '../../../shared/kernel/index.js';
import type { DeviceRepository } from '../domain/repositories.js';
import type { ContactCrypto } from '../infrastructure/encrypted-contact.js';
import { IDENTITY_POLICY } from './policies.js';

/** Tracks the devices each user signs in from and which of them skip the second step. */
export class DeviceService {
  constructor(
    private readonly devices: DeviceRepository,
    private readonly contact: ContactCrypto,
    private readonly clock: Clock,
  ) {}

  hashOf(meta: RequestMeta): Bytes | null {
    return meta.deviceId ? this.contact.deviceHash(meta.deviceId) : null;
  }

  async isTrusted(userId: string, deviceHash: Bytes | null): Promise<boolean> {
    if (!deviceHash) return false;
    const device = await this.devices.find(userId, deviceHash);
    return device?.trustedUntil != null && device.trustedUntil > this.clock.now();
  }

  /** Records a sign-in and reports whether it came from a device this account has not used before. */
  async recordSignIn(
    userId: string,
    meta: RequestMeta,
  ): Promise<{ newDevice: boolean; firstDevice: boolean }> {
    const deviceHash = this.contact.deviceHash(meta.deviceId ?? `ua:${meta.userAgent}`);
    const [existing, count] = await Promise.all([
      this.devices.find(userId, deviceHash),
      this.devices.countForUser(userId),
    ]);
    await this.devices.record({
      id: newId(),
      userId,
      deviceHash,
      userAgent: meta.userAgent,
      at: this.clock.now(),
    });
    return { newDevice: existing === null, firstDevice: count === 0 };
  }

  async trust(userId: string, deviceHash: Bytes): Promise<void> {
    await this.devices.trust(
      userId,
      deviceHash,
      addSeconds(this.clock.now(), IDENTITY_POLICY.trustedDeviceTtl),
    );
  }

  revokeAllTrust(userId: string): Promise<void> {
    return this.devices.revokeTrust(userId);
  }
}
