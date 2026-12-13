/**
 * THE DIRECTOR BRAIN'S ROUTING EXPLORER: WHAT THE RESPONSE HOLDS, AND THE WORDS THE VIEW SAYS ABOUT IT (2026-11-30).
 *
 * Client-safe and pure. The server reader (`brain-routing-server.ts`) derives every fact from the Director's own sources
 * (the operation catalogue, the semantic adapters, the intent gate's sets, the typed-authority record, the command
 * families and the route's dispatch predicates) and the view (`components/director-brain/brain-routing.tsx`) only shows
 * them. Nothing here is a registry: every list arrives in the response; this module turns those facts into the sentences
 * the panel and its "Copy details" text say, so the two can never disagree. It also holds what the view adds (2026-12-01):
 * the family-to-workflow table that groups operations by the artist's workflow (families only, never a list of
 * operations), and the status vocabulary, each status computed from fields the response already carries.
 */

export const DIRECTOR_BRAIN_ROUTING_SCHEMA = "director-brain-routing-v1" as const;

/** Where a command's execution lives: the route dispatches every command kind to exactly one of these. */
export interface BrainRoutingFunctionRef { readonly module: string; readonly name: string }
export interface BrainRoutingOwner {
  readonly id: string;
  /** The owner's executor, as the route calls it. */
  readonly executor: BrainRoutingFunctionRef;
  /** Who validates a command's arguments and targets before the owner runs (the family's own parser, then its checks). */
  readonly validators: readonly BrainRoutingFunctionRef[];
  /** How the route picks this owner (its dispatch test, in the route's order). */
  readonly dispatch: string;
  /** The legacy typed parser reading this owner's commands from typed words (`DIRECTOR_TYPED_PARSERS`), or null. */
  readonly typedParser: { readonly name: string; readonly module: string; readonly path?: string } | null;
}

/** What typed words naming this kind do with `ZB_DIRECTOR_SEMANTIC=on` (the route's r17 rule). */
/* "none": no typed parser returns this kind (`DIRECTOR_TYPED_REACH`); a displayed control or a card press sends it. */
export type BrainRoutingTypedOutcome = "none" | "bound-direct" | "card" | "direct" | "pointed";

/** Which semantic reading reads the selected project's turns now, as the route gates it. */
export type BrainRoutingReadingPhase = "off" | "general" | "planning" | "none";

export interface BrainRoutingOperation {
  readonly kind: string;
  /** The kind in the artist's words (`directorOperationName`). */
  readonly name: string;
  /** The catalogue family (`DIRECTOR_OPERATIONS[kind].family`). */
  readonly family: string;
  readonly example: string | null;
  readonly needs: string | null;
  /** The catalogue's `generation`: it authorizes or starts generation; its owner checks host eligibility and admission. */
  readonly generation: boolean;
  /** `directorCommandFamily(kind)`: the outcome family that settles its turn's statements; null for planning and story. */
  readonly outcomeFamily: string | null;
  /** The owner id (`owners[]`). */
  readonly owner: string;
  readonly semantic: {
    /** A studio kind (`DIRECTOR_STUDIO_KINDS`): the 35B's reading may name it. */
    readonly reachable: boolean;
    /** The adapter's one line, as the reading is told it; null when not reachable. */
    readonly says: string | null;
    /** `directorStudioMode(kind)` for a reachable kind: direct (reads, previews, drafts) or card. */
    readonly mode: "direct" | "card" | null;
    /** `directorStudioHasCard(kind)`: the adapter writes a card and rebuilds it on the press. */
    readonly hasCard: boolean;
    /** One of the waiting planning question's own decisions (`DIRECTOR_PLANNING_STUDIO_KINDS`). */
    readonly planningQuestion: boolean;
    /** One of the Board's card operations reachable while a planning question waits (`DIRECTOR_PLANNING_BOARD_KINDS`). */
    readonly planningBoard: boolean;
  };
  readonly typed: {
    /** The typed parsers that can return THIS kind (read from each parser's source; empty: not reachable from typed words). */
    readonly parsers: readonly { readonly name: string; readonly module: string; readonly path?: string }[];
    /** With the semantic switch on (and, for a pointed kind, its displayed binding present): not typed-reachable, run directly
        while bound to the proposal on screen, offered as its card, or run directly. */
    readonly withSemanticOn: BrainRoutingTypedOutcome;
    /** The `DIRECTOR_TYPED_BOUND` row, when it is one of those exceptions. */
    readonly bound: { readonly boundTo: string; readonly effect: string } | null;
    /** The `DIRECTOR_TYPED_POINTED` row: without its displayed binding, typed words are pointed at its own card and run nothing. */
    readonly pointed: { readonly needsBinding: string; readonly reply: string } | null;
  };
  /** `DIRECTOR_DECIDING_KINDS`: a card the intent gate offers only to acceptance, a preference or agreement with no change. */
  readonly deciding: boolean;
  /** `DIRECTOR_RUNNING_KINDS`: spends GPU or budget or writes an export; offered only to a request to run or agreement. */
  readonly running: boolean;
  /** For the selected project: whether it is available now, with the reason when not; null with no project or no adapter. */
  readonly availability: { readonly available: boolean; readonly reason: string | null; readonly basis: "planning-question" | "adapter" } | null;
}

