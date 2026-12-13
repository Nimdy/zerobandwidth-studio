import { createHash } from "node:crypto";

export type TemplatePathSegment = string | number;

export interface TemplateSlot {
  /** Human-readable provenance label; it does not affect path matching. */
  name: string;
  /** Exact JSON path in the canonical API-format workflow. */
  path: readonly TemplatePathSegment[];
  /** Exact raw value the submitted workflow must contain at `path`. */
  expected: unknown;
}

export interface TemplateParityReceipt {
  /** SHA-256 of the exact template file bytes supplied by the loader. */
  sourceSha256: string;
  /** Stable structural SHA-256 of the parsed, unmodified source graph. */
  sourceGraphSha256: string;
  /** Stable structural SHA-256 of the graph approved for submission. */
  submittedGraphSha256: string;
  /** Exact slot paths and raw values approved for this compilation. */
  slots: TemplateSlot[];
}

export interface GuardedTemplateCompilation<T = unknown> {
  workflow: T;
  receipt: TemplateParityReceipt;
}

export interface GuardedTemplateOptions {
  rawSourceSha256: string;
  expectedRawSourceSha256?: string;
  slots: readonly TemplateSlot[];
}

export class TemplateParityError extends Error {
  readonly path: readonly TemplatePathSegment[];

  constructor(message: string, path: readonly TemplatePathSegment[] = []) {
    const location = path.length > 0 ? ` at ${formatPath(path)}` : "";
    super(`${message}${location}`);
    this.name = "TemplateParityError";
    this.path = [...path];
  }
}

/** SHA-256 for exact source bytes (or any other exact UTF-8 receipt string). */
export function sha256Hex(source: string | Uint8Array): string {
  return createHash("sha256").update(source).digest("hex");
}

/**
 * Stable structural SHA-256 for JSON data. Object key order is deliberately
 * ignored; array order and every literal value remain significant.
 */
export function stableJsonSha256(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

/**
 * Assert that `submitted` is the canonical source graph with exactly the
 * declared slot substitutions and no other structural or literal changes.
 */
export function assertTemplateParity(
  source: unknown,
  submitted: unknown,
  slots: readonly TemplateSlot[],
): void {
  assertJsonValue(source, []);
  assertJsonValue(submitted, []);
  validateSlots(source, slots);

  const expected = cloneJson(source);
  for (const slot of slots) setAtExactPath(expected, slot.path, cloneJson(slot.expected));
  assertExactJson(expected, submitted, []);
}

/**
 * Clone a canonical workflow, substitute only declared slots, verify the full
 * graph, and return both the queueable clone and its provenance receipt.
 */
export function compileGuardedTemplate<T>(
  source: T,
  options: GuardedTemplateOptions,
): GuardedTemplateCompilation<T> {
  validateSha(options.rawSourceSha256, "raw source SHA-256");
  if (options.expectedRawSourceSha256 != null) {
    validateSha(options.expectedRawSourceSha256, "expected raw source SHA-256");
    if (options.rawSourceSha256 !== options.expectedRawSourceSha256) {
      throw new TemplateParityError(
        `Template source SHA-256 mismatch: expected ${options.expectedRawSourceSha256}, received ${options.rawSourceSha256}`,
      );
    }
  }

  assertJsonValue(source, []);
  validateSlots(source, options.slots);

  const workflow = cloneJson(source) as T;
  for (const slot of options.slots) {
    setAtExactPath(workflow, slot.path, cloneJson(slot.expected));
  }
  assertTemplateParity(source, workflow, options.slots);

  return {
    workflow,
    receipt: {
      sourceSha256: options.rawSourceSha256,
      sourceGraphSha256: stableJsonSha256(source),
      submittedGraphSha256: stableJsonSha256(workflow),
      slots: options.slots.map((slot) => ({
        name: slot.name,
        path: [...slot.path],
        expected: cloneJson(slot.expected),
      })),
    },
  };
}

function validateSha(value: string, label: string): void {
  if (!/^[a-f0-9]{64}$/.test(value)) {
    throw new TemplateParityError(`${label} must be 64 lowercase hexadecimal characters`);
  }
}

function validateSlots(source: unknown, slots: readonly TemplateSlot[]): void {
  const seenNames = new Set<string>();
  const paths: TemplatePathSegment[][] = [];

  for (const slot of slots) {
    if (!slot || typeof slot !== "object") {
      throw new TemplateParityError("Every declared slot must be an object");
    }
    if (typeof slot.name !== "string" || slot.name.length === 0) {
      throw new TemplateParityError("Every declared slot must have a non-empty name");
    }
    if (seenNames.has(slot.name)) {
      throw new TemplateParityError(`Duplicate declared slot name ${JSON.stringify(slot.name)}`);
    }
    seenNames.add(slot.name);
    if (!Array.isArray(slot.path) || slot.path.length === 0) {
      throw new TemplateParityError("A declared slot path must be a non-empty array");
    }

    assertJsonValue(slot.expected, slot.path);
    resolveExactPath(source, slot.path);

    const path = [...slot.path];
    for (const previous of paths) {
      if (isPrefix(previous, path) || isPrefix(path, previous)) {
        throw new TemplateParityError("Declared slot paths must not duplicate or overlap", path);
      }
    }
    paths.push(path);
  }
}

function isPrefix(
  prefix: readonly TemplatePathSegment[],
  value: readonly TemplatePathSegment[],
): boolean {
  return prefix.length <= value.length && prefix.every((part, index) => part === value[index]);
}

function resolveExactPath(root: unknown, path: readonly TemplatePathSegment[]): unknown {
  let current = root;
  for (let index = 0; index < path.length; index += 1) {
    const segment = path[index];
    const traversed = path.slice(0, index + 1);

    if (Array.isArray(current)) {
      if (!Number.isInteger(segment) || typeof segment !== "number" || segment < 0) {
        throw new TemplateParityError("Array path segments must be non-negative integers", traversed);
      }
      if (segment >= current.length || !Object.hasOwn(current, segment)) {
        throw new TemplateParityError("Declared slot path does not exist", traversed);
      }
      current = current[segment];
      continue;
    }

    if (isJsonObject(current)) {
      if (typeof segment !== "string") {
        throw new TemplateParityError("Object path segments must be strings", traversed);
      }
      if (!Object.hasOwn(current, segment)) {
        throw new TemplateParityError("Declared slot path does not exist", traversed);
      }
      current = current[segment];
      continue;
    }

    throw new TemplateParityError("Declared slot path traverses a literal", traversed);
  }
  return current;
}

export function setAtExactPath(
  root: unknown,
  path: readonly TemplatePathSegment[],
  value: unknown,
): void {
  resolveExactPath(root, path);
  const parentPath = path.slice(0, -1);
  const parent = parentPath.length === 0 ? root : resolveExactPath(root, parentPath);
  const key = path[path.length - 1];

  if (Array.isArray(parent) && typeof key === "number") {
    parent[key] = value;
    return;
  }
  if (isJsonObject(parent) && typeof key === "string") {
    parent[key] = value;
    return;
  }
  throw new TemplateParityError("Malformed declared slot path", path);
}

function assertExactJson(expected: unknown, actual: unknown, path: TemplatePathSegment[]): void {
  if (Object.is(expected, actual)) return;

  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) mismatch(expected, actual, path);
    if (expected.length !== actual.length) {
      throw new TemplateParityError(
        `Array length differs: expected ${expected.length}, received ${actual.length}`,
        path,
      );
    }
    for (let index = 0; index < expected.length; index += 1) {
      assertExactJson(expected[index], actual[index], [...path, index]);
    }
    return;
  }

  if (isJsonObject(expected)) {
    if (!isJsonObject(actual) || Array.isArray(actual)) mismatch(expected, actual, path);
    const expectedKeys = Object.keys(expected).sort();
    const actualKeys = Object.keys(actual).sort();
    if (expectedKeys.length !== actualKeys.length) {
      throw new TemplateParityError(
        `Object keys differ: expected ${JSON.stringify(expectedKeys)}, received ${JSON.stringify(actualKeys)}`,
        path,
      );
    }
    for (let index = 0; index < expectedKeys.length; index += 1) {
      if (expectedKeys[index] !== actualKeys[index]) {
        throw new TemplateParityError(
          `Object keys differ: expected ${JSON.stringify(expectedKeys)}, received ${JSON.stringify(actualKeys)}`,
          path,
        );
      }
      const key = expectedKeys[index];
      assertExactJson(expected[key], actual[key], [...path, key]);
    }
    return;
  }

  mismatch(expected, actual, path);
}

