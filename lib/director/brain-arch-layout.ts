/**
 * THE ARCHITECTURE MAP'S GEOMETRY (Director Brain redesign, 2026-12-01). Client-safe and pure: presentation only. The
 * subsystems, groups and static edges are `brain-architecture.ts`'s; this module decides only where they are drawn.
 *
 * PROGRESSIVE DISCLOSURE. The map is a column of rows in reading order: one row per group, and a group the reader expands
 * shows its subsystems as rows under it. Connections are the static edges, AGGREGATED to what is visible: an edge between
 * two subsystems in collapsed groups is drawn once between their groups (with how many subsystem edges it stands for);
 * an edge inside one collapsed group is not drawn (the group's detail lists it). Nothing is invented: every drawn
 * connection is one or more real `dependsOn` edges, and the drawing names them.
 *
 * ROUTING. Every connection runs in a gutter to the left of the rows, on its own vertical lane: a short horizontal stub
 * from the source row's port, the lane, and a stub into the target row's port. Rows never sit under a line and no line
 * crosses a row's text. Lanes are given shortest-span first, innermost first, so a connection nested inside another never
 * crosses it; each row's ports are spread along its edge, ordered by where the other end lies, so stubs fan out cleanly.
 */
import { BRAIN_ARCH_EDGES, BRAIN_ARCH_GROUPS, BRAIN_ARCH_NODES, type BrainArchGroupId, type BrainArchNodeId } from "./brain-architecture";

/** Subsystems in reading order: by group, and within a group a subsystem after those of its group it reads from. */
export const BRAIN_ARCH_ORDER: readonly BrainArchNodeId[] = (() => {
  const out: BrainArchNodeId[] = [];
  for (const group of BRAIN_ARCH_GROUPS) {
    const members = BRAIN_ARCH_NODES.filter(node => node.group === group.id);
    const ids = new Set(members.map(node => node.id)), placed = new Set<BrainArchNodeId>();
    while (placed.size < members.length) {
      /* Stable: the first unplaced member whose in-group dependencies are placed; a cycle falls back to array order. */
      const next = members.find(node => !placed.has(node.id) && node.dependsOn.every(dep => !ids.has(dep) || placed.has(dep) || dep === node.id))
        ?? members.find(node => !placed.has(node.id))!;
      placed.add(next.id);
      out.push(next.id);
    }
  }
  return out;
})();
const ORDER_INDEX = new Map(BRAIN_ARCH_ORDER.map((id, index) => [id, index]));
export const brainArchGroupOf = (id: BrainArchNodeId): BrainArchGroupId => BRAIN_ARCH_NODES.find(node => node.id === id)!.group;

export type BrainArchRowKey = `group:${BrainArchGroupId}` | `node:${BrainArchNodeId}`;
export interface BrainArchRow {
  readonly key: BrainArchRowKey;
  readonly kind: "group" | "node";
  readonly group: BrainArchGroupId;
  readonly node: BrainArchNodeId | null;
  /** 1-based reading position of the group. */
  readonly groupIndex: number;
}
/** The rows drawn: each group, and the subsystems of the expanded ones under their group. */
export function brainArchRows(expanded: ReadonlySet<BrainArchGroupId>): BrainArchRow[] {
  const rows: BrainArchRow[] = [];
  BRAIN_ARCH_GROUPS.forEach((group, index) => {
    rows.push({ key: `group:${group.id}`, kind: "group", group: group.id, node: null, groupIndex: index + 1 });
    if (expanded.has(group.id)) for (const id of BRAIN_ARCH_ORDER.filter(node => brainArchGroupOf(node) === group.id))
      rows.push({ key: `node:${id}`, kind: "node", group: group.id, node: id, groupIndex: index + 1 });
  });
  return rows;
}
/** Where a subsystem is drawn: its own row when its group is expanded, else its group's row. */
export const brainArchVisibleKey = (id: BrainArchNodeId, expanded: ReadonlySet<BrainArchGroupId>): BrainArchRowKey =>
  expanded.has(brainArchGroupOf(id)) ? `node:${id}` : `group:${brainArchGroupOf(id)}`;

export interface BrainArchLink {
  readonly id: string;
  /** The dependency (where work comes from) and the dependent (what reads it), as drawn. */
  readonly from: BrainArchRowKey;
  readonly to: BrainArchRowKey;
  /** The real subsystem edges this connection stands for: dependency → dependent. */
  readonly pairs: readonly (readonly [BrainArchNodeId, BrainArchNodeId])[];
}
/** The static edges, aggregated to the visible rows. An edge inside one collapsed group is not drawn. */
export function brainArchLinks(expanded: ReadonlySet<BrainArchGroupId>): BrainArchLink[] {
  const map = new Map<string, { from: BrainArchRowKey; to: BrainArchRowKey; pairs: (readonly [BrainArchNodeId, BrainArchNodeId])[] }>();
  for (const [a, b] of BRAIN_ARCH_EDGES) {
    const from = brainArchVisibleKey(a, expanded), to = brainArchVisibleKey(b, expanded);
    if (from === to) continue;
    const id = `${from}>${to}`;
    const row = map.get(id) ?? { from, to, pairs: [] };
    row.pairs.push([a, b]);
    map.set(id, row);
  }
  return [...map.entries()].map(([id, row]) => ({ id, ...row }));
}
/** The subsystem edges inside one group: listed in the group's detail, since its collapsed row cannot draw them. */
export const brainArchInnerEdges = (group: BrainArchGroupId) => BRAIN_ARCH_EDGES.filter(([a, b]) => brainArchGroupOf(a) === group && brainArchGroupOf(b) === group);