export interface BrainRoutingUnsupported {
  readonly id: string;
  readonly label: string;
  /** Whether the Studio has it anywhere outside this conversation (`directorUnsupportedOperationElsewhere`). */
  readonly elsewhere: boolean;
  /** The fixed reply the route sends, without a model (`directorUnsupportedOperationReply`), read on this machine now. */
  readonly reply: string;
  /** The supported operations that reply names as closest, by kind. */
  readonly closest: readonly string[];
}

export interface DirectorBrainRoutingResponse {
  readonly schema: typeof DIRECTOR_BRAIN_ROUTING_SCHEMA;
  /** The server's switches, read when this response was made. */
  readonly switches: { readonly semantic: "on" | "off"; readonly planningReading: "on" | "off" };
  /** The selected project and the reading that applies to it now; null without a project (the catalogue only). */
  readonly project: null | {
    readonly id: string;
    readonly name: string;
    readonly reading: BrainRoutingReadingPhase;
    readonly readingWhy: string;
    /** The planning question waiting, in its own title, or null. */
    readonly question: string | null;
    /** Set when the conversation could not be read: availability is then null for every kind. */
    readonly error: string | null;
  };
  /** The catalogue's families in catalogue order, each with its kinds in catalogue order. */
  readonly families: readonly { readonly family: string; readonly kinds: readonly string[] }[];
  readonly operations: readonly BrainRoutingOperation[];
  readonly owners: readonly BrainRoutingOwner[];
  /** `DIRECTOR_TYPED_BOUND`, in its order. */
  readonly typedBound: readonly { readonly kind: string; readonly boundTo: string; readonly effect: string }[];
  /** `DIRECTOR_TYPED_POINTED`, in its order. */
  readonly typedPointed: readonly { readonly kind: string; readonly needsBinding: string; readonly reply: string }[];
  /** `DIRECTOR_TYPED_PARSERS`, in its order. */
  readonly typedParsers: readonly { readonly name: string; readonly module: string; readonly path?: string }[];
  readonly unsupported: readonly BrainRoutingUnsupported[];
}

/* ── the artist's workflows (2026-12-01) ────────────────────────────────────────────────────────────────────────── */

export type BrainRoutingWorkflowId = "story" | "cast" | "assets" | "board" | "motion" | "editor" | "export";

