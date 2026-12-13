/**
 * The published CSIDH-family parameter sets of H-ZK-4, decoded from the committed compact registry
 * (key-space-sets.ts, generated from the frozen parameter file) and certified here by the closed forms of
 * key-space.ts. Server and provider only (the registry carries every p and prime list; the browser reads
 * lib/riemann/research/key-space-recorded.ts instead). Pure, no I/O.
 */

import { createHash } from "node:crypto";
import { KEY_SPACE_RECORDED_RUN, KEY_SPACE_SCHEMES, KEY_SPACE_SETS, type EncodedKeyBlock, type KeySpaceSetEntry } from "./key-space-sets.ts";
import { B8, certificate, certifiedMargin, keyCount, levelValues, log2Big, round4, type KeyBlock, type LevelValue } from "./key-space.ts";

export function keySpaceSetIds(): readonly string[] {
  return KEY_SPACE_SETS.map((s) => s.id);
}

export function keySpaceSet(setId: unknown): KeySpaceSetEntry | null {
  return typeof setId === "string" ? KEY_SPACE_SETS.find((s) => s.id === setId) ?? null : null;
}

/** Why a governed certificate request is refused (null: admissible): the set must be in the committed registry. */
export function keySpaceCertificateRequestProblem(setId: unknown): "set_id" | null {
  return keySpaceSet(setId) ? null : "set_id";
}

function expand(runs: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < runs.length; i += 2) for (let x = runs[i]; x <= runs[i + 1]; x += 1) out.push(x);
  return out;
}

/** The set's blocks with prime values (perprime groups expanded to one block per prime, ascending). */
export function decodeBlocks(entry: KeySpaceSetEntry): KeyBlock[] {
  const ells = KEY_SPACE_SCHEMES[entry.scheme].ells;
  const out: KeyBlock[] = [];
  for (const b of entry.blocks as readonly EncodedKeyBlock[]) {
    if (b[0] === "pp") for (const i of expand(b[2])) out.push({ type: "perprime", q: ells[i], S: [...b[1]] });
    else if (b[0] === "ball") out.push({ type: "ball", primes: expand(b[2]).map((i) => ells[i]), r: b[1] });
    else out.push({ type: "wombat", primes: expand(b[3]).map((i) => ells[i]), M: b[1], exact: b[2] === 1 });
  }
  return out;
}

export interface PublishedCertificate {
  readonly setId: string;
  readonly scheme: string;
  readonly family: string;
  readonly variant: string;
  readonly p: string;
  readonly pBits: number;
  readonly pMod8: number;
  readonly nKeyed: number;
  readonly keyCount: string;
  readonly log2Keys: number;
  readonly W: string;
  readonly log2W: number;
  readonly log2Bound: number;
  readonly marginBits: number;
  readonly certified: boolean;
  readonly level: number | null;
  readonly block: number | null;
  readonly levels: readonly LevelValue[];
  /** The recorded offline qualification run's value for the same set: W by SHA-256, its level and status. */
  readonly recorded: { readonly run: string; readonly wSha256: string; readonly level: number; readonly certified: boolean };
  /** W, level and status all equal the recorded run's. */
  readonly agreesWithRecord: boolean;
}

export const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

/** The certificate of one registered published set, exactly; null for an unknown id. */
export function publishedCertificate(setId: string): PublishedCertificate | null {
  const entry = keySpaceSet(setId);
  if (!entry) return null;
  const scheme = KEY_SPACE_SCHEMES[entry.scheme];
  const blocks = decodeBlocks(entry);
  const p = BigInt(scheme.p);
  const cert = certificate(blocks);
  const margin = certifiedMargin(p, cert.W);
  const W = cert.W.toString();
  const keys = keyCount(blocks);
  const agrees = sha256Hex(W) === entry.recordedWSha256 && cert.level === entry.recordedLevel && margin.certified === entry.recordedCertified;
  return {
    setId: entry.id, scheme: scheme.name, family: scheme.family, variant: entry.variant, p: scheme.p, pBits: p.toString(2).length, pMod8: Number(p % B8),
    nKeyed: blocks.reduce((n, b) => n + (b.type === "perprime" ? 1 : b.primes.length), 0), keyCount: keys.toString(), log2Keys: round4(log2Big(keys)),
    W, log2W: margin.log2W, log2Bound: margin.log2Bound, marginBits: margin.marginBits, certified: margin.certified, level: cert.level, block: cert.block,
    levels: levelValues(blocks),
    recorded: { run: KEY_SPACE_RECORDED_RUN, wSha256: entry.recordedWSha256, level: entry.recordedLevel, certified: entry.recordedCertified },
    agreesWithRecord: agrees,
  };
}