/* ── geometry ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface BrainArchRowBox { readonly key: BrainArchRowKey; readonly top: number; readonly height: number }
export interface BrainArchRoute {
  readonly link: BrainArchLink;
  readonly lane: number;
  /** y of the stub at each end. */
  readonly fromY: number;
  readonly toY: number;
  /** The target sits above the source in reading order: work feeds an earlier part. */
  readonly backward: boolean;
}
export interface BrainArchRouting { readonly routes: readonly BrainArchRoute[]; readonly lanes: number }

/** Lanes and ports for the links over rows of known boxes (`top`, `height` in px). */
export function brainArchRoute(links: readonly BrainArchLink[], boxes: readonly BrainArchRowBox[]): BrainArchRouting {
  const box = new Map(boxes.map(row => [row.key, row]));
  const usable = links.filter(link => box.has(link.from) && box.has(link.to));
  const mid = (key: BrainArchRowKey) => { const b = box.get(key)!; return b.top + b.height / 2; };
  /* Ports: each row's ends, ordered by the other end's position, spread along the row's height. */
  const ends = new Map<BrainArchRowKey, { link: string; side: "from" | "to"; other: number }[]>();
  for (const link of usable) {
    (ends.get(link.from) ?? ends.set(link.from, []).get(link.from)!).push({ link: link.id, side: "from", other: mid(link.to) });
    (ends.get(link.to) ?? ends.set(link.to, []).get(link.to)!).push({ link: link.id, side: "to", other: mid(link.from) });
  }
  const port = new Map<string, number>();
  for (const [key, list] of ends) {
    const b = box.get(key)!, inset = Math.min(14, b.height / 4), span = b.height - inset * 2;
    list.sort((p, q) => p.other - q.other || (p.side === q.side ? 0 : p.side === "to" ? -1 : 1));
    list.forEach((end, index) => port.set(`${end.link}|${end.side}`, b.top + inset + (list.length === 1 ? span / 2 : (span * index) / (list.length - 1))));
  }
  /* Lanes: shortest span first, each to the innermost lane free over its span (with a little clearance). */
  const spans = usable.map(link => {
    const fromY = port.get(`${link.id}|from`)!, toY = port.get(`${link.id}|to`)!;
    return { link, fromY, toY, lo: Math.min(fromY, toY), hi: Math.max(fromY, toY) };
  }).sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo) || a.lo - b.lo);
  const lanes: { lo: number; hi: number }[][] = [];
  const routes: BrainArchRoute[] = [];
  for (const span of spans) {
    let lane = 0;
    while (lanes[lane]?.some(used => span.lo <= used.hi + 6 && used.lo <= span.hi + 6)) lane += 1;
    (lanes[lane] ??= []).push({ lo: span.lo, hi: span.hi });
    routes.push({ link: span.link, lane, fromY: span.fromY, toY: span.toY,
      backward: (ORDER_OF(span.link.to)) < (ORDER_OF(span.link.from)) });
  }
  return { routes, lanes: lanes.length };
}
/* A row's reading position, for whether a connection runs backward (groups by their order, subsystems by theirs). */
function ORDER_OF(key: BrainArchRowKey): number {
  if (key.startsWith("node:")) return (ORDER_INDEX.get(key.slice(5) as BrainArchNodeId) ?? 0) * 2 + 1;
  const group = key.slice(6) as BrainArchGroupId;
  const first = BRAIN_ARCH_ORDER.findIndex(id => brainArchGroupOf(id) === group);
  return first * 2;
}

/** The SVG path of a route: stub left from the source port, the lane, stub right into the target port, rounded corners. */
export function brainArchPath(route: Pick<BrainArchRoute, "fromY" | "toY" | "lane">, portX: number, laneGap: number, laneInset = 14): string {
  const x = portX - laneInset - route.lane * laneGap, r = Math.min(6, Math.abs(route.toY - route.fromY) / 2, (portX - x) / 2);
  const dir = route.toY >= route.fromY ? 1 : -1;
  if (Math.abs(route.toY - route.fromY) < 1) return `M ${portX} ${route.fromY} L ${x} ${route.fromY} L ${portX} ${route.toY}`;
  return [
    `M ${portX} ${route.fromY}`, `L ${x + r} ${route.fromY}`, `Q ${x} ${route.fromY} ${x} ${route.fromY + dir * r}`,
    `L ${x} ${route.toY - dir * r}`, `Q ${x} ${route.toY} ${x + r} ${route.toY}`, `L ${portX - 1} ${route.toY}`,
  ].join(" ");
}
