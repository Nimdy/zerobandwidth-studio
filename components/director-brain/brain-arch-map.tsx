"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, PANEL_2, SectionLabel, WELL } from "@/components/ui/primitives";
import {
  BRAIN_ARCH_EDGES, BRAIN_ARCH_GROUPS, BRAIN_ARCH_NODES,
  type BrainArchGroupId, type BrainArchNodeId, type BrainArchNodeState, type BrainArchTransition, type BrainArchVisit,
} from "@/lib/director/brain-architecture";

/**
 * THE DIRECTOR'S ARCHITECTURE MAP (Director Brain, 2026-11-30). One drawing serves two views:
 *   - Architecture: the subsystems and the static edges between them, with no turn at all;
 *   - Live Execution: the same drawing with one turn's recorded sequence over it.
 * What a line means is never left to inference: a thin grey line is a static edge (the code can pass work that way); an
 * accent arrow is an OBSERVED transition (two consecutive live events on these subsystems, in this order); a dashed arrow
 * is DERIVED order (an event read off the stored messages after the turn); a violet dashed arrow is an observed transition
 * the static map has no edge for. Step numbers on an arrow are its places in the turn's sequence, so a subsystem visited
 * twice shows both. Nothing pulses or moves on its own. Groups collapse to one box; zoom, pan and fit work by buttons,
 * by dragging and by ctrl/⌘ + wheel (a plain wheel scrolls the page). Below md the drawing is replaced by lists.
 */

/* A node box is a fixed height in the drawing, so a subsystem visited many times names its first steps and says how many more
   follow; every step is in the button's accessible name, the edge's title and the sequence list under the map. */
const stepWords = (steps: readonly number[], shown: number) => steps.length <= shown ? steps.join(", ")
  : `${steps.slice(0, shown).join(", ")} and ${steps.length - shown} more (all in the step list)`;
const COL_W = 236, NODE_W = 196, NODE_H = 70, GAP = 16, TOP = 56, LEFT = 20, GROUP_PAD = 10, BAND_GAP = 70;
const COLUMNS: readonly BrainArchGroupId[] = ["request", "understanding", "memory", "knowledge", "routing", "models", "authority", "execution", "delivery"];
/* Two bands, so the drawing fits a Studio column near full size with readable words: how a turn is understood and routed
   (top), then what models, authority, owners and delivery did with it (bottom). */
const BANDS: readonly (readonly BrainArchGroupId[])[] = [["request", "understanding", "memory", "knowledge", "routing"], ["models", "authority", "execution", "delivery"]];
export const BRAIN_ARCH_STATE_WORDS: Readonly<Record<BrainArchNodeState, { readonly label: string; readonly cls: string; readonly ring: string }>> = {
  idle: { label: "No event in this turn", cls: "text-muted", ring: "var(--color-line-strong)" },
  ok: { label: "Ran", cls: "text-good", ring: "var(--color-good)" },
  changed: { label: "Changed what passed", cls: "text-accent", ring: "var(--color-accent)" },
  withheld: { label: "Withheld or refused", cls: "text-warm", ring: "var(--color-warm)" },
  failed: { label: "Failed", cls: "text-danger", ring: "var(--color-danger)" },
  waiting: { label: "Waited", cls: "text-accent", ring: "var(--color-accent)" },
  unavailable: { label: "Could not run", cls: "text-warm", ring: "var(--color-warm)" },
  bypassed: { label: "Passed by", cls: "text-muted", ring: "var(--color-line-strong)" },
  ambiguous: { label: "Asked (ambiguous)", cls: "text-brand-violet", ring: "var(--color-brand-violet)" },
  "not-captured": { label: "Not captured (recorded-only turn)", cls: "text-muted", ring: "var(--color-line-strong)" },
  "not-instrumented": { label: "Not instrumented: the trace cannot see it", cls: "text-muted", ring: "var(--color-line)" },
};

