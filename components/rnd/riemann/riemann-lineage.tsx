"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { buttonClass } from "@/components/ui/primitives";
import { EmptyState, LoadingLine, Notice } from "@/components/ui/workbench";
import { FactList, StatusChip, UnavailableAction } from "@/components/rnd/riemann/riemann-kit";
import { SOURCE_RECORDS, sourceRecord, type SourceRecord } from "@/lib/riemann/sources/registry";
import { THEOREMS } from "@/lib/riemann/sources/theorems";
import { card as cardRecord } from "@/lib/riemann/research/cards";
import { hypothesis as hypothesisRecord } from "@/lib/riemann/research/hypotheses";
import {
  BASES, EDGE_STYLE, REGIONS, RING, arcPath, basisCounts, edgePath, lifecycle, lineagePath, pathStrip, regionOf, relationsOf, ringLayout, shortLabel,
  statusChips, theoremToTheoremEdges, type LineageGraph, type LineageNode, type RegionId, type ResourceAdmission,
} from "@/lib/riemann/ui/lineage";
import { formatBytesShort } from "@/lib/riemann/ui/view-model";
import { estimateTextWidth, placeLabels } from "@/lib/riemann/ui/chart";
import type { RiemannLineageState, RunReadState } from "@/components/rnd/riemann/use-riemann-lineage";

/**
 * THE MATHEMATICAL GLASS BOX (Evidence · Lineage ring). Every recorded and registered link from a published theorem to
 * a measured run, drawn in the Director Brain's language: seven regions round a ring (Sources, Theorems, Algorithm
 * cards, Hypotheses, Experiments, Runs, Reports & data), edges through the middle styled by how we know them — recorded
 * (a ledger row, solid), declared (a registry entry, dashed), conceptual (an inspiration, dotted). Selecting a node
 * lights its lineage, fills the inspector and the path strip, and reads the selected run's recorded lifecycle.
 *
 * No edge is a proof dependency, and no theorem → theorem edge is drawn: none has been acquired. The legend says so.
 */

const KIND_WORD: Readonly<Record<string, string>> = {
  source: "source", theorem: "theorem", card: "algorithm card", hypothesis: "hypothesis", experiment: "experiment", dataset: "dataset revision",
  run: "run", report: "report", artifact: "artifact", receipt: "receipt",
};
const REGION_COLOR = Object.fromEntries(REGIONS.map((r) => [r.id, r.color])) as Record<RegionId, string>;
const TONE = { good: "good", bad: "bad", waiting: "waiting", neutral: "neutral" } as const;

/** The node a link names, else the first algorithm card, hypothesis, or any node. */
export function defaultLineageNode(graph: LineageGraph, requested: string | null): string | null {
  if (requested && graph.nodes.some((n) => n.id === requested)) return requested;
  return (graph.nodes.find((n) => n.id === "card:CARD-SCHOENFELD-INTERVAL") ?? graph.nodes.find((n) => n.kind === "card") ?? graph.nodes.find((n) => n.kind === "hypothesis") ?? graph.nodes[0])?.id ?? null;
}

export function LineageLegend({ graph }: { graph: LineageGraph }) {
  const counts = basisCounts(graph);
  const t2t = theoremToTheoremEdges(graph);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-meta text-muted" aria-label="Edge basis legend">
      {BASES.map((basis) => (
        <span key={basis} className="inline-flex items-center gap-2">
          <svg aria-hidden width="30" height="6"><line x1="0" x2="30" y1="3" y2="3" stroke={EDGE_STYLE[basis].stroke} strokeWidth="2" strokeDasharray={EDGE_STYLE[basis].dash} /></svg>
          {EDGE_STYLE[basis].label} ({counts[basis]})
        </span>
      ))}
      <span className="text-warm 2xl:ml-auto">◇ proof dependencies between theorems: {t2t ? `${t2t} theorem → theorem edge${t2t === 1 ? "" : "s"} present, none a proof dependency` : "none acquired — none drawn"}</span>
    </div>
  );
}

