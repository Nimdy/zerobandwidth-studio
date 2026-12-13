/** Index-only identity encoding. See docs/FORENSICS_INDEX_CANONICAL.md. */
import { createHash } from "node:crypto";
import { types } from "node:util";

export const INDEX_CANONICAL_VERSION = "forensic-index-canonical/v1";

function scalarString(value: string): string {
  const parts = ['"'];
  for (const character of value) {
    const point = character.codePointAt(0)!;
    if (point >= 0xd800 && point <= 0xdfff) throw new Error("Index strings must contain Unicode scalar values.");
    if (character === '"') parts.push('\\"');
    else if (character === "\\") parts.push("\\\\");
    else if (point < 0x20) parts.push("\\u" + point.toString(16).padStart(4, "0"));
    else parts.push(character);
  }
  parts.push('"');
  return parts.join("");
}

function exactNumber(value: number): string {
  if (!Number.isFinite(value)) throw new Error("Index numbers must be finite binary64 values.");
  if (value === 0) return Object.is(value, -0) ? "-0" : "0";
  const data = new DataView(new ArrayBuffer(8));
  data.setFloat64(0, value, false);
  const bits = data.getBigUint64(0, false);
  const one = BigInt(1);
  const sign = (bits >> BigInt(63)) === one ? "-" : "";
  const exponent = Number((bits >> BigInt(52)) & BigInt(0x7ff));
  const fraction = bits & ((one << BigInt(52)) - one);
  const significand = exponent === 0 ? fraction : (one << BigInt(52)) + fraction;
  const power = exponent === 0 ? -1074 : exponent - 1023 - 52;
  if (power >= 0) return sign + (significand << BigInt(power)).toString(10);
  const scale = -power;
  const digits = (significand * BigInt(5) ** BigInt(scale)).toString(10).padStart(scale + 1, "0");
  const decimals = digits.slice(-scale).replace(/0+$/, "");
  return sign + digits.slice(0, -scale) + (decimals ? "." + decimals : "");
}

export function canonicalIndexBytes(value: unknown): Buffer {
  const ancestors = new Set<object>();
  function encode(item: unknown, depth: number): string {
    if (depth > 64) throw new Error("Index nesting exceeds 64.");
    if (item === null) return "null";
    if (typeof item === "boolean") return item ? "true" : "false";
    if (typeof item === "string") return scalarString(item);
    if (typeof item === "number") return exactNumber(item);
    if (typeof item !== "object" || ancestors.has(item) || types.isProxy(item)) throw new Error("Index requires acyclic JSON-domain values.");
    const array = Array.isArray(item);
    const prototype = Object.getPrototypeOf(item);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
      throw new Error("Index requires plain objects and arrays.");
    }
    ancestors.add(item);
    try {
      const ownKeys = Reflect.ownKeys(item);
      if (ownKeys.some((key) => typeof key !== "string")) throw new Error("Index keys cannot be symbols.");
      if (array) {
        if (ownKeys.length !== item.length + 1) throw new Error("Index arrays must be dense and have no extra properties.");
        const values: string[] = [];
        for (let index = 0; index < item.length; index++) {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(index));
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new Error("Index arrays require own enumerable data elements.");
          values.push(encode(descriptor.value, depth + 1));
        }
        return "[" + values.join(",") + "]";
      }
      const keys = (ownKeys as string[]).map((key) => {
        const quoted = scalarString(key);
        const descriptor = Object.getOwnPropertyDescriptor(item, key)!;
        if (!("value" in descriptor) || !descriptor.enumerable) throw new Error("Index objects require enumerable data properties.");
        return { keyBytes: Buffer.from(key, "utf8"), quoted, value: descriptor.value };
      });
      keys.sort((left, right) => Buffer.compare(left.keyBytes, right.keyBytes));
      return "{" + keys.map((key) => key.quoted + ":" + encode(key.value, depth + 1)).join(",") + "}";
    } finally {
      ancestors.delete(item);
    }
  }
  return Buffer.from(INDEX_CANONICAL_VERSION + "\n" + encode(value, 0), "utf8");
}

export function canonicalIndexSha256(value: unknown): string {
  return createHash("sha256").update(canonicalIndexBytes(value)).digest("hex");
}
