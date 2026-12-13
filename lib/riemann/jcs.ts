/**
 * Strict RFC 8785 JSON Canonicalization Scheme (JCS) — pure, browser-safe, no Node imports.
 *
 * Owners: docs/riemann/05-container-format-v1.md §4 (the ZRE manifest), 06-api-and-data-contracts.md §2
 * ("Reject duplicate JSON keys, ... nonfinite numbers"). P01-T07 canonicalization fixtures live in
 * tests/fixtures/riemann/jcs/ and are checked by both this module and scripts/riemann/reference/zre_reference.py.
 *
 * Parsing is strict UTF-8 RFC 8259 JSON with extra refusals:
 *  - a leading byte-order mark, invalid UTF-8 (including encoded surrogates and overlongs) and lone surrogates
 *    produced by `\u` escapes are refused, never replaced;
 *  - duplicate object member names (compared after unescaping) are refused;
 *  - a number that does not fit a finite binary64 (e.g. `1e400`) is refused;
 *  - nesting deeper than `maxDepth` is refused before recursing further.
 * Nothing is normalised: Unicode is compared code unit for code unit.
 *
 * Serialization follows RFC 8785: members sorted by UTF-16 code units, ECMAScript number formatting (so -0 is "0"),
 * the minimal string escapes, no whitespace. `isCanonical` parses and then compares the exact bytes with the
 * re-serialization; that is the validation 05 §4 requires.
 */

export type JcsValue = null | boolean | number | string | JcsValue[] | JcsObject;
export interface JcsObject {
  [key: string]: JcsValue;
}

export type JcsFailure =
  | "bom"
  | "utf8"
  | "syntax"
  | "duplicate_key"
  | "lone_surrogate"
  | "nonfinite"
  | "depth"
  | "unsupported_value"
  | "noncanonical";

export class JcsError extends Error {
  readonly reason: JcsFailure;
  readonly offset: number | null;
  constructor(reason: JcsFailure, message: string, offset: number | null = null) {
    super(message);
    this.name = "JcsError";
    this.reason = reason;
    this.offset = offset;
  }
}

export interface JcsParseOptions {
  /** Maximum container nesting; the root container counts as depth 1. Default 64. */
  maxDepth?: number;
}

const DEFAULT_MAX_DEPTH = 64;
/** Not JSON, but named precisely: a nonfinite literal is the refusal 06 §2 calls out. */
const NONFINITE_TOKENS = ["NaN", "Infinity", "-Infinity"];

/** Strict UTF-8 decode. Refuses a BOM and any invalid sequence (fatal decoder; no U+FFFD substitution). */
export function decodeStrictUtf8(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    throw new JcsError("bom", "JSON text must not begin with a byte-order mark.", 0);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new JcsError("utf8", "JSON text is not valid UTF-8.");
  }
}

/** Parses strict JSON bytes (UTF-8). */
export function parseJcs(bytes: Uint8Array, options: JcsParseOptions = {}): JcsValue {
  return parseJcsText(decodeStrictUtf8(bytes), options);
}