export function LineageRing({ graph, selected, pathOnly, onSelect, region, onRegion }: {
  graph: LineageGraph; selected: string | null; pathOnly: boolean; onSelect: (id: string) => void; region: RegionId | null; onRegion: (region: RegionId | null) => void;
}) {
  const layout = React.useMemo(() => ringLayout(graph), [graph]);
  const path = React.useMemo(() => (selected ? lineagePath(graph, selected) : { nodes: new Set<string>(), edges: new Set() }), [graph, selected]);
  const node = graph.nodes.find((n) => n.id === selected) ?? null;
  const { cx, cy, radius: R, band } = RING;
  const lit = path.nodes;
  /* Labels for the lit lineage, the selected node first, each in a box that touches no label already placed and stays
     out of the centre disc. Skipping by node distance alone let "Lean community/riemann-hy…" print over
     "riemannHypothesis" in the 2026-12-01 live pass: the nodes were apart, the 15 px words were not. */
  const litNodes = graph.nodes.filter((n) => lit.has(n.id) && layout.points.has(n.id)).sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
  const ringLabel = (n: LineageNode, r1: number) => {
    const p = layout.points.get(n.id)!;
    const text = shortLabel(n); const w = estimateTextWidth(text, 15) * 0.92; const h = 17;
    const x = cx + r1 * Math.cos(p.angle); const y = cy + r1 * Math.sin(p.angle);
    const anchor: "start" | "middle" | "end" = Math.cos(p.angle) > 0.2 ? "end" : Math.cos(p.angle) < -0.2 ? "start" : "middle";
    const left = anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x;
    return { x: left, y: y - h / 2, w, h, anchor, tx: x, ty: y + 5 };
  };
  const core = R * 0.47 + 10;
  const spots = placeLabels(litNodes.slice(0, 24), (n) => [ringLabel(n, R - 24), ringLabel(n, R - 44)].filter((b) => {
    const nx = Math.max(b.x, Math.min(cx, b.x + b.w)); const ny = Math.max(b.y, Math.min(cy, b.y + b.h));
    return Math.hypot(nx - cx, ny - cy) > core; // never over the centre disc's text
  }), { minX: 0, maxX: RING.size, minY: 0, maxY: RING.size }, [], 3);
  const labelled = litNodes.slice(0, 24).flatMap((n, i) => { const spot = spots[i]; return spot ? [{ node: n, label: spot.box as ReturnType<typeof ringLabel> }] : []; }).slice(0, 16);
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[680px] select-none" data-riemann-ring="">
      <svg viewBox={`0 0 ${RING.size} ${RING.size}`} className="absolute inset-0 size-full" aria-hidden>
        <defs>
          <radialGradient id="riemann-ring-core"><stop offset="0" stopColor="rgba(34,204,255,0.10)" /><stop offset="1" stopColor="rgba(5,8,33,0)" /></radialGradient>
        </defs>
        <circle cx={cx} cy={cy} r={R - 26} fill="url(#riemann-ring-core)" stroke="rgba(74,85,180,0.25)" />
        {layout.regions.map((r) => (
          <g key={r.id} className="cursor-pointer" onClick={() => onRegion(region === r.id ? null : r.id)} data-riemann-ring-region={r.id}>
            <path d={arcPath(cx, cy, R, r.a0, r.a1)} fill="none" stroke={r.color} strokeOpacity={region === r.id ? 0.42 : 0.2} strokeWidth={band} style={{ pointerEvents: "stroke" }} />
            <path d={arcPath(cx, cy, R + 19, r.a0, r.a1)} fill="none" stroke={r.color} strokeOpacity={0.6} strokeWidth={1.5} />
          </g>
        ))}
        {graph.edges.map((e, i) => {
          const p = layout.points.get(e.from); const q = layout.points.get(e.to);
          if (!p || !q) return null;
          const on = path.edges.has(e);
          if (pathOnly && !on) return null;
          return <path key={i} d={edgePath(p, q)} fill="none" stroke={EDGE_STYLE[e.basis].stroke} strokeOpacity={on ? 0.95 : selected ? 0.1 : 0.22} strokeWidth={on ? 2.4 : 1} strokeDasharray={EDGE_STYLE[e.basis].dash} data-riemann-edge={e.basis} />;
        })}
        {graph.nodes.map((n) => {
          const p = layout.points.get(n.id);
          if (!p) return null;
          const on = lit.has(n.id); const sel = n.id === selected; const color = REGION_COLOR[p.region];
          if (pathOnly && !on) return null;
          const refused = n.kind === "run" && /refused|failed|cancelled/.test(n.status);
          return (
            <g key={n.id} className="cursor-pointer" onClick={() => onSelect(n.id)} data-riemann-node={n.id} data-riemann-node-state={sel ? "selected" : on ? "path" : "rest"}>
              <title>{`${KIND_WORD[n.kind]}: ${n.label}`}</title>
              <circle cx={p.x} cy={p.y} r={layout.hitRadius} fill="transparent" />
              {refused
                ? <rect x={p.x - 5} y={p.y - 5} width={10} height={10} rx={2} fill="#0a1030" stroke="#ff7eb6" strokeWidth={1.5} opacity={on || !selected ? 1 : 0.55} style={{ pointerEvents: "none" }} />
                : <circle cx={p.x} cy={p.y} r={sel ? 10 : Math.min(on ? 6.5 : 4.5, layout.hitRadius)} fill={on ? color : "#0a1030"} stroke={on ? "#fff" : color} strokeWidth={sel ? 2.4 : 1.4} opacity={on || !selected ? 1 : 0.6} style={{ pointerEvents: "none" }} />}
              {sel && <circle cx={p.x} cy={p.y} r={18} fill="none" stroke="#22ccff" strokeOpacity={0.6} style={{ pointerEvents: "none" }} />}
            </g>
          );
        })}
        <circle cx={cx} cy={cy} r={R * 0.47} fill="rgba(7,11,38,0.92)" stroke="rgba(34,204,255,0.25)" />
        <circle cx={cx} cy={cy} r={R * 0.47 + 8} fill="none" stroke="rgba(74,85,180,0.25)" strokeDasharray="2 5" />
        <g className="max-sm:hidden">{labelled.map(({ node: n, label }) => (
          <text key={n.id} x={label.tx} y={label.ty} textAnchor={label.anchor} fontSize={15} fill="#f5f7ff" stroke="#070b26" strokeWidth={5} paintOrder="stroke">{shortLabel(n)}</text>
        ))}</g>
      </svg>
      {layout.regions.map((r) => {
        const am = (r.a0 + r.a1) / 2; const lx = cx + (R + 58) * Math.cos(am); const ly = cy + (R + 58) * Math.sin(am);
        const align = Math.cos(am) > 0.25 ? "start" : Math.cos(am) < -0.25 ? "end" : "middle";
        const refused = r.id === "runs" ? graph.nodes.filter((n) => n.kind === "run" && /refused/.test(n.status)).length : 0;
        return (
          <button key={r.id} type="button" aria-pressed={region === r.id} onClick={() => onRegion(region === r.id ? null : r.id)} data-riemann-ring-label={r.id}
            className={cn("focusable absolute rounded-md px-1.5 py-0.5 text-left max-sm:hidden", region === r.id ? "bg-panel-2/80" : "hover:bg-panel-2/50")}
            style={{ left: `${lx / 10}%`, top: `${ly / 10}%`, transform: `translate(${align === "start" ? "0" : align === "end" ? "-100%" : "-50%"}, -50%)`, textAlign: align === "start" ? "left" : align === "end" ? "right" : "center" }}>
            <span className="block whitespace-nowrap text-sm font-semibold text-fg">{r.label}</span>
            <span className="block whitespace-nowrap text-2xs text-muted">{r.count} {r.count === 1 ? "item" : "items"}{refused ? ` · ${refused} refused` : ""}</span>
          </button>
        );
      })}
      <div className="pointer-events-none absolute left-1/2 top-1/2 flex w-[42%] -translate-x-1/2 -translate-y-1/2 flex-col items-center text-center [overflow-wrap:anywhere]" data-riemann-ring-core="">
        {node ? (
          <>
            <p className="text-2xs uppercase tracking-[0.16em] text-muted max-sm:hidden">Selected · {KIND_WORD[node.kind]}</p>
            <p className="mt-1 line-clamp-3 text-2xs font-semibold text-fg sm:text-base">{node.kind === "card" ? node.id.slice(5) : node.label}</p>
            {node.kind === "card" && <p className="mt-1 line-clamp-2 text-meta text-fg/90 max-sm:hidden">{node.label}</p>}
            <p className="mt-1 hidden text-2xs text-muted sm:block">{lit.size} linked node{lit.size === 1 ? "" : "s"} on its lineage</p>
          </>
        ) : <p className="text-meta text-muted">Select a node</p>}
      </div>
    </div>
  );
}

