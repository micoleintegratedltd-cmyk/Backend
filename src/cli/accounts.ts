import { randomBytes } from 'node:crypto';
import { pino } from 'pino';
import { loadEnv, toAppConfig } from '../config/index.js';
import { loadRemoteSettings } from '../config/remote-settings.js';
import { buildContainer, type Container } from '../container.js';
import { grantAdmin } from '../modules/identity/index.js';
import { CapturingMailer, CapturingSms } from './capture.js';
import { startLocalApi } from './local-api.js';
import { setUpCustomer } from './customer-setup.js';
import { setUpProvider } from './provider-setup.js';

// Account chores for operators, run on the server where the settings live:
//   docker compose exec api node dist/cli/accounts.js <command>
//
//   list <email-start>                 accounts whose email starts with this
//   create <email> <role>[,<role>]     a verified test account; prints its password once
//     --ready                          also gives a customer an address and a verified phone, so they
//                                      can post projects straight away
//     --approve-as <admin-email>       also takes an artisan through the application and approves it;
//                                      the admin's password comes from ADMIN_PASSWORD
//   delete <email-start> --yes         removes matching accounts that never did anything
//   grant-admin <email>                makes a verified account a super admin

const USAGE =
  'Usage: accounts.js list <email-start> | create <email> <roles> [--ready] [--approve-as <admin-email>] | delete <email-start> --yes | grant-admin <email>';

interface Account {
  id: string;
  email: string;
  fullName: string;
  status: string;
  roles: string[];
  createdAt: Date;
  activity: string[];
}

async function main(): Promise<void> {
  const [command, target, extra, ...flags] = process.argv.slice(2);
  if (!command || !target) throw new Error(USAGE);
  await loadRemoteSettings(process.env);
  const codes = { mailer: new CapturingMailer(), sms: new CapturingSms() };
  const container = buildContainer(toAppConfig(loadEnv()), { logger: pino({ level: 'silent' }), ...codes });
  try {
    if (command === 'list') return print(await findAccounts(container, target));
    if (command === 'create') {
      const ready = flags.includes('--ready');
      const rest = flags.filter((flag) => flag !== '--ready');
      const approveAs = rest[0] === '--approve-as' ? rest[1] : undefined;
      if (rest.length && !approveAs) throw new Error(USAGE);
      return await createAccount(container, codes, target, extra, { ready, approveAs });
    }
    if (command === 'delete') return await deleteAccounts(container, target, extra === '--yes');
    if (command === 'grant-admin') {
      const result = await grantAdmin(container.db.prisma, container.crypto.blindIndex, target);
      return console.log(`grant-admin ${target}: ${result.outcome}`);
    }
    throw new Error(USAGE);
  } finally {
    await container.shutdown();
  }
}

// Emails are encrypted, so each account is read back through the identity module and matched here.
async function findAccounts(container: Container, emailStart: string): Promise<Account[]> {
  const { prisma } = container.db;
  const rows = await prisma.user.findMany({ select: { id: true, status: true, createdAt: true } });
  const accounts: Account[] = [];
  for (const row of rows) {
    const user = await container.identity.api.getUser(row.id);
    if (!user || !user.email.toLowerCase().startsWith(emailStart.toLowerCase())) continue;
    const [customer, artisan, projects, jobs, payments] = await Promise.all([
      prisma.customerProfile.count({ where: { userId: row.id } }),
      prisma.artisanProfile.count({ where: { userId: row.id } }),
      prisma.project.count({ where: { customerId: row.id } }),
      prisma.job.count({ where: { OR: [{ customerId: row.id }, { providerId: row.id }] } }),
      prisma.payment.count({ where: { payerId: row.id } }),
    ]);
    const activity = Object.entries({ customer, artisan, projects, jobs, payments })
      .filter(([, count]) => count > 0)
      .map(([name, count]) => `${name}:${count}`);
    accounts.push({
      id: row.id,
      email: user.email,
      fullName: user.fullName,
      status: row.status,
      roles: user.roles,
      createdAt: row.createdAt,
      activity,
    });
  }
  return accounts;
}

