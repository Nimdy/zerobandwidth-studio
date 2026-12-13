"use client";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { BRAIN_ARCH_GROUPS, BRAIN_ARCH_NODES, BRAIN_ARCH_UNINSTRUMENTED, brainArchNode, type BrainArchGroupId, type BrainArchNodeId } from "@/lib/director/brain-architecture";
import { BRAIN_ARCH_ORDER, brainArchGroupOf } from "@/lib/director/brain-arch-layout";
import type { BrainStep } from "@/lib/director/brain-execution";
import {
  BRAIN_REGIONS, BRAIN_REGION_COLOR, BRAIN_RING, BRAIN_RING_NODES, brainRegionAnchor, brainRegionLabel, brainRegionSector, brainRingRegionLinks, brainRingTrack,
  type BrainRegionId,
} from "@/lib/director/brain-ring";

/**
 * THE DIRECTOR, DRAWN (Director Brain, 2026-12-01). The eight regions of the Director round a ring in the order a turn
 * meets them, the artist's request at the core. At rest it is the architecture: select a region to see its parts and only
 * its connections, or a part to see only its own. With a turn it is that turn: the regions it reached light by how often,
 * and its recorded path is drawn step by step up to the replay position, the newest step bright and the older ones fading.
 *
 * MOTION IS EVENTS. Nothing moves on its own: a pulse travels the newest transition only when replay or a live turn adds a
 * step, and not at all when the browser asks for reduced motion. The path is solid where both steps were observed live and
 * dashed where the order is the stored one; architecture connections are dotted and never drawn as the turn's path.
 */

