export const ROLES = ['customer', 'artisan', 'sme', 'agency', 'vendor', 'field_verifier', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** The authenticated caller, attached to the request by the identity module's guard. */
export interface AuthContext {
  userId: string;
  sessionId: string;
  familyId: string;
  role: Role | null;
}
