/**
 * Check the browser/route wire without executing application code.
 *
 * Scope is filesystem TS/TSX under components, app TSX, and their local value
 * imports/re-exports and literal dynamic imports (server-only modules stop traversal). This deliberately
 * includes untracked work and conservatively checks all direct requests in
 * those modules. The large api-client is narrowed by actual bound value
 * references, following its local wrappers; prose and types do not add calls.
 *
 * TypeScript syntax supplies fetch/EventSource calls, finite non-null URL
 * alternatives, lexical constants, URL-returning helpers, literal union path
 * choices, and each request's own method. Opaque URL/method values are failures,
 * never dropped. @ means an unknown single path segment; a dynamic route must
 * answer it. External and non-API requests are inventoried separately. This is
 * route-shape validation, not proof of runtime input validation or successful
 * responses. Handler syntax is checked; route guards remain behavior-test work.
 *
 * BODIES TOO (security A2, 2026-11-23). Every write the UI sends (POST, PUT,
 * PATCH, DELETE) has its body classified from syntax: none, JSON
 * (`JSON.stringify(...)`), text (a string), multipart (`new FormData()`), raw
 * (a File or Blob parameter), or unresolved. The browser-origin rule
 * (lib/server/browser-origin.ts) refuses a browser body whose media type its
 * route does not accept, so a JSON or text body must declare
 * `application/json` (or a type its listed route accepts), and a FormData or
 * raw body may go only to a route in `UNPROXIED_BODY_ROUTES`, the upload routes
 * the root proxy leaves to their own in-route check, with a type that route
 * lists. A body the syntax cannot classify is a failure, never assumed JSON.
 */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const API_CLIENT = "lib/api-client.ts";
export const UI_SOURCE_PATTERNS = ["components/**/*.tsx", "components/**/*.ts", "app/**/*.tsx"];

function discoverFiles(patterns, root = ROOT) {
  const files = [];
  function walk(directory) {
    if (!existsSync(path.join(root, directory))) return;
    for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const file = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.tsx?$/.test(entry.name)) files.push(file);
    }
  }
  for (const directory of ["components", "app", "lib"]) walk(directory);
  return files.filter((file) => patterns.some((pattern) => path.matchesGlob(file, pattern))).sort();
}

function resolveLocalFile(file, specifier, root) {
  const stem = specifier.startsWith("@/") ? specifier.slice(2)
    : specifier.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) : null;
  return stem && [stem, `${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`, `${stem}/index.tsx`]
    .find((candidate) => /\.tsx?$/.test(candidate) && existsSync(path.join(root, candidate)));
}

function componentFiles(patterns, root = ROOT) {
  const seen = new Set();
  const pending = discoverFiles(patterns, root);
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file) || file === API_CLIENT) continue;
    const source = readFileSync(path.join(root, file), "utf8");
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    if (ast.statements.some((node) => ts.isImportDeclaration(node) && node.moduleSpecifier.text === "server-only")) continue;
    seen.add(file);
    for (const node of ast.statements) {
      if ((!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) || !node.moduleSpecifier || node.importClause?.isTypeOnly || node.isTypeOnly) continue;
      if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.every((entry) => entry.isTypeOnly)) continue;
      const bindings = node.importClause?.namedBindings;
      if (!node.importClause?.name && bindings && ts.isNamedImports(bindings) && bindings.elements.every((entry) => entry.isTypeOnly)) continue;
      const resolved = resolveLocalFile(file, node.moduleSpecifier.text, root);
      if (resolved) pending.push(resolved);
    }
    function dynamicImports(node) {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
        const resolved = resolveLocalFile(file, node.arguments[0].text, root);
        if (resolved) pending.push(resolved);
      }
      ts.forEachChild(node, dynamicImports);
    }
    dynamicImports(ast);
  }
  return [...seen].sort();
}