/** Parses strict JSON text (already decoded). Lone surrogates in the text itself are refused too. */
export function parseJcsText(text: string, options: JcsParseOptions = {}): JcsValue {
  const parser = new Parser(text, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  parser.skipWhitespace();
  const value = parser.parseValue(0);
  parser.skipWhitespace();
  if (parser.pos !== text.length) throw new JcsError("syntax", "Unexpected data after the JSON value.", parser.pos);
  return value;
}

class Parser {
  readonly text: string;
  readonly maxDepth: number;
  pos = 0;
  constructor(text: string, maxDepth: number) {
    this.text = text;
    this.maxDepth = maxDepth;
  }

  fail(message: string): never {
    throw new JcsError("syntax", message, this.pos);
  }

  skipWhitespace(): void {
    const t = this.text;
    while (this.pos < t.length) {
      const c = t.charCodeAt(this.pos);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) this.pos++;
      else break;
    }
  }

  parseValue(depth: number): JcsValue {
    const t = this.text;
    if (this.pos >= t.length) this.fail("Unexpected end of JSON text.");
    const c = t.charCodeAt(this.pos);
    if (c === 0x7b /* { */) return this.parseObject(depth + 1);
    if (c === 0x5b /* [ */) return this.parseArray(depth + 1);
    if (c === 0x22 /* " */) return this.parseString();
    for (const token of NONFINITE_TOKENS) {
      if (t.startsWith(token, this.pos)) throw new JcsError("nonfinite", "JSON has no nonfinite numbers.", this.pos);
    }
    if (c === 0x2d /* - */ || (c >= 0x30 && c <= 0x39)) return this.parseNumber();
    if (t.startsWith("true", this.pos)) { this.pos += 4; return true; }
    if (t.startsWith("false", this.pos)) { this.pos += 5; return false; }
    if (t.startsWith("null", this.pos)) { this.pos += 4; return null; }
    return this.fail("Unexpected token in JSON text.");
  }

  checkDepth(depth: number): void {
    if (depth > this.maxDepth) throw new JcsError("depth", `JSON nesting exceeds ${this.maxDepth}.`, this.pos);
  }

  parseObject(depth: number): JcsObject {
    this.checkDepth(depth);
    this.pos++; // {
    // A null-prototype object: "__proto__" is an ordinary member name, never a prototype assignment.
    const result = Object.create(null) as JcsObject;
    this.skipWhitespace();
    if (this.text.charCodeAt(this.pos) === 0x7d) { this.pos++; return result; }
    for (;;) {
      this.skipWhitespace();
      if (this.text.charCodeAt(this.pos) !== 0x22) this.fail("Expected a member name.");
      const keyOffset = this.pos;
      const key = this.parseString();
      if (Object.prototype.hasOwnProperty.call(result, key)) {
        throw new JcsError("duplicate_key", "Duplicate object member name.", keyOffset);
      }
      this.skipWhitespace();
      if (this.text.charCodeAt(this.pos) !== 0x3a) this.fail("Expected ':' after a member name.");
      this.pos++;
      this.skipWhitespace();
      result[key] = this.parseValue(depth);
      this.skipWhitespace();
      const c = this.text.charCodeAt(this.pos);
      if (c === 0x2c) { this.pos++; continue; }
      if (c === 0x7d) { this.pos++; return result; }
      this.fail("Expected ',' or '}' in an object.");
    }
  }

  parseArray(depth: number): JcsValue[] {
    this.checkDepth(depth);
    this.pos++; // [
    const result: JcsValue[] = [];
    this.skipWhitespace();
    if (this.text.charCodeAt(this.pos) === 0x5d) { this.pos++; return result; }
    for (;;) {
      this.skipWhitespace();
      result.push(this.parseValue(depth));
      this.skipWhitespace();
      const c = this.text.charCodeAt(this.pos);
      if (c === 0x2c) { this.pos++; continue; }
      if (c === 0x5d) { this.pos++; return result; }
      this.fail("Expected ',' or ']' in an array.");
    }
  }

  parseString(): string {
    const t = this.text;
    this.pos++; // opening quote
    let out = "";
    let runStart = this.pos;
    for (;;) {
      if (this.pos >= t.length) this.fail("Unterminated string.");
      const c = t.charCodeAt(this.pos);
      if (c === 0x22) {
        out += t.slice(runStart, this.pos);
        this.pos++;
        break;
      }
      if (c < 0x20) this.fail("Unescaped control character in a string.");
      if (c === 0x5c) {
        out += t.slice(runStart, this.pos);
        this.pos++;
        const e = t.charCodeAt(this.pos);
        switch (e) {
          case 0x22: out += '"'; break;
          case 0x5c: out += "\\"; break;
          case 0x2f: out += "/"; break;
          case 0x62: out += "\b"; break;
          case 0x66: out += "\f"; break;
          case 0x6e: out += "\n"; break;
          case 0x72: out += "\r"; break;
          case 0x74: out += "\t"; break;
          case 0x75: {
            const hex = t.slice(this.pos + 1, this.pos + 5);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail("Invalid \\u escape.");
            out += String.fromCharCode(parseInt(hex, 16));
            this.pos += 4;
            break;
          }
          default:
            this.fail("Invalid escape sequence.");
        }
        this.pos++;
        runStart = this.pos;
        continue;
      }
      this.pos++;
    }
    assertNoLoneSurrogate(out, this.pos);
    return out;
  }

  parseNumber(): number {
    const t = this.text;
    const start = this.pos;
    const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(t.slice(start, start + 4096));
    if (!m || m[0].length === 0) this.fail("Invalid number.");
    this.pos += m[0].length;
    const value = Number(m[0]);
    if (!Number.isFinite(value)) throw new JcsError("nonfinite", "Number is outside the finite binary64 range.", start);
    return value;
  }
}

