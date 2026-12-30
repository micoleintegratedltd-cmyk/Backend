import type { BlindIndex } from '../../../shared/crypto/index.js';
import type { PrismaClient } from '../../../shared/database/index.js';
import { Email } from '../domain/email.js';

export type AdminGrantResult =
  { outcome: 'granted' | 'already_admin'; userId: string } | { outcome: 'not_found' | 'not_active' };

// Makes an existing, active account a super admin, finding it by email. This is how the first admin is made;
// after that, super admins give out admin roles in the app. It only needs the database and the index key.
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
  if (count === 0) return { outcome: 'already_admin', userId: user.id };
  await prisma.user.update({ where: { id: user.id }, data: { adminRoles: ['super_admin'] } });
  return { outcome: 'granted', userId: user.id };
}
