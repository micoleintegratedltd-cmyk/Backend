export type PushPlatform = 'android' | 'ios' | 'web';

// A phone or browser that gets push notifications.
export interface PushDevice {
  id: string;
  userId: string;
  token: string;
  platform: PushPlatform;
  lastSeenAt: Date;
}

// What a push notification shows, plus the data the app uses to open the right screen. FCM only takes
// strings in data.
export interface PushMessage {
  title: string;
  body: string;
  data: Record<string, string>;
  // Notifications with the same group replace each other on the phone, like messages in one chat.
  group: string;
}