/** `${…}` interpolation becomes a wildcard segment; a route param matches it. */
function urlSegments(url) {
  const pathOnly = url.split("?")[0];
  if (pathOnly !== "/api" && !pathOnly.startsWith("/api/")) return null;
  return pathOnly
    .replace(/\$\{[^}]*\}/g, "@")
    .split("/")
    .filter(Boolean)
    .slice(1);
}

function routeSegments(routeFile) {
  return routeFile
    .slice("app/api/".length, -"/route.ts".length)
    .split("/")
    .filter(Boolean);
}

/** Function, variable and named re-export handlers, parsed without prose. */
function exportsVerb(body, verb) {
  const ast = ts.createSourceFile("route.ts", body, ts.ScriptTarget.Latest, true);
  return ast.statements.some((node) => {
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.exportClause && ts.isNamedExports(node.exportClause)) {
      return node.exportClause.elements.some((entry) => !entry.isTypeOnly && entry.name.text === verb);
    }
    if (!node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) return false;
    if (ts.isFunctionDeclaration(node)) return node.name?.text === verb;
    return ts.isVariableStatement(node) && node.declarationList.declarations.some((declaration) => declaration.name.getText(ast) === verb);
  });
}

/** Small syntax evaluator: finite literal alternatives, lexical bindings and URL
 * helpers. It never executes application code. An opaque value remains @ and is
 * reported unless it is a dynamic segment of an otherwise known API path. */
