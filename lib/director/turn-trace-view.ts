/**
 * THE DIRECTOR BRAIN'S VIEW MODEL (`/director`, 2026-11-29): the read shapes of `/api/director/turns*` as the page
 * receives them, and the pure derivations its panels draw from one `director-turn-trace-v1` trace: the timeline's
 * geometry, the requested → proposed → approved → executed ledger, who stands behind each piece of evidence, what was
 * read and what was not, which portion of the reply the server or the model wrote, the checks that ran, replay steps,
 * map keyboard moves and the page's deep link. Client-safe and pure: no store, no clock, no request.
 *
 * Every derivation reads recorded events only. A turn with no live capture keeps its gaps: nothing here fills in an
 * interpretation, a binding or a time the trace does not hold.
 */
import {
  DIRECTOR_TRACE_GROUPS, DIRECTOR_TRACE_NODES, directorTraceNode,
  type DirectorTraceEvent, type DirectorTraceFinding, type DirectorTraceGroup, type DirectorTraceNodeId, type DirectorTraceNodeState,
  type DirectorTraceOrigin, type DirectorTraceRef, type DirectorTraceStatus, type DirectorTraceSurface, type DirectorTraceValue, type DirectorTurnTrace, type DirectorTurnTraceRow,
} from "./turn-trace";
import type { DirectorBrainSemantic } from "./brain-semantic";

/* ── the read shapes (mirrors of turn-trace-read-server.ts, which is server-only) ─────────────────────────────────── */

export type DirectorBrainRow = DirectorTurnTraceRow & { readonly preview: string | null };
export interface DirectorBrainTurnsPage {
  readonly schema: "director-turns-v1";
  readonly scope: "project" | "machine" | "all";
  readonly projectId: string | null;
  readonly rows: readonly DirectorBrainRow[];
  readonly next: string | null;
  readonly window: { readonly messages: number; readonly cut: boolean } | null;
  readonly storage: { readonly rows: number; readonly bytes: number; readonly retentionDays: number; readonly retentionRows: number; readonly maxEvents: number; readonly enabled: boolean };
}
export interface DirectorBrainAwareness {
  readonly sha256: string;
  readonly stateSourceSha: string | null;
  readonly observedAt: string | null;
  readonly fields: readonly { readonly name: string; readonly standing: string; readonly sources: readonly { readonly owner: string; readonly sha: string | null; readonly version: number | null }[] }[];
  readonly changedSince: readonly string[];
}
export interface DirectorBrainCurrent { readonly readAt: string; readonly stateSourceSha: string | null; readonly turnStateSourceSha: string | null; readonly changed: boolean | null }
export interface DirectorBrainDetail {
  readonly schema: "director-turn-detail-v1";
  readonly trace: DirectorTurnTrace;
  readonly findings: readonly DirectorTraceFinding[];
  readonly messages: {
    readonly user: { readonly id: string; readonly ts: string; readonly text: string } | null;
    readonly assistant: { readonly id: string; readonly ts: string; readonly text: string } | null;
    /** evaluation: an evaluation or experiment turn; origin-unknown: recorded before live capture, so who made it is not
     *  recorded and its words are withheld as an evaluation's would be; machine-scope: the header chat; not-found: past the window. */
    readonly omitted: "evaluation" | "origin-unknown" | "machine-scope" | "not-found" | null;
  };
  readonly awareness: DirectorBrainAwareness | null;
  readonly current: DirectorBrainCurrent | null;
  readonly roomPass: { readonly href: string } | null;
  readonly project: { readonly id: string; readonly name: string } | null;
  /** What the semantic Director recorded for this turn (`brain-semantic.ts`); null when none (or an older server). */
  readonly semantic?: DirectorBrainSemantic | null;
  /** read: the reply was opened; machine-scope: the header chat, no Film record; reply-outside-window: the reply is older than
   *  the last 1000 messages the reader opens; no-reply: the turn recorded no reply. */
  readonly semanticSource?: "read" | "machine-scope" | "reply-outside-window" | "no-reply";
}
/** The live stream's three messages (`/api/director/turns/events`). */
export interface DirectorBrainHello { readonly latest: number; readonly gap: boolean; readonly after: number | null }
export interface DirectorBrainTraceMessage { readonly id: number; readonly type: "event"; readonly traceId: string; readonly projectId: string | null; readonly origin: DirectorTraceOrigin; readonly event: DirectorTraceEvent }
export interface DirectorBrainTurnMessage { readonly id: number; readonly type: "turn"; readonly traceId: string; readonly projectId: string | null; readonly origin: DirectorTraceOrigin; readonly row: DirectorTurnTraceRow }

