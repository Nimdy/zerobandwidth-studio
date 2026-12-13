"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button, Segmented, Heading } from "@/components/ui/primitives";
import { BrainArchMap } from "@/components/director-brain/brain-arch-map";
import { BrainCopy } from "@/components/director-brain/brain-copy";
import { BRAIN_LABEL, BRAIN_MONO, BrainBar, BrainFacts, BrainNote, BrainSection, BrainStatus } from "@/components/director-brain/brain-ui";
import { BrainPaneScroll, BrainWorkspace } from "@/components/director-brain/brain-workspace";
import {
  BRAIN_ARCH_EDGES, BRAIN_ARCH_GROUPS, BRAIN_ARCH_LIVE_ONLY, BRAIN_ARCH_NODES, BRAIN_ARCH_UNINSTRUMENTED, brainArchNode, brainTraceNodeSubsystems,
  type BrainArchGroupId, type BrainArchNodeId, type BrainArchNodeState,
} from "@/lib/director/brain-architecture";
import {
  BRAIN_ARCH_ORDER, brainArchGroupOf, brainArchInnerEdges, brainArchLinks, brainArchPath, brainArchRoute, brainArchRows,
  type BrainArchRowBox, type BrainArchRowKey,
} from "@/lib/director/brain-arch-layout";
import { DIRECTOR_TRACE_NODES, directorTraceNode } from "@/lib/director/turn-trace";

/**
 * THE ARCHITECTURE VIEW (Director Brain redesign, 2026-12-01): how the Director is built, understandable with no turn
 * selected. Progressive disclosure: nine groups in reading order, each expandable into its real subsystems; the static
 * dependencies are drawn as routed connections in a gutter beside the rows (never across a row's text), aggregated to
 * what is visible. Selecting a group or subsystem lights its own connections (what feeds it, what reads it) and dims the
 * rest; its detail says what it does, its modules, inputs, outputs, dependencies, limits and how the trace records it.
 * The complete 34-subsystem dependency graph stays as an advanced view, and the recording map says honestly how the
 * twenty older trace nodes map onto the subsystems.
 */

const groupMeta = (id: BrainArchGroupId) => BRAIN_ARCH_GROUPS.find(row => row.id === id)!;
const membersOf = (group: BrainArchGroupId) => BRAIN_ARCH_ORDER.filter(id => brainArchGroupOf(id) === group);
const readBy = (id: BrainArchNodeId) => BRAIN_ARCH_NODES.filter(row => row.dependsOn.includes(id)).map(row => row.id);
const rowTitle = (key: BrainArchRowKey) => key.startsWith("node:") ? brainArchNode(key.slice(5) as BrainArchNodeId).title : groupMeta(key.slice(6) as BrainArchGroupId).title;
const nodeKey = (id: BrainArchNodeId): BrainArchRowKey => `node:${id}`;
const groupKey = (id: BrainArchGroupId): BrainArchRowKey => `group:${id}`;

export function brainArchNodeText(id: BrainArchNodeId): string {
  const node = brainArchNode(id), group = groupMeta(node.group);
  return [
    `${node.title} (${group.title})`, node.about,
    `Modules: ${node.owners.join(", ")}`,
    `Inputs: ${node.inputs.join("; ") || "none"}`, `Outputs: ${node.outputs.join("; ") || "none"}`,
    `Reads from: ${node.dependsOn.map(dep => brainArchNode(dep).title).join(", ") || "nothing upstream"}`,
    `Read by: ${readBy(id).map(row => brainArchNode(row).title).join(", ") || "nothing downstream"}`,
    `Trace: ${node.events.length ? node.events.map(rule => `${rule.node}${rule.kinds ? ` (${rule.kinds.join(", ")})` : ""}`).join("; ") : "not instrumented: no recorded event lands here"}`,
    ...(node.limits.length ? [`Known limits: ${node.limits.join(" ")}`] : []),
  ].join("\n");
}
function groupText(id: BrainArchGroupId): string {
  const meta = groupMeta(id), members = membersOf(id);
  const incoming = BRAIN_ARCH_EDGES.filter(([a, b]) => brainArchGroupOf(b) === id && brainArchGroupOf(a) !== id);
  const outgoing = BRAIN_ARCH_EDGES.filter(([a, b]) => brainArchGroupOf(a) === id && brainArchGroupOf(b) !== id);
  return [
    `${meta.title}: ${meta.about}`,
    `Subsystems: ${members.map(row => brainArchNode(row).title).join(", ")}`,
    `Takes work from: ${incoming.map(([a, b]) => `${brainArchNode(a).title} → ${brainArchNode(b).title}`).join("; ") || "nothing outside the group"}`,
    `Hands work to: ${outgoing.map(([a, b]) => `${brainArchNode(a).title} → ${brainArchNode(b).title}`).join("; ") || "nothing outside the group"}`,
  ].join("\n");
}