/** The seven workflows the explorer groups operations by, in the order an artist meets them. */
export const BRAIN_ROUTING_WORKFLOWS: readonly { readonly id: BrainRoutingWorkflowId; readonly label: string; readonly about: string }[] = [
  { id: "story", label: "Story and planning", about: "Setting up the film, proposing and adopting its story, and answering the planning questions: Film Notes, pitches, concept proofs and corrections." },
  { id: "cast", label: "Characters and locations", about: "Each character's reference pictures, and which library place a planning question's location uses." },
  { id: "assets", label: "Assets and references", about: "The new cast and places drawn as asset cards: candidate images, picks, official images and variants." },
  { id: "board", label: "Board and stills", about: "The Board's panels, their words and sketches, and each Shot's opening still instruction." },
  { id: "motion", label: "Motion and takes", about: "Each Shot's motion instruction, and rendering its takes (opening stills and clips) under their allowances, with the artist's verdicts." },
  { id: "editor", label: "Editor", about: "The Editor's proposals, applied to the edit sequence." },
  { id: "export", label: "Export and review", about: "The exact cut shown, put in use, trimmed and exported, and the read-only quality review." },
];

/**
 * WHICH WORKFLOW EACH COMMAND FAMILY BELONGS TO. Keyed by the operation's command family: the outcome family the route
 * settles its turn by (`directorCommandFamily`, carried as `outcomeFamily`), or, for the kinds that have none (the planning
 * and story owners' own decisions, the quality review and the Editor's proposal), its catalogue family. This table names
 * families only, never operations: every operation arrives in the response. `tests/director-brain-routing.test.mjs` requires
 * every catalogue kind's key to be here and every key here to be some kind's, so a new family fails the test rather than
 * vanishing from the explorer.
 */
export const BRAIN_ROUTING_WORKFLOW_OF_FAMILY: Readonly<Record<string, BrainRoutingWorkflowId>> = {
  /* catalogue families whose kinds have no outcome family */
  planning: "story", story: "story", "quality review": "export", "edit sequence": "editor",
  /* outcome families */
  "create-film": "story", "film-intake": "story", proof: "story",
  location: "cast", "character-reference": "cast",
  asset: "assets",
  board: "board", "still-direction": "board",
  motion: "motion", production: "motion",
  cut: "export",
};

/** The family key a kind is grouped by: its outcome family, else its catalogue family. */
export function brainRoutingFamilyKey(op: Pick<BrainRoutingOperation, "outcomeFamily" | "family">): string {
  return op.outcomeFamily ?? op.family;
}
/** The workflow an operation belongs to, or null when its family is in no workflow (the view says so rather than hide it). */
export function brainRoutingWorkflowOf(op: Pick<BrainRoutingOperation, "outcomeFamily" | "family">): BrainRoutingWorkflowId | null {
  const key = brainRoutingFamilyKey(op);
  return Object.hasOwn(BRAIN_ROUTING_WORKFLOW_OF_FAMILY, key) ? BRAIN_ROUTING_WORKFLOW_OF_FAMILY[key] : null;
}
export function brainRoutingWorkflowLabel(id: BrainRoutingWorkflowId | null): string {
  return BRAIN_ROUTING_WORKFLOWS.find(row => row.id === id)?.label ?? "In no workflow";
}

/* ── the status vocabulary: each status is computed from fields the response carries ───────────────────────────── */

export type BrainRoutingTone = "good" | "accent" | "warm" | "danger" | "violet" | "muted";
export type BrainRoutingGlyph = "check" | "dash" | "ring" | "question" | "card" | "arrow" | "dot" | "lock" | "slash" | "cross";
export interface BrainRoutingStatusWords { readonly label: string; readonly tone: BrainRoutingTone; readonly glyph: BrainRoutingGlyph; readonly meaning: string }

/** In the selected project, now. */
export type BrainRoutingNow = "available" | "not-now" | "not-read" | "no-project" | "unknown";
/** How the conversation reaches it. */
export type BrainRoutingPath = "semantic-card" | "semantic-direct" | "deterministic";
/** Whether a confirmation comes before it runs. */
export type BrainRoutingConfirm = "confirm" | "none";