/* ── words for the page ──────────────────────────────────────────────────────────────────────────────────────────── */

export type BrainTone = "good" | "accent" | "warm" | "danger" | "violet" | "muted";
/** Each node state as the map draws it: a shape, a glyph and words, so it never rests on colour alone. */
export const BRAIN_NODE_STATES: Readonly<Record<DirectorTraceNodeState, { readonly label: string; readonly words: string; readonly tone: BrainTone; readonly shape: "circle" | "diamond" | "square" | "octagon" | "hexagon"; readonly glyph: "none" | "check" | "delta" | "bar" | "cross" | "clock" | "slash" | "arrow" | "question" | "dots"; readonly dashed: boolean }>> = {
  idle: { label: "Idle", words: "No event reached this part in this turn.", tone: "muted", shape: "circle", glyph: "none", dashed: false },
  ok: { label: "Ran", words: "Did its work and produced its result.", tone: "good", shape: "circle", glyph: "check", dashed: false },
  changed: { label: "Changed", words: "Changed what passed through (removed, renamed, re-read or cut).", tone: "accent", shape: "diamond", glyph: "delta", dashed: false },
  withheld: { label: "Withheld", words: "Held something back from delivery, or refused it.", tone: "warm", shape: "square", glyph: "bar", dashed: false },
  failed: { label: "Failed", words: "Failed or was cancelled.", tone: "danger", shape: "octagon", glyph: "cross", dashed: false },
  waiting: { label: "Waiting", words: "Waiting (for capacity, a model or an owner).", tone: "accent", shape: "circle", glyph: "clock", dashed: true },
  unavailable: { label: "Unavailable", words: "Could not run: its source or model was not available, or a record could not be read.", tone: "warm", shape: "circle", glyph: "slash", dashed: false },
  bypassed: { label: "Passed by", words: "Considered and not taken: the turn went another way.", tone: "muted", shape: "circle", glyph: "arrow", dashed: true },
  ambiguous: { label: "Ambiguous", words: "Could not decide between readings, and kept that explicit.", tone: "violet", shape: "hexagon", glyph: "question", dashed: false },
  "not-captured": { label: "Not captured", words: "This turn has no live capture, so this part could not have been seen. Nothing is filled in.", tone: "muted", shape: "circle", glyph: "dots", dashed: true },
};
export const BRAIN_STATUS_WORDS: Readonly<Record<DirectorTraceStatus, string>> = {
  ok: "did its work", info: "noted", changed: "changed what passed through", withheld: "held back", rejected: "refused", failed: "failed", waiting: "waited",
  cancelled: "was stopped", unavailable: "could not run", skipped: "was passed by", ambiguous: "could not decide",
};
export const BRAIN_BASIS_WORDS: Readonly<Record<DirectorTurnTrace["events"][number]["basis"], string>> = {
  observed: "Observed live, at the owner, while the turn ran. Its time is when it happened.",
  recorded: "Read off what the turn stored when it finished. True of the turn; its time is the message's, not a moment inside the turn.",
  derived: "Computed by the trace from recorded fields. Not a new fact.",
};
export const BRAIN_SURFACE_WORDS: Readonly<Record<DirectorTraceSurface, string>> = {
  "project-conversation": "Project conversation", "first-reply": "First reply", "header-chat": "Header chat",
};
export const BRAIN_STATE_WORDS: Readonly<Record<DirectorTurnTrace["state"], { readonly label: string; readonly tone: BrainTone }>> = {
  running: { label: "Running", tone: "accent" }, complete: { label: "Complete", tone: "good" }, failed: { label: "Failed", tone: "danger" },
  abandoned: { label: "Never finished", tone: "danger" }, "recorded-only": { label: "Recorded only", tone: "warm" },
};
export const BRAIN_TONE_TEXT: Readonly<Record<BrainTone, string>> = {
  good: "text-good", accent: "text-accent", warm: "text-warm", danger: "text-danger", violet: "text-brand-violet", muted: "text-muted",
};
export const BRAIN_TONE_VAR: Readonly<Record<BrainTone, string>> = {
  good: "var(--color-good)", accent: "var(--color-accent)", warm: "var(--color-warm)", danger: "var(--color-danger)", violet: "var(--color-brand-violet)", muted: "var(--color-muted)",
};
export const brainStatusState = (status: DirectorTraceStatus): DirectorTraceNodeState =>
  status === "failed" || status === "cancelled" ? "failed" : status === "withheld" || status === "rejected" ? "withheld" : status === "ambiguous" ? "ambiguous"
    : status === "unavailable" ? "unavailable" : status === "changed" ? "changed" : status === "waiting" ? "waiting" : status === "skipped" ? "bypassed" : "ok";

