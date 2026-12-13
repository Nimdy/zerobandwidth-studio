/**
 * THE DIRECTOR'S ARCHITECTURE, AS THE CODE HAS IT (Director Brain, 2026-11-30). Client-safe and pure.
 *
 * The turn trace (`turn-trace.ts`, `director-turn-trace-v1`) records events on twenty subsystems drawn before the semantic
 * Director existed: the semantic reading, its intent acts, the capability adapters, cross-turn requirements, pending-card
 * resolution and card-press verification all land on its "Message intent", "Proposal" and "Consent" nodes. This module is
 * the CURRENT topology: every subsystem here is a real owner in the repository (its modules are listed and a test checks
 * each file exists), and every event the recorder writes is mapped to exactly one of them by its node and kind
 * (`brainArchNodeOf`). Stored traces are not rewritten: the same events, read against a truer map.
 *
 * WHAT THE MAP MAY SAY ABOUT A TURN (`brainArchSequence`, `brainArchTransitions`):
 *   - a STATIC edge is architecture: the code can pass work that way; it says nothing about any turn;
 *   - an OBSERVED transition is two consecutive events of a live capture on different subsystems, both recorded at the
 *     owner boundary while the turn ran ("observed" basis): the recorder wrote them in that order;
 *   - a DERIVED transition involves an event read off the stored messages after the turn ("recorded"/"derived" basis):
 *     its order is the projection's, not a moment inside the turn;
 *   - an observed transition with no static edge is shown as such (the map does not model that hand-off), never hidden;
 *   - a subsystem the capture could not see is "not captured", never filled in.
 * Repeated visits keep their order: the sequence is every run of consecutive events on one subsystem, not a first-visit set.
 */
import type { DirectorTraceEvent, DirectorTraceNodeId, DirectorTurnTrace } from "./turn-trace";

/** The artist's request at the core, and the eight regions of the Director it moves through (owner, 2026-12-01). */
export type BrainArchGroupId = "request" | "understanding" | "memory" | "knowledge" | "routing" | "models" | "authority" | "execution" | "delivery";
export type BrainArchNodeId =
  | "request" | "ledger"
  | "head" | "binding" | "word-intent" | "correction-target" | "described-target"
  | "typed-parsers" | "question-route" | "fixed-answers" | "selected-owner"
  | "semantic-reading" | "semantic-decision" | "cross-turn" | "capability" | "planning-reading" | "pending-card"
  | "awareness" | "records" | "evidence"
  | "context" | "model-lifecycle" | "model-calls" | "specialists"
  | "proposal-cards" | "proposal-validation" | "press-consent" | "typed-authority"
  | "execution" | "outcome"
  | "claims" | "freshness" | "server-lead" | "delivered";

export interface BrainArchGroup { readonly id: BrainArchGroupId; readonly title: string; readonly about: string }
export interface BrainArchNode {
  readonly id: BrainArchNodeId;
  readonly group: BrainArchGroupId;
  readonly title: string;
  /** What it does, in plain words. */
  readonly about: string;
  /** The repository modules that implement it (checked to exist by `tests/director-brain-architecture.test.mjs`). */
  readonly owners: readonly string[];
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  /** The subsystems whose output it reads: the static edges into it. */
  readonly dependsOn: readonly BrainArchNodeId[];
  /** Known limits, from the code and the recorded evidence (docs/DIRECTOR_SEMANTIC_COVERAGE.md). */
  readonly limits: readonly string[];
  /** Which trace events land here (a recorded node, and kind prefixes when one node is shared). Empty: not instrumented. */
  readonly events: readonly { readonly node: DirectorTraceNodeId; readonly kinds?: readonly string[] }[];
}

