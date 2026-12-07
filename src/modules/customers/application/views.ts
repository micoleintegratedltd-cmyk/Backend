import type { Address } from '../domain/address.js';
import type { NotificationSettings } from '../domain/notifications.js';
import type { CustomerProfile } from '../domain/profile.js';

export const toAddressView = (address: Address) => ({
  id: address.id,
  label: address.label,
  state: address.state,
  area: address.area,
  line: address.line,
  landmark: address.landmark,
  coordinates: address.coordinates,
  isDefault: address.isDefault,
  createdAt: address.createdAt,
});

export const toAddressSummary = (address: Address) => ({
  id: address.id,
  label: address.label,
  area: address.area,
  state: address.state,
});

export const toNotificationView = (settings: NotificationSettings) => ({
  inApp: settings.inApp,
  email: settings.email,
  sms: settings.sms,
  whatsapp: settings.whatsapp,
  quietHours: settings.quietHours,
  configured: settings.configuredAt !== null,
});

export const toProfileView = (
  profile: CustomerProfile,
  user: { fullName: string; email: string },
  photoUrl: string | null,
) => ({
  fullName: user.fullName,
  email: user.email,
  dateOfBirth: profile.dateOfBirth,
  gender: profile.gender,
  preferredLanguage: profile.preferredLanguage,
  otherLanguages: profile.otherLanguages,
  photoUrl,
});

export const toPreferencesView = (
  profile: CustomerProfile,
  categories: { id: string; slug: string; name: string }[],
) => ({
  categories,
  providerTypes: profile.providerTypes,
  budgetBand: profile.budgetBand,
});
