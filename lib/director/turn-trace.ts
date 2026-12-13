/**
 * THE DIRECTOR'S TURN TRACE (`director-turn-trace-v1`, 2026-11-29): what one Director interaction did, as events in the
 * order the application recorded them, for the Director Brain (`/director`). Client-safe and pure: the contract, the map
 * of the Director's real subsystems the events land on, and the read-only derivations the page draws (node states,
 * trace-supported findings, a comparison of two turns). The recorder is `turn-trace-server.ts`; the projection of a
 * stored message is `turn-trace-projection.ts`; docs/DIRECTOR_GLASS_BOX.md is the operational guide.
 *
 * THREE KINDS OF EVENT, NEVER MIXED UP (`basis`):
 *   - "observed": recorded live, while the turn ran, at the owner boundary that did the work (a hook in the owner, or the
 *     route's own progress observer). Its time is the time it happened.
 *   - "recorded": read off what the turn stored when it finished: the assistant message's reading, provenance, outcome and
 *     cards. True of the turn, but its time is the message's, not the moment inside the turn.
 *   - "derived": computed by the trace from recorded fields (a duration from two stored timings). Never a new fact.
 * A turn written before v1 has only "recorded" events and reads as `capture.source: "message-projection"`: the page says
 * so and never fills the missing live events in.
 *
 * WHAT A TRACE NEVER HOLDS: the artist's words or the model's words (the chat and the Room Pass own those, behind their
 * existing disclosure), credentials, or anything a route uses to decide. Observability writes nothing a route reads:
 * recording is outside business-state hashes, freshness decisions and model context, and a failure to record is
 * swallowed. Data values are bounded scalars (`boundDirectorTraceData`); labels are the server's own words.
 */

export const DIRECTOR_TURN_TRACE_SCHEMA = "director-turn-trace-v1" as const;
/** At most this many events per turn; the rest are counted in `capture.dropped`, never silently lost. */
export const DIRECTOR_TRACE_MAX_EVENTS = 200;
/** A value string is cut to this many characters; a data object keeps at most this many keys. */
export const DIRECTOR_TRACE_MAX_STRING = 240;
export const DIRECTOR_TRACE_MAX_KEYS = 24;
export const DIRECTOR_TRACE_MAX_REFS = 24;
/** An event's label and rule are kept to these many characters. */
export const DIRECTOR_TRACE_LABEL_MAX = 600;
export const DIRECTOR_TRACE_RULE_MAX = 400;
export const DIRECTOR_TRACE_MAX_ARRAY = 16;

/** The Director's subsystems as the map draws them. Each event lands on exactly one. */
export type DirectorTraceNodeId =
  | "intake" | "ledger"
  | "interpret" | "bind" | "intent"
  | "route" | "owner"
  | "awareness" | "records" | "decisions"
  | "context" | "scheduler" | "model"
  | "claims" | "settle"
  | "proposal" | "consent" | "execute" | "outcome"
  | "deliver";

export type DirectorTraceStatus =
  /** Did its work and produced its result. */
  | "ok"
  /** A note: something was read or noted, no verdict. */
  | "info"
  /** Changed what passed through (a sentence removed, a name renamed, an answer re-read). */
  | "changed"
  /** Held something back from delivery. */
  | "withheld"
  /** Refused: an owner declined the request or a check refused content. */
  | "rejected"
  | "failed"
  | "waiting"
  | "cancelled"
  /** Could not run: its source or model was not available. */
  | "unavailable"
  /** Considered and not taken (a route not chosen, a step the branch passed by). */
  | "skipped"
  /** Could not decide between readings; kept explicit. */
  | "ambiguous";

export type DirectorTraceBasis = "observed" | "recorded" | "derived";
export type DirectorTraceScalar = string | number | boolean | null;
export type DirectorTraceValue = DirectorTraceScalar | readonly DirectorTraceScalar[];

export interface DirectorTraceRef {
  readonly kind: string;
  readonly id: string;
  readonly version?: number | null;
  readonly sha?: string | null;
  readonly label?: string;
  /** For evidence: its standing (current, superseded, unread, missing …) and origin (human, system, model …). */
  readonly standing?: string;
  readonly origin?: string;
}

