import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import { PROVIDER_ROLES } from '../../src/shared/kernel/auth.js';

export interface SchemaRef {
  file: string;
  name: string;
}

export interface RouteInfo {
  method: string;
  // Express style, like /api/v1/jobs/:id.
  path: string;
  module: string;
  admin: boolean;
  summary: string | null;
  routerDescription: string | null;
  auth: 'required' | 'optional' | 'none';
  roles: string[];
  rateLimited: boolean;
  body: SchemaRef[];
  query: SchemaRef[];
  params: SchemaRef[];
  successStatus: number;
  // What the handler passes to res.json, so its type can describe the response.
  response: ts.Expression | null;
}

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

// Reads every route straight from the source: the mounts in each module's index.ts and in the container, and
// the router calls they point to. Nothing runs, so the result always matches the code.
export function readRoutes(root: string, program: ts.Program): RouteInfo[] {
  const modulesDir = join(root, 'src/modules');
  const mountFiles = readdirSync(modulesDir)
    .map((module) => ({ module, file: join(modulesDir, module, 'index.ts') }))
    .filter(({ file }) => existsSync(file));
  mountFiles.push({ module: 'platform', file: join(root, 'src/container.ts') });

  const routes: RouteInfo[] = [];
  for (const { module, file } of mountFiles) {
    const source = sourceOf(program, file);
    const imports = readImports(source, file);
    for (const mount of readMounts(source)) {
      const ref = imports.named.get(mount.fn);
      const fn = ref && findFunction(sourceOf(program, ref.file), ref.name);
      if (!ref || !fn) throw new Error(`${module}: no router function ${mount.fn}`);
      routes.push(...readRouter(module, mount.path, fn, ref.file, fn.getSourceFile()));
    }
  }
  return routes;
}

function sourceOf(program: ts.Program, file: string): ts.SourceFile {
  const source = program.getSourceFile(file);
  if (!source) throw new Error(`${file} is not part of the build`);
  return source;
}

function findFunction(source: ts.SourceFile, name: string): ts.FunctionDeclaration | undefined {
  return source.statements.find(
    (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name,
  );
}

function readMounts(source: ts.SourceFile): { path: string; fn: string }[] {
  const mounts: { path: string; fn: string }[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      let path: string | null = null;
      let fn: string | null = null;
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
        if (prop.name.text === 'path' && ts.isStringLiteral(prop.initializer)) path = prop.initializer.text;
        if (
          prop.name.text === 'router' &&
          ts.isCallExpression(prop.initializer) &&
          ts.isIdentifier(prop.initializer.expression)
        ) {
          fn = prop.initializer.expression.text;
        }
      }
      if (path && fn) mounts.push({ path, fn });
    }
    node.forEachChild(visit);
  };
  visit(source);
  return mounts;
}

function commentAbove(node: ts.Node, source: ts.SourceFile): string | null {
  const ranges = ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? [];
  const lines = ranges
    .map((range) => source.text.slice(range.pos, range.end))
    .filter((text) => text.startsWith('//'))
    .map((text) => text.replace(/^\/\/\s?/, '').trim());
  return lines.length ? lines.join(' ') : null;
}

// Where each name imported into a file comes from, so `schema.fooSchema` or a router function can be found.
function readImports(source: ts.SourceFile, file: string) {
  const namespaces = new Map<string, string>();
  const named = new Map<string, SchemaRef>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const target = resolve(dirname(file), statement.moduleSpecifier.text.replace(/\.js$/, '.ts'));
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.set(bindings.name.text, target);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        named.set(element.name.text, { file: target, name: (element.propertyName ?? element.name).text });
      }
    }
  }
  return { namespaces, named };
}

// The argument of the first res.json(...) call inside a node.
function jsonArgument(node: ts.Node): ts.Expression | null {
  let found: ts.Expression | null = null;
  const visit = (child: ts.Node) => {
    if (found) return;
    if (
      ts.isCallExpression(child) &&
      ts.isPropertyAccessExpression(child.expression) &&
      child.expression.name.text === 'json' &&
      child.arguments[0]
    ) {
      found = child.arguments[0];
      return;
    }
    child.forEachChild(visit);
  };
  visit(node);
  return found;
}