export const BRAIN_ARCH_GROUPS: readonly BrainArchGroup[] = [
  { id: "request", title: "Your request", about: "What you typed, or the card you pressed, as it reached the Director." },
  { id: "understanding", title: "Semantic understanding", about: "Reading what you meant: fixed word rules for the scope, a stated version and the kind of request, the record a correction or a described clip means, and, when it runs, the 35B planner's structured reading of your whole message, then the application's decision on that reading." },
  { id: "memory", title: "Context & memory", about: "What carries from turn to turn: a request already answered (a retry replays it), earlier wishes that still apply, cards still waiting for your press, and the context a conversation model is given." },
  { id: "knowledge", title: "Knowledge & evidence", about: "What the Director knows about your project at that moment: a snapshot of its records, answers read straight from them with no model, and the evidence an answer cites." },
  { id: "routing", title: "Capability routing", about: "Choosing what answers: a fixed rule, a typed command, the question route, or one of the Studio's operations matched to what you asked, and the path that finally answered." },
  { id: "models", title: "Models & specialists", about: "Which model is loaded and chosen (the 35B planner, or the 4B chat model), the conversation model's call, and the specialist models an operation calls for its own work." },
  { id: "authority", title: "Validation & authority", about: "A proposed change is checked against your records and offered as a card that runs only when you press it. A few typed confirmations on a review you are looking at still run directly; they are shown, not hidden." },
  { id: "execution", title: "Execution", about: "The Studio's own tools do the approved work, with their own checks: a planning pass, an edit, a decision recorded, a render admitted." },
  { id: "delivery", title: "Outcomes & response", about: "What actually happened, read back from your records; model sentences the records do not support removed; and the reply that reached you." },
];