export interface DirectorTraceEvent {
  /** Dense from 0 in the order the recorder appended them. */
  readonly seq: number;
  readonly at: string;
  /** Milliseconds since the turn started; null on a "recorded" event of a turn with no live capture. */
  readonly t: number | null;
  readonly node: DirectorTraceNodeId;
  /** A dotted kind, e.g. "route.decided", "model.attempt", "claims.checked". */
  readonly kind: string;
  readonly status: DirectorTraceStatus;
  readonly basis: DirectorTraceBasis;
  /** The code owner that did the work (a module path), so a reader knows where to look. */
  readonly owner: string;
  /** Plain words, written by the server. */
  readonly label: string;
  /** The rule or recorded reason the owner gave; null when it recorded none. */
  readonly rule?: string | null;
  readonly durationMs?: number | null;
  readonly refs?: readonly DirectorTraceRef[];
  readonly data?: Readonly<Record<string, DirectorTraceValue>>;
  /** An identical note made more than once in the turn (several owners read the same request head) counts here. */
  readonly count?: number;
  /** What the capture bounds left out of this event, so a reader can say so instead of showing a shortened value as whole:
   *  data keys not kept (past the key limit, or object values), cited records past the ref limit, and whether the label or
   *  rule was cut. Absent when nothing was left out (and on every event captured before 2026-11-30). */
  readonly uncaptured?: DirectorTraceUncaptured;
}
export interface DirectorTraceUncaptured { readonly keys?: number; readonly refs?: number; readonly label?: boolean; readonly rule?: boolean }

export type DirectorTraceSurface = "project-conversation" | "first-reply" | "header-chat";
/** Who made the turn. The recorder writes the first three (`x-zb-trace-origin`, or the instance's default). "unknown" is a turn
 *  read off its stored messages with no live capture (`directorRecordedOnlyTrace`): the messages record no origin, so it
 *  is not assumed to be the artist's (Director Brain redesign, 2026-12-01); its words are withheld like an evaluation's. */
export type DirectorTraceOrigin = "production" | "evaluation" | "experiment" | "unknown";
export type DirectorTraceState = "running" | "complete" | "failed" | "abandoned" | "recorded-only";

export interface DirectorTraceBuild { readonly servedRevision: string | null; readonly buildId: string | null; readonly slot: string | null }

export interface DirectorTraceSummary {
  /** Which branch of the route answered: "reply", "records", "fixed", "command:<family>", "proposal:<card>", "refused", "error". */
  readonly branch: string;
  readonly path: string | null;
  readonly routeDecision: string | null;
  readonly routeAnswer: string | null;
  readonly answeredFrom: string | null;
  readonly model: string | null;
  readonly modelInvoked: boolean | null;
  readonly delivered: boolean | null;
  readonly withheldBy: readonly string[];
  readonly removed: number;
  readonly changed: boolean | null;
  readonly httpStatus: number | null;
  readonly error: string | null;
}

export interface DirectorTurnTrace {
  readonly schema: typeof DIRECTOR_TURN_TRACE_SCHEMA;
  /** The trace id; for a turn with no live capture, `msg:<assistant message id>` (or `msg:<user message id>`). */
  readonly id: string;
  readonly surface: DirectorTraceSurface;
  readonly origin: DirectorTraceOrigin;
  readonly projectId: string | null;
  readonly requestId: string | null;
  readonly ledgerId: string | null;
  readonly attempt: number | null;
  readonly userMessageId: string | null;
  readonly assistantMessageId: string | null;
  readonly roomPassId: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly durationMs: number | null;
  readonly state: DirectorTraceState;
  readonly build: DirectorTraceBuild | null;
  readonly capture: {
    readonly version: 1;
    /** "live": events were recorded as the turn ran; "message-projection": only what its stored messages say. */
    readonly source: "live" | "message-projection";
    readonly events: number;
    readonly dropped: number;
    readonly deduped: number;
    /** The recorder's own time in this turn (ms): hooks, bounding, the start write and the final projection (the final row write itself is not in it); null when not live. */
    readonly overheadMs: number | null;
  };
  readonly summary: DirectorTraceSummary;
  readonly events: readonly DirectorTraceEvent[];
}

/** A list row: the summary without the events. */
export type DirectorTurnTraceRow = Omit<DirectorTurnTrace, "events">;

/**
 * A short, non-reversible key of some text (FNV-1a, 32 bits, hex): lets the trace say that two owners read the SAME input
 * (the turn's own words, or a reader's variant of them) without keeping the words. Not a security hash.
 */
export function directorTraceTextKey(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash.toString(16).padStart(8, "0");
}

/* ── bounding ───────────────────────────────────────────────────────────────────────────────────────────────────── */

