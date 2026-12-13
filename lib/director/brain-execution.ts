/**
 * ONE INTERACTION AS A SEQUENCE (Director Brain redesign, 2026-12-01). Client-safe and pure. The Live Execution view
 * reads a turn as the stages it actually went through, in the order the recorder wrote them, without asking anyone to
 * follow lines on a graph:
 *
 *   artist request → interpretation → target resolution → routing & capability selection → project knowledge → model
 *   work → validation → proposal → consent → execution → outcome → checks → delivered response.
 *
 * Each STEP is a visit (`brainArchSequence`: a maximal run of consecutive events on one subsystem), so a repeated stage,
 * a retry or a second model call stays a separate step in its place. Each step's PHASE is its subsystem's (one table
 * below; a test holds every subsystem to exactly one phase). Only phases that have a step are drawn; a phase only a live
 * capture could have seen is drawn "not captured" on a turn recorded before capture, never filled in.
 *
 * WHAT A STEP-TO-STEP CONNECTION MAY CLAIM (`brainStepRelation`). Four separate facts, never merged into "handed off":
 *   - ORDER: "observed" when both steps were recorded live (the recorder wrote them in this order while the turn ran);
 *     "stored" when either was read off the stored messages after the turn (the projection's order, not a moment).
 *   - ARCHITECTURE: whether the static map has a dependency between the two subsystems, and which way.
 *   - SHARED RECORD: whether both steps' events cite the same record (same kind and id). Evidence they concern the same
 *     thing; not a transfer.
 *   - HAND-OFF: the trace contract (`director-turn-trace-v1`) has no field that records one owner handing work to another,
 *     so no connection is ever called a proven hand-off. The page says so.
 */
import {
  BRAIN_ARCH_GROUPS, BRAIN_ARCH_LIVE_ONLY, BRAIN_ARCH_NODES, BRAIN_ARCH_UNINSTRUMENTED, brainArchNode, brainArchNodeOf, brainArchSequence,
  type BrainArchGroupId, type BrainArchNodeId, type BrainArchVisit,
} from "./brain-architecture";
import type { DirectorTraceEvent, DirectorTraceStatus, DirectorTurnTrace } from "./turn-trace";

/** A step's phase is its subsystem's region (since 2026-12-01 the Director Brain's regions are the phases of a turn). */
export type BrainPhaseId = BrainArchGroupId;
export interface BrainPhase { readonly id: BrainPhaseId; readonly title: string; readonly about: string; readonly nodes: readonly BrainArchNodeId[] }
export const BRAIN_PHASES: readonly BrainPhase[] = BRAIN_ARCH_GROUPS.map(group => ({ id: group.id, title: group.title, about: group.about,
  nodes: BRAIN_ARCH_NODES.filter(node => node.group === group.id).map(node => node.id) }));
const PHASE_OF = new Map<BrainArchNodeId, BrainPhase>(BRAIN_PHASES.flatMap(phase => phase.nodes.map(node => [node, phase] as const)));
export const brainPhaseOf = (node: BrainArchNodeId): BrainPhase => PHASE_OF.get(node)!;