const ROUTE = "app/api/projects/[projectId]/director/route.ts";
export const BRAIN_ARCH_NODES: readonly BrainArchNode[] = [
  { id: "request", group: "request", title: "Request", owners: [ROUTE, "app/api/director/chat/route.ts"],
    about: "The artist's turn arrives: its text, the surface, any card press (`semanticPress` + `command`) and the review bindings the chat attaches while something is on screen.",
    inputs: ["artist text", "requestId", "displayed review bindings", "replyToMessageId of the waiting question", "a pressed card's command"], outputs: ["the turn to route"],
    dependsOn: [], limits: ["The chat attaches the waiting question's id to every typed turn, so a reply binding is ambient, not a deliberate choice."],
    events: [{ node: "intake" }] },
  { id: "ledger", group: "memory", title: "Request ledger", owners: ["lib/projects/director.ts"],
    about: "beginDirectorRequest claims a new requestId; the same id again replays the stored answer instead of running the turn twice.",
    inputs: ["requestId", "the request body hash"], outputs: ["claimed", "replay of the stored answer", "refusal"], dependsOn: ["request"], limits: [],
    events: [{ node: "ledger" }] },
  { id: "head", group: "understanding", title: "Request head", owners: ["lib/director/request-head.ts"],
    about: "The scope phrase, the record it names and any stated version, read once and shared by every owner.",
    inputs: ["artist text"], outputs: ["scope", "named record", "stated version", "scope conflict"], dependsOn: ["request"], limits: ["Pure words: names a record only by the words used."],
    events: [{ node: "interpret" }] },
  { id: "binding", group: "understanding", title: "Version binding", owners: ["lib/director/stated-version.ts"],
    about: "A stated version resolved against the bound record: match, conflict, unresolved or none.",
    inputs: ["stated version", "the bound record's versions"], outputs: ["binding outcome"], dependsOn: ["head"], limits: [], events: [{ node: "bind" }] },
  { id: "word-intent", group: "understanding", title: "Word-level intent", owners: ["lib/director/message-intent.ts"],
    about: "A deterministic classifier of the words (request, question, considered, negated, retracted …) that gates which turns the planning reading may read and which the Editor takes.",
    inputs: ["artist text"], outputs: ["intent kind and mood", "Editor entry decision"], dependsOn: ["request"],
    limits: ["Word patterns only; r16 found it called a negated request a statement, so planning reads negated statements too."],
    events: [{ node: "intent", kinds: ["intent."] }] },
  { id: "correction-target", group: "understanding", title: "Correction target", owners: ["lib/director/correction-target.ts"],
    about: "Which record a typed correction is about (the waiting question's stage, another stage, a Shot, several), resolved from the records before it can bind to the waiting question.",
    inputs: ["artist text", "the waiting question", "planning artifacts", "Shots"], outputs: ["resolved target or a question naming the candidates"], dependsOn: ["head"],
    limits: ["Not instrumented: its outcome is visible only as the reply or the command it produced."], events: [] },
  { id: "described-target", group: "understanding", title: "Described clip and panel", owners: ["lib/director/edit-described-clip.ts", "lib/director/semantic-studio.ts"],
    about: "A clip or panel described in words (\"the wide of the lake\", \"the jetty panel\") is resolved against the Shot or planned-shot records: one fit is named with why, several are asked about.",
    inputs: ["artist text", "Shot titles and instructions", "planned shots of the waiting shot list"], outputs: ["the one target with its evidence, or the candidates"], dependsOn: ["head"],
    limits: ["Not instrumented as its own event; the Editor's reply and the card lead say what it resolved."], events: [] },
  { id: "typed-parsers", group: "routing", title: "Legacy typed parsers", owners: ["lib/director/typed-authority.ts", "lib/director/project-conversation-server.ts", "lib/director/story-development-server.ts", "lib/director/production-commands.ts", "lib/director/board-production-commands.ts"],
    about: "Closed regex grammars that read a command from typed words before any model. Since r17 a write they read is offered as its card, except confirmations bound to a review on screen and the artist's own verdicts.",
    inputs: ["artist text", "displayed review bindings", "the waiting question"], outputs: ["a command (offered as a card, or run when bound)", "a refusal with the parser's reason"], dependsOn: ["head", "correction-target"],
    limits: ["Confirmations bound to a cut, still, reference, take or Editor review on screen, and the artist's own verdicts, still run from typed words; typed Board decisions are cards and a typed motion save runs nothing (owner decision 2026-12-01).", "The card rule holds only with ZB_DIRECTOR_SEMANTIC=on."],
    events: [] },
  { id: "fixed-answers", group: "routing", title: "Fixed answers", owners: ["lib/director/operation-catalogue.ts", "lib/director/film-limits.ts", "lib/director/operational-reply-server.ts"],
    about: "Server-written answers with no model: an unsupported operation from the catalogue, camera and inside-scene rules on a Film, and the operational reply to a request no command admits.",
    inputs: ["artist text", "the operation catalogue"], outputs: ["a server reply that starts nothing"], dependsOn: ["typed-parsers"], limits: [], events: [] },
  { id: "question-route", group: "routing", title: "Question route", owners: ["lib/director/question-route.ts"],
    about: "Labels a question (records, story, creative …) and chooses a records answer, the model, or the earlier path, with its rule.",
    inputs: ["artist text", "route context"], outputs: ["route decision with its rule"], dependsOn: ["head"], limits: [], events: [{ node: "route" }] },
  { id: "capability", group: "routing", title: "Capability adapters", owners: ["lib/director/semantic-studio.ts", "lib/director/operation-catalogue.ts"],
    about: "One adapter per Studio operation: whether it is available in the project's state (and why not), which targets the records resolve, and the command its family's own parser validates.",
    inputs: ["the decided operation", "its arguments", "the project's records"], outputs: ["a command (direct or card), a clarification, or why it is not possible here"], dependsOn: ["semantic-decision", "cross-turn"],
    limits: ["Only operations with an adapter are reachable by the reading; the routing explorer lists which."], events: [{ node: "intent", kinds: ["semantic.studio."] }] },
  { id: "selected-owner", group: "routing", title: "Selected branch", owners: [ROUTE],
    about: "The branch that answered the turn: a records answer, a fixed reply, a command owner, a card, a semantic reply, or the conversation model.",
    inputs: ["every earlier decision"], outputs: ["the answering branch"], dependsOn: ["typed-parsers", "fixed-answers", "question-route", "semantic-decision", "capability", "planning-reading", "pending-card"],
    limits: [], events: [{ node: "owner" }] },
  { id: "semantic-reading", group: "understanding", title: "Semantic reading", owners: ["lib/director/semantic-shot-server.ts", "lib/director/semantic-shot-intent.ts", "lib/director/semantic-intent.ts"],
    about: "One constrained-JSON call to the 35B planner: the message's intent acts first (prefers, accepts, corrects, keeps, conditions, defers, asks-to-run, asks, agrees, each with its subject and the artist's words), then earlier requests still wanted, then one operation, its target words and candidates.",
    inputs: ["artist text", "the recent conversation", "the operations available now with their reasons", "the waiting question's own decisions"], outputs: ["the reading (recorded on the reply's semantic record)"],
    dependsOn: ["word-intent", "model-lifecycle"], limits: ["A model's reading: the subject label can vary run to run on identical words (measured r16).", "With the planner busy or unavailable no reading is made. On a Film with Shots the turn then answers only that the message could not be read, that it is kept and nothing was changed, prepared or rendered; on a Film with no Shots its first conversation answers."],
    events: [{ node: "intent", kinds: ["semantic.interpreted", "semantic.unavailable"] }] },
  { id: "semantic-decision", group: "understanding", title: "Intent gate & decision", owners: ["lib/director/semantic-shot-intent.ts", "lib/director/semantic-intent.ts"],
    about: "The application's decision on the reading: every card is held to the acts (no deciding card while a change, condition or deferral is asked; no running card without a request to run), the target is established from the records (number, title, selection, conversation, description), and a description that fits several Shots is asked about.",
    inputs: ["the reading", "the records (Shots, offers)"], outputs: ["owner, studio, clarify, confirm, noted, pass or human-only, with its recorded checks"], dependsOn: ["semantic-reading", "described-target"],
    limits: ["It can only hold what the reading wrote; a wrongly labelled act is held as labelled."], events: [{ node: "intent", kinds: ["semantic.decided"] }] },
  { id: "cross-turn", group: "memory", title: "Cross-turn requirements", owners: ["lib/director/semantic-studio.ts", "lib/director/semantic-intent.ts"],
    about: "Earlier requests the reading says still apply are verified against the artist's own messages since the waiting question began (after the last pressed correction) and carried whole into the correction; those that do not fit the Planner's limit are named.",
    inputs: ["the reading's stillWanted quotes", "the conversation since the question"], outputs: ["carried messages", "dropped messages", "an earlier correction card that would be replaced"], dependsOn: ["semantic-reading"],
    limits: ["Whether an earlier remark that produced no card still applies is the reading's judgement."], events: [{ node: "intent", kinds: ["semantic.carried"] }] },
  { id: "planning-reading", group: "routing", title: "Planning-phase reading", owners: ["lib/director/semantic-planning.ts", ROUTE],
    about: "On a Film being planned, the reading is asked at one late point after every deterministic path, and may only offer the waiting question's own decisions, Board cards its owners allow, a story revision, a place answer or a server lead.",
    inputs: ["the waiting planning question", "the reading"], outputs: ["a card bound to the question", "a server answer", "nothing (the conversation answers)"], dependsOn: ["semantic-decision", "capability", "cross-turn"],
    limits: [], events: [{ node: "intent", kinds: ["semantic.planning."] }] },
  { id: "pending-card", group: "memory", title: "Pending-card resolution", owners: ["lib/director/semantic-studio.ts", ROUTE],
    about: "A go-ahead means the newest card offered for what waits, shown again, never pressed; words that name another decision mean that decision.",
    inputs: ["a confirmation reading", "the cards offered and not pressed"], outputs: ["the card again", "the named decision's card", "the question's own decisions"], dependsOn: ["semantic-decision"],
    limits: [], events: [{ node: "intent", kinds: ["semantic.confirmed"] }] },
  { id: "awareness", group: "knowledge", title: "Awareness", owners: ["lib/director/awareness.ts", "lib/director/awareness-store-server.ts"],
    about: "The turn's snapshot of the project: requests, proposals, accepted, superseded, running, failures, capabilities.",
    inputs: ["project records"], outputs: ["a bound awareness contract (by sha)"], dependsOn: ["selected-owner"], limits: [], events: [{ node: "awareness" }] },
  { id: "records", group: "knowledge", title: "Records answer", owners: ["lib/director/records-answer.ts", "lib/director/project-facts.ts"],
    about: "Aspects a records question asked, answered from the records with no model, and those that could not be read.",
    inputs: ["the question's aspects", "project records"], outputs: ["a records answer"], dependsOn: ["question-route", "awareness"], limits: [], events: [{ node: "records" }] },
  { id: "evidence", group: "knowledge", title: "Evidence", owners: ["lib/director/evidence-view.ts", "lib/studio/kernel/evidence.ts"],
    about: "Evidence items an answer cited, each with its standing (current, superseded …) and origin.",
    inputs: ["records the answer read"], outputs: ["cited evidence"], dependsOn: ["records"], limits: [], events: [{ node: "decisions" }] },
  { id: "context", group: "memory", title: "Context pack", owners: ["lib/director/context-pack.ts"],
    about: "The authoritative context a conversation model is given: records with versions and shas, sections shown and left out at the budget.",
    inputs: ["awareness", "project records", "the conversation window"], outputs: ["the model's system and user messages"], dependsOn: ["awareness", "selected-owner"], limits: ["Sections cut at the budget are said to be unread."], events: [{ node: "context" }] },
  { id: "model-lifecycle", group: "models", title: "Model routing & lifecycle", owners: ["lib/director/model-routing.ts", "lib/director/semantic-shot-server.ts"],
    about: "Which model is eligible and chosen (the 35B planner when loaded, the 4B chat otherwise), the wait for a busy planner, and its restoration after GPU work.",
    inputs: ["model service health", "the GPU ledger"], outputs: ["the chosen model or unavailability"], dependsOn: [], limits: ["The 35B is released while stills and clips render; a reading then waits or is skipped."],
    events: [{ node: "scheduler" }] },
  { id: "model-calls", group: "models", title: "Conversation model", owners: ["lib/director/conversation-server.ts", "lib/brain/room-pass.ts"],
    about: "The conversation answer's model call(s): first token, writing time, tokens and what stopped it. The raw call is kept in its Room Pass behind its own disclosure.",
    inputs: ["the context pack"], outputs: ["the model's answer (before checks)"], dependsOn: ["context", "model-lifecycle"], limits: ["General answers can still state unsupported things; the claim check removes those sentences."], events: [{ node: "model" }] },
  { id: "specialists", group: "models", title: "Specialist models", owners: ["lib/director/motion-planning-server.ts", "lib/director/story-development-server.ts", "lib/director/still-direction-commands.ts", "lib/projects/planning/job-store.ts"],
    about: "Models the owners call for their own work: the motion specialist (revised motion instructions), the story writer, the still-instruction proposer, and the Planner's planning passes (queued jobs).",
    inputs: ["the owner's request"], outputs: ["a proposal for review (never saved by itself)", "a planning job"], dependsOn: ["execution"],
    limits: ["Not instrumented in the turn trace beyond the owner's proposal events; the motion specialist can add a camera move not asked for."], events: [] },
  { id: "proposal-cards", group: "authority", title: "Proposal cards", owners: [ROUTE, "lib/director/semantic-studio.ts"],
    about: "A server-written card naming one exact command by its sha, with what its press does, what stays and what it costs; also the Editor's proposals, story drafts, motion drafts and take proposals.",
    inputs: ["a validated command"], outputs: ["a card on the reply"], dependsOn: ["proposal-validation", "typed-parsers"], limits: [], events: [{ node: "proposal" }] },
  { id: "proposal-validation", group: "authority", title: "Proposal validation", owners: ["lib/director/semantic-studio.ts", "lib/director/semantic-basis.ts"],
    about: "The command is parsed by its family's own parser against the records; at the press it is rebuilt from the records again and must have the same sha.",
    inputs: ["the adapter's command", "the records"], outputs: ["a normalized command and its sha, or a refusal"], dependsOn: ["capability"], limits: [],
    events: [{ node: "intent", kinds: ["semantic.studio.validated"] }] },
  { id: "press-consent", group: "authority", title: "Press & consent", owners: [ROUTE, "lib/director/semantic-basis.ts"],
    about: "A card runs only on the artist's press of the newest card of its kind, once, while it still rebuilds to the same sha; the press is recorded on the artist's turn and admitted as the command's semantic basis.",
    inputs: ["semanticPress", "the card message", "the records now"], outputs: ["the command admitted to its owner, or a refusal"], dependsOn: ["proposal-cards"], limits: [],
    events: [{ node: "consent" }] },
  { id: "typed-authority", group: "authority", title: "Typed authority", owners: ["lib/director/typed-authority.ts", ROUTE],
    about: "The rule for typed words: a write a legacy parser reads is offered as its card (the Board's decisions included since 2026-12-01); confirmations bound to a cut, still, reference, take or Editor review on screen and the artist's verdicts still run directly; a typed motion save is pointed at its own Save button.",
    inputs: ["a typed command", "the bindings on the request"], outputs: ["a card", "or the bound command to its owner"], dependsOn: ["typed-parsers"],
    limits: ["Only the offer of a typed card is recorded (proposal.typed-card); a bound command that runs directly records no event of its own here, only the owner's execution."], events: [{ node: "proposal", kinds: ["proposal.typed-card"] }] },
  { id: "execution", group: "execution", title: "Studio owners", owners: [ROUTE, "lib/director/command-outcome-server.ts"],
    about: "The existing owner runs the command with its own checks, budgets and admission: a planning pass queued, an edit applied, a decision recorded, a render admitted.",
    inputs: ["an admitted command"], outputs: ["the owner's result", "a refusal"], dependsOn: ["press-consent", "typed-authority"], limits: [], events: [{ node: "execute" }] },
  { id: "outcome", group: "delivery", title: "Outcome", owners: ["lib/director/turn-outcome.ts", "lib/director/command-outcome-server.ts"],
    about: "What the server says the turn did, each statement checked against the records read after the command.",
    inputs: ["the owner's result", "the records after"], outputs: ["outcome statements"], dependsOn: ["execution"], limits: [], events: [{ node: "outcome" }] },
  { id: "claims", group: "delivery", title: "Claim checks", owners: ["lib/director/fact-claims.ts", "lib/director/plain-names.ts"],
    about: "Model sentences the records do not support are removed, by kind; internal names are renamed.",
    inputs: ["the model's answer", "the records"], outputs: ["the checked answer and what was removed"], dependsOn: ["model-calls", "records"],
    limits: ["Rule-based: it can remove a sentence a reader would accept (the live check's a-creative cell)."], events: [{ node: "claims" }] },
  { id: "freshness", group: "delivery", title: "Freshness", owners: ["lib/director/conversation-server.ts"],
    about: "settleDirectorAnswer: whether the records the answer read were still current at delivery: kept, re-read or withheld.",
    inputs: ["the answer's state sha", "the records now"], outputs: ["kept, re-read or withheld"], dependsOn: ["claims"], limits: [], events: [{ node: "settle" }] },
  { id: "server-lead", group: "delivery", title: "Server statements", owners: ["lib/director/operational-reply-server.ts", "lib/director/semantic-studio.ts"],
    about: "What the server itself says ahead of a model's words: the operational paragraph, a held change's reason, a place answer, a card's lead.",
    inputs: ["owner results", "the reading's held parts"], outputs: ["the server-written part of the reply (recorded as operationalLead)"], dependsOn: ["selected-owner", "planning-reading"], limits: [], events: [] },
  { id: "delivered", group: "delivery", title: "Delivered", owners: ["lib/projects/director.ts"],
    about: "The message the artist saw, and which part the server or the model wrote.",
    inputs: ["the reply", "the server statements", "the checked answer"], outputs: ["the stored assistant message"], dependsOn: ["freshness", "server-lead", "outcome", "proposal-cards", "evidence"], limits: [],
    events: [{ node: "deliver" }] },
];