const cut = (value: string, max = DIRECTOR_TRACE_MAX_STRING) => value.length > max ? `${value.slice(0, max - 1)}…` : value;
function scalar(value: unknown): DirectorTraceScalar | undefined {
  if (value === null) return null;
  if (typeof value === "string") return cut(value);
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
  if (typeof value === "boolean") return value;
  return undefined;
}
/** Bounded scalar data: strings cut, at most `DIRECTOR_TRACE_MAX_KEYS` keys, arrays of scalars only; objects dropped. */
export function boundDirectorTraceData(data: Readonly<Record<string, unknown>> | undefined): Record<string, DirectorTraceValue> | undefined {
  if (!data) return undefined;
  const out: Record<string, DirectorTraceValue> = {};
  let keys = 0;
  for (const [key, value] of Object.entries(data)) {
    if (keys >= DIRECTOR_TRACE_MAX_KEYS) break;
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      const items = value.slice(0, DIRECTOR_TRACE_MAX_ARRAY).map(scalar).filter((row): row is DirectorTraceScalar => row !== undefined);
      out[cut(key, 48)] = value.length > DIRECTOR_TRACE_MAX_ARRAY ? [...items, `+${value.length - DIRECTOR_TRACE_MAX_ARRAY} more`] : items;
    } else {
      const row = scalar(value);
      if (row === undefined) continue;
      out[cut(key, 48)] = row;
    }
    keys += 1;
  }
  return out;
}
/** What `boundDirectorTraceData`/`boundDirectorTraceRefs` and the label/rule limits will leave out of a draft, or undefined. */
export function directorTraceUncaptured(input: { readonly data?: Readonly<Record<string, unknown>>; readonly refs?: readonly unknown[]; readonly label?: string; readonly rule?: string | null }): DirectorTraceUncaptured | undefined {
  let kept = 0, keys = 0;
  for (const value of Object.values(input.data ?? {})) {
    if (value === undefined) continue;
    const storable = Array.isArray(value) || value === null || ["string", "number", "boolean"].includes(typeof value);
    if (!storable || kept >= DIRECTOR_TRACE_MAX_KEYS) { keys += 1; continue; }
    kept += 1;
  }
  const refs = Math.max(0, (input.refs?.length ?? 0) - DIRECTOR_TRACE_MAX_REFS);
  const label = (input.label?.length ?? 0) > DIRECTOR_TRACE_LABEL_MAX, rule = typeof input.rule === "string" && input.rule.length > DIRECTOR_TRACE_RULE_MAX;
  if (!keys && !refs && !label && !rule) return undefined;
  return { ...(keys ? { keys } : {}), ...(refs ? { refs } : {}), ...(label ? { label } : {}), ...(rule ? { rule } : {}) };
}
export function boundDirectorTraceRefs(refs: readonly DirectorTraceRef[] | undefined): DirectorTraceRef[] | undefined {
  if (!refs?.length) return undefined;
  return refs.slice(0, DIRECTOR_TRACE_MAX_REFS).map(ref => ({
    kind: cut(String(ref.kind), 64), id: cut(String(ref.id), 160),
    ...(ref.version !== undefined ? { version: typeof ref.version === "number" && Number.isFinite(ref.version) ? ref.version : null } : {}),
    ...(ref.sha !== undefined ? { sha: ref.sha === null ? null : cut(String(ref.sha), 72) } : {}),
    ...(ref.label !== undefined ? { label: cut(String(ref.label), 120) } : {}),
    ...(ref.standing !== undefined ? { standing: cut(String(ref.standing), 24) } : {}),
    ...(ref.origin !== undefined ? { origin: cut(String(ref.origin), 24) } : {}),
  }));
}

/* ── the map: the Director's real subsystems ───────────────────────────────────────────────────────────────────── */