export const brainGroupOf = (node: DirectorTraceNodeId): DirectorTraceGroup => directorTraceNode(node).group;
export const brainGroupTitle = (group: DirectorTraceGroup) => DIRECTOR_TRACE_GROUPS.find(row => row.id === group)?.title ?? group;
export const brainValue = (value: DirectorTraceValue | undefined): string =>
  value === undefined || value === null ? "—" : Array.isArray(value) ? (value.length ? value.map(item => item === null ? "—" : String(item)).join(", ") : "none") : String(value);
export function brainMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  return ms >= 10_000 ? `${(ms / 1000).toFixed(1)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

/* ── live capture: what a running turn looks like before its row is written ──────────────────────────────────────── */

/** Events in sequence, the stored ones first and any live one the store has not caught up with yet. Dense by seq. */
export function brainMergeEvents(stored: readonly DirectorTraceEvent[], live: readonly DirectorTraceEvent[] | undefined): DirectorTraceEvent[] {
  if (!live?.length) return [...stored];
  const bySeq = new Map<number, DirectorTraceEvent>();
  for (const event of stored) bySeq.set(event.seq, event);
  for (const event of live) if (!bySeq.has(event.seq)) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}
/** A running turn the page has only seen on the stream: its observed events, its state running, nothing assumed. */
export function brainLiveTrace(input: { readonly traceId: string; readonly projectId: string | null; readonly origin: DirectorTraceOrigin; readonly events: readonly DirectorTraceEvent[] }): DirectorTurnTrace {
  const events = [...input.events].sort((a, b) => a.seq - b.seq);
  return {
    schema: "director-turn-trace-v1", id: input.traceId, surface: input.projectId ? "project-conversation" : "header-chat", origin: input.origin, projectId: input.projectId,
    requestId: null, ledgerId: null, attempt: null, userMessageId: null, assistantMessageId: null, roomPassId: null,
    startedAt: events[0] ? new Date(Date.parse(events[0].at) - (events[0].t ?? 0)).toISOString() : new Date(0).toISOString(), finishedAt: null, durationMs: null, state: "running", build: null,
    capture: { version: 1, source: "live", events: events.length, dropped: 0, deduped: 0, overheadMs: null },
    summary: { branch: "running", path: null, routeDecision: null, routeAnswer: null, answeredFrom: null, model: null, modelInvoked: null, delivered: null, withheldBy: [], removed: 0, changed: null, httpStatus: null, error: null },
    events,
  };
}

/* ── the timeline ────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface BrainTimelineItem {
  readonly seq: number;
  readonly node: DirectorTraceNodeId;
  readonly group: DirectorTraceGroup;
  /** 0..1 of the timeline's width. */
  readonly x0: number;
  readonly x1: number;
  /** Milliseconds since the turn started; null in sequence order. */
  readonly startMs: number | null;
  readonly endMs: number | null;
}
export interface BrainTimeline {
  /** "time": placed by `t` and `durationMs`; "sequence": one step per event, because the turn recorded no live times. */
  readonly mode: "time" | "sequence";
  readonly totalMs: number | null;
  readonly items: readonly BrainTimelineItem[];
  readonly lanes: readonly DirectorTraceGroup[];
}
/**
 * WHERE EACH EVENT SITS. With live times, an event ends at its `t` and reaches back by its recorded duration (never
 * before the turn started); without them every event takes one equal step by `seq`, and the page says so. A trace
 * that holds any event without a time is drawn by sequence: mixing the two would invent positions.
 */
export function brainTimeline(trace: Pick<DirectorTurnTrace, "events" | "durationMs">): BrainTimeline {
  const events = [...trace.events].sort((a, b) => a.seq - b.seq);
  const lanes = DIRECTOR_TRACE_GROUPS.map(group => group.id);
  const timed = events.length > 0 && events.every(event => typeof event.t === "number");
  if (!timed) {
    const n = Math.max(events.length, 1);
    return { mode: "sequence", totalMs: null, lanes, items: events.map((event, index) => ({ seq: event.seq, node: event.node, group: brainGroupOf(event.node),
      x0: index / n, x1: (index + 1) / n, startMs: null, endMs: null })) };
  }
  const spans = events.map(event => { const end = event.t as number; return { event, start: Math.max(0, end - (event.durationMs ?? 0)), end }; });
  const total = Math.max(trace.durationMs ?? 0, ...spans.map(span => span.end), 1);
  return { mode: "time", totalMs: total, lanes, items: spans.map(({ event, start, end }) => ({ seq: event.seq, node: event.node, group: brainGroupOf(event.node),
    x0: start / total, x1: end / total, startMs: start, endMs: end })) };
}

/* ── replay ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The event to show next (dir +1) or before (dir −1) when replay stands at `untilSeq` (null: the whole turn). */
export function brainReplayStep(trace: Pick<DirectorTurnTrace, "events">, untilSeq: number | null, dir: 1 | -1): number | null {
  const seqs = trace.events.map(event => event.seq).sort((a, b) => a - b);
  if (!seqs.length) return null;
  if (untilSeq === null) return dir === 1 ? seqs[seqs.length - 1] : seqs[Math.max(0, seqs.length - 2)];
  if (dir === 1) return seqs.find(seq => seq > untilSeq) ?? seqs[seqs.length - 1];
  return [...seqs].reverse().find(seq => seq < untilSeq) ?? seqs[0];
}
/** How long replay rests on an event before the next, at a speed: the recorded gap in time mode (bounded), a fixed beat in sequence. */
export function brainReplayDelay(trace: Pick<DirectorTurnTrace, "events">, fromSeq: number, speed: number): number {
  const from = trace.events.find(event => event.seq === fromSeq), next = trace.events.filter(event => event.seq > fromSeq).sort((a, b) => a.seq - b.seq)[0];
  const gap = from && next && typeof from.t === "number" && typeof next.t === "number" ? next.t - from.t : 600;
  return Math.round(Math.min(2000, Math.max(160, gap)) / Math.max(0.25, speed));
}

/* ── the inspector ───────────────────────────────────────────────────────────────────────────────────────────────── */

export function brainNeighbours(trace: Pick<DirectorTurnTrace, "events">, seq: number): { readonly previous: DirectorTraceEvent | null; readonly next: DirectorTraceEvent | null } {
  const sorted = [...trace.events].sort((a, b) => a.seq - b.seq), index = sorted.findIndex(event => event.seq === seq);
  return { previous: index > 0 ? sorted[index - 1] : null, next: index >= 0 && index < sorted.length - 1 ? sorted[index + 1] : null };
}

/* ── evidence and context ────────────────────────────────────────────────────────────────────────────────────────── */

const byKind = (trace: Pick<DirectorTurnTrace, "events">, test: (event: DirectorTraceEvent) => boolean) => trace.events.filter(test).sort((a, b) => a.seq - b.seq);
export interface BrainLedgerStep { readonly id: "requested" | "proposed" | "approved" | "executed" | "outcome"; readonly title: string; readonly events: readonly DirectorTraceEvent[]; readonly none: string }
/** REQUESTED → PROPOSED → APPROVED → EXECUTED → CONFIRMED, each from its own owner's events only. An empty step says so. */
export function brainLedger(trace: Pick<DirectorTurnTrace, "events">): BrainLedgerStep[] {
  return [
    { id: "requested", title: "Requested", events: byKind(trace, event => event.node === "intake" && event.kind !== "timing.recorded" && event.kind !== "turn.failed"), none: "No request event recorded." },
    { id: "proposed", title: "Proposed", events: byKind(trace, event => event.node === "proposal"), none: "Nothing was proposed in this turn." },
    { id: "approved", title: "Approved", events: byKind(trace, event => event.node === "consent"), none: "No artist consent was recorded in this turn." },
    { id: "executed", title: "Executed", events: byKind(trace, event => event.node === "execute"), none: "No owner executed anything in this turn." },
    { id: "outcome", title: "Confirmed by the records", events: byKind(trace, event => event.node === "outcome"), none: "No outcome statement was recorded." },
  ];
}
export type BrainOrigin = "human" | "system" | "model" | "other";
export interface BrainRefRow { readonly ref: DirectorTraceRef; readonly seq: number; readonly node: DirectorTraceNodeId }
/** Every ref the turn cites with an origin, by who produced it: the artist (human), the studio (system), a model, or another recorded origin (synthetic, shadow). */
export function brainRefsByOrigin(trace: Pick<DirectorTurnTrace, "events">): Record<BrainOrigin, BrainRefRow[]> {
  const out: Record<BrainOrigin, BrainRefRow[]> = { human: [], system: [], model: [], other: [] };
  const seen = new Set<string>();
  for (const event of [...trace.events].sort((a, b) => a.seq - b.seq)) for (const ref of event.refs ?? []) {
    if (!ref.origin) continue;
    const key = `${ref.origin}|${ref.kind}|${ref.id}|${ref.version ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const origin: BrainOrigin = ref.origin === "human" ? "human" : ref.origin === "system" ? "system" : ref.origin === "model" ? "model" : "other";
    out[origin].push({ ref, seq: event.seq, node: event.node });
  }
  return out;
}
const list = (value: DirectorTraceValue | undefined): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : typeof value === "string" && value ? [value] : [];
export interface BrainReadAccount {
  readonly asked: readonly string[];
  readonly answered: readonly string[];
  readonly unread: readonly string[];
  readonly declined: string | null;
  readonly unreadAspects: readonly string[];
  readonly awarenessUnread: readonly string[];
  readonly sectionsOmitted: number;
  readonly omittedIds: string | null;
  readonly sections: readonly string[];
  readonly notCaptured: readonly DirectorTraceNodeId[];
  readonly seqs: readonly number[];
}
/** What the turn read, and what it could not read or left out, from the records, awareness, evidence and context events. */
export function brainReadAccount(trace: Pick<DirectorTurnTrace, "events" | "capture">, states: Readonly<Record<DirectorTraceNodeId, DirectorTraceNodeState>>): BrainReadAccount {
  const aspects = byKind(trace, event => event.kind === "records.aspects").at(-1), cited = byKind(trace, event => event.kind === "evidence.cited").at(-1);
  const awareness = byKind(trace, event => event.kind === "awareness.read").at(-1), context = byKind(trace, event => event.kind === "context.packed").at(-1);
  return {
    asked: list(aspects?.data?.asked), answered: list(aspects?.data?.answered), unread: list(aspects?.data?.unread),
    declined: typeof aspects?.data?.declined === "string" ? aspects.data.declined : null,
    unreadAspects: list(cited?.data?.unreadAspects), awarenessUnread: list(awareness?.data?.unreadFields),
    sectionsOmitted: typeof context?.data?.sectionsOmitted === "number" ? context.data.sectionsOmitted : 0,
    omittedIds: typeof context?.data?.omittedIds === "string" ? context.data.omittedIds : null, sections: list(context?.data?.sections),
    notCaptured: DIRECTOR_TRACE_NODES.filter(node => states[node.id] === "not-captured").map(node => node.id),
    seqs: [aspects, cited, awareness, context].filter((event): event is DirectorTraceEvent => !!event).map(event => event.seq),
  };
}
export interface BrainPortions { readonly portions: readonly string[]; readonly leadWriter: string | null; readonly removed: number; readonly delivered: boolean | null; readonly seq: number | null }
/** Which part of the delivered reply the server wrote and which the model wrote, as the delivery event records it. */
export function brainPortions(trace: Pick<DirectorTurnTrace, "events">): BrainPortions {
  const deliver = byKind(trace, event => event.kind === "deliver.message").at(-1), claims = byKind(trace, event => event.kind === "claims.recorded" || event.kind === "claims.checked").at(-1);
  return {
    portions: list(deliver?.data?.portions), leadWriter: typeof deliver?.data?.leadWriter === "string" ? deliver.data.leadWriter : null,
    removed: typeof claims?.data?.removed === "number" ? claims.data.removed : 0, delivered: typeof deliver?.data?.delivered === "boolean" ? deliver.data.delivered : null, seq: deliver?.seq ?? null,
  };
}
/** The checks that ran, in order: claims, freshness, binding, routing, model and outcome. */
export const BRAIN_CHECK_KIND = /^(claims\.|settle\.|bind\.resolved$|route\.|model\.|outcome\.recorded$|semantic\.)/;
export function brainChecks(trace: Pick<DirectorTurnTrace, "events">): DirectorTraceEvent[] {
  return byKind(trace, event => BRAIN_CHECK_KIND.test(event.kind));
}

