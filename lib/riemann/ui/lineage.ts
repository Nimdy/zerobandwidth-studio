/**
 * THE EVIDENCE VIEW'S LINEAGE, as pure browser-safe functions over GET /api/riemann/lineage?subject=… graphs: reading
 * and merging them, the ring's regions and layout (the Director Brain's ring language: regions around a circle, edges
 * through the middle), edge styling by BASIS, a node's lineage path, the path strip, a run's lifecycle from its
 * recorded events, and its resource admission from its report.
 *
 * Held here because each is a way the glass box could mislead:
 *  - an edge's basis is the route's (recorded = a ledger link, declared = a registry link, conceptual = a stated
 *    inspiration with no dependency data) and its line style follows it: solid, dashed, dotted — never chosen per edge;
 *  - no edge is a proof dependency and no theorem → theorem edge exists; the view says so in words beside the legend;
 *  - a lifecycle bar is drawn only between two RECORDED events; a stage with no event is not drawn.
 */

export const NODE_KINDS = ["source", "theorem", "card", "hypothesis", "experiment", "dataset", "run", "report", "artifact", "receipt"] as const;
export type LineageKind = (typeof NODE_KINDS)[number];
export type LineageBasis = "recorded" | "declared" | "conceptual";
export const BASES: readonly LineageBasis[] = ["recorded", "declared", "conceptual"];

export interface LineageNode { readonly id: string; readonly kind: LineageKind; readonly label: string; readonly status: string; readonly ref: string }
export interface LineageEdge { readonly from: string; readonly to: string; readonly kind: string; readonly basis: LineageBasis }
export interface LineageGraph { readonly nodes: readonly LineageNode[]; readonly edges: readonly LineageEdge[]; readonly truncated: boolean }

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const NODE_ID = /^(source|theorem|card|hypothesis|experiment|dataset|run|report|artifact|receipt):[A-Za-z0-9_.:@-]{1,128}$/;

/** Reads one lineage response; null when it is not the documented shape. Unknown node kinds and edges to absent nodes are dropped. */
export function parseLineage(body: unknown): LineageGraph | null {
  const record = obj(body);
  if (!record || !Array.isArray(record.nodes) || !Array.isArray(record.edges)) return null;
  const nodes: LineageNode[] = [];
  for (const entry of record.nodes) {
    const n = obj(entry);
    if (!n || typeof n.id !== "string" || !NODE_ID.test(n.id) || !(NODE_KINDS as readonly string[]).includes(String(n.kind))) continue;
    nodes.push({ id: n.id, kind: n.kind as LineageKind, label: typeof n.label === "string" ? n.label : n.id, status: typeof n.status === "string" ? n.status : "", ref: typeof n.ref === "string" ? n.ref : "" });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges: LineageEdge[] = [];
  for (const entry of record.edges) {
    const e = obj(entry);
    if (!e || typeof e.from !== "string" || typeof e.to !== "string" || !ids.has(e.from) || !ids.has(e.to) || !(BASES as readonly string[]).includes(String(e.basis))) continue;
    edges.push({ from: e.from, to: e.to, kind: typeof e.kind === "string" ? e.kind : "", basis: e.basis as LineageBasis });
  }
  return { nodes, edges, truncated: record.truncated === true };
}

/** One graph from several subjects' lineages: nodes by id, edges by (from, to, kind). */
export function mergeLineage(graphs: readonly LineageGraph[]): LineageGraph {
  const nodes = new Map<string, LineageNode>();
  const edges = new Map<string, LineageEdge>();
  let truncated = false;
  for (const g of graphs) {
    truncated = truncated || g.truncated;
    for (const n of g.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n);
    for (const e of g.edges) { const key = `${e.from}\u0000${e.to}\u0000${e.kind}`; if (!edges.has(key)) edges.set(key, e); }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], truncated };
}

/** The lineage route's subject for a node, or null for a kind the route does not take as a subject. */
export function lineageSubject(id: string): string | null {
  const m = /^(run|experiment|theorem|hypothesis):(.+)$/.exec(id);
  return m ? m[2] : null;
}