export type DirectorTraceGroup = "intake" | "understand" | "route" | "memory" | "model" | "checks" | "action" | "deliver";
export interface DirectorTraceNodeSpec {
  readonly id: DirectorTraceNodeId;
  readonly group: DirectorTraceGroup;
  readonly title: string;
  /** The owner module(s) the node stands for. */
  readonly owners: readonly string[];
  /** One sentence a newcomer can read. */
  readonly about: string;
  /** Layout, 0..1 of the drawing's width and height. */
  readonly x: number;
  readonly y: number;
}
export const DIRECTOR_TRACE_GROUPS: readonly { readonly id: DirectorTraceGroup; readonly title: string; readonly about: string }[] = [
  { id: "intake", title: "Intake", about: "The request as it arrived, and the ledger that makes a retry a replay." },
  { id: "understand", title: "Understanding", about: "What the words name: scope, target, version and intent. Pure readers; nothing is read from a store." },
  { id: "route", title: "Routing", about: "Which owner answers: the records, a fixed reply, a command, or the model." },
  { id: "memory", title: "Records & memory", about: "What the turn read: its awareness snapshot, the records answer and recorded decisions." },
  { id: "model", title: "Model", about: "The context the model was given, which model was chosen, and what it did." },
  { id: "checks", title: "Checks", about: "What was checked before delivery: claims against the records, and whether the records changed meanwhile." },
  { id: "action", title: "Proposal & action", about: "What was proposed, consented to, executed and confirmed by the owners." },
  { id: "deliver", title: "Delivery", about: "What reached the artist, and which part the server or the model wrote." },
];
export const DIRECTOR_TRACE_NODES: readonly DirectorTraceNodeSpec[] = [
  { id: "intake", group: "intake", title: "Request", owners: ["app/api/projects/[projectId]/director/route.ts", "app/api/director/chat/route.ts"], about: "The artist's turn arrived: its surface, bound cards and typed command, if any.", x: 0.05, y: 0.42 },
  { id: "ledger", group: "intake", title: "Request ledger", owners: ["lib/projects/director.ts"], about: "beginDirectorRequest: a new request is claimed; the same requestId again is a replay of the stored answer.", x: 0.05, y: 0.72 },
  { id: "interpret", group: "understand", title: "Request head", owners: ["lib/director/request-head.ts"], about: "The scope phrase, the record it names and any stated version, read once and shared by every owner.", x: 0.19, y: 0.22 },
  { id: "bind", group: "understand", title: "Version binding", owners: ["lib/director/stated-version.ts"], about: "A stated version resolved against the bound record: match, conflict, unresolved or none.", x: 0.19, y: 0.5 },
  { id: "intent", group: "understand", title: "Message intent", owners: ["lib/director/message-intent.ts"], about: "Whether the Editor's words are an edit request, a question, a correction or another owner's change.", x: 0.19, y: 0.78 },
  { id: "route", group: "route", title: "Question route", owners: ["lib/director/question-route.ts"], about: "Labels the question (records, story, creative …) and chooses records, model or the earlier path, with its rule.", x: 0.34, y: 0.32 },
  { id: "owner", group: "route", title: "Selected owner", owners: ["app/api/projects/[projectId]/director/route.ts"], about: "The branch that answered: a records answer, a fixed reply, a command owner, a card, or the model path.", x: 0.34, y: 0.66 },
  { id: "awareness", group: "memory", title: "Awareness", owners: ["lib/director/awareness.ts", "lib/director/awareness-store-server.ts"], about: "The turn's snapshot of the project: requests, proposals, accepted, superseded, running, failures, capabilities.", x: 0.5, y: 0.14 },
  { id: "records", group: "memory", title: "Records answer", owners: ["lib/director/records-answer.ts", "lib/director/project-facts.ts"], about: "Aspects a records question asked, those answered from the records, and those that could not be read.", x: 0.5, y: 0.42 },
  { id: "decisions", group: "memory", title: "Evidence", owners: ["lib/director/evidence-view.ts", "lib/studio/kernel/evidence.ts"], about: "Evidence items the answer cited, each with its standing and origin.", x: 0.5, y: 0.7 },
  { id: "context", group: "model", title: "Context pack", owners: ["lib/director/context-pack.ts"], about: "The authoritative context the model was given: records with versions and shas, sections shown and omitted.", x: 0.64, y: 0.14 },
  { id: "scheduler", group: "model", title: "Model routing", owners: ["lib/director/model-routing.ts"], about: "Which model was eligible and chosen, the wait for capacity, and any fallback.", x: 0.64, y: 0.42 },
  { id: "model", group: "model", title: "Inference", owners: ["lib/director/conversation-server.ts", "lib/brain/room-pass.ts"], about: "Each model call: first word, writing time, tokens, and what stopped it.", x: 0.64, y: 0.7 },
  { id: "claims", group: "checks", title: "Claim checks", owners: ["lib/director/fact-claims.ts", "lib/director/plain-names.ts"], about: "Sentences the records do not support are removed, by kind; internal names are renamed.", x: 0.78, y: 0.28 },
  { id: "settle", group: "checks", title: "Freshness", owners: ["lib/director/conversation-server.ts"], about: "settleDirectorAnswer: were the records it read still current at delivery? Kept, re-read or withheld.", x: 0.78, y: 0.6 },
  { id: "proposal", group: "action", title: "Proposal", owners: ["lib/director/edit-sequence-conversation.ts", "lib/director/story-development-server.ts"], about: "A previewed change waiting for the artist: an Editor proposal, a story draft, a card.", x: 0.5, y: 0.94 },
  { id: "consent", group: "action", title: "Consent", owners: ["lib/director/project-conversation-server.ts"], about: "The artist's press or typed decision, bound to the exact card it answers.", x: 0.64, y: 0.94 },
  { id: "execute", group: "action", title: "Execution", owners: ["lib/director/command-outcome-server.ts"], about: "The command owner ran: a planning pass queued, an edit applied, a decision recorded.", x: 0.78, y: 0.94 },
  { id: "outcome", group: "action", title: "Outcome", owners: ["lib/director/turn-outcome.ts"], about: "What the server says the turn did, each statement checked against the post-command records.", x: 0.92, y: 0.86 },
  { id: "deliver", group: "deliver", title: "Delivered", owners: ["lib/projects/director.ts"], about: "The message the artist saw, and which part was written by the server or by the model.", x: 0.93, y: 0.42 },
];
export const directorTraceNode = (id: DirectorTraceNodeId) => DIRECTOR_TRACE_NODES.find(row => row.id === id)!;