function print(accounts: Account[]): void {
  if (!accounts.length) return console.log('No matching accounts.');
  for (const a of accounts) {
    console.log(
      [
        a.email,
        a.status,
        a.roles.join('+'),
        a.createdAt.toISOString(),
        a.activity.join(' ') || 'no activity',
      ].join(' | '),
    );
  }
}

// Signs up through the API itself, exactly as the app would, then verifies, accepts the terms and adds roles.
async function createAccount(
  container: Container,
  codes: { mailer: CapturingMailer; sms: CapturingSms },
  email: string,
  roleList: string | undefined,
  options: { ready: boolean; approveAs: string | undefined },
) {
  const { ready, approveAs } = options;
  const roles = (roleList ?? 'customer').split(',').map((role) => role.trim());
  const adminPassword = process.env['ADMIN_PASSWORD'];
  if (approveAs && !roles.includes('artisan')) throw new Error('--approve-as needs the artisan role.');
  if (ready && !roles.includes('customer')) throw new Error('--ready needs the customer role.');
  if (approveAs && !adminPassword)
    throw new Error('Set ADMIN_PASSWORD to the password of ' + approveAs + '.');
  const password = `Test-${randomBytes(9).toString('base64url')}7`;
  const { call, close } = await startLocalApi(container);
  try {
    const [first, ...more] = roles;
    const name =
      email
        .split('@')[0]!
        .replace(/[^a-z]+/gi, ' ')
        .trim() || 'Test user';
    await call('POST', '/auth/signup', {
      role: first,
      fullName: `${name} Test`,
      email,
      password,
      agreeToTerms: true,
    });
    const verified = await call('POST', '/auth/email/verify', { email, code: codes.mailer.codeFor(email) });
    const token = (verified['session'] as { accessToken: string }).accessToken;
    const userId = (verified['user'] as { id: string }).id;

    const documents = (await call('GET', '/legal/documents')) as unknown as {
      id: string;
      required: boolean;
    }[];
    const required = documents.filter((doc) => doc.required);
    for (const doc of required) await call('POST', `/legal/documents/${doc.id}/open`, {}, token);
    await call('POST', '/legal/accept', { documentIds: required.map((doc) => doc.id) }, token);
    for (const role of more) await call('POST', '/auth/roles', { role }, token);
    // Adding a role switches the session to it, so each setup first switches to the role it is for.
    const actAs = (role: string) => call('PUT', '/auth/session/role', { role }, token);
    if (ready) {
      await actAs('customer');
      await setUpCustomer(call, codes.sms, token);
    }
    if (approveAs) {
      await actAs('artisan');
      await setUpProvider(call, codes.sms, { userId, token }, { email: approveAs, password: adminPassword! });
    }

    const extras = [ready ? 'address and phone added' : '', approveAs ? 'artisan application approved' : '']
      .filter(Boolean)
      .map((done) => `, ${done}`)
      .join('');
    console.log(`Created ${email} (${roles.join(' + ')}), email verified, terms accepted${extras}.`);
    console.log(`Password: ${password}`);
  } finally {
    close();
  }
}

async function deleteAccounts(container: Container, emailStart: string, confirmed: boolean) {
  const accounts = await findAccounts(container, emailStart);
  print(accounts);
  const removable = accounts.filter((account) => account.activity.length === 0);
  const kept = accounts.filter((account) => account.activity.length > 0);
  for (const account of kept) console.log(`Keeping ${account.email}: it has ${account.activity.join(', ')}.`);
  if (!confirmed) return console.log(`${removable.length} could be deleted. Add --yes to delete them.`);
  for (const account of removable) {
    // Identity rows (sessions, codes, roles, devices...) go with the user.
    await container.db.prisma.notification.deleteMany({ where: { userId: account.id } });
    await container.db.prisma.user.delete({ where: { id: account.id } });
    console.log(`Deleted ${account.email}.`);
  }
}

main().catch((error: unknown) => {
  // Network errors keep the useful part (DNS, TLS, refused) in their cause.
  const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
  console.error(error instanceof Error ? error.message + cause : error);
  process.exit(1);
});