// ── Regions ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const REGIONS = [
  { id: "sources", label: "Sources", kinds: ["source"], color: "#6f8cff" },
  { id: "theorems", label: "Theorems", kinds: ["theorem"], color: "#a78bfa" },
  { id: "cards", label: "Algorithm cards", kinds: ["card"], color: "#c05cff" },
  { id: "hypotheses", label: "Hypotheses", kinds: ["hypothesis"], color: "#ff7eb6" },
  { id: "experiments", label: "Experiments", kinds: ["experiment"], color: "#e8c47f" },
  { id: "runs", label: "Runs", kinds: ["run"], color: "#22ccff" },
  { id: "data", label: "Reports & data", kinds: ["report", "artifact", "receipt", "dataset"], color: "#2cefc7" },
] as const;
export type RegionId = (typeof REGIONS)[number]["id"];

export function regionOf(kind: LineageKind): RegionId {
  return REGIONS.find((r) => (r.kinds as readonly string[]).includes(kind))!.id;
}
const DATA_RANK = REGIONS.length - 1;
export function rankOf(kind: LineageKind): number {
  return REGIONS.findIndex((r) => (r.kinds as readonly string[]).includes(kind));
}

/** The line each basis is drawn with: recorded solid cyan, declared dashed violet, conceptual dotted gold. */
export const EDGE_STYLE: Readonly<Record<LineageBasis, { readonly stroke: string; readonly dash: string | undefined; readonly label: string }>> = {
  recorded: { stroke: "#22ccff", dash: undefined, label: "recorded · in the run ledger" },
  declared: { stroke: "#a78bfa", dash: "6 4", label: "declared · in a source catalog or card" },
  conceptual: { stroke: "#e8c47f", dash: "1.5 4", label: "conceptual · inspiration, not dependency" },
};

export function basisCounts(graph: LineageGraph): Record<LineageBasis, number> {
  const counts: Record<LineageBasis, number> = { recorded: 0, declared: 0, conceptual: 0 };
  for (const e of graph.edges) counts[e.basis]++;
  return counts;
}

/** Theorem → theorem edges in the graph (there are none to draw: no proof dependency data has been acquired). */
export function theoremToTheoremEdges(graph: LineageGraph): number {
  const kind = new Map(graph.nodes.map((n) => [n.id, n.kind]));
  return graph.edges.filter((e) => kind.get(e.from) === "theorem" && kind.get(e.to) === "theorem").length;
}

// ── Ring layout ───────────────────────────────────────────────────────────────────────────────────────────────────

export const RING = { size: 1000, cx: 500, cy: 500, radius: 330, band: 34 } as const;

export interface RingRegion { readonly id: RegionId; readonly label: string; readonly color: string; readonly count: number; readonly a0: number; readonly a1: number }
export interface RingPoint { readonly x: number; readonly y: number; readonly angle: number; readonly region: RegionId }
export interface RingLayout {
  readonly regions: readonly RingRegion[];
  readonly points: ReadonlyMap<string, RingPoint>;
  /**
   * The radius of each node's pointer target: half the distance between neighbouring nodes on the ring, at most 12.
   * Every node gets the same angular share, so as an installation's runs and reports accumulate the spacing shrinks; a
   * fixed target would then cover its neighbours and leave most nodes unclickable (deploy 253 live: 9 of 15
   * hypothesis nodes). Targets never overlap.
   */
  readonly hitRadius: number;
}

/**
 * Seven regions round the ring in lineage order (Sources at the top, clockwise to Reports & data), each an arc sized by
 * its node count (an empty region keeps a small arc, so "none" is visible). Within a region, nodes are ordered by the
 * mean position of their neighbours in the regions before it, so edges cross as little as one pass can make them.
 */
