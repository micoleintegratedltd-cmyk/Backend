import type { BlindIndex } from '../../../shared/crypto/index.js';
import type { PrismaClient } from '../../../shared/database/index.js';
import { Email } from '../domain/email.js';

export type AdminGrantResult =
  { outcome: 'granted' | 'already_admin'; userId: string } | { outcome: 'not_found' | 'not_active' };

/** Gives the admin role to an existing, active account found by email; needs only the database and the index key. */
export async function grantAdmin(
  prisma: PrismaClient,
  index: BlindIndex,
  rawEmail: string,
): Promise<AdminGrantResult> {
  const email = Email.parse(rawEmail);
  const user = await prisma.user.findUnique({
    where: { emailIndex: index.compute('email', email.value) },
    select: { id: true, status: true, emailVerifiedAt: true },
  });
  if (!user) return { outcome: 'not_found' };
  if (user.status !== 'active' || !user.emailVerifiedAt) return { outcome: 'not_active' };
  const { count } = await prisma.userRole.createMany({
    data: [{ userId: user.id, role: 'admin' }],
    skipDuplicates: true,
  });
  return { outcome: count === 1 ? 'granted' : 'already_admin', userId: user.id };
}
