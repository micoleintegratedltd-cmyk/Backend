// What a role can let someone do in an agency, as the permission list screen shows it.
export const PERMISSIONS = [
  // See the company dashboard and activities.
  'dashboard',
  // Add, edit or deactivate staff.
  'manage_staff',
  // Create roles and give them to staff. Only the owner.
  'manage_roles',
  // Answer requests and send quotes.
  'quote',
  // Put staff on jobs.
  'assign_jobs',
  // See the jobs they are on and their details.
  'view_assigned_jobs',
  // Update a job's progress and mark it done.
  'update_jobs',
  // Approve or return work staff marked as done.
  'review_work',
  // See completed jobs.
  'view_completed_jobs',
  // See money: earnings, payouts and statements. Only the owner and accountants.
  'view_finance',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_KINDS = ['super_admin', 'admin', 'technician', 'accountant', 'worker', 'custom'] as const;
export type RoleKind = (typeof ROLE_KINDS)[number];

export interface AgencyRole {
  id: string;
  agencyId: string;
  kind: RoleKind;
  name: string;
  permissions: Permission[];
  createdAt: Date;
}

// The roles every agency starts with. Least access is safest.
export const STANDARD_ROLES: {
  kind: Exclude<RoleKind, 'custom'>;
  name: string;
  permissions: Permission[];
}[] = [
  { kind: 'super_admin', name: 'Super Admin', permissions: [...PERMISSIONS] },
  {
    kind: 'admin',
    name: 'Admin',
    permissions: [
      'dashboard',
      'manage_staff',
      'quote',
      'assign_jobs',
      'view_assigned_jobs',
      'update_jobs',
      'review_work',
      'view_completed_jobs',
    ],
  },
  { kind: 'technician', name: 'Technician', permissions: ['view_assigned_jobs', 'update_jobs'] },
  {
    kind: 'accountant',
    name: 'Accountant',
    permissions: ['dashboard', 'view_completed_jobs', 'view_finance'],
  },
  { kind: 'worker', name: 'Worker', permissions: ['view_assigned_jobs', 'update_jobs'] },
];

// The owner's permissions can't be changed, managing roles stays with the owner, and money is for
// accountants only. Anything else a role asks for is dropped.
export function allowedPermissions(kind: RoleKind, wanted: Permission[]): Permission[] {
  if (kind === 'super_admin') return [...PERMISSIONS];
  return [...new Set(wanted)].filter(
    (permission) => permission !== 'manage_roles' && (permission !== 'view_finance' || kind === 'accountant'),
  );
}

// The owner's role is never given to staff.
export const assignable = (role: AgencyRole) => role.kind !== 'super_admin';
