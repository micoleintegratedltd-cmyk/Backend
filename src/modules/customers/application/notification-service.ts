import type { Clock } from '../../../shared/kernel/index.js';
import type { NotificationSettings } from '../domain/notifications.js';
import type { CustomerRepository } from '../domain/repositories.js';

export type NotificationInput = Omit<NotificationSettings, 'configuredAt'>;

// How the customer wants to be notified, and their quiet hours.
export class NotificationService {
  constructor(
    private readonly repo: CustomerRepository,
    private readonly clock: Clock,
  ) {}

  get(userId: string): Promise<NotificationSettings> {
    return this.repo.getNotifications(userId);
  }

  async update(userId: string, input: NotificationInput): Promise<NotificationSettings> {
    await this.repo.ensureProfile(userId);
    const quietHours = input.quietHours.enabled ? input.quietHours : { enabled: false, from: null, to: null };
    return this.repo.saveNotifications(userId, { ...input, quietHours, configuredAt: this.clock.now() });
  }
}