export const brainArchNode = (id: BrainArchNodeId) => BRAIN_ARCH_NODES.find(row => row.id === id)!;
/** The static edges: dependency → dependent. Architecture only; never evidence about a turn. */
export const BRAIN_ARCH_EDGES: readonly (readonly [BrainArchNodeId, BrainArchNodeId])[] =
  BRAIN_ARCH_NODES.flatMap(node => node.dependsOn.map(from => [from, node.id] as const));
const EDGE_KEYS = new Set(BRAIN_ARCH_EDGES.map(([a, b]) => `${a}>${b}`));
export const brainArchHasEdge = (a: BrainArchNodeId, b: BrainArchNodeId) => EDGE_KEYS.has(`${a}>${b}`) || EDGE_KEYS.has(`${b}>${a}`);

/** The subsystem an event landed on: the node's own entry, refined by kind prefix where one recorded node is shared. */
export function brainArchNodeOf(event: Pick<DirectorTraceEvent, "node" | "kind">): BrainArchNodeId {
  /* The most specific rule wins: an exact kind over any prefix, a longer prefix over a shorter one, never list order. */
  let fallback: BrainArchNodeId | null = null, best: { readonly id: BrainArchNodeId; readonly score: number } | null = null;
  for (const node of BRAIN_ARCH_NODES) for (const rule of node.events) {
    if (rule.node !== event.node) continue;
    if (!rule.kinds) { fallback ??= node.id; continue; }
    for (const pattern of rule.kinds) {
      const score = pattern.endsWith(".") ? (event.kind.startsWith(pattern) ? pattern.length : -1) : event.kind === pattern ? 10_000 : -1;
      if (score >= 0 && (!best || score > best.score)) best = { id: node.id, score };
    }
  }
  if (best) return best.id;
  /* A semantic kind with no finer rule is the reading's; any other unmapped event stays on its recorded node's subsystem. */
  if (fallback) return fallback;
  return event.node === "intent" ? "semantic-reading" : "selected-owner";
}

