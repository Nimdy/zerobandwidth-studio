"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, Select, PanelTitle, WELL } from "@/components/ui/primitives";
import { BRAIN_LABEL, BRAIN_MONO, BrainFacts, BrainNote, BrainStatus, type BrainGlyph, type BrainKitTone } from "@/components/director-brain/brain-ui";
import { brainArchNode } from "@/lib/director/brain-architecture";
import { BRAIN_REGION_COLOR } from "@/lib/director/brain-ring";
import { brainStepRelation, type BrainPhaseCoverage, type BrainStep, type BrainStepState } from "@/lib/director/brain-execution";
import { DIRECTOR_TRACE_LABEL_MAX, DIRECTOR_TRACE_MAX_KEYS, DIRECTOR_TRACE_MAX_REFS, DIRECTOR_TRACE_RULE_MAX, directorTraceNode, type DirectorTraceEvent, type DirectorTurnTrace } from "@/lib/director/turn-trace";
import { BRAIN_BASIS_WORDS, BRAIN_STATUS_WORDS, brainMs, brainValue } from "@/lib/director/turn-trace-view";

/**
 * THE EXECUTION SEQUENCE (Director Brain redesign, 2026-12-01): one interaction as the stages it actually went through, in
 * the order the recorder wrote them (`brain-execution.ts`). A phase strip says which stages took part (and which a turn
 * with no live capture could not show); each step is a visit to one subsystem, repeated visits kept in place; between two
 * steps the connector says only what the record supports: the order (observed live, or the stored order), whether the
 * architecture has a dependency between them, and any record both cite. No connector is called a hand-off: the trace
 * contract has no field that records one. Each step opens to its complete recorded events.
 */

export const BRAIN_STEP_WORDS: Readonly<Record<BrainStepState, { readonly label: string; readonly tone: BrainKitTone; readonly glyph: BrainGlyph }>> = {
  ok: { label: "Ran", tone: "good", glyph: "check" }, noted: { label: "Noted", tone: "muted", glyph: "dot" }, changed: { label: "Changed", tone: "accent", glyph: "delta" },
  withheld: { label: "Withheld or refused", tone: "warm", glyph: "bar" }, failed: { label: "Failed", tone: "danger", glyph: "cross" }, waiting: { label: "Waited", tone: "accent", glyph: "clock" },
  unavailable: { label: "Unavailable", tone: "warm", glyph: "slash" }, ambiguous: { label: "Ambiguous", tone: "violet", glyph: "question" },
};
/* A phase's colour is its region's (the ring's), as an inline background. */
const phaseStyle = (phase: string) => ({ background: BRAIN_REGION_COLOR[phase as keyof typeof BRAIN_REGION_COLOR] ?? "var(--color-line-strong)" });
/* The visit's ordinal: n earlier visits make this the (n+1)th. 11th-13th, then 21st, 22nd, 23rd. */
const ordinal = (n: number) => { const v = n + 1, ten = v % 100, one = v % 10; return `${v}${ten >= 11 && ten <= 13 ? "th" : one === 1 ? "st" : one === 2 ? "nd" : one === 3 ? "rd" : "th"}`; };

