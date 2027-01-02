// The fixed admin roles. An admin holds one or more of them; only super admins give them out.
export const ADMIN_ROLES = ['super_admin', 'operations', 'disputes', 'finance', 'support'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

// The parts of the admin side and the roles that can use each one. Super admins can use every part, so an
// empty list means super admins only.
export const ADMIN_AREAS = {
  // Finding accounts and reading their notes and activity.
  accounts: ['operations', 'disputes', 'finance', 'support'],
  // Suspending, restricting, reactivating and deleting accounts.
  account_status: ['operations', 'disputes'],
  // Making and removing admins, giving out admin roles and fixing admin names.
  admins: [],
  // Artisan applications, verification cases and field officers.
  providers: ['operations'],
  // Categories, services, featured providers, the search index and legal text.
  catalog: ['operations'],
  // Products and business services waiting for review.
  listings: ['operations'],
  // Reading bookings and their changes, keeping notes and escalating.
  bookings: ['operations', 'disputes', 'finance', 'support'],
  // Pausing and cancelling bookings, reviewing changes and settling held money.
  booking_actions: ['operations', 'disputes'],
  disputes: ['disputes'],
  // Problems customers report with shop orders.
  orders: ['operations', 'disputes'],
  // Transactions, payouts, fees and subscription plans.
  payments: ['finance'],
  // The support desk and ratings of AskMico.
  support: ['support'],
  // Reports from users and fraud alerts: the trust and safety queue.
  trust: ['operations', 'disputes'],
  // The signed record of every admin decision.
  decisions: [],
} as const satisfies Record<string, readonly AdminRole[]>;
export type AdminArea = keyof typeof ADMIN_AREAS;

export const canUseArea = (roles: readonly AdminRole[], area: AdminArea): boolean =>
  roles.includes('super_admin') ||
  roles.some((role) => (ADMIN_AREAS[area] as readonly AdminRole[]).includes(role));

// The parts of the admin side an admin with these roles can open.
export const areasFor = (roles: readonly AdminRole[]): AdminArea[] =>
  (Object.keys(ADMIN_AREAS) as AdminArea[]).filter((area) => canUseArea(roles, area));
