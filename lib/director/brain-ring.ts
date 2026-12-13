/**
 * THE DIRECTOR AS A RING (Director Brain, 2026-12-01). Client-safe and pure: geometry only. The eight regions of the
 * Director sit around a ring in the order a turn meets them, clockwise from the top (semantic understanding first,
 * outcomes and the response last), and the artist's request is the core they all serve. Each region's subsystems are
 * points on its arc. The regions, their members and every connection are `brain-architecture.ts`'s; this module only
 * places them in a 1000 x 1000 drawing.
 *
 * Connections are of two kinds and are never drawn as one another:
 *   - ARCHITECTURE: the static dependencies, aggregated between regions (`brainRingRegionLinks`) or a subsystem's own
 *     (`dependsOn` and read-by). They say what the code can do, nothing about a turn.
 *   - EXECUTION: consecutive steps of a recorded turn (`brain-execution.ts`), observed live or in stored order.
 */
import { BRAIN_ARCH_EDGES, BRAIN_ARCH_GROUPS, BRAIN_ARCH_NODES, type BrainArchGroupId, type BrainArchNodeId } from "./brain-architecture";
import { BRAIN_ARCH_ORDER, brainArchGroupOf } from "./brain-arch-layout";

export const BRAIN_RING = { size: 1000, cx: 500, cy: 500, inner: 290, outer: 352, nodes: 321, label: 396, core: 206,
  /* The two tracks connections run on, between the core and the ring: a turn's path, and (dotted, inside it) the architecture. */
  path: 266, architecture: 238 } as const;
export type BrainRegionId = Exclude<BrainArchGroupId, "request">;
export const BRAIN_REGIONS: readonly BrainRegionId[] = BRAIN_ARCH_GROUPS.map(group => group.id).filter((id): id is BrainRegionId => id !== "request");

/** Each region's colour: the brand's tokens, so a theme change recolours the ring. Never a status (status is a glyph and a word). */
export const BRAIN_REGION_COLOR: Readonly<Record<BrainArchGroupId, string>> = {
  request: "var(--color-fg)",
  understanding: "var(--color-brand-violet)",
  memory: "var(--color-brand-magenta)",
  knowledge: "var(--color-good)",
  routing: "var(--color-accent)",
  models: "var(--color-accent-soft)",
  authority: "var(--color-warm)",
  execution: "color-mix(in srgb, var(--color-warm) 45%, var(--color-danger))",
  delivery: "color-mix(in srgb, var(--color-accent) 55%, var(--color-good))",
};

const SPAN = 360 / BRAIN_REGIONS.length, GAP = 3;
const rad = (deg: number) => (deg * Math.PI) / 180;
const polar = (r: number, deg: number) => ({ x: BRAIN_RING.cx + r * Math.cos(rad(deg)), y: BRAIN_RING.cy + r * Math.sin(rad(deg)) });

/** A region's centre angle (degrees, 0 = east, clockwise), the first region at the top. */
export const brainRegionAngle = (region: BrainRegionId) => -90 + BRAIN_REGIONS.indexOf(region) * SPAN;

/** The sector path of a region: an arc band between the inner and outer radius, a small gap either side. */
export function brainRegionSector(region: BrainRegionId, grow = 0): string {
  const mid = brainRegionAngle(region), a0 = mid - SPAN / 2 + GAP / 2, a1 = mid + SPAN / 2 - GAP / 2;
  const r0 = BRAIN_RING.inner - grow, r1 = BRAIN_RING.outer + grow;
  const p = (r: number, a: number) => { const q = polar(r, a); return `${q.x.toFixed(2)} ${q.y.toFixed(2)}`; };
  return `M ${p(r1, a0)} A ${r1} ${r1} 0 0 1 ${p(r1, a1)} L ${p(r0, a1)} A ${r0} ${r0} 0 0 0 ${p(r0, a0)} Z`;
}

