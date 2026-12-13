import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { z } from 'zod';
import { inferSchema, tidyExample } from './infer.js';
import { readRoutes, type RouteInfo, type SchemaRef } from './routes.js';

// Builds the OpenAPI 3.1 file for the API, ready to import into Apidog or Postman.
// Usage: npm run docs:api (records the integration tests, then runs this).
type Json = Record<string, unknown>;

interface Recording {
  method: string;
  path: string;
  query: Record<string, string>;
  status: number;
  request: unknown;
  response: unknown;
}

const ROOT = join(import.meta.dirname, '../..');
const OUT = join(ROOT, 'openapi/askmico-api.json');
const RECORDINGS = process.argv[2] ?? join(ROOT, '.api-record');

const MODULE_TAGS: Record<string, string> = {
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
};

async function main(): Promise<void> {
  const routes = readRoutes(ROOT);
  const recordings = loadRecordings(RECORDINGS);
  const byRoute = matchRecordings(routes, recordings);
  const components = { schemas: { Problem: PROBLEM_SCHEMA } as Json, securitySchemes: SECURITY };
  const schemaCache = new Map<string, Json>();

  const paths: Record<string, Json> = {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'GET /health',
        description: 'Says whether the API and its database are up. Not under /api/v1.',
        responses: {
          '200': json('Up', { status: 'ok', database: true }),
          '503': json('The database is down', { status: 'degraded', database: false }),
        },
      },
    },
  };

  let documented = 0;
  for (const route of routes) {
    const openPath = route.path.replace(/:([A-Za-z]+)/g, '{$1}');
    const records = byRoute.get(route) ?? [];
    if (records.length) documented += 1;
    const operation = await buildOperation(route, records, components.schemas, schemaCache);
    paths[openPath] ??= {};
    paths[openPath][route.method] = operation;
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
    servers: [
      { url: 'https://api.askmico.com', description: 'Production' },
      { url: 'http://localhost:4000', description: 'Local' },
    ],
    tags: [{ name: 'Health' }, ...tags],
    paths,
    components,
  };
  mkdirSync(join(ROOT, 'openapi'), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(document, null, 2)}\n`);
  console.log(
    `Wrote ${relative(ROOT, OUT)}: ${routes.length + 1} endpoints, ${documented} with recorded examples ` +
      `(from ${recordings.length} recorded calls).`,
  );
  const missing = routes.filter((route) => !(byRoute.get(route) ?? []).length);
  if (missing.length) {
    console.log('No recorded calls for:');
    for (const route of missing) console.log(`  ${route.method.toUpperCase()} ${route.path}`);
  }
}

function tagOf(route: RouteInfo): string {
  const base = MODULE_TAGS[route.module] ?? route.module;
  return route.admin && route.module !== 'audit' ? `Admin: ${base}` : base;
}

function loadRecordings(dir: string): Recording[] {
  if (!existsSync(dir)) {
    console.warn(`No recordings in ${dir}; responses will have no examples. Run npm run docs:api.`);
    return [];
  }
  return readdirSync(dir)
    .filter((file) => file.endsWith('.jsonl'))
    .flatMap((file) =>
      readFileSync(join(dir, file), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Recording),
    );
}

// Matches each recorded call to its route. When two routes fit (/jobs/dashboard and /jobs/:id), the one with
// more fixed text wins, the same way the routes are registered.
function matchRecordings(routes: RouteInfo[], recordings: Recording[]): Map<RouteInfo, Recording[]> {
  const patterns = routes.map((route) => ({
    route,
    regex: new RegExp(`^${route.path.replace(/:[A-Za-z]+/g, '[^/]+')}/?$`),
    fixed: route.path.replace(/:[A-Za-z]+/g, '').length,
  }));
  const result = new Map<RouteInfo, Recording[]>();
  for (const record of recordings) {
    const best = patterns
      .filter((p) => p.route.method === record.method.toLowerCase() && p.regex.test(record.path))
      .sort((a, b) => b.fixed - a.fixed)[0];
    if (!best) continue;
    const list = result.get(best.route) ?? [];
    list.push(record);
    result.set(best.route, list);
  }
  return result;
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
  records: Recording[],
  schemas: Json,
  cache: Map<string, Json>,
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
  const pathNames = [...route.path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]!);
  const paramProps: Json = {};
  for (const ref of route.params)
    Object.assign(paramProps, (await schemaFor(ref, cache))['properties'] ?? {});
  for (const name of pathNames) {
    parameters.push({ name, in: 'path', required: true, schema: paramProps[name] ?? { type: 'string' } });
  }
  for (const ref of route.query) {
    const schema = await schemaFor(ref, cache);
    const required = new Set((schema['required'] as string[] | undefined) ?? []);
    for (const [name, prop] of Object.entries((schema['properties'] as Json | undefined) ?? {})) {
      const example = records.find((r) => r.status < 300 && r.query[name] !== undefined)?.query[name];
      parameters.push({
        name,
        in: 'query',
        required: required.has(name) && (prop as Json)['default'] === undefined,
        schema: prop,
        ...(example !== undefined ? { example } : {}),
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
    const sample = records.find((r) => r.status < 300 && r.request && typeof r.request === 'object');
    operation['requestBody'] = {
      required: true,
      content: {
        'application/json': {
          schema: refs.length === 1 ? refs[0] : { oneOf: refs },
          ...(sample ? { example: tidyExample(sample.request) } : {}),
        },
      },
    };
  }

  // Responses: the real ones from the tests, then the standard failures that apply.
  const responses: Json = {};
  const byStatus = new Map<number, Recording[]>();
  for (const record of records) byStatus.set(record.status, [...(byStatus.get(record.status) ?? []), record]);
  const successStatuses = [...byStatus.keys()].filter((status) => status < 300).sort();
  if (!successStatuses.length) successStatuses.push(route.successStatus);

  for (const status of successStatuses) {
    const samples = (byStatus.get(status) ?? []).map((r) => r.response).filter((r) => r !== undefined);
    if (status === 204 || (!samples.length && route.successStatus === 204)) {
      responses[String(status)] = { description: 'Done. No body.' };
      continue;
    }
    const variants = successVariants(samples);
    responses[String(status)] = {
      description: status === 201 ? 'Created' : 'Success',
      content: {
        'application/json': {
          schema: samples.length
            ? inferSchema(samples.slice(0, 60))
            : { type: 'object', properties: { data: {} } },
          ...(variants.length === 1 ? { example: tidyExample(variants[0]![1]) } : {}),
          ...(variants.length > 1
            ? {
                examples: Object.fromEntries(
                  variants.map(([name, body]) => [name, { value: tidyExample(body) }]),
                ),
              }
            : {}),
        },
      },
    };
  }

  const errorStatuses = [...byStatus.keys()].filter((status) => status >= 400).sort();
  for (const status of errorStatuses) {
    const seen = new Map<string, unknown>();
    for (const record of byStatus.get(status)!) {
      const code = (record.response as Json | undefined)?.['code'];
      if (typeof code === 'string' && !seen.has(code) && seen.size < 8) seen.set(code, record.response);
    }
    responses[String(status)] = problemResponse(status, seen);
  }
  const addStandard = (status: number, code: string, detail: string) => {
    if (responses[String(status)]) return;
    responses[String(status)] = problemResponse(
      status,
      new Map([[code, standardProblem(status, code, detail)]]),
    );
  };
  if (route.auth === 'required') addStandard(401, 'unauthorized', 'You need to log in to continue.');
  if (route.roles.length) addStandard(403, 'forbidden', 'You are not allowed to do this.');
  if (route.body.length || route.query.length || route.params.length) {
    addStandard(422, 'validation_failed', 'Some fields are invalid.');
  }
  if (route.rateLimited)
    addStandard(429, 'too_many_requests', 'Too many attempts. Please wait and try again.');
  operation['responses'] = responses;
  return operation;
}

// One example for each different shape a success can take, such as a sign-in that finishes and one that asks
// for a two-step code. Named after the data's status field when there is one.
function successVariants(samples: unknown[]): [string, unknown][] {
  const variants = new Map<string, [string, unknown]>();
  for (const sample of samples) {
    const data = (sample as Json | null)?.['data'];
    const shape =
      data && typeof data === 'object' && !Array.isArray(data)
        ? Object.keys(data).sort().join(',')
        : Array.isArray(data)
          ? data.length
            ? 'list'
            : 'empty list'
          : typeof data;
    if (variants.has(shape) || variants.size >= 4) continue;
    const status = data && typeof data === 'object' ? (data as Json)['status'] : undefined;
    const name =
      typeof status === 'string' ? status : shape === 'empty list' ? 'empty' : `example ${variants.size + 1}`;
    variants.set(shape, [
      [...variants.values()].some(([n]) => n === name) ? `${name} ${variants.size + 1}` : name,
      sample,
    ]);
  }
  // An empty list next to a full one adds nothing.
  const list = [...variants.entries()];
  const useful = list.length > 1 ? list.filter(([shape]) => shape !== 'empty list') : list;
  return useful.map(([, variant]) => variant);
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
          : 'Needs a bearer token.';
  lines.push(access);
  if (route.module === 'payments' && route.path.includes('webhooks')) {
    lines.push('Called by Payaza, signed with the x-payaza-signature header.');
  }
  if (route.path.includes('webhooks/smile-id')) lines.push('Called by Smile ID with its signature.');
  if (route.rateLimited) lines.push('Rate limited: answers 429 with a Retry-After header when exceeded.');
  return lines.join('\n\n');
}

function problemResponse(status: number, examples: Map<string, unknown>): Json {
  const entries = [...examples.entries()];
  return {
    description: entries.length ? entries.map(([code]) => code).join(', ') : 'Error',
    content: {
      'application/problem+json': {
        schema: { $ref: '#/components/schemas/Problem' },
        ...(entries.length === 1
          ? { example: tidyExample(entries[0]![1]) }
          : {
              examples: Object.fromEntries(
                entries.map(([code, body]) => [code, { value: tidyExample(body) }]),
              ),
            }),
      },
    },
  };
}

function standardProblem(status: number, code: string, detail: string): Json {
  return {
    type: `https://askmico.com/problems/${code}`,
    title: code.replaceAll('_', ' '),
    status,
    code,
    detail,
    requestId: '01a27004-0000-7000-8000-000000000000',
    ...(code === 'validation_failed' ? { errors: [{ path: 'field', message: 'Invalid input' }] } : {}),
  };
}

function json(description: string, example: unknown): Json {
  return { description, content: { 'application/json': { schema: inferSchema([example]), example } } };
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

- **Base path:** every endpoint is under \`/api/v1\`, except \`/health\`.
- **Responses:** success is \`{ "data": ... }\`. Errors are \`application/problem+json\` with a stable \`code\`.
- **Auth:** send \`Authorization: Bearer <accessToken>\`. Access tokens are short-lived; swap the refresh token
  at \`POST /auth/token/refresh\`. A user with several roles picks one with \`PUT /auth/session/role\`.
- **Money:** every amount is in kobo (₦1 = 100 kobo), as an integer, in fields ending in \`Kobo\`.
- **Ids:** UUIDv7, so they sort by creation time. Lists that page take \`before\`/\`after\` ids.
- **Files:** ask for an upload ticket (an \`/uploads\` or \`/upload\` endpoint), PUT the file to the signed URL,
  then send the returned key.

Examples come from the API's own integration tests, so they show real requests and responses.`;

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