/* ── node states for the map ────────────────────────────────────────────────────────────────────────────────────── */

/** What the map draws for a node in one turn. "not-captured" is a node the turn's capture could not have seen. */
export type DirectorTraceNodeState = "idle" | "ok" | "changed" | "withheld" | "failed" | "waiting" | "unavailable" | "bypassed" | "ambiguous" | "not-captured";
const STATE_RANK: Readonly<Record<DirectorTraceNodeState, number>> = { failed: 9, withheld: 8, ambiguous: 7, unavailable: 6, changed: 5, waiting: 4, ok: 3, bypassed: 2, "not-captured": 1, idle: 0 };
function stateOf(status: DirectorTraceStatus): DirectorTraceNodeState {
  switch (status) {
    case "failed": case "cancelled": return "failed";
    case "withheld": case "rejected": return "withheld";
    case "ambiguous": return "ambiguous";
    case "unavailable": return "unavailable";
    case "changed": return "changed";
    case "waiting": return "waiting";
    case "skipped": return "bypassed";
    default: return "ok";
  }
}
/** Nodes only a live capture can see: understanding happens inside pure readers whose results the message does not store. */
const LIVE_ONLY: ReadonlySet<DirectorTraceNodeId> = new Set(["interpret", "bind", "intent"]);
/**
 * Each node's state in this turn, from its events up to `untilSeq` (replay), the worst status winning. A node with no
 * event is "idle", or "not-captured" when the turn has no live capture and only a live capture could have seen it.
 */
export function directorTraceNodeStates(trace: Pick<DirectorTurnTrace, "events" | "capture">, untilSeq = Infinity): Record<DirectorTraceNodeId, DirectorTraceNodeState> {
  const out = {} as Record<DirectorTraceNodeId, DirectorTraceNodeState>;
  for (const node of DIRECTOR_TRACE_NODES) out[node.id] = trace.capture.source === "live" || !LIVE_ONLY.has(node.id) ? "idle" : "not-captured";
  for (const event of trace.events) {
    if (event.seq > untilSeq) continue;
    const next = stateOf(event.status), now = out[event.node];
    if (now === "idle" || now === "not-captured" || STATE_RANK[next] > STATE_RANK[now]) out[event.node] = next;
  }
  return out;
}
/** The nodes the turn passed through, in first-visit order: the lit path. */
export function directorTracePath(trace: Pick<DirectorTurnTrace, "events">, untilSeq = Infinity): DirectorTraceNodeId[] {
  const seen: DirectorTraceNodeId[] = [];
  for (const event of trace.events) if (event.seq <= untilSeq && event.status !== "skipped" && !seen.includes(event.node)) seen.push(event.node);
  return seen;
}

/* ── findings: symptoms the trace establishes ───────────────────────────────────────────────────────────────────── */

export type DirectorTraceFindingKind =
  | "route-abstained" | "route-answer-differs" | "scope-conflict" | "version-unbound" | "unread-records" | "context-omitted"
  | "claims-removed" | "reply-reduced" | "answer-withheld" | "model-fallback" | "model-stopped" | "model-failed"
  | "outcome-unconfirmed" | "command-refused" | "turn-failed" | "capture-incomplete" | "events-dropped";
export interface DirectorTraceFinding {
  readonly kind: DirectorTraceFindingKind;
  readonly severity: "info" | "warn" | "error";
  readonly title: string;
  /** What the trace shows, in plain words. It names a symptom and its events; it never claims a cause it did not record. */
  readonly detail: string;
  /** The events that establish it. */
  readonly seqs: readonly number[];
  readonly node: DirectorTraceNodeId;
}
const eventsOf = (trace: Pick<DirectorTurnTrace, "events">, kind: string) => trace.events.filter(event => event.kind === kind);
const str = (value: DirectorTraceValue | undefined) => typeof value === "string" ? value : null;
const num = (value: DirectorTraceValue | undefined) => typeof value === "number" ? value : null;
/**
 * WHAT THE TRACE ESTABLISHES, AS SYMPTOMS. Each finding cites the events it rests on. "The route chose records and the
 * answer came from the model" is a finding; why the route chose records is the route's recorded rule, shown beside it,
 * and nothing here guesses past that.
 */
