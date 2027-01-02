import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { z } from 'zod';
import { readRoutes, type RouteInfo, type SchemaRef } from './routes.js';
import { typeToSchema } from './types.js';

// Builds the OpenAPI 3.1 description of the API into dist/api-docs.json, which GET /api/v1/docs serves.
// Routes come from the source, request shapes from the Zod schemas and response shapes from the types of what
// each handler sends, so it always matches the code. Runs as part of npm run build.
type Json = Record<string, unknown>;

const ROOT = join(import.meta.dirname, '../..');
const OUT = join(ROOT, 'dist/api-docs.json');

const MODULE_TAGS: Record<string, string> = {
  platform: 'App settings',
  identity: 'Auth & account',
  catalog: 'Catalog',
  customers: 'Customers',
  artisans: 'Artisans',
  discovery: 'Discovery',
  projects: 'Projects & requests',
  jobs: 'Jobs',
  payments: 'Payments',
  reviews: 'Reviews',
  disputes: 'Disputes',
  messaging: 'Messages',
  notifications: 'Notifications',
  audit: 'Admin decisions',
  users: 'Admin users',
  businesses: 'Businesses',
  verification: 'Verification',
  subscriptions: 'Premium plans',
  insights: 'Business reports',
  agencies: 'Agency workforce',
  vendors: 'Vendor stores',
  products: 'Products & shop',
  orders: 'Cart & orders',
  trust: 'Trust & safety',
};

async function main(): Promise<void> {
  const program = createProgram();
  const checker = program.getTypeChecker();
  const routes = readRoutes(ROOT, program);
  const components = { schemas: { Problem: PROBLEM_SCHEMA } as Json, securitySchemes: SECURITY };
  const schemaCache = new Map<string, Json>();
  const sharedResponses = findSharedResponses(routes);

  const paths: Record<string, Json> = {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'GET /health',
        description: 'Says whether the API and its database are up. Not under /api/v1.',
        security: [],
        responses: {
          '200': {
            description: 'Up',
            content: { 'application/json': { example: { status: 'ok', database: true } } },
          },
          '503': {
            description: 'The database is down',
            content: { 'application/json': { example: { status: 'degraded', database: false } } },
          },
        },
      },
    },
  };

  for (const route of routes) {
    const openPath = route.path.replace(/:([A-Za-z]+)/g, '{$1}');
    paths[openPath] ??= {};
    paths[openPath][route.method] = await buildOperation(
      route,
      checker,
      components.schemas,
      schemaCache,
      sharedResponses,
    );
  }

  // Each router's opening comment describes its endpoints, so it goes on the tag once.
  const tagDescriptions = new Map<string, string[]>();
  for (const route of routes) {
    const list = tagDescriptions.get(tagOf(route)) ?? [];
    if (route.routerDescription && !list.includes(route.routerDescription))
      list.push(route.routerDescription);
    tagDescriptions.set(tagOf(route), list);
  }
  const tags = [...tagDescriptions.entries()].map(([name, lines]) => ({
    name,
    ...(lines.length ? { description: lines.map((line) => `- ${line}`).join('\n') } : {}),
  }));

  const document = {
    openapi: '3.1.0',
    info: {
      title: 'AskMico API',
      version: (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version,
      description: DESCRIPTION,
    },
    // Relative, so it points at whichever server is serving this file.
    servers: [{ url: '/' }],
    tags: [{ name: 'Health' }, ...tags],
    paths,
    components,
  };
  mkdirSync(join(ROOT, 'dist'), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(document)}\n`);
  const typed = routes.filter((route) => route.response).length;
  console.log(
    `Wrote ${relative(ROOT, OUT)}: ${routes.length + 1} endpoints, ${typed} with a typed response.`,
  );
}

function createProgram(): ts.Program {
  const configFile = join(ROOT, 'tsconfig.build.json');
  const config = ts.getParsedCommandLineOfConfigFile(
    configFile,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (!config) throw new Error(`Could not read ${configFile}`);
  return ts.createProgram(config.fileNames, { ...config.options, noEmit: true });
}

// Responses sent by a helper several routes use, like the jobs' sendJob, are described once under components
// and named after the view function inside, like JobView.
function findSharedResponses(routes: RouteInfo[]): Map<ts.Expression, string> {
  const uses = new Map<ts.Expression, number>();
  for (const route of routes)
    if (route.response) uses.set(route.response, (uses.get(route.response) ?? 0) + 1);
  const names = new Map<ts.Expression, string>();
  for (const [node, count] of uses) {
    if (count < 2) continue;
    const view = /\bto([A-Z]\w*)\(/.exec(node.getText())?.[1] ?? `Response${names.size + 1}`;
    names.set(node, view);
  }
  return names;
}

function tagOf(route: RouteInfo): string {
  const base = MODULE_TAGS[route.module] ?? route.module;
  return route.admin && route.module !== 'audit' && route.module !== 'users' ? `Admin: ${base}` : base;
}

async function schemaFor(ref: SchemaRef, cache: Map<string, Json>): Promise<Json> {
  const key = `${ref.file}#${ref.name}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const module = (await import(ref.file)) as Record<string, unknown>;
  const zodSchema = module[ref.name];
  if (!(zodSchema instanceof z.ZodType)) throw new Error(`${key} is not a zod schema`);
  const converted = z.toJSONSchema(zodSchema, { io: 'input', unrepresentable: 'any' }) as Json;
  delete converted['$schema'];
  cache.set(key, converted);
  return converted;
}