export const BRAIN_ROUTING_NOW: Readonly<Record<BrainRoutingNow, BrainRoutingStatusWords>> = {
  available: { label: "Available now", tone: "good", glyph: "check",
    meaning: "Its adapter (or the planning question waiting) says it can run in the selected project's current state." },
  "not-now": { label: "Not available now", tone: "muted", glyph: "dash",
    meaning: "Its adapter says it cannot run in this state; the reason is quoted word for word, with the catalogue's recorded prerequisite beside it." },
  "not-read": { label: "Not read", tone: "muted", glyph: "ring",
    meaning: "No semantic adapter answers availability for it, so nothing reads it for a project; its owner checks it when a control or typed words send it." },
  "no-project": { label: "No project", tone: "muted", glyph: "question",
    meaning: "No project is selected, so availability is not read; choose one to see what its current state allows." },
  unknown: { label: "Unknown", tone: "warm", glyph: "question",
    meaning: "The project's conversation could not be read, so availability is unknown." },
};
export const BRAIN_ROUTING_PATH: Readonly<Record<BrainRoutingPath, BrainRoutingStatusWords>> = {
  "semantic-card": { label: "Semantic · card", tone: "accent", glyph: "card",
    meaning: "Model-driven semantic path: the 35B's reading may name it, and the server offers it as a card that runs only on the artist's press." },
  "semantic-direct": { label: "Semantic · direct", tone: "good", glyph: "arrow",
    meaning: "Model-driven semantic path that runs on the reading, because it only reads, previews or writes an unadopted draft." },
  deterministic: { label: "Deterministic only", tone: "muted", glyph: "slash",
    meaning: "Existing deterministic or legacy path only: a displayed control, or typed words through its legacy parser; the semantic reading cannot name it." },
};
export const BRAIN_ROUTING_CONFIRM: Readonly<Record<BrainRoutingConfirm, BrainRoutingStatusWords>> = {
  confirm: { label: "Requires confirmation", tone: "warm", glyph: "lock",
    meaning: "Something must confirm it before it runs: the artist's press of its card, a deciding kind's acceptance, or a running kind's request to run." },
  none: { label: "No confirmation", tone: "muted", glyph: "dash",
    meaning: "No card or intent-gate confirmation is recorded for it; its owner's own checks still run." },
};
/** The markers beside an operation, and the unsupported requests' status. */
export const BRAIN_ROUTING_MARKS = {
  spends: { label: "GPU or budget", tone: "warm", glyph: "dot",
    meaning: "It authorizes or starts generation, or spends GPU or budget or writes an export when it runs; its owner admits the work." },
  exception: { label: "Legacy typed exception", tone: "violet", glyph: "arrow",
    meaning: "Typed words still run it directly, with no card, while the review it is bound to is on screen (DIRECTOR_TYPED_BOUND)." },
  unsupported: { label: "Unsupported", tone: "danger", glyph: "cross",
    meaning: "The conversation recognises the request by name and answers with a fixed reply, without a model; no operation does it." },
} as const satisfies Record<string, BrainRoutingStatusWords>;

/** Why "Available with prerequisites" is not a status of its own: the data cannot tell a reason that can be met from one that cannot. */
export const BRAIN_ROUTING_PREREQUISITE_NOTE = "There is no separate \"Available with prerequisites\" status: the adapters' reasons do not record whether they can be met, so an operation that cannot run now is shown as Not available now with its reason word for word, and the catalogue's recorded prerequisite (what must be current or shown first) beside it.";