export function directorTraceFindings(trace: Pick<DirectorTurnTrace, "events" | "capture" | "state" | "summary">): DirectorTraceFinding[] {
  const out: DirectorTraceFinding[] = [];
  const add = (finding: DirectorTraceFinding) => out.push(finding);
  if (trace.capture.source !== "live") add({ kind: "capture-incomplete", severity: "info", node: "intake", seqs: [],
    title: "Recorded before live capture", detail: "This turn has no live events: only what its stored messages record is shown. Interpretation, version binding and intent were not captured, and nothing here fills them in." });
  if (trace.capture.dropped > 0) add({ kind: "events-dropped", severity: "warn", node: "intake", seqs: [],
    title: "Events dropped at the bound", detail: `${trace.capture.dropped} events past the ${DIRECTOR_TRACE_MAX_EVENTS}-event bound were counted and not stored.` });
  /* The turn's own words, by key: a head read of an owner's variant (lowercased, vocabulary-corrected) is said to be one. */
  const turnKey = str(eventsOf(trace, "intake.request")[0]?.data?.textKey);
  for (const event of eventsOf(trace, "interpret.head")) {
    const own = !turnKey || str(event.data?.inputKey) === turnKey;
    if (str(event.data?.conflict)) add({ kind: "scope-conflict", severity: own ? "warn" : "info", node: "interpret", seqs: [event.seq],
      title: own ? "Two scopes named" : "Two scopes named (in an owner's variant of the words)",
      detail: `The request head read a ${str(event.data?.conflict)} conflict between its scope phrases${own ? "" : ", reading an owner's variant of the turn's words, not the words as typed"}; each owner asks one question and starts nothing.` });
  }
  for (const event of eventsOf(trace, "bind.resolved")) {
    const outcome = str(event.data?.outcome);
    if (outcome === "unresolved" || outcome === "conflict") add({ kind: "version-unbound", severity: "warn", node: "bind", seqs: [event.seq],
      title: outcome === "unresolved" ? "Stated version not found" : "Stated version conflicts", detail: event.label });
  }
  const routeEvents = eventsOf(trace, "route.decided").length ? eventsOf(trace, "route.decided") : eventsOf(trace, "route.evaluated");
  for (const event of routeEvents) {
    if (str(event.data?.abstain)) add({ kind: "route-abstained", severity: "info", node: "route", seqs: [event.seq],
      title: "Route abstained", detail: `The question route abstained (${str(event.data?.abstain)}) and the turn took ${str(event.data?.answer) ?? "the earlier"} path.` });
  }
  const route = routeEvents.at(-1), path = trace.summary.path;
  if (route && path) {
    const answer = str(route.data?.answer);
    const recordsRoute = answer === "records", modelPath = path === "general" || path === "first-conversation";
    if (recordsRoute && modelPath) add({ kind: "route-answer-differs", severity: "warn", node: "owner", seqs: [route.seq],
      title: "Records route, model answer", detail: "The route chose a records answer and the reply was written by the model path. The records answer's own events say whether it declined an aspect." });
  }
  for (const event of eventsOf(trace, "records.aspects")) {
    const unread = event.data?.unread;
    if (Array.isArray(unread) && unread.length) add({ kind: "unread-records", severity: "warn", node: "records", seqs: [event.seq],
      title: "Records not read", detail: `Asked and not answered because the record it needs was not read: ${unread.join(", ")}.` });
  }
  for (const event of eventsOf(trace, "awareness.read")) {
    const unread = event.data?.unreadFields;
    if (Array.isArray(unread) && unread.length) add({ kind: "unread-records", severity: "warn", node: "awareness", seqs: [event.seq],
      title: "Awareness reader failed", detail: `These parts of the snapshot were not read: ${unread.join(", ")}.` });
  }
  for (const event of eventsOf(trace, "context.packed")) {
    const omitted = num(event.data?.sectionsOmitted);
    if (omitted && omitted > 0) add({ kind: "context-omitted", severity: "info", node: "context", seqs: [event.seq],
      title: "Context left out at the budget", detail: `${omitted} context sections were cut or left out by the pack's budget (${str(event.data?.omittedIds) ?? "see the event"}).` });
  }
  for (const event of eventsOf(trace, "claims.checked")) {
    const removed = num(event.data?.removed) ?? 0;
    if (removed > 0) add({ kind: "claims-removed", severity: "warn", node: "claims", seqs: [event.seq],
      title: `${removed} sentence${removed === 1 ? "" : "s"} removed`, detail: `The claim check removed model sentences the records do not support (${str(event.data?.kinds) ?? "kinds recorded"}). The Room Pass keeps the raw answer.` });
    if (event.data?.substantive === false) add({ kind: "reply-reduced", severity: "error", node: "claims", seqs: [event.seq],
      title: "Reply reduced to the server statement", detail: "No model words were left after the check: the artist saw only the server's statement." });
  }
  for (const event of eventsOf(trace, "deliver.message")) {
    if (event.status === "withheld") add({ kind: "answer-withheld", severity: "warn", node: "deliver", seqs: [event.seq],
      title: "Answer withheld", detail: `The model's answer was not delivered (${str(event.data?.withheldBy) ?? "check recorded"}).` });
  }
  for (const event of eventsOf(trace, "model.attempt")) {
    if (event.status === "failed" || event.status === "skipped" || event.status === "cancelled") add({ kind: "model-fallback", severity: "info", node: "scheduler", seqs: [event.seq],
      title: "A model gave way", detail: event.label });
  }
  for (const event of eventsOf(trace, "model.deadline")) {
    if (str(event.data?.stoppedBy)) add({ kind: "model-stopped", severity: "warn", node: "model", seqs: [event.seq],
      title: "Model call stopped by its bound", detail: `The answer deadline stopped the call at "${str(event.data?.stoppedBy)}".` });
  }
  for (const event of trace.events) if (event.node === "model" && event.status === "failed" && event.kind !== "model.attempt") add({ kind: "model-failed", severity: "error", node: "model", seqs: [event.seq],
    title: "Model call failed", detail: event.label });
  for (const event of eventsOf(trace, "outcome.recorded")) {
    const unsupported = num(event.data?.unsupported) ?? 0;
    if (unsupported > 0) add({ kind: "outcome-unconfirmed", severity: "warn", node: "outcome", seqs: [event.seq],
      title: "Outcome not confirmed", detail: `${unsupported} statement${unsupported === 1 ? "" : "s"} the owner's result implied were not supported by the post-command records and were not shown.` });
  }
  for (const event of eventsOf(trace, "owner.refused")) add({ kind: "command-refused", severity: "info", node: "owner", seqs: [event.seq], title: "An owner refused", detail: event.label });
  if (trace.state === "failed" || trace.state === "abandoned") {
    const last = [...trace.events].reverse().find(event => event.status === "failed");
    add({ kind: "turn-failed", severity: "error", node: last?.node ?? "intake", seqs: last ? [last.seq] : [],
      title: trace.state === "abandoned" ? "The turn never finished" : "The turn failed", detail: trace.summary.error ?? (trace.state === "abandoned" ? "The trace was opened and never closed: the server stopped or the request died." : "Failed.") });
  }
  return out;
}

