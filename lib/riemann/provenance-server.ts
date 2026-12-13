import "server-only";

import { RiemannContractError } from "./contracts";
import { API_PAGE_DEFAULT, API_PAGE_MAX } from "./limits";
import { HYPOTHESES } from "./research/hypotheses";
import { PRIME_COUNTS, ZETA_ZERO_ORDINATES } from "./sources/reference-data";
import { LOCAL_REPLAY_BLOCKERS, SOURCE_RECORDS } from "./sources/registry";
import { THEOREMS } from "./sources/theorems";

/**
 * Read-only paging over the frozen provenance registries (lib/riemann/sources/**, lib/riemann/research/**). The
 * records are returned as recorded: external reports and local verification remain separate fields, and nothing here
 * computes, fetches or upgrades a verification state.
 */

const KINDS = {
  sources: () => SOURCE_RECORDS as readonly unknown[],
  theorems: () => THEOREMS as readonly unknown[],
  hypotheses: () => HYPOTHESES as readonly unknown[],
  reference: () => [ZETA_ZERO_ORDINATES, PRIME_COUNTS] as readonly unknown[],
} as const;
type Kind = keyof typeof KINDS;

function decodeCursor(cursor: string, kind: Kind): number {
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { parsed = null; }
  const c = parsed as { v?: unknown; kind?: unknown; offset?: unknown } | null;
  if (!c || c.v !== 1 || c.kind !== kind || !Number.isSafeInteger(c.offset) || (c.offset as number) < 0) {
    throw new RiemannContractError("SPEC_INVALID", "The cursor is malformed or belongs to a different kind.");
  }
  return c.offset as number;
}

export function riemannProvenancePage(kind: string, cursor: string | null, limit = API_PAGE_DEFAULT): Record<string, unknown> {
  if (!(kind in KINDS)) throw new RiemannContractError("SPEC_INVALID", `kind must be one of ${Object.keys(KINDS).join(", ")}.`);
  const k = kind as Kind;
  const bounded = Math.max(1, Math.min(API_PAGE_MAX, limit));
  const offset = cursor ? decodeCursor(cursor, k) : 0;
  const all = KINDS[k]();
  const items = all.slice(offset, offset + bounded);
  const next = offset + bounded < all.length ? Buffer.from(JSON.stringify({ v: 1, kind: k, offset: offset + bounded })).toString("base64url") : null;
  return {
    kind: k, kinds: Object.keys(KINDS), total: all.length, items, nextCursor: next,
    localReplay: { available: false, blockers: [...LOCAL_REPLAY_BLOCKERS] },
  };
}