/** The regions as chips, for phone width where the labels round the ring do not fit. */
export function RegionChips({ graph, region, onRegion }: { graph: LineageGraph; region: RegionId | null; onRegion: (region: RegionId | null) => void }) {
  return (
    <div role="group" aria-label="Lineage regions" className="flex flex-wrap gap-1.5 px-3.5 pb-2 sm:hidden">
      {REGIONS.map((r) => {
        const count = graph.nodes.filter((n) => regionOf(n.kind) === r.id).length;
        return (
          <button key={r.id} type="button" aria-pressed={region === r.id} onClick={() => onRegion(region === r.id ? null : r.id)} className={cn("focusable inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-semibold", region === r.id ? "border-accent/60 text-fg" : "border-line text-muted")}>
            <span aria-hidden className="size-2 rounded-full" style={{ background: r.color }} />{`${r.label} · ${count}`}
          </button>
        );
      })}
    </div>
  );
}

/** The selected region's nodes as a list (the ring's keyboard way in). */
export function RegionDrill({ graph, region, selected, onSelect }: { graph: LineageGraph; region: RegionId; selected: string | null; onSelect: (id: string) => void }) {
  const items = graph.nodes.filter((n) => regionOf(n.kind) === region);
  const label = REGIONS.find((r) => r.id === region)!.label;
  return (
    <section aria-label={`${label} in the lineage`} className="mx-3.5 mb-3 rounded-lg border border-line bg-bg/40 p-2.5">
      <p className="mb-1.5 text-2xs font-bold uppercase tracking-[0.16em] text-muted">{label} · {items.length}</p>
      {items.length ? (
        <ul className="grid min-w-0 gap-1 sm:grid-cols-2">
          {items.map((n) => (
            <li key={n.id} className="min-w-0">
              <button type="button" aria-current={n.id === selected ? "true" : undefined} onClick={() => onSelect(n.id)} className={cn("focusable w-full min-w-0 truncate rounded-md border px-2 py-1 text-left text-meta", n.id === selected ? "border-accent/60 text-fg" : "border-line/70 text-muted hover:text-fg")}>
                {n.label}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-meta text-muted">None recorded on this installation.</p>}
    </section>
  );
}

export function PathStrip({ graph, selected, onSelect }: { graph: LineageGraph; selected: string | null; onSelect: (id: string) => void }) {
  const path = selected ? lineagePath(graph, selected).nodes : new Set<string>();
  const steps = pathStrip(graph, path, selected);
  const STEP_COLOR: Record<string, string> = { theorem: "#a78bfa", card: "#c05cff", hypothesis: "#ff7eb6", experiment: "#e8c47f", run: "#22ccff", report: "#2cefc7" };
  const STEP_WORD: Record<string, string> = { theorem: "Theorem", card: "Algorithm card", hypothesis: "Hypothesis", experiment: "Experiment", run: "Run", report: "Report" };
  return (
    <ol aria-label="Lineage path" className="flex min-w-0 items-stretch overflow-x-auto px-3.5 pb-3.5">
      {steps.map((step, k) => (
        <li key={step.kind} className="flex shrink-0 items-stretch">
          <button type="button" disabled={!step.node} onClick={() => step.node && onSelect(step.node.id)} aria-current={step.node?.id === selected ? "true" : undefined}
            className={cn("focusable w-36 shrink-0 rounded-xl border bg-bg/55 px-3 py-2 text-left sm:w-40", step.node?.id === selected ? "border-accent/60" : "border-line-strong/45", !step.node && "opacity-55")}>
            <span className="block text-2xs font-bold uppercase tracking-[0.16em]" style={{ color: STEP_COLOR[step.kind] }}>{STEP_WORD[step.kind]}</span>
            <span className="mt-1 line-clamp-3 block break-words text-meta text-fg">{step.node ? step.node.label : "none on this path"}</span>
            {step.node && <span className="mt-1 line-clamp-2 block text-2xs text-muted">{step.node.status.replace(/_/g, " ")}</span>}
          </button>
          {k < steps.length - 1 && (
            <span className="flex w-14 shrink-0 flex-col items-center justify-center gap-1 text-2xs text-muted">
              {step.basisToNext ? <svg aria-hidden width="40" height="4"><line x1="0" x2="40" y1="2" y2="2" stroke={EDGE_STYLE[step.basisToNext].stroke} strokeWidth="2" strokeDasharray={EDGE_STYLE[step.basisToNext].dash} /></svg> : <span aria-hidden>…</span>}
              {step.basisToNext ?? "not direct"}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function sourceLocal(record: SourceRecord): { text: string; tone: "bad" | "neutral" | "good" } {
  return record.localVerification === "resource_blocked" ? { text: "local: blocked", tone: "bad" } : record.localVerification === "passed" ? { text: "local: passed", tone: "good" } : { text: `local: ${record.localVerification.replace(/_/g, " ")}`, tone: "neutral" };
}

type SourceFilter = "all" | "formal" | "reports" | "other";

/** The left list: every registered source, searchable, with filter chips; a source in the graph selects its node. */
export function SourceFocus({ graph, selected, onSelect }: { graph: LineageGraph | null; selected: string | null; onSelect: (id: string) => void }) {
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<SourceFilter>("all");
  const path = graph && selected ? lineagePath(graph, selected).nodes : new Set<string>();
  const inGraph = new Set(graph?.nodes.map((n) => n.id) ?? []);
  const q = query.trim().toLowerCase();
  const group = (r: SourceRecord): SourceFilter => (r.kind === "formal_source" || r.kind === "formal_dependency" ? "formal" : r.kind === "verification_report" ? "reports" : "other");
  const rows = SOURCE_RECORDS.filter((r) => (filter === "all" || group(r) === filter) && (!q || `${r.title} ${r.sourceId} ${r.kind}`.toLowerCase().includes(q)));
  const theorems = q ? THEOREMS.filter((t) => `${t.name} ${t.plainStatement}`.toLowerCase().includes(q)) : [];
  const count = (f: SourceFilter) => SOURCE_RECORDS.filter((r) => group(r) === f).length;
  return (
    <div className="min-w-0 space-y-2.5">
      <p className="text-2xs font-bold uppercase tracking-[0.16em] text-muted">Sources · focus</p>
      <label className="block">
        <span className="sr-only">Filter sources and theorems</span>
        <input type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Filter sources, theorems…" className="focusable h-9 w-full rounded-lg border border-line-strong/60 bg-bg/70 px-3 text-meta text-fg placeholder:text-muted" />
      </label>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Source kind">
        {(["all", "formal", "reports", "other"] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={cn("focusable rounded-full border px-2 py-0.5 text-2xs font-semibold", filter === f ? "border-accent/50 bg-accent/5 text-accent" : "border-line text-muted")}>
            {f === "all" ? `all ${SOURCE_RECORDS.length}` : `${f} ${count(f)}`}
          </button>
        ))}
      </div>
      <ul className="space-y-2">
        {rows.map((r) => {
          const id = `source:${r.sourceId}`; const local = sourceLocal(r); const on = path.has(id) || selected === id;
          return (
            <li key={r.sourceId}>
              <button type="button" aria-current={selected === id ? "true" : undefined} disabled={!inGraph.has(id)} onClick={() => onSelect(id)}
                className={cn("focusable w-full min-w-0 rounded-lg border px-2.5 py-2 text-left text-meta disabled:cursor-default", on ? "border-accent/60 bg-accent/5" : "border-line/80 bg-bg/50")}>
                <span className="block break-words leading-snug text-fg">{r.title}</span>
                <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-muted">
                  <span>{r.kind.replace(/_/g, " ")}</span>
                  <span className="inline-flex items-center gap-1"><span aria-hidden className={cn("size-1.5 rounded-full", r.externalVerification === "reported" ? "bg-good" : "bg-muted/60")} />external: {r.externalVerification.replace(/_/g, " ")}</span>
                  <span className="inline-flex items-center gap-1"><span aria-hidden className={cn("size-1.5 rounded-full", local.tone === "bad" ? "bg-danger" : local.tone === "good" ? "bg-good" : "bg-muted/60")} />{local.text}</span>
                  {!inGraph.has(id) && <span>not on any recorded lineage</span>}
                </span>
              </button>
            </li>
          );
        })}
        {rows.length === 0 && <li className="text-meta text-muted">No source matches.</li>}
      </ul>
      {theorems.length > 0 && (
        <ul className="space-y-1" aria-label="Matching theorems">
          {theorems.map((t) => (
            <li key={t.name}><button type="button" disabled={!inGraph.has(`theorem:${t.name}`)} onClick={() => onSelect(`theorem:${t.name}`)} className="focusable w-full break-all rounded-md border border-line/70 px-2 py-1 text-left font-mono text-2xs text-muted hover:text-fg">{t.name}</button></li>
          ))}
        </ul>
      )}
      <p className="text-2xs text-muted">Nothing was acquired as bytes; every source is pinned by revision and read through its publisher. Statement review: unreviewed for all {THEOREMS.length} theorems.</p>
    </div>
  );
}

/** The selected node: status chips, relations, the registry's own words for it, source pins behind a disclosure, actions. */
export function NodeInspector({ graph, selected, pathOnly, onPathOnly, onSelect, onOpenResult }: {
  graph: LineageGraph; selected: string | null; pathOnly: boolean; onPathOnly: (on: boolean) => void; onSelect: (id: string) => void; onOpenResult: (runId: string) => void;
}) {
  const node = graph.nodes.find((n) => n.id === selected) ?? null;
  if (!node) return <aside aria-label="Selected node" className="rounded-xl border border-line-strong/45 bg-panel/80 p-4"><p className="text-meta text-muted">Select a node on the ring, the path strip or the source list.</p></aside>;
  const key = node.id.slice(node.kind.length + 1);
  const card = node.kind === "card" ? cardRecord(key) : null;
  const theorem = node.kind === "theorem" ? THEOREMS.find((t) => t.name === key) ?? null : null;
  const hypothesis = node.kind === "hypothesis" ? hypothesisRecord(key) : null;
  const relations = relationsOf(graph, node.id);
  const path = lineagePath(graph, node.id).nodes;
  const sources = [...path].filter((id) => id.startsWith("source:")).map((id) => sourceRecord(id.slice(7))).filter((r): r is SourceRecord => r !== null);
  const runId = node.kind === "run" || node.kind === "report" ? key : null;
  return (
    <aside aria-label="Selected node" className="relative min-w-0 overflow-hidden rounded-xl border border-line-strong/45 bg-gradient-to-b from-panel-2/80 to-panel/85 p-4 before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-gradient-to-r before:from-accent before:via-brand-violet before:to-transparent">
      <div className="flex flex-wrap items-center gap-1.5">
        <p className="mr-auto text-2xs font-bold uppercase tracking-[0.16em] text-muted">Selected node</p>
        <StatusChip tone="neutral">{KIND_WORD[node.kind]}</StatusChip>
        {card && <StatusChip tone={card.decisionStatus === "final" ? "good" : "waiting"}>decision {card.decisionStatus}</StatusChip>}
      </div>
      <h3 className="mt-2 break-words text-base font-semibold text-fg">{card ? card.title : theorem ? <span className="break-all font-mono text-sm">{theorem.name}</span> : node.label}</h3>
      {card && <p className="mt-0.5 font-mono text-2xs text-muted">{card.cardId} → {card.hypothesisIds.join(", ")}</p>}
      <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Status, each independent">
        {statusChips(node.status).map((chip) => <li key={chip.text}><StatusChip tone={TONE[chip.tone]}>{chip.text}</StatusChip></li>)}
      </ul>
      {theorem && <p className="mt-2 text-meta text-fg/90">{theorem.plainStatement}</p>}
      {hypothesis && <p className="mt-2 text-meta text-fg/90">{hypothesis.statement}</p>}

      {card && (
        <>
          <p className="mb-1 mt-3 text-2xs font-bold uppercase tracking-[0.16em] text-muted">Theorems it relies on · declared</p>
          <ul className="space-y-1.5">
            {card.sourceStatements.map((s) => {
              const t = THEOREMS.find((x) => x.name === s.theoremName);
              return (
                <li key={s.theoremName} className="rounded-lg border border-line/80 bg-bg/50 p-2 text-meta">
                  <button type="button" onClick={() => onSelect(`theorem:${s.theoremName}`)} className="focusable break-all rounded text-left font-mono text-2xs text-[#c4b5fd] hover:underline">{s.theoremName}</button>
                  <p className="mt-0.5 text-muted">{s.role}</p>
                  {t && <div className="mt-1 flex flex-wrap gap-1"><StatusChip tone={t.externalVerification === "reported" ? "good" : "neutral"}>external: {t.externalVerification}</StatusChip><StatusChip tone={t.localVerification === "resource_blocked" ? "bad" : "neutral"}>local: {t.localVerification.replace(/_/g, " ")}</StatusChip><StatusChip tone="neutral">statement {t.statementStatus}</StatusChip></div>}
                </li>
              );
            })}
          </ul>
          <p className="mb-1 mt-3 text-2xs font-bold uppercase tracking-[0.16em] text-muted">Decision</p>
          <p className="text-meta text-fg/90">{card.decisionMeans}</p>
        </>
      )}

      <p className="mb-1 mt-3 text-2xs font-bold uppercase tracking-[0.16em] text-muted">Relations · {relations.length}</p>
      <ul className="max-h-56 space-y-1 overflow-y-auto pr-1">
        {relations.map(({ edge, other, direction }, i) => (
          <li key={`${edge.kind}-${other.id}-${i}`} className="flex min-w-0 items-center gap-2 text-meta">
            <svg aria-hidden width="22" height="4" className="shrink-0"><line x1="0" x2="22" y1="2" y2="2" stroke={EDGE_STYLE[edge.basis].stroke} strokeWidth="2" strokeDasharray={EDGE_STYLE[edge.basis].dash} /></svg>
            <span className="shrink-0 text-2xs text-muted">{direction === "out" ? edge.kind : `← ${edge.kind}`}</span>
            <button type="button" onClick={() => onSelect(other.id)} className="focusable min-w-0 truncate rounded text-left text-fg/90 hover:text-accent">{other.label}</button>
            <span className="sr-only">({edge.basis})</span>
          </li>
        ))}
      </ul>

      <p className="mt-3 border-l-2 border-brand-violet pl-2 text-meta text-muted">No proof dependencies have been acquired. The catalog records statements and where they are stated, not proofs, so no theorem → theorem edge is drawn. Local Lean replay is blocked on this host. A finite check cannot confirm or refute RH.</p>
      {sources.length > 0 && (
        <details className="mt-3 border-t border-line pt-2">
          <summary className="focusable cursor-pointer rounded text-meta font-semibold text-muted">Source pins · {sources.length}</summary>
          <ul className="mt-1.5 space-y-1">{sources.map((r) => <li key={r.sourceId} className="break-all font-mono text-2xs text-muted">{r.sourceId}{r.revision ? ` · ${r.revision}` : " · no revision pinned"}</li>)}</ul>
        </details>
      )}
      <details className="mt-2 border-t border-line pt-2">
        <summary className="focusable cursor-pointer rounded text-meta font-semibold text-muted">Identifiers</summary>
        <FactList className="mt-1.5" rows={[{ label: "Node", value: node.id, mono: true }, ...(node.ref ? [{ label: "Read from", value: node.ref, mono: true }] : [])]} />
      </details>
      <div className="mt-3 flex flex-wrap gap-2">
        {runId ? <button type="button" onClick={() => onOpenResult(runId)} className={buttonClass("primary", "sm")}>Open result in Compare</button>
          : <UnavailableAction id="riemann-lineage-open-result" label="Open result in Compare" reason="Select a run or a report to open its result." />}
        <button type="button" aria-pressed={pathOnly} onClick={() => onPathOnly(!pathOnly)} className={buttonClass(pathOnly ? "subtle" : "ghost", "sm")}>{pathOnly ? "Show everything" : "Path only"}</button>
      </div>
    </aside>
  );
}

const SEGMENT_COLOR: Readonly<Record<string, string>> = { queued: "#6f8cff", preflight: "#a78bfa", verify: "#2cefc7", publish: "#e8c47f" };

/** The selected runs' recorded lifecycles on one time scale, and the resource admission from the first run whose report states it. */
export function ExecutionPanel({ graph, selected, lineage }: { graph: LineageGraph; selected: string | null; lineage: RiemannLineageState }) {
  const path = selected ? lineagePath(graph, selected).nodes : new Set<string>();
  const runs = graph.nodes.filter((n) => n.kind === "run" && (selected === n.id || path.has(n.id))).slice(0, 4);
  const { loadRun } = lineage;
  const runKey = runs.map((r) => r.id).join("|");
  React.useEffect(() => { for (const id of runKey ? runKey.split("|") : []) loadRun(id.slice(4)); }, [runKey, loadRun]);
  if (!runs.length) return <EmptyState title="No run on this lineage">Select a hypothesis, an experiment or a run with recorded runs to read their lifecycles. Runs appear once an experiment or computation is started.</EmptyState>;
  const lifecycles = runs.map((r) => {
    const ev = lineage.events[r.id.slice(4)];
    return { node: r, state: ev, life: ev?.phase === "ready" ? lifecycle(ev.value) : null };
  });
  const span = Math.max(1, ...lifecycles.map((l) => l.life?.durationMs ?? 0));
  const admission = lifecycles.map((l) => ({ node: l.node, report: lineage.reports[l.node.id.slice(4)] as RunReadState<ResourceAdmission | null> | undefined })).find((r) => r.report?.phase === "ready" && r.report.value);
  return (
    <div className="space-y-3 px-3.5 pb-3.5">
      <ul className="space-y-3">
        {lifecycles.map(({ node, state, life }) => (
          <li key={node.id} className="grid min-w-0 gap-1.5 sm:grid-cols-[10.5rem_minmax(0,1fr)] sm:items-center">
            <div className="min-w-0">
              <p className="truncate text-meta font-semibold text-fg">{node.label}</p>
              <p className="text-2xs text-muted">{node.status}{life?.startedAt ? ` · ${life.startedAt.slice(11, 19)} UTC` : ""}{life && life.end?.kind === "completed" ? ` · ${(life.durationMs / 1000).toFixed(2)} s` : ""}</p>
            </div>
            {!state || state.phase === "loading" ? <LoadingLine>Reading recorded events.</LoadingLine>
              : state.phase === "unreadable" ? <p className="text-meta text-warm">Events could not be read: {state.reason}</p>
                : !life || !life.segments.length ? <p className="text-meta text-muted">No lifecycle events recorded.</p> : (
                  <div className="relative h-6 min-w-0 rounded-md bg-line/40" role="img" aria-label={`${node.label}: ${life.segments.map((s) => `${s.label} ${((s.to - s.from) / 1000).toFixed(2)} s`).join(", ")}${life.end ? `; ${life.end.kind}${life.end.message ? `: ${life.end.message}` : ""}` : ""}`}>
                    {life.segments.map((s) => (
                      <span key={s.key} className="absolute top-0.5 flex h-5 items-center overflow-hidden rounded px-1.5 text-2xs font-semibold text-bg" title={`${s.label}: ${((s.to - s.from) / 1000).toFixed(3)} s`}
                        style={{ left: `${(100 * s.from) / span}%`, width: `max(4px, ${(100 * (s.to - s.from)) / span}%)`, background: SEGMENT_COLOR[s.key] ?? "#22ccff" }}>{(s.to - s.from) / span > 0.12 ? s.label : ""}</span>
                    ))}
                    {life.end && life.end.kind !== "completed" && (
                      <span className="absolute right-0 top-0 flex h-6 min-w-0 items-center gap-1.5 whitespace-nowrap pl-1 text-2xs text-[#ff7eb6]" style={{ left: `${(100 * life.end.at) / span}%` }}
                        title={`${life.end.kind} after ${life.end.at} ms${life.end.message ? ` — ${life.end.message}` : ""}`}>
                        <span aria-hidden className="font-bold text-danger">✕</span><span className="min-w-0 truncate">{life.end.kind} after {life.end.at} ms{life.end.message ? ` — ${life.end.message}` : ""}</span>
                      </span>
                    )}
                  </div>
                )}
          </li>
        ))}
      </ul>
      <p className="flex justify-between pl-0 text-2xs text-muted sm:pl-[11rem]"><span>0 s</span><span>{(span / 2000).toFixed(2)} s</span><span>{(span / 1000).toFixed(2)} s</span></p>
      {admission?.report?.phase === "ready" && admission.report.value ? (
        <AdmissionBars run={admission.node} admission={admission.report.value} />
      ) : <p className="text-meta text-muted">Resource admission: no report on this lineage states the job&apos;s budget or peak memory.</p>}
    </div>
  );
}

function AdmissionBars({ run, admission }: { run: LineageNode; admission: ResourceAdmission }) {
  const bar = (label: string, used: number | null, limit: number | null, words: string) => (
    <li className="grid min-w-0 gap-1 sm:grid-cols-[10.5rem_minmax(0,1fr)] sm:items-center">
      <span className="text-meta font-semibold text-fg">{label}</span>
      {used !== null && limit !== null && limit > 0 ? (
        <span className="flex min-w-0 items-center gap-2">
          <span className="relative h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-line/70" aria-hidden><span className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${Math.min(100, (100 * used) / limit)}%` }} /></span>
          <span className="shrink-0 text-2xs text-muted">{words}</span>
        </span>
      ) : <span className="text-2xs text-muted">{words}</span>}
    </li>
  );
  const rss = admission.peakRssBytes; const maxRss = admission.maxRssBytes; const wall = admission.wallNs; const maxWall = admission.maxWallSeconds;
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-2xs font-bold uppercase tracking-[0.16em] text-muted">Resource admission · {run.label}</p>
      <ul className="space-y-1.5">
        {bar("Peak memory", rss, maxRss, rss !== null ? `peak RSS ${formatBytesShort(String(Math.round(rss)))}${maxRss !== null ? ` of ${formatBytesShort(String(maxRss))} job budget` : ""}` : "peak RSS not reported")}
        {bar("Wall time", wall !== null ? wall / 1e9 : null, maxWall, wall !== null ? `${(wall / 1e9).toFixed(2)} s${maxWall !== null ? ` of ${maxWall.toLocaleString("en-US")} s budget` : ""}` : "wall time not reported")}
      </ul>
    </div>
  );
}

export function LineageLoading({ state }: { state: RiemannLineageState["state"] }) {
  if (state.phase === "loading") return <div className="px-3.5 pb-3.5"><LoadingLine>Reading the lineage of every hypothesis, theorem record and computation.</LoadingLine></div>;
  if (state.phase === "unreadable") return <div className="px-3.5 pb-3.5"><Notice tone="warning" title="The lineage could not be read">{state.reason}</Notice></div>;
  return null;
}