/* ── comparison of two captured turns ───────────────────────────────────────────────────────────────────────────── */

export interface DirectorTraceComparisonRow {
  readonly aspect: "build" | "branch" | "route" | "binding" | "evidence" | "model-input" | "model" | "checks" | "delivery" | "outcome";
  readonly title: string;
  readonly a: string;
  readonly b: string;
  readonly same: boolean;
}
const join = (values: readonly (string | null | undefined)[]) => values.filter((value): value is string => !!value).join(" · ") || "—";
function lastData(trace: Pick<DirectorTurnTrace, "events">, kind: string): Readonly<Record<string, DirectorTraceValue>> | null {
  return eventsOf(trace, kind).at(-1)?.data ?? null;
}
function refsOf(trace: Pick<DirectorTurnTrace, "events">, node: DirectorTraceNodeId): string {
  const ids = new Set<string>();
  for (const event of trace.events) if (event.node === node) for (const ref of event.refs ?? []) ids.add(`${ref.kind}:${ref.id}${ref.version != null ? ` v${ref.version}` : ""}`);
  return [...ids].sort().join(", ") || "—";
}
const flat = (value: DirectorTraceValue | undefined) => value === undefined || value === null ? null : Array.isArray(value) ? value.join(", ") : String(value);
/** Two turns side by side, aspect by aspect, from their recorded events only. Read-only; nothing is re-run. */
export function directorTraceCompare(a: DirectorTurnTrace, b: DirectorTurnTrace): DirectorTraceComparisonRow[] {
  const row = (aspect: DirectorTraceComparisonRow["aspect"], title: string, left: string, right: string): DirectorTraceComparisonRow => ({ aspect, title, a: left, b: right, same: left === right });
  const route = (trace: DirectorTurnTrace) => { const data = lastData(trace, "route.decided") ?? lastData(trace, "route.evaluated"); return data ? join([flat(data.decision), flat(data.answer), flat(data.labels)]) : "not recorded"; };
  const binding = (trace: DirectorTurnTrace) => {
    if (trace.capture.source !== "live") return "not captured";
    const head = lastData(trace, "interpret.head"), bind = lastData(trace, "bind.resolved");
    return join([head ? `target ${flat(head.target) ?? "none"}` : null, head ? `version ${flat(head.version) ?? "none"}` : null, bind ? `binding ${flat(bind.outcome)}` : null]);
  };
  const modelInput = (trace: DirectorTurnTrace) => { const data = lastData(trace, "context.packed"); return data ? join([flat(data.stateSourceSha), flat(data.recordShas)]) : "no model input"; };
  const checks = (trace: DirectorTurnTrace) => join(trace.events.filter(event => event.node === "claims" || event.node === "settle").map(event => `${event.kind}=${event.status}`));
  const delivery = (trace: DirectorTurnTrace) => join([trace.summary.delivered === null ? "unknown" : trace.summary.delivered ? "delivered" : "not delivered", trace.summary.withheldBy.length ? `withheld by ${trace.summary.withheldBy.join(", ")}` : null,
    trace.summary.removed ? `${trace.summary.removed} removed` : null, trace.summary.answeredFrom ? `from ${trace.summary.answeredFrom}` : null]);
  const outcome = (trace: DirectorTurnTrace) => { const data = lastData(trace, "outcome.recorded"); return data ? join([data.changed ? "changed" : "saved nothing", flat(data.claims)]) : "none recorded"; };
  return [
    row("build", "Served build", join([a.build?.servedRevision, a.build?.slot]), join([b.build?.servedRevision, b.build?.slot])),
    row("branch", "Branch", a.summary.branch, b.summary.branch),
    row("route", "Route", route(a), route(b)),
    row("binding", "Target and version", binding(a), binding(b)),
    row("evidence", "Evidence cited", refsOf(a, "decisions"), refsOf(b, "decisions")),
    row("model-input", "Model input identity", modelInput(a), modelInput(b)),
    row("model", "Model", join([a.summary.model, a.summary.modelInvoked ? "invoked" : "not invoked"]), join([b.summary.model, b.summary.modelInvoked ? "invoked" : "not invoked"])),
    row("checks", "Checks", checks(a), checks(b)),
    row("delivery", "Delivered result", delivery(a), delivery(b)),
    row("outcome", "Outcome", outcome(a), outcome(b)),
  ];
}