/* ── the turn's summary, in words ─────────────────────────────────────────────────────────────────────────────────── */

/**
 * THE ROUTE, AS THE TURN RECORDED IT. The summary's route is the one the answering path took; a turn a typed command or
 * an owner's refusal answered may still have EVALUATED the question route (`route.evaluated`, observed) without taking
 * it. That is said as evaluated, and not taken when another owner answered.
 */
/**
 * WHICH MODEL DID WHAT IN THIS TURN (owner, round 12): read from the recorded events, never assumed. The summary's one
 * `model` field is filled by the general answer path only, so a turn the 35B read for the Director, or a draft the
 * specialist wrote and the 35B then checked, said "none recorded". Each role is listed with what became of its output.
 */
export interface BrainModelRole { readonly role: string; readonly model: string | null; readonly outcome: string }
export function brainModelRoles(trace: Pick<DirectorTurnTrace, "events" | "summary">): BrainModelRole[] {
  const events = [...trace.events].sort((a, b) => a.seq - b.seq), out: BrainModelRole[] = [];
  const text = (value: unknown) => typeof value === "string" && value ? value : null;
  const first = (kind: string) => events.find(row => row.kind === kind) ?? null;
  const waiting = first("semantic.waiting"), unavailable = first("semantic.unavailable"), interpreted = first("semantic.interpreted"), decided = first("semantic.decided");
  if (interpreted) {
    const d = decided?.data ?? {};
    const outcome = d.decision === "owner" ? `operation accepted: ${text(d.operation) ?? "?"}${d.shot ? ` on Shot ${d.shot}` : ""}`
      : d.decision === "clarify" ? "operation not taken: the Studio asked a question"
      : d.decision === "studio" ? `Studio operation read: ${text(d.operation) ?? "?"}${text(d.readAs) ? ` (read as ${text(d.readAs)}${d.shot ? ` on Shot ${d.shot}` : ""})` : ""}`
      : d.decision === "human-only" ? "a decision only the filmmaker records: said so, nothing prepared"
      : d.decision === "noted" ? "a preservation requirement, noted" : d.decision === "confirm" ? "a go-ahead, matched against the records"
      : d.decision === "pass" ? "no operation: answered as conversation" : "not decided";
    out.push({ role: "semantic interpretation", model: text(interpreted.data?.model), outcome: `${waiting ? "after waiting for it; " : ""}${outcome}` });
  } else if (unavailable) out.push({ role: "semantic interpretation", model: null, outcome: `unavailable${waiting ? " after waiting" : ""}: ${text(unavailable.data?.why) ?? unavailable.label}` });
  else if (waiting) out.push({ role: "semantic interpretation", model: null, outcome: "waiting for the model" });
  const draft = events.filter(row => row.kind === "proposal.motion-draft").at(-1);
  if (draft) {
    out.push({ role: "motion specialist", model: text(draft.data?.model), outcome: `${draft.data?.secondAttempt ? "first draft failed its check; a focused second attempt was written; " : ""}${draft.status === "rejected" ? "the draft failed its check and was not offered to save" : "the draft was offered for the artist to save"}` });
    if (draft.data?.verifyRoomPassId || draft.status === "rejected") {
      const modelChecked = draft.data?.modelChecked === true;
      out.push({ role: "draft check", model: modelChecked ? text(draft.data?.model) : null,
        outcome: draft.status === "rejected" ? (modelChecked ? "found it does not do what was asked" : "the Studio's own checks found it does not do what was asked; the model's check did not answer")
          : text(draft.data?.verdict) === "satisfies" ? "found the words make each requested change (the words only, not proof the clip will)"
          : text(draft.data?.verdict) === "partial" ? "found the words make the requested changes it can, and named what the Studio cannot promise" : `verdict ${text(draft.data?.verdict) ?? "not recorded"}: the model's check did not answer` });
    }
  }
  const selected = events.filter(row => row.kind === "model.selected").at(-1);
  if (selected) {
    const answered = events.filter(row => row.kind === "model.attempt").some(row => row.data?.outcome === "answered");
    out.push({ role: "creative response", model: text(selected.data?.model), outcome: answered ? (trace.summary.delivered === false ? "answered; not delivered" : "answered") : "did not answer" });
  }
  return out;
}