function componentName(route: RouteInfo, ref: SchemaRef): string {
  const pascal = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  return `${pascal(route.module)}${pascal(ref.name.replace(/Schema$/, ''))}`;
}

async function buildOperation(
  route: RouteInfo,
  checker: ts.TypeChecker,
  schemas: Json,
  cache: Map<string, Json>,
  sharedResponses: Map<ts.Expression, string>,
): Promise<Json> {
  const operation: Json = {
    tags: [tagOf(route)],
    summary: `${route.method.toUpperCase()} ${route.path.replace('/api/v1', '')}`,
    description: describe(route),
    operationId: `${route.method}${route.path
      .replace('/api/v1', '')
      .replace(/:([A-Za-z]+)/g, 'By_$1')
      .split(/[/-]/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('')}`,
  };
  if (route.auth === 'required') operation['security'] = [{ bearerAuth: [] }];
  if (route.auth === 'optional') operation['security'] = [{}, { bearerAuth: [] }];
  if (route.auth === 'none') operation['security'] = [];

  // Path and query parameters.
  const parameters: Json[] = [];
  const paramProps: Json = {};
  for (const ref of route.params)
    Object.assign(paramProps, (await schemaFor(ref, cache))['properties'] ?? {});
  for (const [, name] of route.path.matchAll(/:([A-Za-z]+)/g)) {
    parameters.push({ name, in: 'path', required: true, schema: paramProps[name!] ?? { type: 'string' } });
  }
  for (const ref of route.query) {
    const schema = await schemaFor(ref, cache);
    const required = new Set((schema['required'] as string[] | undefined) ?? []);
    for (const [name, prop] of Object.entries((schema['properties'] as Json | undefined) ?? {})) {
      parameters.push({
        name,
        in: 'query',
        required: required.has(name) && (prop as Json)['default'] === undefined,
        schema: prop,
      });
    }
  }
  if (parameters.length) operation['parameters'] = parameters;

  // Request body.
  if (route.body.length) {
    const refs = [];
    for (const ref of route.body) {
      const name = componentName(route, ref);
      schemas[name] ??= await schemaFor(ref, cache);
      refs.push({ $ref: `#/components/schemas/${name}` });
    }
    operation['requestBody'] = {
      required: true,
      content: { 'application/json': { schema: refs.length === 1 ? refs[0] : { oneOf: refs } } },
    };
  }

  // The success response, typed from what the handler sends, then the standard failures that apply.
  const responses: Json = {};
  if (route.successStatus === 204) {
    responses['204'] = { description: 'Done. No body.' };
  } else {
    const shared = route.response && sharedResponses.get(route.response);
    if (route.response && shared && !schemas[shared]) {
      schemas[shared] = typeToSchema(checker, checker.getTypeAtLocation(route.response));
    }
    const schema = shared
      ? { $ref: `#/components/schemas/${shared}` }
      : route.response
        ? typeToSchema(checker, checker.getTypeAtLocation(route.response))
        : {};
    responses[String(route.successStatus)] = {
      description: route.successStatus === 201 ? 'Created' : 'Success',
      content: { 'application/json': { schema } },
    };
  }
  const addStandard = (status: number, description: string) => {
    responses[String(status)] = {
      description,
      content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
    };
  };
  if (route.auth === 'required') addStandard(401, 'Not signed in, or the session has ended.');
  if (route.roles.length) addStandard(403, `Needs the ${route.roles.join(' or ')} role.`);
  if (route.params.length) addStandard(404, 'Not found.');
  if (route.body.length || route.query.length || route.params.length)
    addStandard(422, 'Some fields are invalid.');
  if (route.rateLimited) addStandard(429, 'Too many attempts. Wait for the Retry-After header.');
  operation['responses'] = responses;
  return operation;
}

