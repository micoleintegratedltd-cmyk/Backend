import { grantAdmin } from '../src/modules/identity/index.js';
import { BlindIndex } from '../src/shared/crypto/index.js';
import { createPrismaClient } from '../src/shared/database/index.js';

// Makes an existing, verified account an admin.
// Usage: DATABASE_URL=... CRYPTO_INDEX_KEY=... npm run admin:grant -- someone@askmico.com
// Afterwards the person switches to the admin role in the app (PUT /auth/session/role).
const email = process.argv[2];
const databaseUrl = process.env['DATABASE_URL'];
const indexKey = process.env['CRYPTO_INDEX_KEY'];
if (!email || !databaseUrl || !indexKey) {
  console.error('Usage: DATABASE_URL=... CRYPTO_INDEX_KEY=... npm run admin:grant -- <email>');
  process.exit(1);
}

const prisma = createPrismaClient(databaseUrl);
try {
  const result = await grantAdmin(prisma, new BlindIndex(Buffer.from(indexKey, 'base64')), email);
  const messages = {
    granted: 'Admin role granted.',
    already_admin: 'This account is already an admin.',
    not_found: 'No account uses that email.',
    not_active: 'That account has not verified its email or is not active.',
  };
  console.log(messages[result.outcome]);
  process.exitCode = result.outcome === 'granted' || result.outcome === 'already_admin' ? 0 : 1;
} finally {
  await prisma.$disconnect();
}