export function brainRouteWords(trace: Pick<DirectorTurnTrace, "events" | "summary">): string {
  const s = trace.summary;
  if (s.routeDecision) return `${s.routeDecision}${s.routeAnswer ? ` → ${s.routeAnswer}` : ""}`;
  const event = [...trace.events].sort((a, b) => a.seq - b.seq).filter(row => row.kind === "route.decided" || row.kind === "route.evaluated").at(-1);
  if (!event) return "not recorded";
  const decision = typeof event.data?.decision === "string" ? event.data.decision : null, answer = typeof event.data?.answer === "string" ? event.data.answer : null;
  const words = `${decision ?? "no decision"}${answer ? ` → ${answer}` : ""}`;
  if (event.kind === "route.decided") return words;
  const by = s.branch.startsWith("command") ? "a typed command answered" : s.branch === "refused" || (s.httpStatus !== null && s.httpStatus >= 400 && s.httpStatus < 500) ? "the owner's refusal answered"
    : s.branch === "replay" ? "the stored answer was replayed" : null;
  return `evaluated: ${words}${by ? ` (not taken: ${by})` : ""}`;
}
/** A turn's error as the owner meant it: a 4xx is the owner's typed refusal, not a failure; a 5xx or a failed or abandoned turn is an error. */
export function brainErrorKind(trace: Pick<DirectorTurnTrace, "summary" | "state">): "refusal" | "error" | null {
  if (!trace.summary.error) return null;
  const status = trace.summary.httpStatus;
  if (status !== null && status >= 400 && status < 500 && trace.state !== "failed" && trace.state !== "abandoned") return "refusal";
  return "error";
}

