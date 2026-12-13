import { Container, getRandom } from '@cloudflare/containers';

// These come from Cloudflare Secrets Store when the container starts. We keep them in memory only, never on
// disk or in the database.
const SECRETS = [
  'DATABASE_URL',
  'CRYPTO_MASTER_SEED',
  'CRYPTO_DATA_KEYS',
  'CRYPTO_INDEX_KEY',
  'CRYPTO_OTP_KEY',
  'CRYPTO_SIGNING_SEED',
  'RESEND_API_KEY',
  'TERMII_API_KEY',
  'SMILE_ID_API_KEY',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'PAYAZA_SECRET_KEY',
  'PAYAZA_TRANSACTION_PIN',
] as const;

// Settings that aren't secret, taken from the "vars" block in wrangler.jsonc.
const VARS = [
  'APP_URL',
  'CORS_ORIGINS',
  'LOG_LEVEL',
  'CRYPTO_SIGNING_KEY_ID',
  'MAIL_FROM',
  'SUPPORT_EMAIL',
  'TERMII_SENDER_ID',
  'TERMII_BASE_URL',
  'KYC_PROVIDER',
  'SMILE_ID_PARTNER_ID',
  'SMILE_ID_ENVIRONMENT',
  'SMILE_ID_CALLBACK_URL',
  'R2_ACCOUNT_ID',
  'R2_BUCKET',
  'GOOGLE_CLIENT_IDS',
  'PAYMENTS_PROVIDER',
  'PAYAZA_PUBLIC_KEY',
  'PAYAZA_MODE',
  'PAYAZA_ACCOUNT_REFERENCE',
  'PAYAZA_AMOUNT_UNIT',
  'ESCROW_BANK_NAME',
  'ESCROW_ACCOUNT_NAME',
  'ESCROW_ACCOUNT_NUMBER',
  'PLATFORM_COMMISSION_PERCENT',
] as const;

const API_PORT = 8080;
const INSTANCES = 3;

type Env = { API: DurableObjectNamespace<AskMicoApi> } & Record<(typeof SECRETS)[number], SecretsStoreSecret> &
  Record<(typeof VARS)[number], string>;

// A single AskMico API container. It wakes up on the first request and gets its secrets from Secrets Store.
export class AskMicoApi extends Container<Env> {
  override defaultPort = API_PORT;
  override sleepAfter = '15m';
  private booting: Promise<void> | null = null;

  override async fetch(request: Request): Promise<Response> {
    if (!this.ctx.container?.running) {
      this.booting ??= this.startWithSecrets().finally(() => {
        this.booting = null;
      });
      await this.booting;
    }
    return super.fetch(request);
  }

  private async startWithSecrets(): Promise<void> {
    const secrets = await Promise.all(SECRETS.map(async (name) => [name, await this.env[name].get()] as const));
    const envVars: Record<string, string> = {
      ...Object.fromEntries(VARS.map((name) => [name, this.env[name]])),
      ...Object.fromEntries(secrets),
      NODE_ENV: 'production',
      PORT: String(API_PORT),
      TRUST_PROXY: '1',
    };
    await this.startAndWaitForPorts({ startOptions: { envVars }, ports: API_PORT });
  }
}

export default {
  // Passes each request to a container and swaps X-Forwarded-For for the client IP that Cloudflare has
  // verified.
  async fetch(request: Request, env: Env): Promise<Response> {
    const forwarded = new Request(request);
    forwarded.headers.set('X-Forwarded-For', request.headers.get('CF-Connecting-IP') ?? '');
    const container = await getRandom(env.API, INSTANCES);
    return container.fetch(forwarded);
  },
} satisfies ExportedHandler<Env>;