/**
 * THE RECORDING NODES AND THE SUBSYSTEMS (honest mapping). The trace records on twenty nodes drawn before the semantic
 * Director existed; one recorded node can stand for several subsystems, its events assigned by kind. For each recorded
 * node: the subsystems its events can land on, with the kinds that decide it (none: its default).
 */
export function brainTraceNodeSubsystems(node: DirectorTraceNodeId): { readonly id: BrainArchNodeId; readonly kinds: readonly string[] | null }[] {
  return BRAIN_ARCH_NODES.flatMap(row => row.events.filter(rule => rule.node === node).map(rule => ({ id: row.id, kinds: rule.kinds ?? null })));
}

/* ── a turn against the map ─────────────────────────────────────────────────────────────────────────────────────── */

export type BrainArchVisitBasis = "observed" | "recorded" | "derived";
export interface BrainArchVisit {
  /** 1-based position in the turn's sequence. */
  readonly step: number;
  readonly node: BrainArchNodeId;
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly events: number;
  /** "observed" only when every event of the visit was recorded live at its owner boundary. */
  readonly basis: BrainArchVisitBasis;
  readonly t: number | null;
}
/**
 * Every visit in order: a maximal run of consecutive events on one subsystem. A subsystem visited twice appears twice.
 * Events past `untilSeq` (replay) are not included. Skipped events (a route not taken) do not make a visit.
 */