/* ── the map's drawing ───────────────────────────────────────────────────────────────────────────────────────────── */


/* ── the deep link ───────────────────────────────────────────────────────────────────────────────────────────────── */

export type BrainScope = { readonly kind: "project"; readonly projectId: string } | { readonly kind: "machine" } | { readonly kind: "all" };
/** `/director?project=<id>&turn=<turnId>&compare=<turnId>`, or `?scope=machine|all` without a project. */
/**
 * THE BRAIN'S TWO PLACES (2026-12-01, owner: "design the actual product"). `director` is the Director itself: the ring of
 * its regions, a turn's recorded path through them, the story of what happened and why. `developer` holds the technical
 * tools behind it, none of which is needed to understand the Director: the trace inspector, the architecture map,
 * capabilities and routing, runtime health and the development evidence. The earlier five views' addresses still open
 * the right place (`?view=live` the Director, the others their developer tool).
 */
export type BrainView = "director" | "developer";
export type BrainDevTool = "trace" | "architecture" | "routing" | "runtime" | "evidence";
export const BRAIN_DEV_TOOLS: readonly { readonly id: BrainDevTool; readonly label: string; readonly about: string }[] = [
  { id: "trace", label: "Trace inspector", about: "A turn's recorded events in full: the execution sequence, every event's data, findings, evidence and checks." },
  { id: "architecture", label: "Architecture map", about: "Every subsystem and every static dependency, layered or as one graph, and how the trace's recording nodes map onto them." },
  { id: "routing", label: "Capabilities and routing", about: "Every operation the Director can start, by workflow, how a request reaches it, who confirms it, and whether it is available in a project now." },
  { id: "runtime", label: "Runtime health", about: "What serves right now: the build, the switches, the models and their health, the queue, recent outcomes and trace capture." },
  { id: "evidence", label: "Development evidence", about: "How far the Director has come, from the versioned evaluation records: capabilities, known limits, evaluations and qualification." },
];
/** An address's `view` (old or new) as a place and a tool. */
export function brainPlaceOf(view: string | null, tool: string | null): { readonly view: BrainView; readonly tool: BrainDevTool } {
  const dev = BRAIN_DEV_TOOLS.some(row => row.id === tool) ? tool as BrainDevTool : "trace";
  if (view === "developer") return { view: "developer", tool: dev };
  if (view === "overview") return { view: "developer", tool: "runtime" };
  if (view === "architecture") return { view: "developer", tool: "architecture" };
  if (view === "routing") return { view: "developer", tool: "routing" };
  if (view === "maturity") return { view: "developer", tool: "evidence" };
  return { view: "director", tool: dev };
}
export function brainHref(input: { readonly scope: BrainScope | null; readonly turn?: string | null; readonly compare?: string | null; readonly view?: BrainView | null; readonly tool?: BrainDevTool | null }): string {
  const params = new URLSearchParams();
  if (input.view === "developer") { params.set("view", "developer"); params.set("tool", input.tool ?? "trace"); }
  if (input.scope?.kind === "project") params.set("project", input.scope.projectId);
  else if (input.scope) params.set("scope", input.scope.kind);
  if (input.turn) params.set("turn", input.turn);
  if (input.compare) params.set("compare", input.compare);
  const query = params.toString();
  return query ? `/director?${query}` : "/director";
}
/** The turns list's query for a scope, an origin filter and a page. */
export function brainTurnsQuery(scope: BrainScope, origin: string, before: string | null, limit = 40): string {
  const params = new URLSearchParams();
  if (scope.kind === "project") params.set("projectId", scope.projectId); else params.set("scope", scope.kind);
  params.set("origin", origin);
  params.set("limit", String(limit));
  if (before) params.set("before", before);
  return params.toString();
}