function readRouter(
  module: string,
  mountPath: string,
  fn: ts.FunctionDeclaration,
  file: string,
  source: ts.SourceFile,
): RouteInfo[] {
  const imports = readImports(source, file);
  const roleVars = new Map<string, string[]>();
  // Helpers like sendJob that answer for several routes.
  const responders = new Map<string, ts.Expression>();
  const routes: RouteInfo[] = [];
  let routerAuth: RouteInfo['auth'] = 'none';
  let routerRoles: string[] = [];
  const routerDescription = commentAbove(fn, source);

  const rolesOf = (node: ts.Node): string[] | null => {
    if (ts.isSpreadElement(node)) return rolesOf(node.expression);
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) {
        const found = rolesOf(element);
        if (found) return found;
      }
      return null;
    }
    if (ts.isIdentifier(node) && roleVars.has(node.text)) return roleVars.get(node.text)!;
    // guards.requireProvider and a spread of PROVIDER_ROLES both mean the three provider roles.
    if (ts.isIdentifier(node) && node.text === 'PROVIDER_ROLES') return [...PROVIDER_ROLES];
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'requireProvider')
      return [...PROVIDER_ROLES];
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'requireRole'
    ) {
      return node.arguments.flatMap((arg) => {
        if (ts.isStringLiteral(arg)) return [arg.text];
        return ts.isSpreadElement(arg) ? (rolesOf(arg) ?? []) : [];
      });
    }
    return null;
  };

  const schemaOf = (node: ts.Expression): SchemaRef | null => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const target = imports.namespaces.get(node.expression.text);
      return target ? { file: target, name: node.name.text } : null;
    }
    if (ts.isIdentifier(node)) return imports.named.get(node.text) ?? null;
    return null;
  };

  const responseOf = (handler: ts.Node): ts.Expression | null => {
    const direct = jsonArgument(handler);
    if (direct) return direct;
    let viaHelper: ts.Expression | null = null;
    const visit = (node: ts.Node) => {
      if (viaHelper) return;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        viaHelper = responders.get(node.expression.text) ?? null;
      }
      node.forEachChild(visit);
    };
    visit(handler);
    return viaHelper;
  };

  for (const statement of fn.body?.statements ?? []) {
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const roles = rolesOf(decl.initializer);
        if (roles) roleVars.set(decl.name.text, roles);
        const answer = ts.isArrowFunction(decl.initializer) ? jsonArgument(decl.initializer) : null;
        if (answer) responders.set(decl.name.text, answer);
      }
      continue;
    }
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue;
    const call = statement.expression;
    if (!ts.isPropertyAccessExpression(call.expression)) continue;
    if (!ts.isIdentifier(call.expression.expression) || call.expression.expression.text !== 'router')
      continue;
    const verb = call.expression.name.text;

    if (verb === 'use') {
      for (const arg of call.arguments) {
        const text = arg.getText(source);
        if (/\bauthenticate\b/.test(text)) routerAuth = 'required';
        const roles = rolesOf(arg);
        if (roles) {
          routerRoles = roles;
          routerAuth = 'required';
        }
      }
      continue;
    }
    if (!METHODS.has(verb)) continue;
    const [pathArg, ...rest] = call.arguments;
    if (!pathArg || !ts.isStringLiteral(pathArg)) continue;
    const handler = rest.at(-1);
    let auth: RouteInfo['auth'] = routerAuth;
    let roles = routerRoles;
    let rateLimited = false;
    for (const middleware of rest.slice(0, -1)) {
      const text = middleware.getText(source);
      if (/\bauthenticate\b/.test(text)) auth = 'required';
      else if (/\boptionalAuth\b/.test(text) && auth === 'none') auth = 'optional';
      if (/limiter\.middleware/.test(text)) rateLimited = true;
      const found = rolesOf(middleware);
      if (found) {
        roles = found;
        auth = 'required';
      }
    }

    const body: SchemaRef[] = [];
    const query: SchemaRef[] = [];
    const params: SchemaRef[] = [];
    let successStatus = 200;
    const handlerText = handler?.getText(source) ?? '';
    const status = /\.status\((\d{3})\)/.exec(handlerText) ?? /sendJob\([^)]*,\s*(\d{3})\)/.exec(handlerText);
    if (status) successStatus = Number(status[1]);
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'parse' &&
        node.arguments[0] &&
        ts.isPropertyAccessExpression(node.arguments[0]) &&
        node.arguments[0].expression.getText(source) === 'req'
      ) {
        const where = node.arguments[0].name.text;
        const ref = schemaOf(node.expression.expression);
        if (ref) {
          const list =
            where === 'body' ? body : where === 'query' ? query : where === 'params' ? params : null;
          if (list && !list.some((item) => item.name === ref.name && item.file === ref.file)) list.push(ref);
        }
      }
      node.forEachChild(visit);
    };
    if (handler) visit(handler);

    routes.push({
      method: verb,
      path: `/api/v1${mountPath}${pathArg.text === '/' ? '' : pathArg.text}`,
      module,
      admin: mountPath.startsWith('/admin'),
      summary: commentAbove(statement, source),
      routerDescription,
      auth,
      roles,
      rateLimited,
      body,
      query,
      params,
      successStatus,
      response: successStatus === 204 || !handler ? null : responseOf(handler),
    });
  }
  return routes;
}