function mismatch(expected: unknown, actual: unknown, path: TemplatePathSegment[]): never {
  throw new TemplateParityError(
    `Value differs: expected ${canonicalJson(expected)}, received ${canonicalJson(actual)}`,
    path,
  );
}

function cloneJson(value: unknown, path: TemplatePathSegment[] = []): unknown {
  assertJsonValue(value, path);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item, index) => cloneJson(item, [...path, index]));

  const object = value as Record<string, unknown>;
  const clone: Record<string, unknown> = {};
  for (const key of Object.keys(object).sort()) {
    Object.defineProperty(clone, key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: cloneJson(object[key], [...path, key]),
    });
  }
  return clone;
}

function assertJsonValue(
  value: unknown,
  path: TemplatePathSegment[],
  ancestors: Set<object> = new Set(),
): void {
  if (
    value === null
    || typeof value === "string"
    || typeof value === "boolean"
  ) return;
  if (typeof value === "number") {
    if (Number.isFinite(value)) return;
    throw new TemplateParityError("Non-finite numbers are not valid JSON", path);
  }
  if (typeof value !== "object") {
    throw new TemplateParityError(`Unsupported non-JSON value of type ${typeof value}`, path);
  }
  if (ancestors.has(value)) throw new TemplateParityError("Cyclic values are not valid JSON", path);
  if (!Array.isArray(value) && !isJsonObject(value)) {
    throw new TemplateParityError("Only plain objects and arrays are valid workflow JSON", path);
  }

  const nextAncestors = new Set(ancestors).add(value);
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) {
      throw new TemplateParityError("Arrays may contain only contiguous indexed JSON values", path);
    }
    for (let index = 0; index < value.length; index += 1) {
      assertJsonValue(value[index], [...path, index], nextAncestors);
    }
    return;
  }
  const object = value as Record<string, unknown>;
  if (Object.getOwnPropertySymbols(object).length > 0) {
    throw new TemplateParityError("Symbol properties are not valid workflow JSON", path);
  }
  for (const key of Object.keys(object)) {
    assertJsonValue(object[key], [...path, key], nextAncestors);
  }
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonicalJson(value: unknown): string {
  assertJsonValue(value, []);
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;

  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => (
    `${JSON.stringify(key)}:${canonicalJson(object[key])}`
  )).join(",")}}`;
}

function formatPath(path: readonly TemplatePathSegment[]): string {
  return `$${path.map((part) => (
    typeof part === "number" ? `[${part}]` : `[${JSON.stringify(part)}]`
  )).join("")}`;
}