/* ── who wrote the reply ─────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * THE DELIVERED REPLY, BY WHO WROTE IT (Director Brain redesign, 2026-12-01). Read from the record only: the delivery
 * event's `portions` (what the reply is made of, e.g. "server lead" + "model text", "server text", "model text (trimmed)
 * + server statement") and the reply's own stored server lead (`semantic.lead`, `operationalLead`). The lead is split off
 * only when the reply text starts with it word for word; otherwise the reply is one part, labelled by what the record
 * says, and "not recorded" when the record says nothing. Nothing is attributed by guessing from the words.
 */
/** mixed: the record names a model part and a server part in one portion ("model text (trimmed) + server statement") and
 *  does not record where one ends, so the part is not split and not given to either. */
export type BrainReplyWriter = "server" | "model" | "mixed" | "unrecorded";
export interface BrainReplyPart { readonly writer: BrainReplyWriter; readonly text: string; readonly recorded: string }
const writerOf = (portion: string | undefined): BrainReplyWriter => {
  if (!portion) return "unrecorded";
  const model = /model text/.test(portion), server = /server (text|lead|statement)/.test(portion);
  return model && server ? "mixed" : model ? "model" : server ? "server" : "unrecorded";
};
export function brainReplyParts(detail: Pick<DirectorBrainDetail, "messages" | "trace" | "semantic">): BrainReplyPart[] | null {
  const text = detail.messages.assistant?.text;
  if (typeof text !== "string") return null;
  const deliver = [...detail.trace.events].sort((a, b) => a.seq - b.seq).filter(event => event.kind === "deliver.message").at(-1);
  const portions = list(deliver?.data?.portions);
  const lead = detail.semantic?.lead?.text ?? null;
  if (lead && portions.length >= 2 && text.startsWith(lead)) {
    const rest = text.slice(lead.length).replace(/^\s+/, "");
    return [{ writer: "server", text: lead, recorded: portions[0] }, ...(rest ? [{ writer: writerOf(portions[1]), text: rest, recorded: portions[1] }] : [])];
  }
  if (portions.length === 1) return [{ writer: writerOf(portions[0]), text, recorded: portions[0] }];
  return [{ writer: "unrecorded", text, recorded: portions.length ? portions.join(" + ") : "not recorded" }];
}

