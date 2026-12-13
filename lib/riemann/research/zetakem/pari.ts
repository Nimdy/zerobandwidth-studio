/**
 * The bridge from the H-ZK-1 engine to the pinned PARI/GP provider (../numberfield/pari-server.ts, never a gp on PATH).
 * The engine's GP code lives in ./gp/*.gp (hashed into every manifest); a call is the library text followed by
 * generated call lines, kept under the provider's script limit by batching. Every call line prints exactly one JSON
 * object; the reader parses them and removes PARI's " e" exponent spacing from real numbers carried as strings.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PARI_SCRIPT_MAX_BYTES, runPariScript, verifyPariProvider } from "../numberfield/pari-server.ts";

const GP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "gp");
export const GP_FILES = ["hzk-common.gp", "hzk-field.gp", "hzk-attacks.gp", "hzk-families.gp"] as const;

const cache = new Map<string, string>();
export function gpSource(name: (typeof GP_FILES)[number]): string {
  if (!cache.has(name)) cache.set(name, readFileSync(path.join(GP_DIR, name), "utf8"));
  return cache.get(name)!;
}

/** SHA-256 of every GP file (for the manifest). */
export function gpSourceHashes(): Record<string, string> {
  return Object.fromEntries(GP_FILES.map((f) => [`lib/riemann/research/zetakem/gp/${f}`, createHash("sha256").update(gpSource(f)).digest("hex")]));
}

export async function pariIdentity(): Promise<{ providerId: string; gpSha256: string; version: string }> {
  const v = await verifyPariProvider();
  return { providerId: v.providerId, gpSha256: v.gpSha256, version: v.version };
}

/** PARI writes "1.25 e-30"; JSON reals travel as strings. */
export function gpReal(s: unknown): number {
  if (typeof s === "number") return s;
  if (typeof s !== "string") throw new TypeError(`expected a GP real, got ${JSON.stringify(s)}`);
  const v = Number(s.replace(/\s+/g, ""));
  if (!Number.isFinite(v)) throw new RangeError(`GP real not finite: ${s}`);
  return v;
}
export function gpBig(s: unknown): bigint {
  if (typeof s === "number") return BigInt(s);
  if (typeof s !== "string" || !/^-?\d+$/.test(s)) throw new TypeError(`expected a GP integer, got ${JSON.stringify(s)}`);
  return BigInt(s);
}

export interface GpBatchOptions {
  timeoutMs?: number;
  stackMaxBytes?: number;
  outputMaxBytes?: number;
  /** Silent statements placed before the calls of EVERY chunk (e.g. a per-field preparation). */
  setup?: string;
}

/**
 * Run `calls` (one GP statement each, each printing one JSON line) after the given libraries, split into as few
 * scripts as the provider's size limit allows. Returns the parsed objects in call order.
 */
export async function gpBatch(libs: readonly (typeof GP_FILES)[number][], calls: readonly string[], opts: GpBatchOptions = {}): Promise<Record<string, unknown>[]> {
  const lib = libs.map((l) => gpSource(l)).join("\n") + (opts.setup ? `\n${opts.setup}` : "");
  const budget = PARI_SCRIPT_MAX_BYTES - Buffer.byteLength(lib) - 1024;
  if (budget < 1024) throw new Error("GP library too large for the provider's script limit");
  const out: Record<string, unknown>[] = [];
  let chunk: string[] = [];
  let size = 0;
  const flush = async () => {
    if (!chunk.length) return;
    const script = `${lib}\n${chunk.join("\n")}\n`;
    const res = await runPariScript(script, {
      timeoutMs: opts.timeoutMs ?? 600_000,
      stackMaxBytes: opts.stackMaxBytes ?? 4 * 1024 * 1024 * 1024,
      outputMaxBytes: opts.outputMaxBytes ?? 16 * 1024 * 1024,
    });
    const lines = res.stdout.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("{"));
    if (lines.length !== chunk.length) throw new Error(`GP returned ${lines.length} records for ${chunk.length} calls`);
    for (const l of lines) out.push(JSON.parse(l));
    chunk = [];
    size = 0;
  };
  for (const c of calls) {
    const b = Buffer.byteLength(c) + 1;
    if (b > budget) throw new Error(`one GP call exceeds the script budget (${b} bytes)`);
    if (size + b > budget) await flush();
    chunk.push(c.endsWith(";") ? c : `${c};`);
    size += b;
  }
  await flush();
  return out;
}
