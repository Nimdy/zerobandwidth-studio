/**
 * H-CRYPTO-2 / H-ZK-3′: the bridge to the pinned PARI/GP provider (../numberfield/pari-server.ts; never a gp on PATH),
 * following the H-ZK-1 convention (../zetakem/pari.ts): library text from ./gp/*.gp plus the shared JSON helpers
 * ../zetakem/gp/hzk-common.gp, then ONE call line that prints exactly one JSON object. Every GP source is hashed into the
 * manifest. The provider's timeout is the frozen budget of each call (protocol.ts).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runPariScript } from "../numberfield/pari-server.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCES = {
  "hzk-common.gp": path.join(HERE, "..", "zetakem", "gp", "hzk-common.gp"),
  "classwalk-field.gp": path.join(HERE, "gp", "classwalk-field.gp"),
  "classwalk-chars.gp": path.join(HERE, "gp", "classwalk-chars.gp"),
  "classwalk-zeros.gp": path.join(HERE, "gp", "classwalk-zeros.gp"),
} as const;
export type CwGpFile = keyof typeof SOURCES;

const cache = new Map<string, string>();
function src(name: CwGpFile): string {
  if (!cache.has(name)) cache.set(name, readFileSync(SOURCES[name], "utf8"));
  return cache.get(name)!;
}

export function cwGpSourceHashes(): Record<string, string> {
  return Object.fromEntries(Object.entries(SOURCES).map(([, p]) => [path.relative(path.join(HERE, "..", "..", "..", ".."), p), createHash("sha256").update(readFileSync(p)).digest("hex")]));
}

export interface CwGpOptions { timeoutMs: number; stackMaxBytes?: number; outputMaxBytes?: number }

/** Runs `call` after the named libraries; returns its one JSON object and the gp wall time. */
export async function cwGp(libs: readonly CwGpFile[], call: string, opts: CwGpOptions): Promise<{ value: Record<string, unknown>; elapsedMs: number }> {
  const script = `${["hzk-common.gp" as CwGpFile, ...libs].map(src).join("\n")}\n${call.endsWith(";") ? call : `${call};`}\n`;
  const res = await runPariScript(script, {
    timeoutMs: opts.timeoutMs,
    stackMaxBytes: opts.stackMaxBytes ?? 8 * 1024 * 1024 * 1024,
    outputMaxBytes: opts.outputMaxBytes ?? 16 * 1024 * 1024,
  });
  const lines = res.stdout.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("{"));
  if (lines.length !== 1) throw new Error(`GP returned ${lines.length} JSON records for one call`);
  return { value: JSON.parse(lines[0]), elapsedMs: res.elapsedMs };
}

/** GP integers travel as JSON strings; reals as strings in %.17g ("1.2 e-30" spacing removed). */
export const num = (s: unknown): number => {
  const v = typeof s === "number" ? s : Number(String(s).replace(/\s+/g, ""));
  if (!Number.isFinite(v)) throw new TypeError(`not a finite GP number: ${JSON.stringify(s)}`);
  return v;
};