interface Box { readonly id: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
function layout(collapsed: ReadonlySet<BrainArchGroupId>) {
  const nodes = new Map<BrainArchNodeId, Box>(), groups = new Map<BrainArchGroupId, Box>();
  let top = TOP, width = 0;
  for (const band of BANDS) {
    let bottom = top;
    band.forEach((group, column) => {
      const x = LEFT + column * COL_W, members = BRAIN_ARCH_NODES.filter(node => node.group === group);
      if (collapsed.has(group)) {
        const box = { id: group, x, y: top, w: NODE_W, h: NODE_H };
        groups.set(group, { id: group, x: x - GROUP_PAD, y: top - GROUP_PAD, w: NODE_W + GROUP_PAD * 2, h: NODE_H + GROUP_PAD * 2 });
        for (const node of members) nodes.set(node.id, box);
        bottom = Math.max(bottom, top + NODE_H);
        return;
      }
      members.forEach((node, row) => nodes.set(node.id, { id: node.id, x, y: top + row * (NODE_H + GAP), w: NODE_W, h: NODE_H }));
      const end = top + members.length * (NODE_H + GAP) - GAP;
      groups.set(group, { id: group, x: x - GROUP_PAD, y: top - GROUP_PAD, w: NODE_W + GROUP_PAD * 2, h: end - top + GROUP_PAD * 2 });
      bottom = Math.max(bottom, end);
    });
    width = Math.max(width, LEFT * 2 + band.length * COL_W - (COL_W - NODE_W));
    top = bottom + BAND_GAP + TOP - GROUP_PAD;
  }
  return { nodes, groups, width, height: top - BAND_GAP };
}
function link(a: Box, b: Box, bend = 0): string {
  const forward = b.x >= a.x;
  const x1 = forward ? a.x + a.w : a.x, y1 = a.y + a.h / 2, x2 = forward ? b.x : b.x + b.w, y2 = b.y + b.h / 2;
  if (a === b) return `M${a.x + a.w - 20} ${a.y} C${a.x + a.w + 30} ${a.y - 40} ${a.x + a.w + 30} ${a.y + a.h + 40} ${a.x + a.w - 20} ${a.y + a.h}`;
  const mid = (x1 + x2) / 2;
  return `M${x1} ${y1} C${mid} ${y1 + bend} ${mid} ${y2 + bend} ${x2} ${y2}`;
}
const midpoint = (a: Box, b: Box) => ({ x: (a.x + a.w / 2 + b.x + b.w / 2) / 2, y: (a.y + a.h / 2 + b.y + b.h / 2) / 2 });

export function BrainArchMap({ states, sequence = [], transitions = [], selected, onSelect, collapsed, onToggleGroup, ariaLabel }: {
  /** Null on the Architecture view: no turn, no state. */
  states: Readonly<Record<BrainArchNodeId, BrainArchNodeState>> | null;
  sequence?: readonly BrainArchVisit[];
  transitions?: readonly BrainArchTransition[];
  selected: BrainArchNodeId | null;
  onSelect: (node: BrainArchNodeId) => void;
  collapsed: ReadonlySet<BrainArchGroupId>;
  onToggleGroup: (group: BrainArchGroupId) => void;
  ariaLabel: string;
}) {
  const geometry = useMemo(() => layout(collapsed), [collapsed]);
  const frame = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const fit = useCallback(() => {
    const el = frame.current;
    if (!el) return;
    const k = Math.min(1.25, Math.max(0.35, (el.clientWidth - 8) / geometry.width));
    setView({ k, x: (el.clientWidth - geometry.width * k) / 2, y: 8 });
  }, [geometry.width]);
  /* The frame is as tall as the drawing at its fitted size (bounded), so no half-empty frame and no hidden part. */
  const frameHeight = Math.min(1400, Math.max(320, Math.round(geometry.height * Math.max(view.k, 0.35) + 24)));
  /* It opens at a readable size (never below 90%), panned to its start: Fit shows the whole graph smaller, on request. */
  const readable = useCallback(() => {
    const el = frame.current;
    if (!el) return;
    const fitK = (el.clientWidth - 8) / geometry.width, k = Math.min(1.25, Math.max(0.9, fitK));
    setView({ k, x: fitK >= 0.9 ? (el.clientWidth - geometry.width * k) / 2 : 8, y: 8 });
  }, [geometry.width]);
  useEffect(() => { readable(); }, [readable]);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect(), px = event.clientX - rect.left, py = event.clientY - rect.top;
      setView(now => { const k = Math.min(3, Math.max(0.25, now.k * (event.deltaY < 0 ? 1.12 : 1 / 1.12))); return { k, x: px - (px - now.x) * (k / now.k), y: py - (py - now.y) * (k / now.k) }; });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const zoom = (factor: number) => setView(now => {
    const el = frame.current, cx = (el?.clientWidth ?? 800) / 2, cy = (el?.clientHeight ?? 500) / 2, k = Math.min(3, Math.max(0.25, now.k * factor));
    return { k, x: cx - (cx - now.x) * (k / now.k), y: cy - (cy - now.y) * (k / now.k) };
  });
  const full = () => { const el = frame.current?.parentElement; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen(); else void el.requestFullscreen?.(); };

  const stepsOf = useMemo(() => {
    const map = new Map<BrainArchNodeId, number[]>();
    for (const visit of sequence) map.set(visit.node, [...(map.get(visit.node) ?? []), visit.step]);
    return map;
  }, [sequence]);
  const staticEdges = useMemo(() => {
    const seen = new Set<string>(), out: [Box, Box][] = [];
    for (const [a, b] of BRAIN_ARCH_EDGES) {
      const from = geometry.nodes.get(a)!, to = geometry.nodes.get(b)!;
      if (from === to) continue;
      const key = `${from.id}>${to.id}`;
      if (!seen.has(key)) { seen.add(key); out.push([from, to]); }
    }
    return out;
  }, [geometry]);
  const visibleNodes = BRAIN_ARCH_NODES.filter(node => !collapsed.has(node.group));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ul aria-label="How to read the lines" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <li>Drag to pan; Fit shows the whole graph at once, smaller.</li>
          <li className="flex items-center gap-1.5"><span aria-hidden className="h-px w-6 bg-line-strong" />static edge (architecture)</li>
          {states && <>
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-6 bg-accent" />observed transition (live, in order)</li>
            <li className="flex items-center gap-1.5"><span aria-hidden className="w-6 border-t-2 border-dashed border-accent/70" />order not watched live (an end was recorded after the turn or read off stored messages)</li>
            <li className="flex items-center gap-1.5"><span aria-hidden className="w-6 border-t-2 border-dashed border-brand-violet" />observed, not in the static map</li>
          </>}
        </ul>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Map view">
          <Button size="xs" variant="subtle" onClick={() => zoom(1 / 1.2)} aria-label="Zoom out">−</Button>
          <span className="w-12 text-center text-xs tabular-nums text-muted" aria-live="polite">{Math.round(view.k * 100)}%</span>
          <Button size="xs" variant="subtle" onClick={() => zoom(1.2)} aria-label="Zoom in">+</Button>
          <Button size="xs" variant="subtle" onClick={fit}>Fit</Button>
          <Button size="xs" variant="subtle" onClick={full}>Full screen</Button>
        </div>
      </div>
      <div ref={frame} className={cn(WELL, "relative hidden overflow-hidden md:block")}
        onPointerDown={(event) => { if ((event.target as Element).closest("button")) return; drag.current = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y }; (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); }}
        onPointerMove={(event) => { const d = drag.current; if (d) setView(now => ({ ...now, x: d.vx + event.clientX - d.x, y: d.vy + event.clientY - d.y })); }}
        onPointerUp={() => { drag.current = null; }} style={{ height: frameHeight, cursor: drag.current ? "grabbing" : "grab", touchAction: "none" }}>
        <svg width="100%" height="100%" role="group" aria-label={ariaLabel} className="select-none">
          <defs>
            <marker id="brain-arrow-observed" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="var(--color-accent)" /></marker>
            <marker id="brain-arrow-derived" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="color-mix(in srgb, var(--color-accent) 70%, transparent)" /></marker>
            <marker id="brain-arrow-unmodelled" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="var(--color-brand-violet)" /></marker>
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {COLUMNS.map(group => {
              const box = geometry.groups.get(group)!, meta = BRAIN_ARCH_GROUPS.find(row => row.id === group)!;
              return (
                <g key={group}>
                  <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={14} style={{ fill: "color-mix(in srgb, var(--color-panel-2) 45%, transparent)", stroke: "var(--color-line)", strokeWidth: 1 }} />
                  <foreignObject x={box.x} y={box.y - 40} width={box.w} height={38}>
                    <button type="button" onClick={() => onToggleGroup(group)} aria-expanded={!collapsed.has(group)}
                      className="focusable flex h-full w-full items-end gap-1 px-1 pb-1 text-left text-2xs font-semibold uppercase tracking-wider text-muted hover:text-fg">
                      <span aria-hidden>{collapsed.has(group) ? "▸" : "▾"}</span><span className="whitespace-normal break-words leading-tight">{meta.title}</span>
                    </button>
                  </foreignObject>
                </g>
              );
            })}
            <g aria-hidden="true">
              {staticEdges.map(([a, b]) => <path key={`s-${a.id}-${b.id}`} d={link(a, b)} style={{ fill: "none", stroke: "var(--color-line-strong)", strokeOpacity: 0.55, strokeWidth: 1 }} />)}
              {transitions.map((row, index) => {
                const a = geometry.nodes.get(row.from)!, b = geometry.nodes.get(row.to)!;
                const unmodelled = !row.modelled && row.kind === "observed";
                const stroke = unmodelled ? "var(--color-brand-violet)" : row.kind === "observed" ? "var(--color-accent)" : "color-mix(in srgb, var(--color-accent) 70%, transparent)";
                const bend = ((index % 5) - 2) * 6, m = midpoint(a, b);
                return (
                  <g key={`t-${row.from}-${row.to}-${row.kind}`} data-brain-transition={`${row.from}>${row.to}`} data-kind={row.kind} data-modelled={row.modelled ? "yes" : "no"} data-steps={row.steps.join(",")}>
                    <path d={link(a, b, bend)} markerEnd={`url(#brain-arrow-${unmodelled ? "unmodelled" : row.kind})`}
                      style={{ fill: "none", stroke, strokeWidth: 2, strokeDasharray: row.kind === "derived" || unmodelled ? "6 4" : undefined }} />
                    <text x={m.x} y={m.y + bend - 4} textAnchor="middle" style={{ fill: stroke, fontSize: 11, fontWeight: 600, paintOrder: "stroke", stroke: "var(--color-bg)", strokeWidth: 3 }}>{stepWords(row.steps, 3)}</text>
                    <title>{`${row.kind === "observed" ? "Observed" : "Not watched live"}: steps ${row.steps.join(", ")}${row.modelled ? "" : " (no static edge drawn between these subsystems)"}`}</title>
                  </g>
                );
              })}
            </g>
            {COLUMNS.filter(group => collapsed.has(group)).map(group => {
              const box = geometry.nodes.get(BRAIN_ARCH_NODES.find(node => node.group === group)!.id)!, members = BRAIN_ARCH_NODES.filter(node => node.group === group);
              const lit = members.filter(node => stepsOf.has(node.id));
              return (
                <foreignObject key={`c-${group}`} x={box.x} y={box.y} width={box.w} height={box.h}>
                  <button type="button" onClick={() => onToggleGroup(group)} aria-expanded={false}
                    className={cn(PANEL_2, "focusable flex h-full w-full flex-col justify-center px-2 text-left text-meta text-muted hover:border-accent/60")}>
                    <span className="whitespace-normal break-words text-sm font-semibold text-fg">{members.length} subsystems</span>
                    <span className="whitespace-normal break-words">{lit.length ? `${lit.length} visited in this turn` : "Expand to see them"}</span>
                  </button>
                </foreignObject>
              );
            })}
            {visibleNodes.map(node => {
              const box = geometry.nodes.get(node.id)!, state = states?.[node.id] ?? null, meta = state ? BRAIN_ARCH_STATE_WORDS[state] : null;
              const steps = stepsOf.get(node.id) ?? [];
              const dashed = state === "not-captured" || state === "not-instrumented";
              return (
                <foreignObject key={node.id} x={box.x} y={box.y} width={box.w} height={box.h}>
                  <button type="button" onClick={() => onSelect(node.id)} aria-pressed={selected === node.id} data-brain-arch-node={node.id} data-state={state ?? "static"}
                    aria-label={`${node.title}${meta ? `: ${meta.label}` : ""}${steps.length ? `, steps ${steps.join(", ")}` : ""}`}
                    className={cn("focusable flex h-full w-full flex-col justify-center rounded-lg bg-panel px-2 text-left", selected === node.id && "bg-accent/10")}
                    style={{ border: `${state && state !== "idle" && !dashed ? 2 : 1}px ${dashed ? "dashed" : "solid"} ${meta?.ring ?? "var(--color-line-strong)"}` }}>
                    <span className="whitespace-normal break-words text-[13px] font-semibold leading-tight text-fg">{node.title}</span>
                    {meta && <span className={cn("whitespace-normal break-words text-2xs leading-tight", meta.cls)}>{meta.label}{steps.length ? ` · step${steps.length === 1 ? "" : "s"} ${stepWords(steps, 4)}` : ""}</span>}
                    {!meta && <span className="whitespace-normal break-words text-2xs leading-tight text-muted">{node.events.length ? "instrumented" : "not instrumented"}</span>}
                  </button>
                </foreignObject>
              );
            })}
          </g>
        </svg>
      </div>
      {/* Below md: the same subsystems as lists, by group. */}
      <div className="grid gap-3 md:hidden">
        {COLUMNS.map(group => (
          <section key={group} aria-label={BRAIN_ARCH_GROUPS.find(row => row.id === group)!.title} className="min-w-0">
            <SectionLabel as="h3">{BRAIN_ARCH_GROUPS.find(row => row.id === group)!.title}</SectionLabel>
            <ul className="mt-1 grid gap-1">
              {BRAIN_ARCH_NODES.filter(node => node.group === group).map(node => {
                const state = states?.[node.id] ?? null, steps = stepsOf.get(node.id) ?? [];
                return (
                  <li key={node.id}>
                    <button type="button" aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}
                      className={cn("focusable w-full rounded-md border border-line px-2 py-1.5 text-left hover:bg-panel-2/60", selected === node.id && "bg-accent/10")}>
                      <span className="block whitespace-normal break-words text-sm font-semibold text-fg">{node.title}</span>
                      {state && <span className={cn("block whitespace-normal break-words text-meta", BRAIN_ARCH_STATE_WORDS[state].cls)}>{BRAIN_ARCH_STATE_WORDS[state].label}{steps.length ? ` · steps ${steps.join(", ")}` : ""}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