function assertNoLoneSurrogate(s: string, offset: number | null): void {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (d >= 0xdc00 && d <= 0xdfff) { i++; continue; }
      throw new JcsError("lone_surrogate", "String contains a lone surrogate.", offset);
    }
    if (c >= 0xdc00 && c <= 0xdfff) throw new JcsError("lone_surrogate", "String contains a lone surrogate.", offset);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Serialization

/** ECMAScript Number::toString, as RFC 8785 §3.2.2.3 requires. -0 serializes as "0". */
export function serializeJcsNumber(value: number): string {
  if (!Number.isFinite(value)) throw new JcsError("nonfinite", "JCS cannot serialize a nonfinite number.");
  if (Object.is(value, -0)) return "0";
  return String(value);
}

export function serializeJcsString(s: string): string {
  assertNoLoneSurrogate(s, null);
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    switch (c) {
      case 0x22: out += '\\"'; break;
      case 0x5c: out += "\\\\"; break;
      case 0x08: out += "\\b"; break;
      case 0x09: out += "\\t"; break;
      case 0x0a: out += "\\n"; break;
      case 0x0c: out += "\\f"; break;
      case 0x0d: out += "\\r"; break;
      default:
        if (c < 0x20) out += "\\u" + c.toString(16).padStart(4, "0");
        else out += s[i];
    }
  }
  return out + '"';
}

function compareUtf16(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a.charCodeAt(i) - b.charCodeAt(i);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

/** Canonical JCS text for a JSON value. Refuses undefined, functions, nonfinite numbers and lone surrogates. */
export function serializeJcs(value: JcsValue): string {
  return serialize(value, 0);
}

function serialize(value: unknown, depth: number): string {
  if (depth > 1000) throw new JcsError("depth", "Value nesting is too deep to serialize.");
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") return serializeJcsNumber(value);
  if (typeof value === "string") return serializeJcsString(value);
  if (Array.isArray(value)) return "[" + value.map((v) => serialize(v, depth + 1)).join(",") + "]";
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort(compareUtf16);
    const parts: string[] = [];
    for (const key of keys) {
      if (record[key] === undefined) throw new JcsError("unsupported_value", "JCS cannot serialize undefined.");
      parts.push(serializeJcsString(key) + ":" + serialize(record[key], depth + 1));
    }
    return "{" + parts.join(",") + "}";
  }
  throw new JcsError("unsupported_value", `JCS cannot serialize a ${typeof value}.`);
}

/** Canonical JCS UTF-8 bytes for a JSON value. */
export function canonicalizeJcs(value: JcsValue): Uint8Array {
  return new TextEncoder().encode(serializeJcs(value));
}

/** True only when `bytes` parse strictly and are byte-identical to their own canonical serialization. */
export function isCanonical(bytes: Uint8Array, options: JcsParseOptions = {}): boolean {
  try {
    assertCanonical(bytes, options);
    return true;
  } catch (error) {
    if (error instanceof JcsError) return false;
    throw error;
  }
}

/** Parses strictly and refuses noncanonical bytes; returns the parsed value. Throws JcsError. */
export function assertCanonical(bytes: Uint8Array, options: JcsParseOptions = {}): JcsValue {
  const value = parseJcs(bytes, options);
  const canonical = canonicalizeJcs(value);
  if (canonical.length !== bytes.length) throw new JcsError("noncanonical", "JSON bytes are not in canonical JCS form.");
  for (let i = 0; i < canonical.length; i++) {
    if (canonical[i] !== bytes[i]) throw new JcsError("noncanonical", "JSON bytes are not in canonical JCS form.", i);
  }
  return value;
}