export function ringLayout(graph: LineageGraph, ring: { cx: number; cy: number; radius: number } = RING): RingLayout {
  const byRegion = new Map<RegionId, LineageNode[]>(REGIONS.map((r) => [r.id, []]));
  for (const n of graph.nodes) byRegion.get(regionOf(n.kind))!.push(n);
  const neighbours = new Map<string, string[]>();
  for (const e of graph.edges) { (neighbours.get(e.from) ?? neighbours.set(e.from, []).get(e.from)!).push(e.to); (neighbours.get(e.to) ?? neighbours.set(e.to, []).get(e.to)!).push(e.from); }
  const order = new Map<string, number>();
  REGIONS.forEach((region, r) => {
    const items = byRegion.get(region.id)!;
    const score = (n: LineageNode) => {
      const placed = (neighbours.get(n.id) ?? []).filter((id) => order.has(id));
      return placed.length ? placed.reduce((sum, id) => sum + order.get(id)!, 0) / placed.length : r * 1000;
    };
    items.sort((a, b) => score(a) - score(b) || a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));
    items.forEach((n, i) => order.set(n.id, r * 1000 + (items.length > 1 ? (i / (items.length - 1)) * 999 : 500)));
  });
  const gap = 0.085;
  const weights = REGIONS.map((r) => Math.max(byRegion.get(r.id)!.length, 1.6));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = 2 * Math.PI - gap * REGIONS.length;
  let a = -Math.PI / 2 - (span * weights[0]) / total / 2;
  const regions: RingRegion[] = [];
  const points = new Map<string, RingPoint>();
  REGIONS.forEach((region, r) => {
    const items = byRegion.get(region.id)!;
    const da = (span * weights[r]) / total;
    const a0 = a; const a1 = a + da;
    regions.push({ id: region.id, label: region.label, color: region.color, count: items.length, a0, a1 });
    items.forEach((n, i) => {
      const angle = a0 + (da * (i + 0.5)) / items.length;
      points.set(n.id, { x: ring.cx + ring.radius * Math.cos(angle), y: ring.cy + ring.radius * Math.sin(angle), angle, region: region.id });
    });
    a = a1 + gap;
  });
  const spacing = ring.radius * (span / total);
  const hitRadius = Math.max(2, Math.min(12, spacing / 2 - 0.25));
  return { regions, points, hitRadius };
}

/** An arc of the ring between two angles (SVG path). */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${(cx + r * Math.cos(a0)).toFixed(1)} ${(cy + r * Math.sin(a0)).toFixed(1)} A${r} ${r} 0 ${large} 1 ${(cx + r * Math.cos(a1)).toFixed(1)} ${(cy + r * Math.sin(a1)).toFixed(1)}`;
}

/** An edge as a quadratic curve bowed through the ring's middle. */
export function edgePath(p: { x: number; y: number }, q: { x: number; y: number }, cx = RING.cx, cy = RING.cy, pull = 0.68): string {
  const mx = (p.x + q.x) / 2; const my = (p.y + q.y) / 2;
  return `M${p.x.toFixed(1)} ${p.y.toFixed(1)} Q${(cx + (mx - cx) * pull).toFixed(1)} ${(cy + (my - cy) * pull).toFixed(1)} ${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
}

// ── Paths ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A node's lineage within the merged graph: upstream through ever-earlier regions (what it stands on) and downstream
 * through ever-later ones (what was made from it), plus its direct same-region links (a retry, a derived artifact).
 */
export function lineagePath(graph: LineageGraph, id: string): { nodes: Set<string>; edges: Set<LineageEdge> } {
  const kind = new Map(graph.nodes.map((n) => [n.id, n.kind]));
  const nodes = new Set<string>();
  if (!kind.has(id)) return { nodes, edges: new Set() };
  nodes.add(id);
  const adjacent = new Map<string, LineageEdge[]>();
  for (const e of graph.edges) { (adjacent.get(e.from) ?? adjacent.set(e.from, []).get(e.from)!).push(e); (adjacent.get(e.to) ?? adjacent.set(e.to, []).get(e.to)!).push(e); }
  const walk = (direction: 1 | -1) => {
    const queue = [id]; const seen = new Set([id]);
    while (queue.length) {
      const at = queue.shift()!;
      const rank = rankOf(kind.get(at)!);
      for (const e of adjacent.get(at) ?? []) {
        const other = e.from === at ? e.to : e.from;
        const r = rankOf(kind.get(other)!);
        /* Within Reports & data a link is followed along its own direction (report → published artifact, artifact → derived). */
        const along = r === rank && rank === DATA_RANK && (direction === 1 ? e.from === at : e.to === at);
        if ((direction === 1 ? r > rank : r < rank) || along) { if (!seen.has(other)) { seen.add(other); nodes.add(other); queue.push(other); } }
      }
    }
  };
  walk(-1); walk(1);
  for (const e of adjacent.get(id) ?? []) { const other = e.from === id ? e.to : e.from; if (rankOf(kind.get(other)!) === rankOf(kind.get(id)!)) nodes.add(other); }
  const edges = new Set(graph.edges.filter((e) => nodes.has(e.from) && nodes.has(e.to) && (rankOf(kind.get(e.from)!) !== rankOf(kind.get(e.to)!) || e.from === id || e.to === id)));
  return { nodes, edges };
}