/* ── replay ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function BrainReplayBar({ trace, untilSeq, playing, speed, onReplay, onPlay, onSpeed, live }: {
  trace: DirectorTurnTrace; untilSeq: number | null; playing: boolean; speed: number; live: boolean;
  onReplay: (seq: number | null) => void; onPlay: (on: boolean) => void; onSpeed: (speed: number) => void;
}) {
  const seqs = [...trace.events].map(event => event.seq).sort((a, b) => a - b);
  const position = untilSeq === null ? seqs.length : seqs.indexOf(untilSeq) + 1;
  const step = (dir: 1 | -1) => {
    onPlay(false);
    const at = untilSeq === null ? (dir === 1 ? null : seqs.at(-2) ?? seqs[0]) : dir === 1 ? seqs.find(seq => seq > untilSeq) ?? null : [...seqs].reverse().find(seq => seq < untilSeq) ?? seqs[0];
    onReplay(at ?? null);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-brain-replay="">
      <span className={BRAIN_LABEL}>Replay</span>
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => { onPlay(false); onReplay(seqs[0] ?? null); }} disabled={!seqs.length}>Start</Button>
        <Button size="sm" variant="ghost" onClick={() => step(-1)} disabled={!seqs.length}>Back</Button>
        <Button size="sm" variant={playing ? "primary" : "subtle"} aria-pressed={playing} onClick={() => { if (!playing && untilSeq === null) onReplay(seqs[0] ?? null); onPlay(!playing); }} disabled={!seqs.length || live}>{playing ? "Pause" : "Play"}</Button>
        <Button size="sm" variant="ghost" onClick={() => step(1)} disabled={!seqs.length}>Next</Button>
        <Button size="sm" variant="ghost" onClick={() => { onPlay(false); onReplay(null); }} disabled={untilSeq === null}>Whole turn</Button>
      </div>
      <label className="flex items-center gap-2 text-xs text-muted">
        <span>Speed</span>
        <Select size="sm" value={String(speed)} onChange={(event) => onSpeed(Number(event.target.value))} aria-label="Replay speed">
          {[0.5, 1, 2, 4].map(value => <option key={value} value={value}>{`${value}×`}</option>)}
        </Select>
      </label>
      <span className="text-xs text-muted" role="status">{untilSeq === null ? `All ${seqs.length} events` : `Up to event ${position} of ${seqs.length}`}{live ? " · following live" : ""}</span>
      <span className="w-full text-xs leading-5 text-muted">Replay re-reads the stored events in order. Nothing re-runs: no model, no check, no owner.</span>
    </div>
  );
}

/* ── the phase strip ────────────────────────────────────────────────────────────────────────────────────────────── */

export function BrainPhaseStrip({ coverage, onJump }: { coverage: readonly BrainPhaseCoverage[]; onJump: (step: number) => void }) {
  const took = coverage.filter(row => row.steps.length), missing = coverage.filter(row => !row.steps.length && row.notCaptured.length);
  return (
    <div className="space-y-2" data-brain-phases="">
      <ol aria-label="The stages this turn went through, in order of first appearance" className="flex flex-wrap items-stretch gap-1.5">
        {[...took].sort((a, b) => a.steps[0] - b.steps[0]).map((row, index, all) => {
          const words = BRAIN_STEP_WORDS[row.state ?? "noted"];
          return (
            <li key={row.phase.id} className="flex items-center gap-1.5">
              <button type="button" onClick={() => onJump(row.steps[0])} data-brain-phase={row.phase.id}
                className={cn(WELL, "focusable flex items-center gap-2 px-2.5 py-1.5 text-left hover:border-line-strong")}>
                <span aria-hidden className="h-4 w-1 rounded-full" style={phaseStyle(row.phase.id)} />
                <span className="text-sm font-medium text-fg">{row.phase.title}</span>
                <span className="text-xs tabular-nums text-muted">{`${row.steps.length} step${row.steps.length === 1 ? "" : "s"}`}</span>
                {row.state && row.state !== "ok" && row.state !== "noted" && <BrainStatus tone={words.tone} glyph={words.glyph}>{words.label}</BrainStatus>}
              </button>
              {index < all.length - 1 && <span aria-hidden className="text-muted">→</span>}
            </li>
          );
        })}
      </ol>
      {missing.length > 0 && (
        <p className="text-xs leading-5 text-muted" data-brain-phases-missing="">
          {`Not captured on this turn (it has no live capture): ${missing.map(row => `${row.phase.title} (${row.notCaptured.map(id => brainArchNode(id).title).join(", ")})`).join("; ")}. Nothing is filled in.`}
        </p>
      )}
    </div>
  );
}

/* ── one event, complete ───────────────────────────────────────────────────────────────────────────────────────── */

