export type Channel = 'email' | 'sms';

export interface Notification {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  readAt: Date | null;
  createdAt: Date;
}

// A notification to send: always shown in the app, and by email or SMS when it matters enough and the
// person allows it.
export interface Draft {
  userId: string;
  // Customers choose their channels and quiet hours; artisans get every channel for now.
  as: 'customer' | 'provider';
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  channels: Channel[];
  // A longer text for the email copy than the in-app body, like a support reply in full.
  emailBody?: string;
}

const minutesOf = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

// Whether `now` falls inside quiet hours given as "HH:MM" in Lagos time. The window can run past midnight.
export function inQuietHours(
  now: Date,
  quiet: { enabled: boolean; from: string | null; to: string | null },
): boolean {
  if (!quiet.enabled || !quiet.from || !quiet.to) return false;
  const lagos = (now.getUTCHours() * 60 + now.getUTCMinutes() + 60) % (24 * 60);
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  return from < to ? lagos >= from && lagos < to : lagos >= from || lagos < to;
}