export function brainRoutingNow(op: BrainRoutingOperation, response: DirectorBrainRoutingResponse): BrainRoutingNow {
  if (!response.project) return "no-project";
  if (response.project.error) return "unknown";
  if (!op.semantic.reachable) return "not-read";
  if (!op.availability) return "unknown";
  return op.availability.available ? "available" : "not-now";
}
export function brainRoutingPath(op: BrainRoutingOperation): BrainRoutingPath {
  return !op.semantic.reachable ? "deterministic" : op.semantic.mode === "direct" ? "semantic-direct" : "semantic-card";
}
export function brainRoutingConfirm(op: BrainRoutingOperation): BrainRoutingConfirm {
  return brainRoutingNeedsConfirmation(op) ? "confirm" : "none";
}

/* ── the view's filters ──────────────────────────────────────────────────────────────────────────────────────────── */

export type BrainRoutingFlag = "available" | "not-now" | "confirmation" | "resources" | "typed-exception" | "typed" | "semantic" | "not-semantic";
/** The status filters the view offers, in the words of the status each selects. */
export const BRAIN_ROUTING_FLAGS: readonly { readonly id: BrainRoutingFlag; readonly label: string }[] = [
  { id: "available", label: BRAIN_ROUTING_NOW.available.label },
  { id: "not-now", label: BRAIN_ROUTING_NOW["not-now"].label },
  { id: "confirmation", label: BRAIN_ROUTING_CONFIRM.confirm.label },
  { id: "semantic", label: "Model-driven semantic" },
  { id: "not-semantic", label: BRAIN_ROUTING_PATH.deterministic.label },
  { id: "resources", label: BRAIN_ROUTING_MARKS.spends.label },
  { id: "typed-exception", label: BRAIN_ROUTING_MARKS.exception.label },
];

/** A confirmation is needed: a card press, a deciding kind's acceptance, or a running kind's request to run. */
export function brainRoutingNeedsConfirmation(op: BrainRoutingOperation): boolean {
  return op.semantic.mode === "card" || op.deciding || op.running;
}
/** It spends GPU, budget or an export: the catalogue's generation flag or a running kind. */
export function brainRoutingSpends(op: BrainRoutingOperation): boolean {
  return op.generation || op.running;
}

export function brainRoutingHasFlag(op: BrainRoutingOperation, flag: BrainRoutingFlag): boolean {
  switch (flag) {
    case "available": return op.availability?.available === true;
    case "not-now": return op.availability?.available === false;
    case "confirmation": return brainRoutingNeedsConfirmation(op);
    case "resources": return brainRoutingSpends(op);
    case "typed-exception": return op.typed.bound !== null;
    case "typed": return op.typed.parsers.length > 0;
    case "semantic": return op.semantic.reachable;
    case "not-semantic": return !op.semantic.reachable;
  }
}

/** Whether an operation passes the search words, the workflow (when one is given) and every flag selected. */
export function brainRoutingMatches(op: BrainRoutingOperation, response: DirectorBrainRoutingResponse, filter: {
  readonly query: string; readonly workflow?: BrainRoutingWorkflowId | null; readonly flags: readonly BrainRoutingFlag[] }): boolean {
  if (filter.workflow && brainRoutingWorkflowOf(op) !== filter.workflow) return false;
  if (!filter.flags.every(flag => brainRoutingHasFlag(op, flag))) return false;
  const words = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = brainRoutingPlainText(op, response).toLowerCase();
  return words.every(word => text.includes(word));
}

/* ── the known authority exceptions, read from the response ─────────────────────────────────────────────────────── */

/**
 * TYPED REACH GAPS: kinds whose owner has a typed parser that never returns them (`DIRECTOR_TYPED_REACH`), so typed words
 * naming them are not read as them and only a displayed control or a card press sends them.
 */
export function brainRoutingTypedGaps(response: DirectorBrainRoutingResponse): { readonly kind: string; readonly parser: { readonly name: string; readonly module: string } }[] {
  return response.operations.flatMap(op => {
    if (op.typed.parsers.length) return [];
    const parser = response.owners.find(owner => owner.id === op.owner)?.typedParser ?? null;
    return parser ? [{ kind: op.kind, parser: { name: parser.name, module: parser.module } }] : [];
  });
}