/* ── steps ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export type BrainStepState = "ok" | "changed" | "withheld" | "failed" | "waiting" | "unavailable" | "ambiguous" | "noted";
const RANK: Readonly<Record<BrainStepState, number>> = { failed: 7, withheld: 6, ambiguous: 5, unavailable: 4, changed: 3, waiting: 2, ok: 1, noted: 0 };
export function brainStepStateOf(status: DirectorTraceStatus): BrainStepState {
  switch (status) {
    case "failed": case "cancelled": return "failed";
    case "withheld": case "rejected": return "withheld";
    case "ambiguous": return "ambiguous";
    case "unavailable": return "unavailable";
    case "changed": return "changed";
    case "waiting": return "waiting";
    case "info": return "noted";
    default: return "ok";
  }
}
export interface BrainStep extends BrainArchVisit {
  readonly phase: BrainPhaseId;
  readonly stepEvents: readonly DirectorTraceEvent[];
  /** The worst state among its events. */
  readonly state: BrainStepState;
  /** Milliseconds since the turn started, when the capture holds times: the earliest start and the latest end. */
  readonly startMs: number | null;
  readonly endMs: number | null;
  /** How many times this subsystem had been visited before, in this turn (0 on a first visit). */
  readonly repeat: number;
}
/** The turn's steps, in recorded order, up to `untilSeq` (replay). Passed-by events (`skipped`) are listed apart. */
export function brainExecutionSteps(trace: Pick<DirectorTurnTrace, "events">, untilSeq = Infinity): BrainStep[] {
  const sorted = [...trace.events].filter(event => event.seq <= untilSeq).sort((a, b) => a.seq - b.seq);
  const seen = new Map<BrainArchNodeId, number>();
  return brainArchSequence(trace, untilSeq).map(visit => {
    const stepEvents = sorted.filter(event => event.seq >= visit.firstSeq && event.seq <= visit.lastSeq && event.status !== "skipped" && brainArchNodeOf(event) === visit.node);
    const state = stepEvents.reduce<BrainStepState>((worst, event) => { const next = brainStepStateOf(event.status); return RANK[next] > RANK[worst] ? next : worst; }, "noted");
    const timed = stepEvents.filter(event => typeof event.t === "number");
    const startMs = timed.length === stepEvents.length && timed.length ? Math.min(...timed.map(event => Math.max(0, (event.t as number) - (event.durationMs ?? 0)))) : null;
    const endMs = timed.length === stepEvents.length && timed.length ? Math.max(...timed.map(event => event.t as number)) : null;
    const repeat = seen.get(visit.node) ?? 0;
    seen.set(visit.node, repeat + 1);
    return { ...visit, phase: brainPhaseOf(visit.node).id, stepEvents, state, startMs, endMs, repeat };
  });
}
/** Events the turn recorded as considered and not taken (a route evaluated, a step passed by). */
export const brainPassedBy = (trace: Pick<DirectorTurnTrace, "events">, untilSeq = Infinity): DirectorTraceEvent[] =>
  [...trace.events].filter(event => event.seq <= untilSeq && event.status === "skipped").sort((a, b) => a.seq - b.seq);

/* ── what connects two consecutive steps ───────────────────────────────────────────────────────────────────────── */

export interface BrainStepRelation {
  readonly order: "observed" | "stored";
  /** The static map's dependency between the two: forward (the later reads the earlier), backward, or none. */
  readonly architecture: "forward" | "backward" | "none";
  /** Records both steps' events cite (kind and id). */
  readonly shared: readonly string[];
}
const refKeys = (events: readonly DirectorTraceEvent[]) => new Set(events.flatMap(event => (event.refs ?? []).map(ref => `${ref.kind} ${ref.id}`)));
export function brainStepRelation(a: BrainStep, b: BrainStep): BrainStepRelation {
  const order = a.basis === "observed" && b.basis === "observed" ? "observed" : "stored";
  const forward = brainArchNode(b.node).dependsOn.includes(a.node), backward = brainArchNode(a.node).dependsOn.includes(b.node);
  const architecture = forward ? "forward" : backward ? "backward" : "none";
  const left = refKeys(a.stepEvents), shared = [...refKeys(b.stepEvents)].filter(key => left.has(key));
  return { order, architecture, shared };
}

/* ── phase coverage ────────────────────────────────────────────────────────────────────────────────────────────── */

export interface BrainPhaseCoverage {
  readonly phase: BrainPhase;
  /** Steps in this phase, in order. */
  readonly steps: readonly number[];
  readonly state: BrainStepState | null;
  /** On a turn with no live capture: the phase's subsystems only a live capture could see. */
  readonly notCaptured: readonly BrainArchNodeId[];
  /** Its subsystems that record no event at all (they may have run; the trace cannot say). */
  readonly uninstrumented: readonly BrainArchNodeId[];
  readonly passedBy: number;
}
/** Every phase with what the turn shows of it; the view draws those with steps, and names the not-captured ones. */
export function brainPhaseCoverage(trace: Pick<DirectorTurnTrace, "events" | "capture">, steps: readonly BrainStep[], untilSeq = Infinity): BrainPhaseCoverage[] {
  const recordedOnly = trace.capture.source !== "live";
  const passed = brainPassedBy(trace, untilSeq);
  return BRAIN_PHASES.map(phase => {
    const mine = steps.filter(step => step.phase === phase.id);
    const state = mine.length ? mine.reduce<BrainStepState>((worst, step) => RANK[step.state] > RANK[worst] ? step.state : worst, "noted") : null;
    return {
      phase, steps: mine.map(step => step.step), state,
      notCaptured: recordedOnly ? phase.nodes.filter(node => BRAIN_ARCH_LIVE_ONLY.has(node)) : [],
      uninstrumented: phase.nodes.filter(node => BRAIN_ARCH_UNINSTRUMENTED.has(node)),
      passedBy: passed.filter(event => phase.nodes.includes(brainArchNodeOf(event))).length,
    };
  });
}