export interface StripStep { readonly kind: "theorem" | "card" | "hypothesis" | "experiment" | "run" | "report"; readonly node: LineageNode | null; readonly basisToNext: LineageBasis | null }
const STRIP_KINDS: readonly StripStep["kind"][] = ["theorem", "card", "hypothesis", "experiment", "run", "report"];

/**
 * The path strip below the ring: one node of each kind theorem → card → hypothesis → experiment → run → report along
 * the selection's path (the selection itself where it is one of them; a completed run before a refused one), and the
 * basis of the edge joining each consecutive pair when they are joined directly (null: not directly linked).
 */
export function pathStrip(graph: LineageGraph, path: Set<string>, selected: string | null): StripStep[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const chosen: (LineageNode | null)[] = [];
  STRIP_KINDS.forEach((kind, k) => {
    const candidates = graph.nodes.filter((n) => n.kind === kind && path.has(n.id));
    const sel = selected ? byId.get(selected) ?? null : null;
    if (sel && sel.kind === kind) { chosen.push(sel); return; }
    const previous = k > 0 ? chosen[k - 1] : null;
    const linked = previous ? candidates.filter((n) => graph.edges.some((e) => (e.from === previous.id && e.to === n.id) || (e.to === previous.id && e.from === n.id))) : [];
    const pool = linked.length ? linked : candidates;
    const preferred = kind === "run" ? pool.find((n) => n.status === "completed") ?? pool[0] : pool[0];
    chosen.push(preferred ?? null);
  });
  return STRIP_KINDS.map((kind, k) => {
    const a = chosen[k]; const b = chosen[k + 1] ?? null;
    const edge = a && b ? graph.edges.find((e) => (e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id)) : undefined;
    return { kind, node: a, basisToNext: edge ? edge.basis : null };
  });
}

/** The edges touching a node, each with the node at its other end and whether it points in or out. */
export function relationsOf(graph: LineageGraph, id: string): { edge: LineageEdge; other: LineageNode; direction: "in" | "out" }[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  return graph.edges.flatMap((edge) => {
    if (edge.from !== id && edge.to !== id) return [];
    const other = byId.get(edge.from === id ? edge.to : edge.from);
    return other ? [{ edge, other, direction: edge.from === id ? "out" as const : "in" as const }] : [];
  });
}

/** A node's status string as separate chips, each with a tone (only a pass or completion is good; a block or refusal is bad). */
export function statusChips(status: string): { text: string; tone: "good" | "bad" | "waiting" | "neutral" }[] {
  return status.split(";").map((part) => part.trim()).filter(Boolean).map((text) => {
    const t = text.toLowerCase().replace(/_/g, " ");
    const tone = /\b(passed|completed|reported|matched|final)\b/.test(t) && !/not /.test(t) ? "good" as const
      : /\b(refused|failed|blocked|mismatch|rejected|withdrawn)\b/.test(t) ? "bad" as const
        : /\b(running|queued|claimed|provisional|stopping)\b/.test(t) ? "waiting" as const : "neutral" as const;
    return { text: text.replace(/_/g, " "), tone };
  });
}

/** A short ring label (the inspector carries the whole). */
export function shortLabel(node: LineageNode): string {
  const words = node.kind === "run" ? node.label.replace(/^(\S+) run (\S+)$/, "run $2") : node.label;
  return words.length > 26 ? `${words.slice(0, 25)}…` : words;
}

// ── Execution ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface LifecycleEvent { readonly sequence: number; readonly kind: string; readonly stage: string | null; readonly at: string | null; readonly message: string | null }
export interface LifecycleSegment { readonly key: string; readonly label: string; readonly from: number; readonly to: number }
export interface Lifecycle {
  readonly startedAt: string | null;
  readonly durationMs: number;
  readonly segments: readonly LifecycleSegment[];
  /** The terminal event: completed, refused, failed or cancelled, with its offset and message; null while active. */
  readonly end: { readonly kind: string; readonly at: number; readonly message: string | null } | null;
}

