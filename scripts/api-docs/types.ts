import ts from 'typescript';

type Json = Record<string, unknown>;

const MAX_DEPTH = 12;

// Describes a TypeScript type as a JSON schema, the way it looks once sent as JSON: dates become strings,
// undefined fields are left out and methods are dropped.
export function typeToSchema(checker: ts.TypeChecker, type: ts.Type, depth = 0): Json {
  if (depth > MAX_DEPTH) return {};
  const flags = type.flags;
  if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {};
  if (flags & ts.TypeFlags.Null) return { type: 'null' };
  if (flags & ts.TypeFlags.StringLiteral)
    return { type: 'string', const: (type as ts.StringLiteralType).value };
  if (flags & ts.TypeFlags.NumberLiteral)
    return { type: 'number', const: (type as ts.NumberLiteralType).value };
  if (flags & ts.TypeFlags.BooleanLiteral)
    return { type: 'boolean', const: checker.typeToString(type) === 'true' };
  if (flags & ts.TypeFlags.String) return { type: 'string' };
  if (flags & ts.TypeFlags.Number) return { type: 'number' };
  if (flags & ts.TypeFlags.Boolean) return { type: 'boolean' };
  if (type.isUnion()) return unionSchema(checker, type, depth);

  const name = type.getSymbol()?.getName();
  if (name === 'Date') return { type: 'string', format: 'date-time' };
  if (name === 'Buffer' || name === 'Uint8Array') return { type: 'string' };
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const items = checker
      .getTypeArguments(type as ts.TypeReference)
      .map((item) => typeToSchema(checker, item, depth + 1));
    return { type: 'array', items: items.length === 1 ? items[0] : { anyOf: items } };
  }
  return objectSchema(checker, type, depth);
}

function unionSchema(checker: ts.TypeChecker, type: ts.UnionType, depth: number): Json {
  const members = type.types.filter((member) => !(member.flags & ts.TypeFlags.Undefined));
  const nullable = members.some((member) => member.flags & ts.TypeFlags.Null);
  const rest = members.filter((member) => !(member.flags & ts.TypeFlags.Null));
  const booleans = rest.filter((member) => member.flags & ts.TypeFlags.BooleanLiteral);
  const others = rest.filter((member) => !(member.flags & ts.TypeFlags.BooleanLiteral));

  const schemas: Json[] = others.map((member) => typeToSchema(checker, member, depth + 1));
  if (booleans.length === 2) schemas.push({ type: 'boolean' });
  else if (booleans[0]) schemas.push(typeToSchema(checker, booleans[0], depth + 1));

  // A list of string values reads best as an enum.
  const allConst =
    schemas.length > 1 && schemas.every((schema) => schema['type'] === 'string' && 'const' in schema);
  let merged: Json;
  if (allConst) merged = { type: 'string', enum: schemas.map((schema) => schema['const']) };
  else if (schemas.length === 1) merged = schemas[0]!;
  else merged = { anyOf: schemas };

  if (!nullable) return merged;
  if (typeof merged['type'] === 'string') {
    const withNull: Json = { ...merged, type: [merged['type'], 'null'] };
    const values = merged['enum'] as unknown[] | undefined;
    if (values) withNull['enum'] = [...values, null];
    return withNull;
  }
  const options = (merged['anyOf'] as Json[] | undefined) ?? [merged];
  return { anyOf: [...options, { type: 'null' }] };
}

function objectSchema(checker: ts.TypeChecker, type: ts.Type, depth: number): Json {
  const properties: Json = {};
  const required: string[] = [];
  for (const property of checker.getPropertiesOfType(type)) {
    const propertyType = checker.getTypeOfSymbol(property);
    if (propertyType.getCallSignatures().length) continue;
    const optional =
      (property.flags & ts.SymbolFlags.Optional) !== 0 ||
      (propertyType.isUnion() && propertyType.types.some((member) => member.flags & ts.TypeFlags.Undefined));
    properties[property.getName()] = typeToSchema(checker, propertyType, depth + 1);
    if (!optional) required.push(property.getName());
  }
  const schema: Json = { type: 'object', properties };
  if (required.length) schema['required'] = required;
  const index = checker.getIndexInfosOfType(type)[0];
  if (index) schema['additionalProperties'] = typeToSchema(checker, index.type, depth + 1);
  return schema;
}
