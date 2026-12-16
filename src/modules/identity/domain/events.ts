import type { Role } from './roles.js';

declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    'identity.user_registered': { userId: string; fullName: string; role: Role };
    'identity.role_added': { userId: string; fullName: string; role: Role };
    // An admin suspended or reactivated the account.
    'identity.account_status_changed': { userId: string };
    'identity.user_deleted': { userId: string };
  }
}

export {};