export function BrainEventRecord({ event, onInspect, selected }: { event: DirectorTraceEvent; onInspect: (seq: number) => void; selected: boolean }) {
  const data = Object.entries(event.data ?? {});
  const cut = event.uncaptured;
  return (
    <li className={cn("space-y-2 rounded-md px-3 py-2.5", selected ? "bg-accent/10 ring-1 ring-accent/40" : "bg-bg/40")} data-brain-event={event.seq}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-mono text-xs tabular-nums text-muted">{`#${event.seq + 1}`}</span>
        <span className={cn(BRAIN_MONO, "text-fg")}>{event.kind}</span>
        <span className="text-xs text-muted">{`${BRAIN_STATUS_WORDS[event.status]} · ${event.basis}${event.t !== null ? ` · at ${brainMs(event.t)}` : ""}${event.durationMs ? ` · took ${brainMs(event.durationMs)}` : ""}${event.count && event.count > 1 ? ` · noted ${event.count}×` : ""}`}</span>
        <Button size="xs" variant="ghost" className="ml-auto" onClick={() => onInspect(event.seq)} aria-pressed={selected}>{selected ? "In the inspector" : "Inspect"}</Button>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm leading-6 text-fg">{event.label}</p>
      {event.rule && <p className="whitespace-pre-wrap break-words text-xs leading-5 text-muted"><span className="font-semibold">Rule or reason: </span>{event.rule}</p>}
      {(data.length > 0 || (event.refs?.length ?? 0) > 0) && (
        <BrainFacts className="pt-1" rows={[
          ...data.map(([key, value]) => ({ key, k: <span className="font-mono">{key}</span>, v: brainValue(value), mono: typeof value === "string" && /^[0-9a-f]{12,}$/i.test(value) })),
          ...(event.refs?.length ? [{ key: "refs", k: "Records cited", v: <ul className="space-y-1">{event.refs.map((ref, index) => (
            <li key={index} className="break-words"><span className="text-muted">{ref.kind}</span> <span className="font-mono text-xs break-all">{ref.id}</span>{ref.version !== undefined && ref.version !== null ? ` v${ref.version}` : ""}{ref.label ? ` · ${ref.label}` : ""}{ref.standing ? ` · ${ref.standing}` : ""}{ref.origin ? ` · ${ref.origin}` : ""}{ref.sha ? <span className="block font-mono text-xs break-all text-muted">{ref.sha}</span> : null}</li>
          ))}</ul> }] : []),
          { key: "owner", k: "Owner module", v: event.owner, mono: true },
          { key: "basis", k: "Basis", v: BRAIN_BASIS_WORDS[event.basis] },
        ]} />
      )}
      {cut && (cut.keys || cut.refs || cut.label || cut.rule) && (
        <p className="text-xs leading-5 text-warm" data-brain-uncaptured={event.seq}>
          {`The capture did not keep everything: ${[cut.keys ? `${cut.keys} data value${cut.keys === 1 ? "" : "s"} (past ${DIRECTOR_TRACE_MAX_KEYS} keys, or not a plain value)` : "", cut.refs ? `${cut.refs} cited record${cut.refs === 1 ? "" : "s"} past ${DIRECTOR_TRACE_MAX_REFS}` : "", cut.label ? `the label past ${DIRECTOR_TRACE_LABEL_MAX} characters` : "", cut.rule ? `the rule past ${DIRECTOR_TRACE_RULE_MAX} characters` : ""].filter(Boolean).join("; ")}. Nothing here stands in for them.`}
        </p>
      )}
    </li>
  );
}

/* ── the steps ─────────────────────────────────────────────────────────────────────────────────────────────────── */

