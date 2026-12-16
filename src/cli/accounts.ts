import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import { createApp } from '../app.js';
import { loadEnv, toAppConfig } from '../config/index.js';
import { loadRemoteSettings } from '../config/remote-settings.js';
import { buildContainer, type Container } from '../container.js';
import { grantAdmin } from '../modules/identity/index.js';
import type { Mailer, MailMessage } from '../shared/mail/index.js';

// Account chores for operators, run on the server where the settings live:
//   docker compose exec api node dist/cli/accounts.js <command>
//
//   list <email-start>                 accounts whose email starts with this
//   create <email> <role>[,<role>]     a verified test account; prints its password once
//   delete <email-start> --yes         removes matching accounts that never did anything
//   grant-admin <email>                makes a verified account an admin

const USAGE =
  'Usage: accounts.js list <email-start> | create <email> <roles> | delete <email-start> --yes | grant-admin <email>';

// Keeps the codes the API would have emailed, so test accounts can be verified without a mailbox.
class CapturingMailer implements Mailer {
  private readonly codes = new Map<string, string>();

  send(message: MailMessage): Promise<void> {
    const code = /\b(\d{6})\b/.exec(message.text)?.[1];
    if (code) this.codes.set(message.to.toLowerCase(), code);
    return Promise.resolve();
  }

  codeFor(email: string): string {
    const code = this.codes.get(email.toLowerCase());
    if (!code) throw new Error(`No code was sent to ${email}.`);
    return code;
  }
}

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
  const [command, target, extra] = process.argv.slice(2);
  if (!command || !target) throw new Error(USAGE);
  await loadRemoteSettings(process.env);
  const mailer = new CapturingMailer();
  const container = buildContainer(toAppConfig(loadEnv()), { logger: pino({ level: 'silent' }), mailer });
  try {
    if (command === 'list') return print(await findAccounts(container, target));
    if (command === 'create') return await createAccount(container, mailer, target, extra);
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
  mailer: CapturingMailer,
  email: string,
  roleList?: string,
) {
  const roles = (roleList ?? 'customer').split(',').map((role) => role.trim());
  const password = `Test-${randomBytes(9).toString('base64url')}7`;
  const server = createApp(container).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: Record<string, unknown> };
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${JSON.stringify(json)}`);
    return json.data ?? {};
  };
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
    const verified = await call('POST', '/auth/email/verify', { email, code: mailer.codeFor(email) });
    const token = (verified['session'] as { accessToken: string }).accessToken;

    const documents = (await call('GET', '/legal/documents')) as unknown as {
      id: string;
      required: boolean;
    }[];
    const required = documents.filter((doc) => doc.required);
    for (const doc of required) await call('POST', `/legal/documents/${doc.id}/open`, {}, token);
    await call('POST', '/legal/accept', { documentIds: required.map((doc) => doc.id) }, token);
    for (const role of more) await call('POST', '/auth/roles', { role }, token);

    console.log(`Created ${email} (${roles.join(' + ')}), email verified, terms accepted.`);
    console.log(`Password: ${password}`);
  } finally {
    server.close();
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
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