/** The unsupported requests nearest a workflow: those whose fixed reply names one of its operations as closest. */
export function brainRoutingUnsupportedIn(response: DirectorBrainRoutingResponse, workflow: BrainRoutingWorkflowId): BrainRoutingUnsupported[] {
  const kinds = new Set(response.operations.filter(op => brainRoutingWorkflowOf(op) === workflow).map(op => op.kind));
  return response.unsupported.filter(row => row.closest.some(kind => kinds.has(kind)));
}

/* ── the words ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export const BRAIN_ROUTING_READING_WORDS: Readonly<Record<BrainRoutingReadingPhase, string>> = {
  off: "Semantic reading off",
  general: "General reading",
  planning: "Planning-question reading",
  none: "No semantic reading now",
};

export const BRAIN_ROUTING_TYPED_WORDS: Readonly<Record<BrainRoutingTypedOutcome, string>> = {
  none: "Not reachable from typed words (sent by a displayed control or card press)",
  "bound-direct": "Runs directly from typed words while its review is on screen (legacy exception)",
  card: "Offered as its card; runs only on the artist's press",
  direct: "Runs directly through its owner (a read, a preview, a draft, or a kind with no card)",
  pointed: "Never runs from typed words: the reply points at its own button, which is the confirmation",
};

/** The same outcomes as what the typed words do, to follow "typed words …". */
export const BRAIN_ROUTING_TYPED_OUTCOME_VERB: Readonly<Record<BrainRoutingTypedOutcome, string>> = {
  none: "are not read as it",
  "bound-direct": "run it directly (a legacy exception)",
  card: "offer its card, and only the artist's press runs it",
  direct: "run it directly through its owner, with no card",
  pointed: "run nothing and point at its own button",
};

/** What typed words naming the kind do with the semantic switch on, in one sentence (a pointed kind says both cases). */
export function brainRoutingTypedSentence(op: BrainRoutingOperation): string {
  const outcome = BRAIN_ROUTING_TYPED_WORDS[op.typed.withSemanticOn];
  if (!op.typed.pointed || op.typed.withSemanticOn === "none") return `${outcome}.`;
  return `${outcome}, with ${op.typed.pointed.needsBinding} on screen or not. The reply is "${op.typed.pointed.reply}"`;
}

export interface BrainRoutingEntryPath {
  readonly id: "semantic" | "typed" | "ui-command" | "card-press";
  readonly label: string;
  /** Whether this path reaches the operation at all (independent of the switch). */
  readonly reaches: boolean;
  readonly detail: string;
}

const fn = (ref: BrainRoutingFunctionRef) => `${ref.name} (${ref.module})`;

