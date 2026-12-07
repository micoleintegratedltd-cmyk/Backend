import { maskPhone, NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { CustomerRepository } from '../domain/repositories.js';
import { setupProgress, type SetupProgress } from '../domain/setup.js';
import type { ProfileService } from './profile-service.js';
import { toAddressSummary, toNotificationView } from './views.js';

export interface AccountServiceDeps {
  repo: CustomerRepository;
  identity: IdentityApi;
  profiles: ProfileService;
  clock: Clock;
}

/** Setup checklist (CH2), onboarding completion (O7) and the account overview (CA1). */
export class AccountService {
  constructor(private readonly deps: AccountServiceDeps) {}

  async setup(userId: string): Promise<SetupProgress> {
    const { repo, identity } = this.deps;
    const [user, termsAccepted, security, profile, addressCount, notifications] = await Promise.all([
      this.user(userId),
      identity.hasAcceptedRequiredTerms(userId),
      identity.getSecuritySummary(userId),
      repo.ensureProfile(userId),
      repo.countAddresses(userId),
      repo.getNotifications(userId),
    ]);
    return setupProgress({
      termsAccepted,
      hasAddress: addressCount > 0,
      phoneVerified: user.phoneVerified,
      notificationsConfigured: notifications.configuredAt !== null,
      profileSaved: profile.profileSavedAt !== null,
      preferencesSaved: profile.preferencesSavedAt !== null,
      twoStepEnabled: security.twoStepEnabled,
      onboardingCompleted: profile.onboardingCompletedAt !== null,
    });
  }

  async completeOnboarding(userId: string): Promise<SetupProgress> {
    const profile = await this.deps.repo.ensureProfile(userId);
    if (!profile.onboardingCompletedAt) {
      await this.deps.repo.updateProfile(userId, { onboardingCompletedAt: this.deps.clock.now() });
    }
    return this.setup(userId);
  }

  async summary(userId: string) {
    const { repo, identity, profiles } = this.deps;
    const [user, security, profile, defaultAddress, addressCount, notifications] = await Promise.all([
      this.user(userId),
      identity.getSecuritySummary(userId),
      repo.ensureProfile(userId),
      repo.findDefaultAddress(userId),
      repo.countAddresses(userId),
      repo.getNotifications(userId),
    ]);
    return {
      fullName: user.fullName,
      email: user.email,
      phone: user.phone ? maskPhone(user.phone) : null,
      phoneVerified: user.phoneVerified,
      memberSince: user.createdAt,
      photoUrl: await profiles.photoUrl(profile),
      addresses: { count: addressCount, default: defaultAddress ? toAddressSummary(defaultAddress) : null },
      servicePreferences: await profiles.preferredCategories(profile),
      notifications: toNotificationView(notifications),
      security,
    };
  }

  private async user(userId: string) {
    const user = await this.deps.identity.getUser(userId);
    if (!user) throw new NotFoundError('Account');
    return user;
  }
}