/**
 * A run's lifecycle from its RECORDED events: queued (admitted → claimed), preflight (claimed → running), the work
 * (running → finalizing, named by the running event's stage), verification (finalizing → publishing) and publication
 * (publishing → completed). A segment is drawn only between two recorded events; offsets are milliseconds from the
 * first event.
 */
export function lifecycle(events: readonly LifecycleEvent[]): Lifecycle {
  const timed = events.filter((e) => e.at && Number.isFinite(Date.parse(e.at))).slice().sort((a, b) => a.sequence - b.sequence);
  if (!timed.length) return { startedAt: null, durationMs: 0, segments: [], end: null };
  const t0 = Date.parse(timed[0].at!);
  const at = (e: LifecycleEvent) => Date.parse(e.at!) - t0;
  const find = (pred: (e: LifecycleEvent) => boolean, after = -1) => timed.find((e) => e.sequence > after && pred(e)) ?? null;
  const admitted = find((e) => e.kind === "admitted");
  const claimed = find((e) => e.kind === "state.claimed");
  const running = find((e) => e.kind === "state.running");
  const finalizing = find((e) => e.kind === "state.finalizing");
  const publishing = find((e) => e.kind === "stage" && e.stage === "publishing", finalizing?.sequence ?? -1);
  const terminal = find((e) => /^state\.(completed|refused|failed|cancelled)$/.test(e.kind));
  const segments: LifecycleSegment[] = [];
  const add = (key: string, label: string, a: LifecycleEvent | null, b: LifecycleEvent | null) => { if (a && b && b.sequence > a.sequence) segments.push({ key, label, from: at(a), to: at(b) }); };
  add("queued", "queued", admitted, claimed);
  add("preflight", "preflight", claimed, running ?? (terminal && terminal.kind === "state.refused" ? terminal : null));
  add("work", running?.stage ? running.stage : "running", running, finalizing ?? (terminal && terminal.kind !== "state.completed" ? terminal : null));
  add("verify", "verify", finalizing, publishing ?? terminal);
  add("publish", "publish", publishing, terminal);
  const last = timed[timed.length - 1];
  return {
    startedAt: timed[0].at, durationMs: at(last), segments,
    end: terminal ? { kind: terminal.kind.replace("state.", ""), at: at(terminal), message: terminal.message ?? null } : null,
  };
}

/**
 * Whether a run's recorded events leave room for a verified report. Only a run that completes publishes one, so a run
 * whose events record a refused, failed or cancelled end never has one: asking GET /runs/[id]/report for it is a
 * certain 404 (the 2026-12-01 live pass logged one per refused run on every Evidence visit). A run still in progress,
 * or one whose end is past the page read, is still asked.
 */
export function mayHaveVerifiedReport(events: readonly Pick<LifecycleEvent, "kind">[]): boolean {
  return !events.some((e) => /^state\.(refused|failed|cancelled)$/.test(e.kind));
}

/** A run's resource admission from its verified report: peak RSS against the job's RSS budget, wall time against its wall budget. */
export interface ResourceAdmission { readonly peakRssBytes: number | null; readonly maxRssBytes: number | null; readonly wallNs: number | null; readonly maxWallSeconds: number | null; readonly maxOutputBytes: number | null }

export function resourceAdmission(reportBody: unknown): ResourceAdmission | null {
  const record = obj(reportBody);
  const report = record && obj(record.report) ? obj(record.report) : record;
  if (!report) return null;
  const budget = obj(obj(report.descriptor)?.budget);
  const summary = obj(report.summary);
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
  const out = {
    peakRssBytes: n(summary?.peakRssBytes) ?? n(report.peakRssBytes) ?? n(obj(report.resources)?.peakRssBytes),
    maxRssBytes: n(budget?.maxRssBytes), wallNs: n(report.wallNs), maxWallSeconds: n(budget?.maxWallSeconds), maxOutputBytes: n(budget?.maxOutputBytes),
  };
  return Object.values(out).some((v) => v !== null) ? out : null;
}
