type Json = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Works out a JSON schema from real response bodies. A field present in every sample is required; one that is
// sometimes null is marked nullable.
export function inferSchema(samples: unknown[]): Json {
  const present = samples.filter((sample) => sample !== undefined);
  if (!present.length) return {};
  const types = new Set(present.map(typeOf));
  const schemas: Json[] = [];
  for (const type of types) {
    const ofType = present.filter((sample) => typeOf(sample) === type);
    if (type === 'object') schemas.push(objectSchema(ofType as Json[]));
    else if (type === 'array')
      schemas.push({ type: 'array', items: inferSchema((ofType as unknown[][]).flat()) });
    else if (type === 'string') schemas.push(stringSchema(ofType as string[]));
    else schemas.push({ type });
  }
  if (schemas.length === 1) return schemas[0]!;
  const simple = schemas.every(
    (schema) => Object.keys(schema).length === 1 && typeof schema['type'] === 'string',
  );
  if (simple) return { type: schemas.map((schema) => schema['type'] as string) };
  const nonNull = schemas.filter((schema) => schema['type'] !== 'null');
  if (nonNull.length === 1 && types.has('null')) {
    const only = nonNull[0]!;
    return typeof only['type'] === 'string' ? { ...only, type: [only['type'], 'null'] } : { anyOf: schemas };
  }
  return { anyOf: schemas };
}

function objectSchema(samples: Json[]): Json {
  const keys = [...new Set(samples.flatMap((sample) => Object.keys(sample)))];
  const properties: Json = {};
  const required: string[] = [];
  for (const key of keys) {
    const values = samples.filter((sample) => key in sample).map((sample) => sample[key]);
    properties[key] = inferSchema(values);
    if (values.length === samples.length) required.push(key);
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) };
}

function stringSchema(samples: string[]): Json {
  if (samples.every((s) => UUID.test(s))) return { type: 'string', format: 'uuid' };
  if (samples.every((s) => DATE_TIME.test(s))) return { type: 'string', format: 'date-time' };
  if (samples.every((s) => DATE.test(s))) return { type: 'string', format: 'date' };
  return { type: 'string' };
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

// Keeps examples readable: lists cut to three items, long strings shortened, tokens hidden.
export function tidyExample(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.slice(0, 3).map((item) => tidyExample(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, tidyExample(v, k)]));
  }
  if (typeof value === 'string') {
    if (/token|secret/i.test(key) && value.length > 16) return `<${key}>`;
    if (/password/i.test(key)) return 'Str0ngPassword';
    if (value.length > 300) return `${value.slice(0, 120)}…`;
    // The tests make unique addresses with timestamps; the examples don't need them.
    if (/@/.test(value)) return value.replace(/\.\d{6,}(\.\d+)?@/, '@');
  }
  return value;
}
