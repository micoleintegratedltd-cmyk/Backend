// Hands the AskMico API on the VPS its settings and secrets when it starts. Secrets live only in Cloudflare
// Secrets Store; the VPS keeps them in memory. A request needs the boot token, and must come from an address
// in ALLOWED_IPS. Change askmico-vps-boot-token in Secrets Store to revoke the token at once.

const SECRETS = [
  'DATABASE_URL',
  'CRYPTO_MASTER_SEED',
  'CRYPTO_DATA_KEYS',
  'CRYPTO_INDEX_KEY',
  'CRYPTO_OTP_KEY',
  'CRYPTO_SIGNING_SEED',
  'RESEND_API_KEY',
  'SMILE_ID_API_KEY',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'PAYAZA_SECRET_KEY',
  'PAYAZA_TRANSACTION_PIN',
] as const;

// Secrets that are only bound once their vendor is switched on, like the Firebase key for push.
const OPTIONAL_SECRETS = ['FCM_PRIVATE_KEY', 'TWILIO_AUTH_TOKEN'] as const;

// Settings that aren't secret, taken from the "vars" block in wrangler.jsonc.
const VARS = [
  'APP_URL',
  'CORS_ORIGINS',
  'LOG_LEVEL',
  'CRYPTO_SIGNING_KEY_ID',
  'MAIL_FROM',
  'SUPPORT_EMAIL',
  'SUPPORT_WHATSAPP',
  'BRAND_LOGO_URL',
  'SMS_PROVIDER',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_VERIFY_SERVICE_SID',
  'TWILIO_FROM',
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
  'PUSH_PROVIDER',
  'FCM_PROJECT_ID',
  'FCM_CLIENT_EMAIL',
] as const;

type Env = Record<(typeof SECRETS)[number] | 'BOOT_TOKEN', SecretsStoreSecret> &
  Partial<Record<(typeof OPTIONAL_SECRETS)[number], SecretsStoreSecret>> &
  Record<(typeof VARS)[number] | 'ALLOWED_IPS', string>;

const refuse = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

// Compares digests so the time taken says nothing about how much of the token was right.
async function sameToken(given: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(given)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/boot') return refuse(404);

    const allowed = env.ALLOWED_IPS.split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    if (!allowed.includes(request.headers.get('CF-Connecting-IP') ?? '')) return refuse(403);

    const given = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
    const expected = await env.BOOT_TOKEN.get();
    if (!given || !expected || !(await sameToken(given, expected))) return refuse(401);

    const secrets = await Promise.all(SECRETS.map(async (name) => [name, await env[name].get()] as const));
    const optional = await Promise.all(
      OPTIONAL_SECRETS.filter((name) => env[name]).map(
        async (name) => [name, await env[name]!.get()] as const,
      ),
    );
    const settings: Record<string, string> = {
      ...Object.fromEntries(VARS.map((name) => [name, env[name]])),
      ...Object.fromEntries(secrets),
      ...Object.fromEntries(optional),
      NODE_ENV: 'production',
    };
    return Response.json(settings, { headers: { 'Cache-Control': 'no-store' } });
  },
} satisfies ExportedHandler<Env>;
