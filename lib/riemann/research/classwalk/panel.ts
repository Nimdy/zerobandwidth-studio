/**
 * H-CRYPTO-2 / H-ZK-3′: the panels (preregistration §1; protocol choices PC-1…PC-4, PC-14).
 *
 *  - p0Slots(purpose) is the frozen P0 order: 20 bins × (worst case, seeded 1, seeded 2), each slot with its pick and
 *    frozen replacements. It REFUSES unless purpose === "panel" (the purpose guard): a development build never
 *    measures a P0 field.
 *  - developmentPanel() is D: |d| < 10⁶, disjoint from every P0 candidate of those bins (computed by selection only:
 *    integer arithmetic, no PARI, no measurement).
 */
import { binSlots, type SlotOrder } from "./disc.ts";
import { CW_PROTOCOL, CW_SEED, type Purpose } from "./protocol.ts";

function p0Order(): SlotOrder[] {
  const P = CW_PROTOCOL.panel;
  return P.bins.flatMap((j) => binSlots("P0", j, `${CW_SEED}/P0/bin${j}`, P.seededPerBin, P.candidateDepth));
}

/** The P0 slots in frozen order. Panel runs only. */
export function p0Slots(purpose: Purpose): SlotOrder[] {
  if (purpose !== "panel") throw new Error("P0 is read by a panel run only (purpose guard): a development build never touches P0 fields");
  return p0Order();
}

/** Every |d| that P0 could ever measure in the development bins (picks and all frozen replacements). */
function p0ExclusionForDevelopment(): Set<number> {
  const out = new Set<number>();
  const P = CW_PROTOCOL.panel;
  for (const j of CW_PROTOCOL.development.bins) {
    for (const s of binSlots("P0", j, `${CW_SEED}/P0/bin${j}`, P.seededPerBin, P.candidateDepth)) for (const c of s.candidates) out.add(c.D);
  }
  return out;
}

export interface DevField { slot: string; bin: number; D: number; inert: number }

/** The development panel D (PC-14). */
export function developmentPanel(): DevField[] {
  const exclude = p0ExclusionForDevelopment();
  const out: DevField[] = [];
  for (const j of CW_PROTOCOL.development.bins) {
    const slots = binSlots("D", j, `${CW_SEED}/D/bin${j}`, CW_PROTOCOL.development.perBin, 1, exclude, false);
    for (const s of slots) {
      const c = s.candidates[0];
      if (!c) continue;
      if (exclude.has(c.D)) throw new Error("development field collides with P0");
      out.push({ slot: s.slot, bin: j, D: c.D, inert: c.inert });
    }
  }
  return out;
}

/** Assert that none of `ds` is a P0 candidate (used by the development build before any GP call). */
export function assertDisjointFromP0(ds: readonly number[]): void {
  const ex = p0ExclusionForDevelopment();
  for (const D of ds) if (ex.has(D)) throw new Error(`|d| = ${D} is a P0 candidate; development refuses it`);
}