function analyzer(root) {
  const modules = new Map();
  const resolveFile = (file, specifier) => resolveLocalFile(file, specifier, root);
  function module(file) {
    if (modules.has(file)) return modules.get(file);
    const ast = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
    const scopes = new Map();
    const result = { ast, scopes };
    modules.set(file, result);
    function scope(node) { while (node && !ts.isSourceFile(node) && !ts.isBlock(node) && !ts.isFunctionLike(node)) node = node.parent; return node; }
    function add(node, name, value) {
      const owner = scope(node);
      if (!scopes.has(owner)) scopes.set(owner, new Map());
      scopes.get(owner).set(name, value);
    }
    function visit(node) {
      if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isTypeAliasDeclaration(node)) && node.name && ts.isIdentifier(node.name)) add(node.parent, node.name.text, node);
      if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name)) {
        for (const element of node.name.elements) if (ts.isIdentifier(element.name) && !element.dotDotDotToken) {
          add(node.parent, element.name.text, { member: element.propertyName?.getText().replace(/["']/g, "") ?? element.name.text, object: node.initializer });
        }
      }
      if (ts.isParameter(node) && ts.isIdentifier(node.name)) add(node.parent, node.name.text, node);
      if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
        const importedFile = resolveFile(file, node.moduleSpecifier.text);
        const clause = node.importClause;
        if (clause?.name) add(node.parent, clause.name.text, { importedFile, exported: "default" });
        const bindings = clause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) for (const entry of bindings.elements) {
          if (!entry.isTypeOnly) add(node.parent, entry.name.text, { importedFile, exported: entry.propertyName?.text ?? entry.name.text });
        }
        if (bindings && ts.isNamespaceImport(bindings)) add(node.parent, bindings.name.text, { importedFile, namespace: true });
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    return result;
  }
  function exported(file, name, seen = new Set()) {
    if (!file || seen.has(`${file}:${name}`)) return null;
    seen = new Set(seen).add(`${file}:${name}`);
    const { ast, scopes } = module(file);
    for (const node of ast.statements) {
      if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
        const other = node.moduleSpecifier && resolveFile(file, node.moduleSpecifier.text);
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          const entry = node.exportClause.elements.find((entry) => !entry.isTypeOnly && entry.name.text === name);
          if (entry) return other ? exported(other, entry.propertyName?.text ?? entry.name.text, seen)
            : dereference(scopes.get(ast)?.get(entry.propertyName?.text ?? entry.name.text), seen);
        } else if (other) { const found = exported(other, name, seen); if (found) return found; }
      }
      if (node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
        if (node.name?.text === name || (name === "default" && node.modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword))) return node;
        if (ts.isVariableStatement(node)) {
          const found = node.declarationList.declarations.find((declaration) => declaration.name.getText(ast) === name);
          if (found) return found;
        }
      }
    }
    return null;
  }
  function dereference(binding, seen) { return binding?.exported ? exported(binding.importedFile, binding.exported, seen) : binding; }
  function binding(node) {
    if (!node) return null;
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const base = binding(node.expression);
      return base?.namespace ? exported(base.importedFile, node.name.text) : null;
    }
    if (!ts.isIdentifier(node)) return null;
    const { scopes } = module(node.getSourceFile().fileName);
    let parent = node.parent;
    while (parent) {
      const found = scopes.get(parent)?.get(node.text);
      if (found) return dereference(found);
      parent = parent.parent;
    }
    return null;
  }
  function typeValues(node, seen = new Set()) {
    if (!node || seen.has(node)) return ["@"];
    seen = new Set(seen).add(node);
    if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) return [node.literal.text];
    if (ts.isUnionTypeNode(node)) return node.types.flatMap((type) => typeValues(type, seen));
    if (ts.isTypeReferenceNode(node)) {
      const target = binding(node.typeName);
      if (target && ts.isTypeAliasDeclaration(target)) return typeValues(target.type, seen);
    }
    return ["@"];
  }
  function values(node, env = new Map(), seen = new Set()) {
    if (!node || seen.has(node) || seen.size > 32) return ["@"];
    seen = new Set(seen).add(node);
    const evaluate = (child) => values(child, env, seen);
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return [node.text];
    if (node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.UndefinedKeyword) return [];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node)) return evaluate(node.expression);
    if (ts.isIdentifier(node)) {
      if (node.text === "undefined") return [];
      const declared = binding(node);
      if (env.has(declared)) return env.get(declared);
      if (declared && ts.isParameter(declared)) return typeValues(declared.type);
      return declared && ts.isVariableDeclaration(declared) ? evaluate(declared.initializer) : ["@"];
    }
    if (ts.isConditionalExpression(node)) return [...evaluate(node.whenTrue), ...evaluate(node.whenFalse)];
    const combine = (left, right) => left.length * right.length > 64 ? ["@"] : left.flatMap((a) => right.map((b) => a + b));
    if (ts.isTemplateExpression(node)) {
      let result = [node.head.text];
      for (const span of node.templateSpans) result = combine(result, evaluate(span.expression).map((value) => value + span.literal.text));
      return result;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return combine(evaluate(node.left), evaluate(node.right));
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && ["encodeURIComponent", "encodeURI", "String"].includes(node.expression.text)) {
        const result = evaluate(node.arguments[0]);
        return node.expression.text === "String" ? result : result.map((value) => value === "@" ? value : encodeURIComponent(value));
      }
      let target = binding(node.expression);
      if (target && ts.isVariableDeclaration(target)) target = target.initializer;
      if (target && ts.isFunctionLike(target) && target.body) {
        const nextEnv = new Map(env);
        target.parameters.forEach((parameter, index) => nextEnv.set(parameter, evaluate(node.arguments[index] ?? parameter.initializer)));
        if (!ts.isBlock(target.body)) return values(target.body, nextEnv, seen);
        const result = [];
        function returns(child) {
          if (ts.isFunctionLike(child)) return;
          if (ts.isReturnStatement(child)) result.push(...values(child.expression, nextEnv, seen));
          else ts.forEachChild(child, returns);
        }
        returns(target.body);
        return result.length ? result : ["@"];
      }
    }
    return ["@"];
  }
  function requestVerbs(options, seen = new Set()) {
    if (!options) return [undefined];
    if (seen.has(options)) return ["@"];
    seen = new Set(seen).add(options);
    if (ts.isIdentifier(options)) {
      const target = binding(options);
      return target && ts.isVariableDeclaration(target) ? requestVerbs(target.initializer, seen) : ["@"];
    }
    if (ts.isAsExpression(options) || ts.isParenthesizedExpression(options)) return requestVerbs(options.expression, seen);
    if (!ts.isObjectLiteralExpression(options)) return ["@"];
    let result = [undefined];
    for (const property of options.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = requestVerbs(property.expression, seen);
        result = spread.flatMap((value) => value === undefined ? result : [value]);
      }
      else if (property.name?.getText().replace(/["']/g, "") === "method") result = values(property.initializer ?? property.name);
      else if (property.name && ts.isComputedPropertyName(property.name)) result = ["@"];
    }
    return result;
  }
  function networkKind(node, seen = new Set()) {
    if (!node || seen.has(node)) return null;
    seen = new Set(seen).add(node);
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node)) return networkKind(node.expression, seen);
    if (ts.isIdentifier(node)) {
      const target = binding(node);
      if (target && ts.isVariableDeclaration(target)) return networkKind(target.initializer, seen);
      if (target?.member && target.object && ts.isIdentifier(target.object)
        && ["window", "globalThis", "self"].includes(target.object.text) && !binding(target.object)
        && ["fetch", "EventSource"].includes(target.member)) return target.member;
      if (!target && ["fetch", "EventSource"].includes(node.text)) return node.text;
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)
      && ["window", "globalThis", "self"].includes(node.expression.text) && !binding(node.expression)
      && ["fetch", "EventSource"].includes(node.name.text)) return node.name.text;
    return null;
  }
  function functionName(node) {
    return node?.name?.text ?? (node?.parent && ts.isVariableDeclaration(node.parent) ? node.parent.name.getText() : null);
  }
  const unwrap = (node) => {
    while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
      || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
    return node;
  };
  /** One options property (`body`, `headers`) through identifiers and spreads; "none" when absent, "@" when opaque. */
  function optionProperty(options, key, classify, seen = new Set()) {
    options = unwrap(options);
    if (!options || options.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(options) && options.text === "undefined")) return ["none"];
    if (seen.has(options)) return ["@"];
    seen = new Set(seen).add(options);
    if (ts.isIdentifier(options)) {
      const target = binding(options);
      return target && ts.isVariableDeclaration(target) ? optionProperty(target.initializer, key, classify, seen) : ["@"];
    }
    if (ts.isConditionalExpression(options)) {
      return [...optionProperty(options.whenTrue, key, classify, seen), ...optionProperty(options.whenFalse, key, classify, seen)];
    }
    if (!ts.isObjectLiteralExpression(options)) return ["@"];
    let result = ["none"];
    for (const property of options.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = optionProperty(property.expression, key, classify, seen);
        result = spread.flatMap((value) => value === "none" ? result : [value]);
      } else if (property.name && ts.isComputedPropertyName(property.name)) result = ["@"];
      else if (property.name?.getText().replace(/["']/g, "").toLowerCase() === key) {
        result = classify(ts.isShorthandPropertyAssignment(property) ? property.name : property.initializer, seen);
      }
    }
    return [...new Set(result)];
  }
  /** What a `body` value is: none, json, text, multipart, raw, or @. */
  function bodyKinds(node, seen = new Set()) {
    node = unwrap(node);
    if (!node || node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined")) return ["none"];
    if (seen.has(node)) return ["@"];
    seen = new Set(seen).add(node);
    if (ts.isCallExpression(node) && node.expression.getText() === "JSON.stringify") return ["json"];
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return ["text"];
    if (ts.isNewExpression(node) && node.expression.getText() === "FormData") return ["multipart"];
    if (ts.isConditionalExpression(node)) return [...new Set([...bodyKinds(node.whenTrue, seen), ...bodyKinds(node.whenFalse, seen)])];
    if (ts.isIdentifier(node)) {
      const target = binding(node);
      if (target && ts.isVariableDeclaration(target)) return target.initializer ? bodyKinds(target.initializer, seen) : ["@"];
      if (target && ts.isParameter(target)) {
        const type = target.type?.getText() ?? "";
        if (/^(File|Blob)$/.test(type)) return ["raw"];
        if (/^string$/.test(type)) return ["text"];
      }
    }
    return ["@"];
  }
  /** The Content-Type a `headers` value declares: a media type, "none", or "@". */
  function headerTypes(node, seen = new Set()) {
    node = unwrap(node);
    if (!node || node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined")) return ["none"];
    return optionProperty(node, "content-type", (value) => values(value).map((type) => type === "@" ? type
      : type.split(";", 1)[0].trim().toLowerCase()), seen);
  }
  function requestBody(options) {
    if (!options) return { bodies: ["none"], contentTypes: ["none"] };
    return {
      bodies: optionProperty(options, "body", bodyKinds),
      contentTypes: optionProperty(options, "headers", headerTypes),
    };
  }
  function fetches(file, apiClient = false) {
    const { ast } = module(file);
    const calls = [];
    function visit(node) {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const kind = networkKind(node.expression);
        if (kind) {
          let owner = node.parent;
          while (owner && (!ts.isFunctionLike(owner) || !functionName(owner))) owner = owner.parent;
          const fn = apiClient ? functionName(owner) ?? file : file;
          const args = node.arguments ?? [];
          const verbs = kind === "EventSource" ? ["GET"] : requestVerbs(args[1]).map((verb) => verb ?? "GET");
          const urls = values(args[0]);
          const { bodies, contentTypes } = kind === "EventSource" ? { bodies: ["none"], contentTypes: ["none"] } : requestBody(args[1]);
          for (const verb of new Set(verbs.length ? verbs : ["@"])) for (const url of new Set((urls.length ? urls : ["@"]).map((value) => value.split("?")[0]))) {
            calls.push({ fn, verb, url, file, line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1, expression: args[0]?.getText(ast) ?? "", transport: kind, bodies, contentTypes });
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    return calls;
  }
  function reachedClientFunctions(files) {
    const reached = new Set();
    const traversed = new Set();
    function visit(node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node)) return;
      if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
        let target = binding(node);
        if (target && ts.isVariableDeclaration(target) && target.initializer && ts.isFunctionLike(target.initializer)) target = target.initializer;
        if (target && ts.isFunctionLike(target) && target.getSourceFile().fileName === API_CLIENT && !traversed.has(target)) {
          traversed.add(target);
          reached.add(target.name?.text ?? target.parent?.name?.text);
          if (target.body) visit(target.body);
        }
      }
      ts.forEachChild(node, visit);
    }
    for (const file of files) visit(module(file).ast);
    return reached;
  }
  return { fetches, module, binding, reachedClientFunctions };
}

export function scanApiClientCalls(root = ROOT) {
  return analyzer(root).fetches(API_CLIENT, true);
}

export const BROWSER_ORIGIN_MODULE = "lib/server/browser-origin.ts";
const WRITE_VERBS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * `UNPROXIED_BODY_ROUTES` read from the source of lib/server/browser-origin.ts (string literals, arrays, objects,
 * `Object.freeze` and the module's own string constants), as Map<route file, {VERB: media types}>. A tree without
 * the module (a fixture) has no listed routes; a module whose list cannot be read throws rather than guessing.
 */
export function unproxiedBodyRoutes(root = ROOT) {
  const file = path.join(root, BROWSER_ORIGIN_MODULE);
  if (!existsSync(file)) return new Map();
  const ast = ts.createSourceFile(BROWSER_ORIGIN_MODULE, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const constants = new Map();
  let list = null;
  for (const statement of ast.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
      if (declaration.name.text === "UNPROXIED_BODY_ROUTES") list = declaration.initializer;
      else constants.set(declaration.name.text, declaration.initializer);
    }
  }
  function evaluate(node) {
    while (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node) && constants.has(node.text)) return evaluate(constants.get(node.text));
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(evaluate);
    if (ts.isCallExpression(node) && node.expression.getText(ast) === "Object.freeze") return evaluate(node.arguments[0]);
    if (ts.isObjectLiteralExpression(node)) {
      return Object.fromEntries(node.properties.map((property) => {
        if (!ts.isPropertyAssignment(property)) throw new Error(`${BROWSER_ORIGIN_MODULE}: UNPROXIED_BODY_ROUTES must be plain literals`);
        return [property.name.getText(ast).replace(/["']/g, ""), evaluate(property.initializer)];
      }));
    }
    throw new Error(`${BROWSER_ORIGIN_MODULE}: cannot read ${node.getText(ast)} in UNPROXIED_BODY_ROUTES`);
  }
  if (!list) throw new Error(`${BROWSER_ORIGIN_MODULE} declares no UNPROXIED_BODY_ROUTES`);
  return new Map(evaluate(list).map((entry) => [entry.file, entry.methods]));
}

const mediaTypeAccepted = (type, accepted) => accepted.some((entry) =>
  entry.endsWith("/*") ? type.startsWith(entry.slice(0, -1)) && type.length > entry.length - 1 : type === entry);

/** What is wrong with a write's body for its route, given the browser-origin rule; [] when nothing is. */
function bodyProblems(call, route, unproxied) {
  if (!WRITE_VERBS.has(call.verb)) return [];
  const listed = unproxied.get(route)?.[call.verb] ?? null;
  const accepted = listed ?? ["application/json"];
  const problems = [];
  for (const kind of call.bodies) {
    if (kind === "none") continue;
    if (kind === "@") { problems.push("request body could not be classified statically"); continue; }
    if (kind === "multipart" || kind === "raw") {
      if (!listed) { problems.push(`a ${kind === "multipart" ? "FormData" : "raw"} body goes only to a route in UNPROXIED_BODY_ROUTES (lib/server/browser-origin.ts); ${route} is behind the proxy, which refuses it (415) and cannot pass a large upload intact`); continue; }
      if (kind === "multipart" && !listed.includes("multipart/form-data")) problems.push(`${route} ${call.verb} does not accept multipart/form-data`);
      if (kind === "raw") {
        for (const type of call.contentTypes) {
          if (type !== "@" && type !== "none" && !mediaTypeAccepted(type, listed)) problems.push(`${route} ${call.verb} does not accept a raw ${type} body`);
        }
      }
      continue;
    }
    // JSON or text: a string body. Without a declared type the browser sends text/plain, which the rule refuses.
    for (const type of call.contentTypes) {
      if (type === "none") problems.push(`a ${kind === "json" ? "JSON" : "string"} body must declare its Content-Type; the browser sends text/plain otherwise and the route refuses it (415)`);
      else if (type === "@") problems.push("the request's Content-Type could not be resolved statically");
      else if (!mediaTypeAccepted(type, accepted)) problems.push(`${route} ${call.verb} accepts ${accepted.join(" or ")}, not ${type}`);
    }
  }
  return [...new Set(problems)];
}

export function scanComponentDirectFetches(componentPatterns, root = ROOT) {
  const analysis = analyzer(root);
  return componentFiles(componentPatterns, root).flatMap((file) => analysis.fetches(file));
}

/**
 * Resolve every api-client call reachable from the given components.
 *
 * @returns {{fn: string, verb: string, url: string, problem: string}[]}
 */
export function scanUiApiCalls(componentPatterns, root = ROOT) {
  const analysis = analyzer(root);
  const calls = existsSync(path.join(root, API_CLIENT)) ? analysis.fetches(API_CLIENT, true) : [];
  const byFn = new Map();
  for (const call of calls) {
    if (!byFn.has(call.fn)) byFn.set(call.fn, []);
    byFn.get(call.fn).push(call);
  }

  const components = componentFiles(componentPatterns, root);
  const reached = analysis.reachedClientFunctions(components);

  /*
   * BOTH SEAMS. The api-client calls a component names, PLUS every `/api/...`
   * fetch a component issues itself -- which this scanner never looked at, and
   * which is how a whole route stayed invisible to the closed set.
   */
  const direct = components.flatMap((file) => analysis.fetches(file));
  for (const call of direct) reached.add(call.fn);

  const resolvable = [
    ...[...reached].filter((fn) => byFn.has(fn)).sort().flatMap((fn) => byFn.get(fn)),
    ...direct,
  ];

  const routes = discoverFiles(["app/api/**/route.ts"], root);
  const unproxied = unproxiedBodyRoutes(root);
  const problems = [];
  const inspected = [];
  {
    for (const call of resolvable) {
      const segments = urlSegments(call.url);
      if (!segments) {
        const classification = /^(https?:|blob:|data:)/.test(call.url) ? "external"
          : call.url.startsWith("/") && !call.url.startsWith("/@") ? "same-origin-non-api" : "unresolved";
        inspected.push({ ...call, classification });
        if (classification === "unresolved") problems.push({ ...call, problem: "request URL could not be resolved statically" });
        continue;
      }
      inspected.push({ ...call, classification: "api" });
      if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(call.verb)) {
        problems.push({ ...call, problem: "request HTTP method could not be resolved statically" });
        continue;
      }
      // Next chooses static before dynamic at the FIRST differing segment.
      // Counting all static segments can incorrectly prefer a later branch.
      const route = routes
        .filter((candidate) => {
          const own = routeSegments(candidate);
          return own.length === segments.length
            && own.every((part, index) => part.startsWith("[") || part === segments[index]);
        })
        .sort((a, b) => {
          const left = routeSegments(a);
          const right = routeSegments(b);
          for (let index = 0; index < left.length; index++) {
            const difference = Number(left[index].startsWith("[")) - Number(right[index].startsWith("["));
            if (difference) return difference;
          }
          return a.localeCompare(b);
        })[0];
      if (!route) {
        problems.push({ ...call, problem: "no route answers this URL" });
        continue;
      }
      if (!exportsVerb(readFileSync(path.join(root, route), "utf8"), call.verb)) {
        problems.push({ ...call, problem: `route ${route} exports no ${call.verb}` });
      }
      for (const problem of bodyProblems(call, route, unproxied)) problems.push({ ...call, problem });
    }
  }
  return { reached: [...reached].sort(), files: components, calls: inspected, problems };
}

/*
 * A REAL ENTRYPOINT, because this file had none.
 *
 * AGENTS.md lists `node scripts/scan-ui-api-calls.mjs` among the five closed
 * sets you run before claiming a change works. It only DEFINED functions, so
 * running it did nothing and exited 0 unconditionally -- a green line in every
 * verification loop that checked nothing at all. The enforcement lived only in
 * tests/ui-api-wiring.test.mjs, which is real but is not what the handoff tells
 * you to run.
 *
 * A closed set you cannot run is worse than one you can, because the command
 * that reports OK is the one people trust.
 */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const surfaces = UI_SOURCE_PATTERNS;
  const { files, calls, problems } = scanUiApiCalls(surfaces);
  console.log(`${files.length} UI source/dependency files; ${calls.length} request alternatives inspected `
    + `(${calls.filter((call) => call.classification === "api").length} API, `
    + `${calls.filter((call) => call.classification !== "api").length} external/non-API/unresolved).`);
  const writes = calls.filter((call) => call.classification === "api" && WRITE_VERBS.has(call.verb));
  const count = (kind) => writes.filter((call) => call.bodies.includes(kind)).length;
  console.log(`${writes.length} API writes: ${count("json")} JSON, ${count("text")} string, ${count("multipart")} FormData, `
    + `${count("raw")} raw, ${count("none")} without a body; ${unproxiedBodyRoutes().size} upload routes outside the proxy.`);
  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(`  ${problem.file}:${problem.line} (${problem.fn})  ${problem.verb} ${problem.url}\n    ${problem.problem}`);
    }
    console.error(`\n${problems.length} UI request problem(s): unresolved, no answering route, or a body its route refuses.`);
    process.exit(1);
  }
  console.log("Every API request alternative resolves to a matching route verb; no unresolved request URLs or methods; "
    + "every write's body is one its route accepts from the Studio's pages.");
}