export function brainArchSequence(trace: Pick<DirectorTurnTrace, "events">, untilSeq = Infinity): BrainArchVisit[] {
  const out: BrainArchVisit[] = [];
  const events = [...trace.events].filter(event => event.seq <= untilSeq && event.status !== "skipped").sort((a, b) => a.seq - b.seq);
  for (const event of events) {
    const node = brainArchNodeOf(event), last = out.at(-1);
    const basis: BrainArchVisitBasis = event.basis;
    if (last && last.node === node) {
      out[out.length - 1] = { ...last, lastSeq: event.seq, events: last.events + 1, basis: last.basis === "observed" && basis === "observed" ? "observed" : last.basis === "observed" ? basis : last.basis };
      continue;
    }
    out.push({ step: out.length + 1, node, firstSeq: event.seq, lastSeq: event.seq, events: 1, basis, t: event.t });
  }
  return out;
}

export type BrainArchTransitionKind = "observed" | "derived";
export interface BrainArchTransition {
  readonly from: BrainArchNodeId;
  readonly to: BrainArchNodeId;
  /** observed: both visits were recorded live, so the recorder wrote them in this order while the turn ran. */
  readonly kind: BrainArchTransitionKind;
  /** The static map has an edge between them (in either direction). False: a hand-off the architecture does not model. */
  readonly modelled: boolean;
  /** The steps of the sequence where this transition happened (1-based, the step it arrives at). */
  readonly steps: readonly number[];
}
/** The transitions between consecutive visits, grouped by pair and kind, in first-occurrence order. */
export function brainArchTransitions(sequence: readonly BrainArchVisit[]): BrainArchTransition[] {
  const out: { from: BrainArchNodeId; to: BrainArchNodeId; kind: BrainArchTransitionKind; modelled: boolean; steps: number[] }[] = [];
  for (let i = 1; i < sequence.length; i += 1) {
    const a = sequence[i - 1], b = sequence[i];
    const kind: BrainArchTransitionKind = a.basis === "observed" && b.basis === "observed" ? "observed" : "derived";
    const row = out.find(item => item.from === a.node && item.to === b.node && item.kind === kind);
    if (row) row.steps.push(b.step);
    else out.push({ from: a.node, to: b.node, kind, modelled: brainArchHasEdge(a.node, b.node), steps: [b.step] });
  }
  return out;
}
/** Subsystems with no instrumentation (no event can land on them): drawn as architecture, never as visited or skipped. */
export const BRAIN_ARCH_UNINSTRUMENTED: ReadonlySet<BrainArchNodeId> = new Set(BRAIN_ARCH_NODES.filter(node => !node.events.length).map(node => node.id));
/** Subsystems only a live capture can see (pure readers and the semantic reading, whose events the stored message does not carry). */
export const BRAIN_ARCH_LIVE_ONLY: ReadonlySet<BrainArchNodeId> = new Set(["head", "binding", "word-intent", "semantic-reading", "semantic-decision", "cross-turn", "capability", "planning-reading", "pending-card", "proposal-validation", "typed-authority"]);

