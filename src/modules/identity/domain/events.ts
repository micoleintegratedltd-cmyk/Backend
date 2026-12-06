import type { Role } from './roles.js';

declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    'identity.user_registered': { userId: string; fullName: string; role: Role };
    'identity.role_added': { userId: string; fullName: string; role: Role };
  }
}

export {};