/** The ways the conversation reaches an operation, each with what happens on that path. */
export function brainRoutingEntryPaths(op: BrainRoutingOperation, response: DirectorBrainRoutingResponse): BrainRoutingEntryPath[] {
  const owner = response.owners.find(row => row.id === op.owner) ?? null;
  const switchOff = response.switches.semantic !== "on";
  const semantic = op.semantic.reachable
    ? `The 35B's reading may name it as a Studio kind (${op.semantic.mode === "direct" ? "direct: it runs on the reading, because it only reads, previews or writes an unadopted draft" : "card: the server writes a proposal card naming the exact command; nothing runs until the press"}).`
      + (op.semantic.planningQuestion ? " While a planning question waits, it is one of that question's own decisions." : "")
      + (op.semantic.planningBoard ? " While a planning question waits, it is one of the Board's card operations, offered when its own adapter says it is available." : "")
      + (!op.semantic.planningQuestion && !op.semantic.planningBoard ? " While a planning question waits, the reading is not offered it." : "")
      + (switchOff ? " The switch is off on this server, so no reading runs." : "")
    : `No studio adapter: the semantic reading cannot name it. It is reached only by ${op.typed.parsers.length ? "its typed parser or a displayed control" : "a displayed control"}.`;
  const parsers = op.typed.parsers;
  const typed = parsers.length
    ? `Returned from typed words by ${parsers.map(parser => `${parser.name} (${parser.module})${parser.path ? `, ${parser.path}` : ""}`).join(" and ")}${op.example ? `, for example "${op.example}"` : "; the catalogue records no example phrasing for this kind (its words need state)"}. `
      + `With the semantic switch on: ${brainRoutingTypedSentence(op)}`
      + (op.typed.bound ? ` Bound to ${op.typed.bound.boundTo}; it ${op.typed.bound.effect}.` : "")
      + " With the switch off there are no cards and every typed command runs directly."
    : `${BRAIN_ROUTING_TYPED_WORDS.none}: no typed parser returns this kind${owner?.typedParser ? `, although its family's parser ${owner.typedParser.name} returns others` : ""}.`;
  const ui = `A displayed control may send it as body.command; parseDirectorConversationCommand reads its fields through ${owner ? owner.validators.map(fn).join(", then ") : "its family's parser"}, and ${owner ? fn(owner.executor) : "its owner"} runs every check it runs for a typed command.`;
  const press = op.semantic.hasCard
    ? "The card's button sends semanticPress { proposalMessageId, commandSha } with the command. The route refuses it unless the switch is on, the card is the newest of its kind and was not pressed before, and the command rebuilt from the records now (directorStudioRebuild) has the same sha; a planning card is refused once its question changed. The owner then checks the recorded semantic basis."
    : "No card: nothing is pressed for it.";
  return [
    { id: "semantic", label: "Semantic reading", reaches: op.semantic.reachable, detail: semantic },
    { id: "typed", label: "Typed legacy parser", reaches: parsers.length > 0, detail: typed },
    { id: "ui-command", label: "Direct UI command", reaches: true, detail: ui },
    { id: "card-press", label: "Card press", reaches: op.semantic.hasCard, detail: press },
  ];
}

/** What confirmation the operation needs, in plain sentences. */
export function brainRoutingConfirmation(op: BrainRoutingOperation): string[] {
  const out: string[] = [];
  if (op.semantic.mode === "card") out.push("A semantic reading offers it as a card: the artist's press is its own turn, and only that press runs it.");
  if (op.semantic.mode === "direct") out.push("Direct on a semantic reading: it reads, previews or writes only an unadopted draft, so no card is offered.");
  if (op.deciding) out.push("Deciding kind: the intent gate offers its card only when the message accepts, prefers or agrees, and never while it asks for a change, sets a condition or puts the decision off.");
  if (op.running) out.push("Running kind: the intent gate offers its card only when the message asks for it to run or agrees, and never while it sets a condition or defers it.");
  if (op.typed.bound) out.push(`Typed exception: typed words run it directly while bound to ${op.typed.bound.boundTo}.`);
  if (op.typed.pointed) out.push(`Typed words without ${op.typed.pointed.needsBinding} are pointed at its own card and run nothing; with it bound they are ${op.typed.withSemanticOn === "card" ? "offered as its card" : BRAIN_ROUTING_TYPED_WORDS[op.typed.withSemanticOn].toLowerCase()}.`);
  if (!out.length) out.push("No confirmation is recorded for it beyond its owner's own checks.");
  return out;
}

/** What resources it may spend, in plain sentences. */
export function brainRoutingAdmission(op: BrainRoutingOperation): string[] {
  const out: string[] = [];
  if (op.generation) out.push("Authorizes or starts generation: its owner checks host eligibility and admits the work (GPU worker, guardian and budgets).");
  if (op.running) out.push("Spends GPU or budget or writes an export when it runs.");
  if (!out.length) out.push("Starts no generation and spends no budget.");
  return out;
}