/* ── the turn list's filters ─────────────────────────────────────────────────────────────────────────────────────── */

/**
 * THE TURN LIST'S FILTERS (Director Brain redesign, 2026-12-01): over the rows already read, by what each row records:
 * the words (the artist's, where the list carries them, and the branch, model and id), the project (in the every-turn
 * scope), the outcome (state), the model, the branch or operation that answered, live capture or not, and the day it
 * started (inclusive, in the viewer's time zone). Origin is the server's filter (it decides which words may be read).
 */
export interface BrainTurnFilter {
  readonly words: string;
  readonly state: "any" | DirectorTurnTrace["state"];
  readonly model: string;
  readonly branch: string;
  readonly project: string;
  readonly capture: "any" | "live" | "recorded";
  /** yyyy-mm-dd, inclusive; empty for no bound. */
  readonly from: string;
  readonly to: string;
}
export const BRAIN_NO_FILTER: BrainTurnFilter = { words: "", state: "any", model: "", branch: "", project: "", capture: "any", from: "", to: "" };
export const BRAIN_NO_MODEL = "__none__";
const localDay = (iso: string) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : ""; };
export function brainFilterRows<T extends DirectorBrainRow>(rows: readonly T[], filter: BrainTurnFilter): T[] {
  const words = filter.words.trim().toLowerCase();
  return rows.filter(row => (filter.state === "any" || row.state === filter.state)
    && (!filter.model || (filter.model === BRAIN_NO_MODEL ? !row.summary.model : row.summary.model === filter.model))
    && (!filter.branch || row.summary.branch === filter.branch)
    && (!filter.project || row.projectId === filter.project)
    && (filter.capture === "any" || (filter.capture === "live") === (row.capture.source === "live"))
    && (!filter.from || localDay(row.startedAt) >= filter.from)
    && (!filter.to || localDay(row.startedAt) <= filter.to)
    && (!words || [row.preview ?? "", row.summary.branch, row.summary.model ?? "", row.summary.path ?? "", row.origin, row.origin === "production" ? "artist" : row.origin === "unknown" ? "origin not recorded" : "", row.surface, BRAIN_STATE_WORDS[row.state].label, row.id]
      .join(" ").toLowerCase().includes(words)));
}
/** How many filters are set (words excluded). */
export const brainFilterCount = (filter: BrainTurnFilter) =>
  [filter.state !== "any", !!filter.model, !!filter.branch, !!filter.project, filter.capture !== "any", !!filter.from, !!filter.to].filter(Boolean).length;