function describe(route: RouteInfo): string {
  const lines: string[] = [];
  if (route.summary) lines.push(route.summary);
  const access =
    route.auth === 'none'
      ? 'Public: no token needed.'
      : route.auth === 'optional'
        ? 'Token optional: signed-in callers may see more.'
        : route.roles.length
          ? `Needs a bearer token for the ${route.roles.join(' or ')} role.`
          : "Needs a bearer token. Any role can call it; the record itself decides who may act, like the job's own customer or provider.";
  lines.push(access);
  if (route.path.includes('webhooks/payaza'))
    lines.push('Called by Payaza, signed with the x-payaza-signature header.');
  if (route.path.includes('webhooks/smile-id')) lines.push('Called by Smile ID with its signature.');
  if (route.rateLimited) lines.push('Rate limited: answers 429 with a Retry-After header when exceeded.');
  return lines.join('\n\n');
}

const PROBLEM_SCHEMA = {
  type: 'object',
  description: 'Every error is an RFC 9457 problem document. Branch on `code`, which never changes.',
  required: ['type', 'title', 'status', 'code', 'detail', 'requestId'],
  properties: {
    type: { type: 'string', format: 'uri' },
    title: { type: 'string' },
    status: { type: 'integer' },
    code: { type: 'string', description: 'Stable, machine-readable reason, like quote_expired.' },
    detail: { type: 'string', description: 'A sentence that can be shown to the user.' },
    requestId: { type: 'string', description: 'Quote this when reporting a problem.' },
    errors: {
      type: 'array',
      description: 'Field problems, for validation_failed.',
      items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } } },
    },
  },
};

const SECURITY = {
  bearerAuth: {
    type: 'http',
    scheme: 'bearer',
    description: 'The accessToken from POST /auth/login, /auth/email/verify or /auth/google.',
  },
};

const DESCRIPTION = `The AskMico marketplace API: customers post projects, artisans quote, money is held in escrow and
released when the work is confirmed.

- **Start here:** \`GET /config\` gives the Google client ID, the Payaza key, which ways to pay are on and the
  upload limits.
- **Base path:** every endpoint is under \`/api/v1\`, except \`/health\`.
- **Responses:** success is \`{ "data": ... }\`. Errors are \`application/problem+json\` with a stable \`code\`.
- **Auth:** send \`Authorization: Bearer <accessToken>\`. Access tokens are short-lived; swap the refresh token
  at \`POST /auth/token/refresh\`. A user with several roles picks one with \`PUT /auth/session/role\`.
- **Money:** amounts are integer kobo (₦1 = 100 kobo) in fields ending in \`Kobo\`. An artisan's
  \`startingPrice\` is whole naira.
- **Ids:** UUIDv7, so they sort by creation time. Lists that page take \`before\`/\`after\` ids.
- **Files:** ask for an upload ticket (an \`/uploads\` or \`/upload\` endpoint), PUT the file to the signed URL,
  then send the returned key.
- **Push:** after login, \`PUT /notifications/devices\` with the Firebase token and platform; \`DELETE\` it before
  logging out. \`GET /config\` says whether push is on.

## Live updates (WebSocket)

Open \`wss://<host>/api/v1/live\` and send \`{"type":"auth","token":"<accessToken>"}\` first, within 10 seconds.
The token never goes in the URL. After refreshing tokens, send another \`auth\` frame with the new one. Messages
are still sent with \`POST /conversations/{id}/messages\`; the socket only delivers.

Server to app:

- \`ready\` \`{ userId, unread: { messages, notifications } }\` once the token is accepted.
- \`message.new\` \`{ conversationId, message }\`: the message exactly as \`GET /conversations/{id}/messages\` gives it.
- \`message.read\` \`{ conversationId, upTo }\`: the other person has read up to that message.
- \`typing\` \`{ conversationId, userId }\`: show "typing…" for a few seconds.
- \`unread\` \`{ messages, notifications }\`: new totals for the badges.
- \`notification.new\`: a notification as \`GET /notifications\` lists it.
- \`resync\`: updates may have been missed. Fetch each open chat with \`?after=<last id>\`.
- \`error\` \`{ code, detail }\` for a bad frame; the socket stays open.

App to server: \`{"type":"typing","conversationId":"..."}\` while typing (shown at most every 2 seconds), and
\`{"type":"ping"}\` (answered with \`pong\`).

Close codes: 4001 the session ended (refresh or log in, then reconnect), 4008 no token in time, 4029 too many
connections. On any other close, reconnect with backoff and catch up with \`?after=\`. If the socket can't
connect, poll the same endpoints instead.`;

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