/** The availability sentence for the selected project. */
export function brainRoutingAvailabilityWords(op: BrainRoutingOperation, response: DirectorBrainRoutingResponse): string {
  if (!response.project) return "No project selected: choose one to see what is available in its current state.";
  if (response.project.error) return `The project's conversation could not be read (${response.project.error}), so availability is unknown.`;
  if (!op.semantic.reachable) return `Not reachable by the semantic reading (no studio adapter), so the reading never offers it; ${op.typed.parsers.length ? "its typed parser or a displayed control" : "only a displayed control"} reaches it.`;
  if (!op.availability) return "Availability was not read.";
  const basis = op.availability.basis === "planning-question" ? "as the planning-question reading is told it" : "by its adapter's available()";
  return op.availability.available ? `Available now in this project (${basis}).` : `Not available now (${basis}): ${op.availability.reason ?? "no reason recorded"}`;
}

/** The whole record of one operation, as plain text: what "Copy details" copies and what the search reads. */
export function brainRoutingPlainText(op: BrainRoutingOperation, response: DirectorBrainRoutingResponse): string {
  const owner = response.owners.find(row => row.id === op.owner) ?? null;
  const lines = [
    `${op.name} (${op.kind})`,
    `Workflow: ${brainRoutingWorkflowLabel(brainRoutingWorkflowOf(op))}`,
    `Family: ${op.family}${op.outcomeFamily ? `; outcome family: ${op.outcomeFamily}` : ""}`,
    `Status: ${[BRAIN_ROUTING_NOW[brainRoutingNow(op, response)].label, BRAIN_ROUTING_PATH[brainRoutingPath(op)].label, BRAIN_ROUTING_CONFIRM[brainRoutingConfirm(op)].label,
      brainRoutingSpends(op) ? BRAIN_ROUTING_MARKS.spends.label : null, op.typed.bound ? BRAIN_ROUTING_MARKS.exception.label : null].filter(Boolean).join("; ")}`,
    op.semantic.says ? `What the reading is told: ${op.semantic.says}` : null,
    `Example wording: ${op.example ?? "none recorded"}`,
    `Needs shown first: ${op.needs ?? "nothing"}`,
    `Availability: ${brainRoutingAvailabilityWords(op, response)}`,
    "Entry paths:",
    ...brainRoutingEntryPaths(op, response).map(path => `  - ${path.label}${path.reaches ? "" : " (does not reach it)"}: ${path.detail}`),
    owner ? `Execution owner: ${fn(owner.executor)}; chosen by ${owner.dispatch}` : `Execution owner: ${op.owner}`,
    owner ? `Validation: ${owner.validators.map(fn).join(", then ")}` : null,
    `Proposal: ${op.semantic.reachable ? op.semantic.mode === "direct" ? "direct (no card)" : op.semantic.hasCard ? "card, rebuilt and compared on the press" : "card kind without a card adapter" : "no semantic proposal"}`,
    "Confirmation:",
    ...brainRoutingConfirmation(op).map(line => `  - ${line}`),
    "Resource admission:",
    ...brainRoutingAdmission(op).map(line => `  - ${line}`),
    `Typed words (semantic on): ${brainRoutingTypedSentence(op)}`,
    op.typed.bound ? `Typed authority exception: bound to ${op.typed.bound.boundTo}; ${op.typed.bound.effect}` : null,
    `Server switch: ZB_DIRECTOR_SEMANTIC=${response.switches.semantic}`,
  ];
  return lines.filter((line): line is string => line !== null).join("\n");
}

/** One unsupported operation as plain text. */
export function brainRoutingUnsupportedPlainText(row: BrainRoutingUnsupported): string {
  return [`${row.label} (${row.id}): unsupported`, `Elsewhere in the Studio: ${row.elsewhere ? "yes" : "no"}`,
    `Closest operations: ${row.closest.length ? row.closest.join(", ") : "none"}`, `Fixed reply (no model): ${row.reply}`].join("\n");
}