const groupTitle = (id: BrainArchGroupId) => BRAIN_ARCH_GROUPS.find(group => group.id === id)!.title;
const membersOf = (region: BrainArchGroupId) => BRAIN_ARCH_ORDER.filter(id => brainArchGroupOf(id) === region);
const REGION_LINKS = brainRingRegionLinks();

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function BrainRing({ steps, active, moving, selectedRegion, selectedNode, onSelectRegion, onSelectNode, core, compact = false }: {
  /** The selected turn's steps (every one recorded), or null at rest. */
  steps: readonly BrainStep[] | null;
  /** How many steps are shown (replay's position, 1-based count); null: the whole turn. */
  active: number | null;
  /** A step was just added by replay or a live event: animate the newest transition. */
  moving: boolean;
  selectedRegion: BrainArchGroupId | null;
  selectedNode: BrainArchNodeId | null;
  onSelectRegion: (region: BrainArchGroupId | null) => void;
  onSelectNode: (node: BrainArchNodeId) => void;
  core: ReactNode;
  compact?: boolean;
}) {
  const reduced = useReducedMotion();
  const shown = steps ? steps.slice(0, active ?? steps.length) : [];
  const current = shown.at(-1) ?? null;
  const visits = new Map<BrainArchGroupId, number>(), touched = new Set<BrainArchNodeId>();
  for (const step of shown) { const region = brainArchGroupOf(step.node); visits.set(region, (visits.get(region) ?? 0) + 1); touched.add(step.node); }
  const inTurn = !!steps;
  const focusRegion = selectedNode ? brainArchGroupOf(selectedNode) : selectedRegion;

  /* Architecture connections: only the selected part's own, else only the selected region's. */
  const node = selectedNode ? brainArchNode(selectedNode) : null;
  const nodeLinks = node ? [
    ...node.dependsOn.map(dep => ({ from: dep, to: node.id, dir: "in" as const })),
    ...BRAIN_ARCH_NODES.filter(row => row.dependsOn.includes(node.id)).map(row => ({ from: node.id, to: row.id, dir: "out" as const })),
  ] : [];
  const regionLinks = !node && selectedRegion ? REGION_LINKS.filter(link => link.from === selectedRegion || link.to === selectedRegion) : [];

  const sectorOpacity = (region: BrainRegionId) => {
    if (focusRegion === region) return 0.42;
    if (!inTurn) return focusRegion ? 0.08 : 0.16;
    const n = visits.get(region) ?? 0;
    if (current && brainArchGroupOf(current.node) === region) return 0.5;
    return n ? Math.min(0.36, 0.16 + n * 0.04) : 0.05;
  };

  return (
    <div className="relative mx-auto aspect-square h-full max-h-full max-w-full select-none" data-brain-ring="" data-brain-ring-steps={shown.length}>
      <svg viewBox={`0 0 ${BRAIN_RING.size} ${BRAIN_RING.size}`} className="absolute inset-0 size-full" aria-hidden>
        <defs>
          <radialGradient id="brain-core-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--color-accent)" stopOpacity={inTurn ? 0.12 : 0.07} />
            <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0" />
          </radialGradient>
          {[...BRAIN_REGIONS, "request" as const].map(region => (
            <marker key={region} id={`brain-ring-arrow-${region}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" fill={BRAIN_REGION_COLOR[region]} />
            </marker>
          ))}
          <marker id="brain-ring-arrow-in" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="var(--color-accent)" /></marker>
          <marker id="brain-ring-arrow-out" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="var(--color-brand-violet)" /></marker>
          <style>{`@keyframes brain-ring-pulse { from { r: 13; opacity: .9 } to { r: 34; opacity: 0 } } .brain-ring-pulse { animation: brain-ring-pulse 1.1s ease-out 1 both }`}</style>
        </defs>

        <circle cx={BRAIN_RING.cx} cy={BRAIN_RING.cy} r={BRAIN_RING.inner - 8} fill="url(#brain-core-glow)" />
        <circle cx={BRAIN_RING.cx} cy={BRAIN_RING.cy} r={BRAIN_RING.core} fill="var(--color-bg)" fillOpacity={0.55} stroke="var(--color-line)" strokeWidth={1.5} />
        <circle cx={BRAIN_RING.cx} cy={BRAIN_RING.cy} r={BRAIN_RING.path} fill="none" stroke="var(--color-line)" strokeOpacity={0.45} strokeWidth={1} />
        <circle cx={BRAIN_RING.cx} cy={BRAIN_RING.cy} r={BRAIN_RING.architecture} fill="none" stroke="var(--color-line)" strokeOpacity={0.3} strokeDasharray="1 9" strokeLinecap="round" />

        {BRAIN_REGIONS.map(region => (
          <path key={region} d={brainRegionSector(region, focusRegion === region ? 6 : 0)} fill={BRAIN_REGION_COLOR[region]} fillOpacity={sectorOpacity(region)}
            stroke={BRAIN_REGION_COLOR[region]} strokeOpacity={focusRegion === region ? 0.95 : inTurn && !visits.get(region) ? 0.25 : 0.55} strokeWidth={focusRegion === region ? 2.5 : 1.25}
            className="cursor-pointer transition-[fill-opacity,stroke-opacity] duration-300" style={{ pointerEvents: "all" }}
            onClick={() => onSelectRegion(selectedRegion === region && !selectedNode ? null : region)} data-brain-ring-sector={region} />
        ))}

        {/* Architecture: dotted, only the selection's own. */}
        {regionLinks.map(link => {
          const dir = link.to === selectedRegion ? "in" : "out";
          return <path key={`${link.from}>${link.to}`} d={brainRingTrack(brainRegionAnchor(link.from), brainRegionAnchor(link.to), BRAIN_RING.architecture)} fill="none"
            stroke={dir === "in" ? "var(--color-accent)" : "var(--color-brand-violet)"} strokeWidth={1.5 + Math.min(3, link.pairs.length * 0.6)} strokeDasharray="1 7" strokeLinecap="round"
            markerEnd={`url(#brain-ring-arrow-${dir})`} opacity={0.9} data-brain-ring-link={`${link.from}>${link.to}`} />;
        })}
        {nodeLinks.map(link => (
          <path key={`${link.from}>${link.to}`} d={brainRingTrack(BRAIN_RING_NODES[link.from], BRAIN_RING_NODES[link.to], BRAIN_RING.architecture)} fill="none"
            stroke={link.dir === "in" ? "var(--color-accent)" : "var(--color-brand-violet)"} strokeWidth={2} strokeDasharray="1 6" strokeLinecap="round"
            markerEnd={`url(#brain-ring-arrow-${link.dir})`} data-brain-ring-link={`${link.from}>${link.to}`} />
        ))}

        {/* The turn: its recorded path up to the replay position, the newest transition bright. */}
        {shown.map((step, index) => {
          if (index === 0) return null;
          const prev = shown[index - 1], age = shown.length - 1 - index, region = brainArchGroupOf(step.node);
          const observed = prev.basis === "observed" && step.basis === "observed";
          const d = prev.node === step.node ? null : brainRingTrack(BRAIN_RING_NODES[prev.node], BRAIN_RING_NODES[step.node], BRAIN_RING.path);
          if (!d) return null;
          const newest = age === 0 && active !== null;
          return (
            <g key={`t${step.step}`} data-brain-ring-transition={`${prev.step}>${step.step}`} data-brain-ring-order={observed ? "observed" : "stored"}>
              <path d={d} fill="none" stroke={BRAIN_REGION_COLOR[region]} strokeWidth={newest ? 3.5 : 2} strokeDasharray={observed ? undefined : "7 6"} strokeLinecap="round"
                opacity={active === null ? 0.32 : newest ? 1 : Math.max(0.1, 0.55 - age * 0.07)} markerEnd={newest ? `url(#brain-ring-arrow-${region})` : undefined} />
              {newest && moving && !reduced && (
                <circle r={7} fill={BRAIN_REGION_COLOR[region]} key={`m${step.step}`}>
                  <animateMotion dur="0.8s" fill="freeze" path={d} />
                </circle>
              )}
            </g>
          );
        })}

        {/* The parts: a point each on its region's arc. */}
        {BRAIN_ARCH_NODES.filter(row => row.group !== "request").map(row => {
          const p = BRAIN_RING_NODES[row.id], region = row.group, isCurrent = current?.node === row.id, isSelected = selectedNode === row.id;
          const lit = touched.has(row.id), number = focusRegion === region && !compact ? membersOf(region).indexOf(row.id) + 1 : 0;
          return (
            <g key={row.id} className="cursor-pointer" onClick={() => onSelectNode(row.id)} data-brain-ring-node={row.id} data-brain-ring-node-state={isCurrent ? "current" : lit ? "reached" : "rest"}>
              {isCurrent && moving && !reduced && <circle key={`p${current?.step}`} cx={p.x} cy={p.y} r={13} fill="none" stroke={BRAIN_REGION_COLOR[region]} strokeWidth={2.5} className="brain-ring-pulse" />}
              <circle cx={p.x} cy={p.y} r={isCurrent || isSelected ? 13 : 9} fill={lit || isSelected ? BRAIN_REGION_COLOR[region] : "var(--color-bg)"}
                stroke={isSelected ? "var(--color-fg)" : BRAIN_REGION_COLOR[region]} strokeWidth={isSelected ? 3 : 2} strokeDasharray={BRAIN_ARCH_UNINSTRUMENTED.has(row.id) ? "3 3" : undefined}
                opacity={inTurn && !lit && !isSelected && focusRegion !== region ? 0.45 : 1} />
              {number > 0 && <text x={p.x + (p.x - BRAIN_RING.cx) * 0.12} y={p.y + (p.y - BRAIN_RING.cy) * 0.12} textAnchor="middle" dominantBaseline="central" fontSize={20} fontWeight={700} fill="var(--color-fg)">{number}</text>}
            </g>
          );
        })}
        <circle cx={BRAIN_RING_NODES.request.x} cy={BRAIN_RING_NODES.request.y} r={current?.node === "request" ? 12 : 8} fill={touched.has("request") ? "var(--color-fg)" : "var(--color-bg)"} stroke="var(--color-fg)" strokeWidth={2}
          className="cursor-pointer" onClick={() => onSelectNode("request")} data-brain-ring-node="request" />
      </svg>

      {/* The regions' names, at reading size, outside the ring. */}
      {!compact && BRAIN_REGIONS.map(region => {
        const at = brainRegionLabel(region), n = visits.get(region) ?? 0, on = focusRegion === region;
        return (
          <button key={region} type="button" onClick={() => onSelectRegion(selectedRegion === region && !selectedNode ? null : region)} aria-pressed={on} data-brain-ring-region={region}
            className={cn("focusable absolute rounded-md px-2 py-1 text-left transition-opacity", at.align === "middle" ? "w-[16rem]" : "w-[11.5rem]", on ? "opacity-100" : inTurn && !n ? "opacity-55 hover:opacity-100" : "opacity-95 hover:opacity-100")}
            style={{ left: `${at.x / 10}%`, top: `${at.y / 10}%`,
              transform: `translate(${at.align === "start" ? "0" : at.align === "end" ? "-100%" : "-50%"}, ${at.baseline === "top" ? "0" : at.baseline === "bottom" ? "-100%" : "-50%"})`,
              textAlign: at.align === "start" ? "left" : at.align === "end" ? "right" : "center" }}>
            <span className={cn("flex items-center gap-2 text-sm font-semibold leading-5 text-fg", at.align === "end" && "flex-row-reverse", at.align === "middle" && "justify-center")}>
              <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: BRAIN_REGION_COLOR[region] }} />
              <span>{groupTitle(region)}</span>
            </span>
            <span className="mt-0.5 block text-xs leading-4 text-muted">
              {inTurn ? (n ? `reached ${n === 1 ? "once" : `${n} times`}` : "not reached in this turn") : `${membersOf(region).length} part${membersOf(region).length === 1 ? "" : "s"}`}
            </span>
          </button>
        );
      })}

      {/* The core: the request, and what is happening now. */}
      <div className="absolute left-1/2 top-1/2 flex size-[30%] -translate-x-1/2 -translate-y-1/2 flex-col items-center overflow-y-auto text-center [overflow-wrap:anywhere]" data-brain-ring-core="">
        {/* Centred with auto margins, not justify-center, so a long core's start is never pushed out of reach. */}
        <div className="my-auto w-full">{core}</div>
      </div>
    </div>
  );
}
