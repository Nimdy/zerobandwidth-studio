/** Forensic JSON is finite, plain, and deterministic. No application receipt dependency. */
import { createHash } from "node:crypto";

export type ForensicJson = null | boolean | number | string | ForensicJson[] | { [key: string]: ForensicJson };
export type ForensicJsonObject = { [key: string]: ForensicJson };

export function canonicalForensicJson(value: unknown): string {
  const ancestors = new Set<object>();
  function encode(v: unknown, depth: number): string {
    if (depth > 64) throw new Error("Forensic JSON exceeds its nesting limit.");
    if (v === null || typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "number") {
      if (!Number.isFinite(v) || Object.is(v, -0)) throw new Error("Forensic JSON requires finite numbers and excludes negative zero.");
      return JSON.stringify(v);
    }
    if (typeof v !== "object" || !v || ancestors.has(v)) throw new Error("Forensic JSON must be an acyclic JSON value.");
    if (!Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) {
      throw new Error("Forensic JSON requires plain objects.");
    }
    ancestors.add(v);
    const result = Array.isArray(v)
      ? `[${Array.from(v, (entry) => encode(entry, depth + 1)).join(",")}]`
      : `{${Object.keys(v).sort().map((key) => `${JSON.stringify(key)}:${encode((v as Record<string, unknown>)[key], depth + 1)}`).join(",")}}`;
    ancestors.delete(v);
    return result;
  }
  return encode(value, 0);
}

export function forensicHash(value: unknown): string {
  return createHash("sha256").update(canonicalForensicJson(value), "utf8").digest("hex");
}

export function forensicByteHash(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}
