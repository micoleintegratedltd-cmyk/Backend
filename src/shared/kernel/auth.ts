export const ROLES = ['customer', 'artisan', 'sme', 'agency', 'vendor', 'field_verifier', 'admin'] as const;
export type Role = (typeof ROLES)[number];

// Who is calling. The identity module's guard attaches this to the request.
export interface AuthContext {
  userId: string;
  sessionId: string;
  familyId: string;
  role: Role | null;
}