function Connector({ a, b }: { a: BrainStep; b: BrainStep }) {
  const relation = brainStepRelation(a, b);
  const parts = [
    relation.order === "observed" ? "observed in this order" : "stored order (not watched live)",
    relation.architecture === "forward" ? `the architecture has ${brainArchNode(b.node).title} read ${brainArchNode(a.node).title}`
      : relation.architecture === "backward" ? `the architecture has ${brainArchNode(a.node).title} read ${brainArchNode(b.node).title}`
      : "no modelled dependency between them",
    ...(relation.shared.length ? [`both cite ${relation.shared.join(", ")}`] : []),
  ];
  return (
    <li aria-hidden={false} className="flex items-stretch gap-3 pl-[1.15rem]" data-brain-connector={`${a.step}>${b.step}`} data-brain-connector-order={relation.order} data-brain-connector-architecture={relation.architecture}>
      <span aria-hidden className={cn("w-px shrink-0", relation.order === "observed" ? "bg-line-strong" : "border-l border-dashed border-line-strong bg-transparent")} />
      <span className="py-1 text-xs leading-5 text-muted"><span className="sr-only">{`Between steps ${a.step} and ${b.step}: `}</span>{`then · ${parts.join(" · ")}`}</span>
    </li>
  );
}

export function BrainSequence({ trace, steps, coverage, passedBy, selectedSeq, onSelectEvent, focusStep, totalMs }: {
  trace: DirectorTurnTrace;
  steps: readonly BrainStep[];
  coverage: readonly BrainPhaseCoverage[];
  passedBy: readonly DirectorTraceEvent[];
  selectedSeq: number | null;
  onSelectEvent: (seq: number) => void;
  /** Open and scroll to this step (a phase or a selection asked for it). */
  focusStep?: { readonly step: number; readonly nonce: number } | null;
  totalMs: number | null;
}) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const rows = useRef(new Map<number, HTMLLIElement>());
  useEffect(() => {
    if (!focusStep) return;
    setOpen(now => new Set([...now, focusStep.step]));
    rows.current.get(focusStep.step)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focusStep]);
  /* The selected event's step opens, so a selection made elsewhere (the inspector, a finding) shows here too. */
  useEffect(() => {
    if (selectedSeq === null) return;
    const step = steps.find(row => selectedSeq >= row.firstSeq && selectedSeq <= row.lastSeq);
    if (step) setOpen(now => now.has(step.step) ? now : new Set([...now, step.step]));
  }, [selectedSeq, steps]);
  const toggle = (step: number) => setOpen(now => { const next = new Set(now); if (next.has(step)) next.delete(step); else next.add(step); return next; });
  const total = totalMs ?? Math.max(1, ...steps.map(step => step.endMs ?? 0));
  const timed = steps.length > 0 && steps.every(step => step.endMs !== null);

  return (
    <div className="space-y-4" data-brain-sequence={steps.length}>
      <BrainPhaseStrip coverage={coverage} onJump={(step) => { setOpen(now => new Set([...now, step])); rows.current.get(step)?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-5 text-muted">{`${steps.length} step${steps.length === 1 ? "" : "s"} over ${new Set(steps.map(step => step.node)).size} subsystems. A step is a run of consecutive events on one subsystem; a repeated visit is its own step.${timed ? "" : " This turn holds no live times, so steps are in stored order only."}`}</p>
        <div className="flex gap-1">
          <Button size="xs" variant="ghost" onClick={() => setOpen(new Set(steps.map(step => step.step)))}>Open all steps</Button>
          <Button size="xs" variant="ghost" onClick={() => setOpen(new Set())}>Close all</Button>
        </div>
      </div>
      {steps.length === 0 ? <BrainNote>No step recorded yet{trace.state === "running" ? ": the turn is running." : "."}</BrainNote> : (
        <ol aria-label="The turn's steps in recorded order" className="space-y-0">
          {steps.map((step, index) => {
            const node = brainArchNode(step.node), words = BRAIN_STEP_WORDS[step.state], isOpen = open.has(step.step);
            const first = step.stepEvents[0], selectedHere = selectedSeq !== null && step.stepEvents.some(event => event.seq === selectedSeq);
            const left = timed && step.startMs !== null ? (step.startMs / total) * 100 : 0, width = timed && step.startMs !== null && step.endMs !== null ? Math.max(0.8, ((step.endMs - step.startMs) / total) * 100) : 0;
            return [
              index > 0 ? <Connector key={`c${step.step}`} a={steps[index - 1]} b={step} /> : null,
              <li key={step.step} ref={(el) => { if (el) rows.current.set(step.step, el); else rows.current.delete(step.step); }} data-brain-step={step.step} data-brain-step-node={step.node}
                className={cn("rounded-lg border transition-colors", selectedHere ? "border-accent/50 bg-accent/5" : "border-line/70 bg-panel-2/25")}>
                <button type="button" aria-expanded={isOpen} onClick={() => toggle(step.step)} className="focusable flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-panel-2/40">
                  <span className="flex w-6 shrink-0 flex-col items-center gap-1 pt-0.5">
                    <span className="font-mono text-xs tabular-nums text-muted">{step.step}</span>
                    <span aria-hidden className="h-6 w-1 rounded-full" style={phaseStyle(step.phase)} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className={BRAIN_LABEL}>{coverage.find(row => row.phase.id === step.phase)?.phase.title}</span>
                      <span className="text-sm font-semibold text-fg">{node.title}</span>
                      <BrainStatus tone={words.tone} glyph={words.glyph}>{words.label}</BrainStatus>
                      {step.repeat > 0 && <BrainStatus tone="violet" glyph="arrow">{`${ordinal(step.repeat)} visit`}</BrainStatus>}
                      {step.basis !== "observed" && <BrainStatus tone="muted" glyph="dots">{step.basis === "recorded" ? "recorded after the turn" : "derived"}</BrainStatus>}
                    </span>
                    {first && <span className="mt-1 block whitespace-pre-wrap break-words text-sm leading-6 text-fg">{first.label}</span>}
                    <span className="mt-1 block text-xs leading-5 text-muted">
                      {`${step.stepEvents.length} event${step.stepEvents.length === 1 ? "" : "s"}${step.stepEvents.length > 1 ? ` (#${step.firstSeq + 1}–#${step.lastSeq + 1})` : ` (#${step.firstSeq + 1})`} · recorded on “${directorTraceNode(first?.node ?? "intake").title}”`}
                      {step.startMs !== null && step.endMs !== null ? ` · ${brainMs(step.startMs)} → ${brainMs(step.endMs)}` : ""}
                      {isOpen ? "" : step.stepEvents.length > 1 ? " · open for every event" : " · open for the complete record"}
                    </span>
                  </span>
                  {timed && (
                    <span aria-hidden className="hidden w-32 shrink-0 pt-2 sm:block">
                      <span className="relative block h-1.5 rounded-full bg-line/50">
                        <span className="absolute inset-y-0 rounded-full" style={{ ...phaseStyle(step.phase), left: `${Math.min(99.2, left)}%`, width: `${Math.min(100 - left, width)}%` }} />
                      </span>
                    </span>
                  )}
                  <span aria-hidden className={cn("mt-1 shrink-0 text-xs text-muted transition-transform", isOpen && "rotate-90")}>▸</span>
                </button>
                {isOpen && (
                  <ul className="space-y-2 border-t border-line/50 px-3 py-3" aria-label={`Every event of step ${step.step}`}>
                    {step.stepEvents.map(event => <BrainEventRecord key={event.seq} event={event} selected={event.seq === selectedSeq} onInspect={onSelectEvent} />)}
                  </ul>
                )}
              </li>,
            ];
          })}
        </ol>
      )}
      {passedBy.length > 0 && (
        <section aria-label="Considered and not taken" className="space-y-2">
          <PanelTitle as="h3" className="text-fg">Considered and not taken</PanelTitle>
          <ul className="space-y-2">{passedBy.map(event => <BrainEventRecord key={event.seq} event={event} selected={event.seq === selectedSeq} onInspect={onSelectEvent} />)}</ul>
        </section>
      )}
      <p className="text-xs leading-5 text-muted" data-brain-handoff-note="">
        How to read the connectors: “observed in this order” means both steps were recorded live and the recorder wrote them in this order; “stored order” means at least one was read off the stored messages after the turn. A dependency is the architecture&apos;s, not proof of this turn. The trace records no hand-off between owners, so none is claimed.
      </p>
    </div>
  );
}
