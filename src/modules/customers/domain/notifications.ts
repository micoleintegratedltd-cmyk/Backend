export interface NotificationSettings {
  inApp: boolean;
  email: boolean;
  sms: boolean;
  whatsapp: boolean;
  quietHours: { enabled: boolean; from: string | null; to: string | null };
  configuredAt: Date | null;
}

export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  inApp: true,
  email: true,
  sms: true,
  whatsapp: false,
  quietHours: { enabled: false, from: null, to: null },
  configuredAt: null,
};