export interface BrainRingPoint { readonly x: number; readonly y: number; readonly angle: number; readonly r: number }
/** Where each subsystem sits: its region's arc, members spread in reading order; the request at the core's edge (top). */
export const BRAIN_RING_NODES: Readonly<Record<BrainArchNodeId, BrainRingPoint>> = (() => {
  const out = {} as Record<BrainArchNodeId, BrainRingPoint>;
  for (const region of BRAIN_REGIONS) {
    const members = BRAIN_ARCH_ORDER.filter(id => brainArchGroupOf(id) === region);
    const mid = brainRegionAngle(region), usable = SPAN - 12;
    members.forEach((id, index) => {
      const angle = members.length === 1 ? mid : mid - usable / 2 + (usable * index) / (members.length - 1);
      out[id] = { ...polar(BRAIN_RING.nodes, angle), angle, r: BRAIN_RING.nodes };
    });
  }
  for (const node of BRAIN_ARCH_NODES.filter(row => row.group === "request")) out[node.id] = { ...polar(BRAIN_RING.core, -90), angle: -90, r: BRAIN_RING.core };
  return out;
})();

/** Where a region's label sits, outside the ring, and which way its text should align. */
export function brainRegionLabel(region: BrainRegionId): { readonly x: number; readonly y: number; readonly align: "start" | "middle" | "end"; readonly baseline: "top" | "middle" | "bottom" } {
  const angle = brainRegionAngle(region), p = polar(BRAIN_RING.label, angle);
  const cos = Math.cos(rad(angle)), sin = Math.sin(rad(angle));
  return { x: p.x, y: p.y, align: Math.abs(cos) < 0.3 ? "middle" : cos > 0 ? "start" : "end", baseline: Math.abs(sin) < 0.3 ? "middle" : sin > 0 ? "top" : "bottom" };
}

/**
 * A connection along a track: out from the first point to the track's circle at its own angle, round the track the shorter
 * way, and in to the second point. It never crosses the core, so it never runs behind the core's words.
 */
export function brainRingTrack(a: Pick<BrainRingPoint, "angle" | "r">, b: Pick<BrainRingPoint, "angle" | "r">, track: number): string {
  const f = (p: { x: number; y: number }) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  const pa = polar(a.r, a.angle), pb = polar(b.r, b.angle), ta = polar(track, a.angle), tb = polar(track, b.angle);
  const delta = ((((b.angle - a.angle) % 360) + 540) % 360) - 180;
  if (Math.abs(delta) < 0.5) return `M ${f(pa)} L ${f(ta)} L ${f(pb)}`;
  return `M ${f(pa)} L ${f(ta)} A ${track} ${track} 0 0 ${delta > 0 ? 1 : 0} ${f(tb)} L ${f(pb)}`;
}
/** A region's anchor for region-to-region curves: the inner edge of its sector, at its centre angle. */
export const brainRegionAnchor = (region: BrainArchGroupId): BrainRingPoint => region === "request" ? { ...polar(BRAIN_RING.core, -90), angle: -90, r: BRAIN_RING.core }
  : { ...polar(BRAIN_RING.inner - 4, brainRegionAngle(region)), angle: brainRegionAngle(region), r: BRAIN_RING.inner - 4 };

export interface BrainRegionLink { readonly from: BrainArchGroupId; readonly to: BrainArchGroupId; readonly pairs: readonly (readonly [BrainArchNodeId, BrainArchNodeId])[] }
/** The static dependencies between regions (dependency region → dependent region), each with the subsystem edges it stands for. */
export function brainRingRegionLinks(): BrainRegionLink[] {
  const map = new Map<string, { from: BrainArchGroupId; to: BrainArchGroupId; pairs: (readonly [BrainArchNodeId, BrainArchNodeId])[] }>();
  for (const [a, b] of BRAIN_ARCH_EDGES) {
    const from = brainArchGroupOf(a), to = brainArchGroupOf(b);
    if (from === to) continue;
    const key = `${from}>${to}`;
    const row = map.get(key) ?? { from, to, pairs: [] };
    row.pairs.push([a, b]);
    map.set(key, row);
  }
  return [...map.values()];
}