/* ── decoding a persisted trace ─────────────────────────────────────────────────────────────────────────────────── */

const NODE_IDS: ReadonlySet<string> = new Set(DIRECTOR_TRACE_NODES.map(row => row.id));
const STATUSES: ReadonlySet<string> = new Set(["ok", "info", "changed", "withheld", "rejected", "failed", "waiting", "cancelled", "unavailable", "skipped", "ambiguous"]);
const BASES: ReadonlySet<string> = new Set(["observed", "recorded", "derived"]);
function decodeUncaptured(row: Record<string, unknown>): DirectorTraceUncaptured {
  const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : undefined;
  const keys = count(row.keys), refs = count(row.refs);
  return { ...(keys ? { keys } : {}), ...(refs ? { refs } : {}), ...(row.label === true ? { label: true } : {}), ...(row.rule === true ? { rule: true } : {}) };
}
/** A stored event, or null when it does not meet the contract (a reader skips it and counts it, never guesses). */
export function decodeDirectorTraceEvent(value: unknown): DirectorTraceEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.seq !== "number" || typeof row.at !== "string" || !(row.t === null || typeof row.t === "number")) return null;
  if (typeof row.node !== "string" || !NODE_IDS.has(row.node) || typeof row.kind !== "string" || typeof row.status !== "string" || !STATUSES.has(row.status)) return null;
  if (typeof row.basis !== "string" || !BASES.has(row.basis) || typeof row.owner !== "string" || typeof row.label !== "string") return null;
  return {
    seq: row.seq, at: row.at, t: row.t as number | null, node: row.node as DirectorTraceNodeId, kind: row.kind, status: row.status as DirectorTraceStatus,
    basis: row.basis as DirectorTraceBasis, owner: row.owner, label: row.label,
    ...(typeof row.rule === "string" || row.rule === null ? { rule: row.rule as string | null } : {}),
    ...(typeof row.durationMs === "number" || row.durationMs === null ? { durationMs: row.durationMs as number | null } : {}),
    ...(Array.isArray(row.refs) ? { refs: boundDirectorTraceRefs(row.refs as DirectorTraceRef[]) } : {}),
    ...(row.data && typeof row.data === "object" && !Array.isArray(row.data) ? { data: boundDirectorTraceData(row.data as Record<string, unknown>) } : {}),
    ...(typeof row.count === "number" ? { count: row.count } : {}),
    ...(row.uncaptured && typeof row.uncaptured === "object" && !Array.isArray(row.uncaptured) ? { uncaptured: decodeUncaptured(row.uncaptured as Record<string, unknown>) } : {}),
  };
}