export type BrainArchNodeState = "idle" | "ok" | "changed" | "withheld" | "failed" | "waiting" | "unavailable" | "bypassed" | "ambiguous" | "not-captured" | "not-instrumented";
const RANK: Readonly<Record<BrainArchNodeState, number>> = { failed: 10, withheld: 9, ambiguous: 8, unavailable: 7, changed: 6, waiting: 5, ok: 4, bypassed: 3, "not-captured": 2, "not-instrumented": 1, idle: 0 };
function archState(status: DirectorTraceEvent["status"]): BrainArchNodeState {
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
/**
 * Each subsystem's state in this turn, the worst status of its events up to `untilSeq` winning. With no event it is "idle";
 * "not-captured" when the turn has no live capture and only a live capture could have seen it; "not-instrumented" when no
 * event can land on it at all (it may well have run: the trace cannot say).
 */
export function brainArchNodeStates(trace: Pick<DirectorTurnTrace, "events" | "capture"> | null, untilSeq = Infinity): Record<BrainArchNodeId, BrainArchNodeState> {
  const out = {} as Record<BrainArchNodeId, BrainArchNodeState>;
  for (const node of BRAIN_ARCH_NODES) out[node.id] = BRAIN_ARCH_UNINSTRUMENTED.has(node.id) ? "not-instrumented"
    : trace && trace.capture.source !== "live" && BRAIN_ARCH_LIVE_ONLY.has(node.id) ? "not-captured" : "idle";
  if (!trace) return out;
  for (const event of trace.events) {
    if (event.seq > untilSeq) continue;
    const id = brainArchNodeOf(event), next = archState(event.status), now = out[id];
    if (now === "idle" || now === "not-captured" || now === "not-instrumented" || RANK[next] > RANK[now]) out[id] = next;
  }
  return out;
}