/* ── the layered map ─────────────────────────────────────────────────────────────────────────────────────────────── */

const LANE_GAP = 9, GUTTER_MIN = 64, GUTTER_PAD = 22;
const STATE_WORDS: Partial<Record<BrainArchNodeState, { readonly label: string; readonly tone: "good" | "accent" | "warm" | "danger" | "violet" | "muted"; readonly glyph: "check" | "delta" | "bar" | "cross" | "clock" | "slash" | "arrow" | "question" | "dots" }>> = {
  ok: { label: "Ran", tone: "good", glyph: "check" }, changed: { label: "Changed", tone: "accent", glyph: "delta" }, withheld: { label: "Withheld", tone: "warm", glyph: "bar" },
  failed: { label: "Failed", tone: "danger", glyph: "cross" }, waiting: { label: "Waited", tone: "accent", glyph: "clock" }, unavailable: { label: "Unavailable", tone: "warm", glyph: "slash" },
  bypassed: { label: "Passed by", tone: "muted", glyph: "arrow" }, ambiguous: { label: "Ambiguous", tone: "violet", glyph: "question" }, "not-captured": { label: "Not captured", tone: "muted", glyph: "dots" },
};

export function BrainArchLayered({ expanded, onToggle, selected, onSelect, focus, states = null, steps = null }: {
  expanded: ReadonlySet<BrainArchGroupId>;
  onToggle: (group: BrainArchGroupId) => void;
  selected: BrainArchRowKey | null;
  onSelect: (key: BrainArchRowKey) => void;
  focus: "selection" | "all";
  /** A turn's subsystem states and step numbers, when the map is drawn under a turn. */
  states?: Readonly<Record<BrainArchNodeId, BrainArchNodeState>> | null;
  steps?: ReadonlyMap<BrainArchNodeId, readonly number[]> | null;
}) {
  const rows = useMemo(() => brainArchRows(expanded), [expanded]);
  const links = useMemo(() => brainArchLinks(expanded), [expanded]);
  const listRef = useRef<HTMLOListElement>(null);
  const rowRefs = useRef(new Map<BrainArchRowKey, HTMLElement>());
  const buttonRefs = useRef(new Map<BrainArchRowKey, HTMLButtonElement>());
  const [boxes, setBoxes] = useState<readonly BrainArchRowBox[]>([]);
  const [height, setHeight] = useState(0);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const next = rows.map(row => { const el = rowRefs.current.get(row.key); return el ? { key: row.key, top: el.offsetTop, height: el.offsetHeight } : null; }).filter((box): box is BrainArchRowBox => !!box);
      setBoxes(now => now.length === next.length && now.every((box, i) => box.key === next[i].key && box.top === next[i].top && box.height === next[i].height) ? now : next);
      setHeight(list.offsetHeight);
      setWidth(list.offsetWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [rows]);
  const routing = useMemo(() => brainArchRoute(links, boxes), [links, boxes]);
  /* On a narrow screen the lanes would take a third of the width: the connections are listed in each part's detail instead. */
  const compact = width > 0 && width < 600;
  const gutter = compact ? 0 : Math.max(GUTTER_MIN, GUTTER_PAD + routing.lanes * LANE_GAP + 10);
  const portX = gutter - 4;

  /* What the selection touches: the rows that feed it and the rows that read it. */
  const touching = (key: BrainArchRowKey) => routing.routes.filter(route => route.link.from === key || route.link.to === key);
  const feeds = new Set(selected ? touching(selected).filter(route => route.link.to === selected).map(route => route.link.from) : []);
  const reads = new Set(selected ? touching(selected).filter(route => route.link.from === selected).map(route => route.link.to) : []);
  const tone = (route: (typeof routing.routes)[number]) => !selected ? "rest" : route.link.to === selected ? "in" : route.link.from === selected ? "out" : "other";

  const onKey = (key: BrainArchRowKey, group: BrainArchGroupId, event: KeyboardEvent<HTMLButtonElement>) => {
    const index = rows.findIndex(row => row.key === key);
    const move = (to: number) => { const row = rows[to]; if (row) { event.preventDefault(); buttonRefs.current.get(row.key)?.focus(); } };
    if (event.key === "ArrowDown") move(index + 1);
    else if (event.key === "ArrowUp") move(index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(rows.length - 1);
    else if (event.key === "ArrowRight" && key.startsWith("group:") && !expanded.has(group)) { event.preventDefault(); onToggle(group); }
    else if (event.key === "ArrowLeft") {
      if (key.startsWith("group:") && expanded.has(group)) { event.preventDefault(); onToggle(group); }
      else if (key.startsWith("node:")) move(rows.findIndex(row => row.key === groupKey(group)));
    }
  };
  const tabKey = selected && rows.some(row => row.key === selected) ? selected : rows[0]?.key;

  return (
    <div className="relative min-w-0" data-brain-arch-layered="" data-brain-arch-compact={compact ? "" : undefined}>
      {compact && <p className="mb-3 text-xs leading-5 text-muted">On a narrow screen the connections are not drawn: each part&apos;s Detail lists what it reads from and what reads it.</p>}
      {!compact && <svg aria-hidden className="pointer-events-none absolute left-0 top-0" width={gutter} height={Math.max(height, 1)} data-brain-arch-lanes={routing.lanes}>
        <defs>
          {(["rest", "in", "out", "other"] as const).map(kind => (
            <marker key={kind} id={`brain-arch-arrow-${kind}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 L8 4 L0 8 z" fill={kind === "in" ? "var(--color-accent)" : kind === "out" ? "var(--color-brand-violet)" : "var(--color-line-strong)"} />
            </marker>
          ))}
        </defs>
        {/* Unselected routes first, so the selection's draw on top. */}
        {[...routing.routes].sort((a, b) => (tone(a) === "other" || tone(a) === "rest" ? 0 : 1) - (tone(b) === "other" || tone(b) === "rest" ? 0 : 1)).map(route => {
          const kind = tone(route);
          if (kind === "other" && focus === "selection") return null;
          return (
            <path key={route.link.id} d={brainArchPath(route, portX, LANE_GAP)} fill="none" markerEnd={`url(#brain-arch-arrow-${kind})`}
              stroke={kind === "in" ? "var(--color-accent)" : kind === "out" ? "var(--color-brand-violet)" : "var(--color-line-strong)"}
              strokeWidth={kind === "in" || kind === "out" ? 2 : 1.25} strokeDasharray={route.backward ? "5 4" : undefined}
              opacity={kind === "other" ? 0.16 : kind === "rest" ? 0.75 : 1} data-brain-arch-link={route.link.id} data-brain-arch-link-tone={kind} />
          );
        })}
        {boxes.map(box => <line key={box.key} x1={portX} x2={portX} y1={box.top + 8} y2={box.top + box.height - 8} stroke="var(--color-line)" strokeWidth={2} strokeLinecap="round" />)}
      </svg>}
      <ol ref={listRef} role="tree" aria-label="The Director's architecture, groups in reading order" className="relative space-y-1.5" style={{ paddingLeft: gutter }}>
        {rows.map(row => {
          const key = row.key, isGroup = row.kind === "group", meta = groupMeta(row.group), on = selected === key;
          const node = row.node ? brainArchNode(row.node) : null;
          const members = membersOf(row.group);
          const state = node && states ? states[node.id] : null;
          const nodeSteps = node && steps ? steps.get(node.id) : undefined;
          const groupSteps = isGroup && steps && !expanded.has(row.group) ? members.flatMap(id => steps.get(id) ?? []).sort((a, b) => a - b) : [];
          const relation = feeds.has(key) ? "feeds" : reads.has(key) ? "reads" : null;
          return (
            <li key={key} ref={(el) => { if (el) rowRefs.current.set(key, el); else rowRefs.current.delete(key); }} role="none" data-brain-arch-row={key}
              className={cn("relative rounded-lg transition-colors", isGroup ? "bg-panel-2/35" : "ml-4 bg-panel-2/15",
                on ? "ring-1 ring-accent/70 bg-accent/5" : relation === "feeds" ? "ring-1 ring-accent/30" : relation === "reads" ? "ring-1 ring-brand-violet/40" : "",
                selected && !on && !relation && focus === "selection" && "opacity-70")}>
              <div className="flex items-start gap-2 px-3 py-2.5">
                {isGroup && (
                  <button type="button" aria-label={`${expanded.has(row.group) ? "Collapse" : "Expand"} ${meta.title}`} aria-expanded={expanded.has(row.group)} tabIndex={-1}
                    onClick={() => onToggle(row.group)} data-brain-arch-toggle={row.group}
                    className="focusable mt-0.5 flex size-6 shrink-0 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-fg">
                    <span aria-hidden className={cn("text-xs transition-transform", expanded.has(row.group) && "rotate-90")}>▸</span>
                  </button>
                )}
                <button type="button" role="treeitem" aria-selected={on} aria-expanded={isGroup ? expanded.has(row.group) : undefined} aria-level={isGroup ? 1 : 2}
                  ref={(el) => { if (el) buttonRefs.current.set(key, el); else buttonRefs.current.delete(key); }} tabIndex={tabKey === key ? 0 : -1}
                  onClick={() => onSelect(key)} onKeyDown={(event) => onKey(key, row.group, event)} data-brain-arch-select={key}
                  className="focusable min-w-0 flex-1 rounded text-left">
                  <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                    {isGroup && <span className="font-mono text-xs tabular-nums text-muted">{String(row.groupIndex).padStart(2, "0")}</span>}
                    <span className={cn("font-semibold tracking-tight text-fg", isGroup ? "text-base" : "text-sm")}>{isGroup ? meta.title : node!.title}</span>
                    {relation === "feeds" && <BrainStatus tone="accent" glyph="arrow">feeds the selection</BrainStatus>}
                    {relation === "reads" && <BrainStatus tone="violet" glyph="arrow">reads the selection</BrainStatus>}
                    {state && STATE_WORDS[state] && <BrainStatus tone={STATE_WORDS[state]!.tone} glyph={STATE_WORDS[state]!.glyph}>{STATE_WORDS[state]!.label}</BrainStatus>}
                    {nodeSteps?.length ? <span className="text-xs text-accent">{`step${nodeSteps.length === 1 ? "" : "s"} ${nodeSteps.join(", ")}`}</span> : null}
                    {groupSteps.length ? <span className="text-xs text-accent">{`step${groupSteps.length === 1 ? "" : "s"} ${groupSteps.join(", ")}`}</span> : null}
                  </span>
                  <span className={cn("mt-1 block break-words leading-6 text-muted", isGroup ? "text-sm" : "text-xs leading-5")}>{isGroup ? meta.about : node!.about}</span>
                  {isGroup ? (
                    <span className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-muted">{`${members.length} subsystem${members.length === 1 ? "" : "s"}:`}</span>
                      {members.map(id => (
                        <span key={id} className={cn("rounded-md border px-1.5 py-0.5 text-xs", BRAIN_ARCH_UNINSTRUMENTED.has(id) ? "border-dashed border-line-strong/60 text-muted" : "border-line bg-bg/40 text-fg")}>
                          {brainArchNode(id).title}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      {BRAIN_ARCH_UNINSTRUMENTED.has(node!.id) ? <BrainStatus tone="muted" glyph="ring">records no event</BrainStatus> : <BrainStatus tone="good" glyph="dot">records trace events</BrainStatus>}
                      {BRAIN_ARCH_LIVE_ONLY.has(node!.id) && <BrainStatus tone="accent" glyph="dot">seen only by a live capture</BrainStatus>}
                    </span>
                  )}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ── the detail ──────────────────────────────────────────────────────────────────────────────────────────────────── */

function NodeLink({ id, onSelect }: { id: BrainArchNodeId; onSelect: (key: BrainArchRowKey) => void }) {
  return <button type="button" className="focusable rounded text-left text-sm text-accent underline-offset-2 hover:underline" onClick={() => onSelect(nodeKey(id))} data-brain-arch-related={id}>{brainArchNode(id).title}</button>;
}
const List = ({ items }: { items: readonly ReactNode[] }) => items.length
  ? <ul className="space-y-1">{items.map((item, index) => <li key={index} className="flex gap-2 text-sm leading-6"><span aria-hidden className="text-muted">·</span><span className="min-w-0 break-words">{item}</span></li>)}</ul>
  : <p className="text-sm text-muted">None.</p>;

export function BrainArchNodeDetail({ id, onSelect }: { id: BrainArchNodeId; onSelect: (key: BrainArchRowKey) => void }) {
  const node = brainArchNode(id), group = groupMeta(node.group), users = readBy(id);
  return (
    <div className="space-y-5" data-brain-arch-detail={id}>
      <div className="space-y-2">
        <p className={BRAIN_LABEL}>{group.title}</p>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <Heading as="h3" className="min-w-0 break-words text-fg">{node.title}</Heading>
          <BrainCopy text={brainArchNodeText(id)} label="Copy subsystem" />
        </div>
        <p className="break-words text-sm leading-6 text-fg">{node.about}</p>
        <div className="flex flex-wrap gap-1.5">
          {node.events.length ? <BrainStatus tone="good" glyph="dot">records trace events</BrainStatus> : <BrainStatus tone="muted" glyph="ring">records no event of its own</BrainStatus>}
          {BRAIN_ARCH_LIVE_ONLY.has(id) && <BrainStatus tone="accent" glyph="dot">seen only by a live capture</BrainStatus>}
        </div>
      </div>
      <BrainSection title="Reads from" sub="Static dependencies: the code can pass work this way. They say nothing about any particular turn.">
        <List items={node.dependsOn.map(dep => <NodeLink key={dep} id={dep} onSelect={onSelect} />)} />
      </BrainSection>
      <BrainSection title="Read by">
        <List items={users.map(user => <NodeLink key={user} id={user} onSelect={onSelect} />)} />
      </BrainSection>
      <BrainSection title="Inputs"><List items={node.inputs} /></BrainSection>
      <BrainSection title="Outputs"><List items={node.outputs} /></BrainSection>
      <BrainSection title="Modules" sub="The repository files that implement it (a test checks each exists).">
        <ul className="space-y-1">{node.owners.map(owner => <li key={owner} className={cn(BRAIN_MONO, "text-fg")}>{owner}</li>)}</ul>
      </BrainSection>
      <BrainSection title="How the trace records it">
        {node.events.length ? (
          <ul className="space-y-3">
            {node.events.map((rule, index) => {
              const shared = brainTraceNodeSubsystems(rule.node).filter(row => row.id !== id);
              return (
                <li key={index} className="space-y-1">
                  <p className="text-sm leading-6 text-fg">
                    {`On the recorded node “${directorTraceNode(rule.node).title}”`}
                    {rule.kinds ? <>, for event kinds <span className="font-mono text-xs">{rule.kinds.join(", ")}</span></> : ", for its events not claimed by a more specific rule"}
                  </p>
                  {shared.length > 0 && <p className="text-xs leading-5 text-muted">{`That recorded node also stands for: ${shared.map(row => brainArchNode(row.id).title).join(", ")}. Each event goes to exactly one subsystem, by its kind.`}</p>}
                </li>
              );
            })}
          </ul>
        ) : <BrainNote>None: no recorded event lands here, so a turn cannot say whether it ran. Its effect shows only in the reply or the command it produced.</BrainNote>}
      </BrainSection>
      {node.limits.length > 0 && <BrainSection title="Known limits"><List items={node.limits} /></BrainSection>}
    </div>
  );
}

function GroupDetail({ id, onSelect }: { id: BrainArchGroupId; onSelect: (key: BrainArchRowKey) => void }) {
  const meta = groupMeta(id), members = membersOf(id);
  const incoming = BRAIN_ARCH_EDGES.filter(([a, b]) => brainArchGroupOf(b) === id && brainArchGroupOf(a) !== id);
  const outgoing = BRAIN_ARCH_EDGES.filter(([a, b]) => brainArchGroupOf(a) === id && brainArchGroupOf(b) !== id);
  const inner = brainArchInnerEdges(id);
  const pair = ([a, b]: readonly [BrainArchNodeId, BrainArchNodeId]) => <span className="inline-flex flex-wrap items-baseline gap-x-1.5"><NodeLink id={a} onSelect={onSelect} /><span aria-hidden className="text-muted">→</span><span className="sr-only">feeds</span><NodeLink id={b} onSelect={onSelect} /></span>;
  return (
    <div className="space-y-5" data-brain-arch-detail={`group:${id}`}>
      <div className="space-y-2">
        <p className={BRAIN_LABEL}>{`Group ${BRAIN_ARCH_GROUPS.findIndex(row => row.id === id) + 1} of ${BRAIN_ARCH_GROUPS.length}`}</p>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <Heading as="h3" className="min-w-0 break-words text-fg">{meta.title}</Heading>
          <BrainCopy text={groupText(id)} label="Copy group" />
        </div>
        <p className="break-words text-sm leading-6 text-fg">{meta.about}</p>
      </div>
      <BrainSection title={`Subsystems (${members.length})`}>
        <ul className="space-y-2">
          {members.map(member => (
            <li key={member} className="space-y-0.5">
              <NodeLink id={member} onSelect={onSelect} />
              <p className="text-xs leading-5 text-muted">{BRAIN_ARCH_UNINSTRUMENTED.has(member) ? "Records no event of its own." : BRAIN_ARCH_LIVE_ONLY.has(member) ? "Records events; only a live capture sees them." : "Records events."}</p>
            </li>
          ))}
        </ul>
      </BrainSection>
      <BrainSection title="Takes work from" sub="Each line is one static dependency from another group into this one.">
        <List items={incoming.map(edge => pair(edge))} />
      </BrainSection>
      <BrainSection title="Hands work to"><List items={outgoing.map(edge => pair(edge))} /></BrainSection>
      <BrainSection title="Inside the group" sub="Dependencies between its own subsystems; the collapsed row does not draw them.">
        <List items={inner.map(edge => pair(edge))} />
      </BrainSection>
    </div>
  );
}

function MapGuide() {
  const instrumented = BRAIN_ARCH_NODES.length - BRAIN_ARCH_UNINSTRUMENTED.size;
  return (
    <div className="space-y-5" data-brain-arch-guide="">
      <div className="space-y-2">
        <p className={BRAIN_LABEL}>Reading the map</p>
        <Heading as="h3" className="text-fg">How the Director is built</Heading>
        <p className="text-sm leading-6 text-fg">{`${BRAIN_ARCH_NODES.length} subsystems in ${BRAIN_ARCH_GROUPS.length} groups, read top to bottom in the order a turn meets them. Each subsystem is a real owner in the repository; ${instrumented} of them record trace events.`}</p>
      </div>
      <BrainSection title="The connections">
        <ul className="space-y-2.5 text-sm leading-6">
          <li className="flex gap-3"><svg aria-hidden width="36" height="12" className="mt-1.5 shrink-0"><path d="M2 6 H30" stroke="var(--color-line-strong)" strokeWidth="1.5" /><path d="M28 2 L34 6 L28 10 z" fill="var(--color-line-strong)" /></svg><span>A static dependency: the lower part reads what the upper one produces. Architecture only, never evidence about a turn.</span></li>
          <li className="flex gap-3"><svg aria-hidden width="36" height="12" className="mt-1.5 shrink-0"><path d="M2 6 H30" stroke="var(--color-line-strong)" strokeWidth="1.5" strokeDasharray="5 4" /><path d="M28 2 L34 6 L28 10 z" fill="var(--color-line-strong)" /></svg><span>Dashed: work feeds an earlier part (the models serve the semantic reading; specialists are called by the owners).</span></li>
          <li className="flex gap-3"><svg aria-hidden width="36" height="12" className="mt-1.5 shrink-0"><path d="M2 6 H30" stroke="var(--color-accent)" strokeWidth="2" /><path d="M28 2 L34 6 L28 10 z" fill="var(--color-accent)" /></svg><span>With something selected: what feeds it.</span></li>
          <li className="flex gap-3"><svg aria-hidden width="36" height="12" className="mt-1.5 shrink-0"><path d="M2 6 H30" stroke="var(--color-brand-violet)" strokeWidth="2" /><path d="M28 2 L34 6 L28 10 z" fill="var(--color-brand-violet)" /></svg><span>With something selected: what reads it.</span></li>
        </ul>
      </BrainSection>
      <BrainSection title="Explore">
        <p className="text-sm leading-6 text-muted">Select a group or subsystem to see its detail and light its connections. Expand a group (▸, or → on the keyboard) to draw its subsystems; ↑ ↓ move between rows. A turn&apos;s actual sequence is in the Trace inspector.</p>
      </BrainSection>
    </div>
  );
}

/** The twenty recorded trace nodes and the subsystems each one's events are assigned to. */
function RecordingMap({ onSelect }: { onSelect: (key: BrainArchRowKey) => void }) {
  return (
    <div className="space-y-4 p-4" data-brain-arch-recording="">
      <BrainNote>The turn trace records on twenty older nodes, drawn before the semantic Director existed. Several subsystems can share one recorded node; each event is assigned to exactly one subsystem by its kind. Subsystems not listed here record no event of their own.</BrainNote>
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
          <thead><tr className="border-b border-line/70"><th className={cn(BRAIN_LABEL, "py-2 pr-4")}>Recorded node</th><th className={cn(BRAIN_LABEL, "py-2 pr-4")}>Subsystem</th><th className={cn(BRAIN_LABEL, "py-2")}>Decided by event kind</th></tr></thead>
          <tbody>
            {DIRECTOR_TRACE_NODES.map(traceNode => {
              const rows = brainTraceNodeSubsystems(traceNode.id);
              return rows.map((row, index) => (
                <tr key={`${traceNode.id}-${row.id}-${index}`} className={cn(index === rows.length - 1 && "border-b border-line/40")}>
                  {index === 0 && <td rowSpan={rows.length} className="py-2 pr-4 align-top font-semibold text-fg">{traceNode.title}{rows.length > 1 && <span className="mt-0.5 block text-xs font-normal text-muted">{`shared by ${rows.length} subsystems`}</span>}</td>}
                  <td className="py-1.5 pr-4 align-top"><NodeLink id={row.id} onSelect={onSelect} /></td>
                  <td className="py-1.5 align-top">{row.kinds ? <span className={cn(BRAIN_MONO, "text-fg")}>{row.kinds.join(", ")}</span> : <span className="text-xs text-muted">its events not claimed by a more specific rule</span>}</td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Mode = "layered" | "graph" | "recording";
export function BrainArchitectureView() {
  const [mode, setMode] = useState<Mode>("layered");
  const [expanded, setExpanded] = useState<ReadonlySet<BrainArchGroupId>>(new Set());
  const [selected, setSelected] = useState<BrainArchRowKey | null>(null);
  const [focus, setFocus] = useState<"selection" | "all">("selection");
  const [graphCollapsed, setGraphCollapsed] = useState<ReadonlySet<BrainArchGroupId>>(new Set());
  const [narrow, setNarrow] = useState<"center" | "right">("center");
  /* Selecting a subsystem in a collapsed group opens that group, so the selection is always a row on the map. */
  const select = (key: BrainArchRowKey) => {
    setSelected(key);
    if (key.startsWith("node:")) {
      const group = brainArchGroupOf(key.slice(5) as BrainArchNodeId);
      setExpanded(now => now.has(group) ? now : new Set([...now, group]));
    }
    setNarrow("right");
  };
  const toggle = (group: BrainArchGroupId) => {
    const closing = expanded.has(group);
    if (closing && selected?.startsWith("node:") && brainArchGroupOf(selected.slice(5) as BrainArchNodeId) === group) setSelected(groupKey(group));
    setExpanded(now => { const next = new Set(now); if (closing) next.delete(group); else next.add(group); return next; });
  };
  useEffect(() => { if (mode !== "layered") setNarrow("center"); }, [mode]);
  const selectedNode = selected?.startsWith("node:") ? selected.slice(5) as BrainArchNodeId : null;

  const center = (
    <div className="flex h-full min-h-0 flex-col">
      <BrainBar title="How the Director is built" id="brain-arch-heading"
        sub={mode === "layered" ? `${BRAIN_ARCH_GROUPS.length} groups in reading order; expand one to see its subsystems. ${selected ? `Selected: ${rowTitle(selected)}.` : "Nothing selected."}`
          : mode === "graph" ? "Every subsystem and every static dependency at once: the advanced view. The layered map is easier to follow."
          : "How the trace's twenty recorded nodes map onto the subsystems."}
        actions={<Segmented label="Architecture view" size="sm" value={mode} onChange={setMode} className="flex-wrap"
          options={[{ id: "layered", label: "Layered map" }, { id: "graph", label: "Full dependency graph" }, { id: "recording", label: "Recording map" }]} />}>
        {mode === "layered" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="subtle" onClick={() => setExpanded(new Set(BRAIN_ARCH_GROUPS.map(row => row.id)))} data-brain-arch-expand-all="">Expand all</Button>
            <Button size="sm" variant="subtle" onClick={() => { setExpanded(new Set()); if (selectedNode) setSelected(groupKey(brainArchGroupOf(selectedNode))); }} data-brain-arch-collapse-all="">Collapse all</Button>
            <Segmented label="Connections shown" size="sm" value={focus} onChange={setFocus} className="flex-wrap"
              options={[{ id: "selection", label: "Selection's connections" }, { id: "all", label: "All connections" }]} />
            {selected && <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Clear selection</Button>}
          </div>
        )}
      </BrainBar>
      <BrainPaneScroll className="px-4 py-4">
        {mode === "layered" && <BrainArchLayered expanded={expanded} onToggle={toggle} selected={selected} onSelect={select} focus={focus} />}
        {mode === "graph" && <BrainArchMap states={null} sequence={[]} transitions={[]} selected={selectedNode} onSelect={(id) => select(nodeKey(id))}
          collapsed={graphCollapsed} onToggleGroup={(group) => setGraphCollapsed(now => { const next = new Set(now); if (next.has(group)) next.delete(group); else next.add(group); return next; })}
          ariaLabel="Every subsystem and its static dependencies" />}
        {mode === "recording" && <RecordingMap onSelect={select} />}
      </BrainPaneScroll>
    </div>
  );
  const detail = (
    <div className="flex h-full min-h-0 flex-col">
      <BrainBar title="Detail" as="h3" sub={selected ? rowTitle(selected) : "Nothing selected"} />
      <BrainPaneScroll className="px-4 py-4">
        {selectedNode ? <BrainArchNodeDetail id={selectedNode} onSelect={select} />
          : selected ? <GroupDetail id={selected.slice(6) as BrainArchGroupId} onSelect={select} /> : <MapGuide />}
      </BrainPaneScroll>
    </div>
  );
  return (
    <BrainWorkspace storageKey="architecture" ariaLabel="Architecture" centerLabel="Map" center={center}
      right={{ label: "Detail", initial: 440, min: 320, max: 760, content: detail }}
      narrow={narrow} onNarrow={(pane) => setNarrow(pane === "right" ? "right" : "center")} />
  );
}
