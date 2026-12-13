/**
 * WHAT A TURN ACTUALLY DID, SAID BY THE SERVER (S1 redesign; docs/DIRECTOR_FOUNDATION.md "Design" 3).
 *
 * The assistant message carries `conversation.outcome`: statements of what the turn requested, proposed, accepted,
 * queued, ran, finished, failed or cancelled, or of what is current or superseded, each built here from the command
 * owner's result and kept only when `evidenceSupports` finds its basis in the post-command reread
 * (`directorOperationEvidence`). A statement whose basis is missing is not shown; it is recorded under `unsupported`
 * with the kernel's reason, and when the records it needed could not be read the turn says that instead (`unknown`).
 *
 * Model, records, fixed and refusal turns have no write authority: their outcome is one statement, "This turn saved,
 * accepted or started nothing.", whose basis is the turn's own execution record. Model text never reaches a statement:
 * every text below is composed from plain names (`planningStageName`) and recorded numbers, deterministically.
 *
 * Pure: no store, clock or model. The route builds the evidence from reads it already makes and hands it here.
 */
import { evidenceItem, evidenceSha, evidenceSupports, evidenceTime, type ClaimClass, type EvidenceItem, type EvidenceSupportFailure } from "@/lib/studio/kernel/evidence";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import { DIRECTOR_EDITOR_RECORDS_ENTITY, DIRECTOR_PLANNING_RECORDS_ENTITY, directorEvidenceScope, directorPlanningEntityId } from "./evidence-view";

export const DIRECTOR_TURN_OUTCOME_VERSION = 1 as const;
export interface DirectorTurnSubject { readonly kind: string; readonly id: string; readonly version: number | null; readonly label: string }
export interface DirectorTurnStatement {
  readonly claim: ClaimClass;
  readonly subject: DirectorTurnSubject;
  /** Server-composed words; never model text. */
  readonly text: string;
  /** The ids of the evidence items the claim rests on (`outcome.evidence`). */
  readonly evidence: readonly string[];
}
/** A statement the owner's result implied and the records did not support: never shown, recorded with why. */
export interface DirectorTurnUnsupported { readonly claim: ClaimClass; readonly subject: Omit<DirectorTurnSubject, "label">; readonly reason: EvidenceSupportFailure }
export interface DirectorTurnOutcome {
  readonly version: typeof DIRECTOR_TURN_OUTCOME_VERSION;
  /** The turn recorded a change (an acceptance, a proposal, a queued or finished pass, a saved edit). */
  readonly changed: boolean;
  readonly statements: readonly DirectorTurnStatement[];
  /** Only the items a statement rests on; the rest of the reread is not copied onto the message. */
  readonly evidence: readonly EvidenceItem[];
  readonly unsupported: readonly DirectorTurnUnsupported[];
  /**
   * Who wrote the message text, when the writing route knows it and the message carries no reading to say so (the
   * header chat): "model" when the model's words were delivered, "withheld" when they were held back. Absent otherwise.
   */
  readonly reply?: "model" | "withheld";
}

export const DIRECTOR_UNCHANGED_WORDS = "This turn saved, accepted or started nothing.";
/** Claims that say the turn wrote something. */
const WRITES: ReadonlySet<ClaimClass> = new Set(["requested", "proposed", "accepted", "queued", "running", "completed", "failed", "cancelled", "current", "superseded"]);
const EXECUTION_CLAIMS: ReadonlySet<string> = new Set(["queued", "running", "completed", "failed", "cancelled"]);

/** The record a turn without write authority rests its statement on: its request ledger row, or its artist turn when it has none. */
export interface DirectorTurnRecord { readonly owner: "director_ledger:request" | "director_ledger:artist-turn"; readonly ref: string }

/* ── the one statement a turn with no write authority makes ─────────────────────────────────────────────────────── */

/**
 * A model, records, fixed or refusal turn: exactly one `unchanged` statement, resting on the turn's own execution
 * record (status "none"). True by construction: these paths have no write authority.
 */
export function directorUnchangedOutcome(input: { readonly projectId: string; readonly turn: DirectorTurnRecord; readonly reply?: "model" | "withheld" }): DirectorTurnOutcome {
  const scope = directorEvidenceScope(input.projectId);
  const record = evidenceItem({ scope, entity: { kind: "turn", id: input.turn.ref, version: null }, kind: "execution", standing: "current", origin: "system",
    source: { owner: input.turn.owner, ref: input.turn.ref, revision: null, sha256: null }, payload: { status: "none" } });
  const outcome = settle(input.projectId, [{ claim: "unchanged", subject: { kind: "turn", id: input.turn.ref, version: null, label: "This turn" }, text: () => DIRECTOR_UNCHANGED_WORDS }], [record], false);
  return input.reply ? { ...outcome, reply: input.reply } : outcome;
}

/**
 * A planning or story command whose owner was called and then threw (S1 review H1, refined): decided from the RECORDS,
 * not from where it threw. The project's records sha read before the command (the route's own pre-command reading) and
 * after it (its post-command reread): equal, and the turn saved nothing, resting on those two reads and the comparison
 * derived from them; different (a write, or another actor's change meanwhile) or either unread, and whether it saved
 * its change could not be confirmed.
 */
/**
 * One side of the refusal comparison: the project's records sha and the refusal digest (`refusal-digest.ts`: planning
 * job ids, the story adoption marker, kept presses written during the turn), with when the records were read.
 */
export interface DirectorRefusalReading { readonly recordsSha: string | null; readonly digest: string | null; readonly readAt: string | null }
export function directorRefusedCommandOutcome(input: { readonly projectId: string; readonly turn: DirectorTurnRecord;
  readonly before: DirectorRefusalReading | null; readonly after: DirectorRefusalReading | null }): DirectorTurnOutcome {
  const before = evidenceSha(input.before?.recordsSha), after = evidenceSha(input.after?.recordsSha);
  const digestBefore = evidenceSha(input.before?.digest), digestAfter = evidenceSha(input.after?.digest);
  if (!before || !after || before !== after || !digestBefore || !digestAfter || digestBefore !== digestAfter) return directorUnconfirmedOutcome(input);
  const scope = directorEvidenceScope(input.projectId), entity = { kind: "project-records", id: input.projectId, version: null };
  const read = (owner: string, sha: string, digest: string, at: string | null | undefined) => evidenceItem({ scope, entity, kind: "state", standing: "current", origin: "system",
    readAt: evidenceTime(at), source: { owner, ref: input.projectId, revision: null, sha256: sha }, payload: { refusalDigest: digest } });
  const reads = [read("director_state_retrieval:before-command", before, digestBefore, input.before?.readAt),
    read("director_state_retrieval:after-command", after, digestAfter, input.after?.readAt)];
  const compared = evidenceItem({ scope, entity, kind: "derived", standing: "current", origin: "system",
    source: { owner: "director_state_retrieval:records-compare", ref: input.turn.ref, revision: null, sha256: null },
    derivation: { algorithm: "director-records-and-refusal-digest-equal-v1", parents: reads.map(row => row.id) },
    payload: { status: "none", before, after, digestBefore, digestAfter } });
  const outcome = settle(input.projectId, [{ claim: "unchanged", subject: { ...entity, label: "This turn" }, text: () => DIRECTOR_UNCHANGED_WORDS }], [...reads, compared], false);
  return { ...outcome, evidence: [...reads, ...outcome.evidence] };
}

export const DIRECTOR_UNCONFIRMED_WORDS = "Whether this command saved its change could not be confirmed from the records.";
/**
 * A command whose owner was called and then something threw (the owner after its write, the reread, the reply's own
 * write). Whether its change was saved is not known here, so the turn never says "nothing": it says that, resting on
 * its own execution record read as unread.
 */
export function directorUnconfirmedOutcome(input: { readonly projectId: string; readonly turn: DirectorTurnRecord }): DirectorTurnOutcome {
  const scope = directorEvidenceScope(input.projectId);
  const record = evidenceItem({ scope, entity: { kind: "turn", id: input.turn.ref, version: null }, kind: "execution", standing: "unread", origin: "system",
    source: { owner: input.turn.owner, ref: input.turn.ref, revision: null, sha256: null } });
  return settle(input.projectId, [{ claim: "unknown", subject: { kind: "turn", id: input.turn.ref, version: null, label: "This command" }, text: () => DIRECTOR_UNCONFIRMED_WORDS }], [record], false);
}

/* ── settling candidates against the evidence ───────────────────────────────────────────────────────────────────── */

/** A statement a command implies, checked by `settle` (exported for the other command families: `turn-outcome-commands.ts`). */
export interface DirectorOutcomeCandidate {
  readonly claim: ClaimClass;
  readonly subject: DirectorTurnSubject;
  readonly text: (basis: readonly EvidenceItem[]) => string;
  /** When acceptance by the artist is not what the records show, the decision as recorded (current, by its actor). */
  readonly otherwise?: DirectorOutcomeCandidate;
  /** The records entity whose unread item turns a dropped statement into "could not be read". */
  readonly records?: string;
  /** What could not be confirmed, as a clause ("the Film notes planning pass was queued"), for that sentence. */
  readonly unread?: string;
}
type Candidate = DirectorOutcomeCandidate;
function settle(projectId: string, candidates: readonly Candidate[], items: readonly EvidenceItem[], command: boolean): DirectorTurnOutcome {
  const scope = directorEvidenceScope(projectId), statements: DirectorTurnStatement[] = [], unsupported: DirectorTurnUnsupported[] = [], used = new Map<string, EvidenceItem>();
  const state = (candidate: Candidate, basis: readonly EvidenceItem[], claim = candidate.claim) => {
    for (const row of basis) used.set(row.id, row);
    statements.push({ claim, subject: candidate.subject, text: candidate.text(basis), evidence: basis.map(row => row.id) });
  };
  for (const candidate of candidates) {
    const { kind, id, version } = candidate.subject;
    const support = evidenceSupports(candidate.claim, items, scope, { kind, id, version });
    if (support.ok) { state(candidate, support.basis); continue; }
    unsupported.push({ claim: candidate.claim, subject: { kind, id, version }, reason: support.reason });
    if (candidate.otherwise && support.reason === "origin") {
      const other = evidenceSupports(candidate.otherwise.claim, items, scope, { kind, id, version });
      if (other.ok) { state(candidate.otherwise, other.basis); continue; }
    }
    /* The records it needed were not read: say so, from the unread item itself; never a guess either way. */
    if (candidate.records && candidate.unread) {
      const unread = evidenceSupports("unknown", items, scope, { kind: candidate.records, id: projectId, version: null });
      const text = `The records could not be read to confirm that ${candidate.unread}.`;
      if (unread.ok && !statements.some(row => row.text === text))
        state({ claim: "unknown", subject: { kind: candidate.records, id: projectId, version: null, label: "The records" }, text: () => text }, unread.basis);
    }
  }
  return { version: DIRECTOR_TURN_OUTCOME_VERSION, changed: command && statements.some(row => WRITES.has(row.claim)), statements, evidence: [...used.values()], unsupported };
}

/** `settle`, for the other command families (`turn-outcome-commands.ts`): the same kernel check and unread wording. */
export const settleDirectorOutcome = settle;

/* ── shared pieces ───────────────────────────────────────────────────────────────────────────────────────────────── */

const byRef = (items: readonly EvidenceItem[], owner: string, ref: string | null | undefined) => ref ? items.find(row => row.source.owner === owner && row.source.ref === ref) : undefined;
const jobItem = (items: readonly EvidenceItem[], jobId: string) => items.find(row => row.entity.kind === "planning-job" && row.entity.id === jobId && row.kind === "execution");
const recordedVersion = (items: readonly EvidenceItem[], artifactId: unknown) => typeof artifactId === "string" ? byRef(items, "planning_artifacts", artifactId)?.entity.version ?? null : null;
/** The stage's plain name, with a place's or scene's label: "Film place design · Lake Jetty". */
export const directorStageLabel = (stage: string, label?: string | null) => `${planningStageName(stage)}${label ? ` · ${label}` : ""}`;

/**
 * A planning pass the owner reports, stated with the status its job record holds now (the runner may already have
 * taken it): queued, running, finished (as which version) or failed. The base version a correction revises and the
 * version it wrote are read from the reread's records, never from the command's binding.
 */
function jobCandidate(items: readonly EvidenceItem[], jobId: string, name: string, how: "pass" | "correction" | "specialist"): Candidate {
  const job = jobItem(items, jobId), status = typeof job?.payload.status === "string" && EXECUTION_CLAIMS.has(job.payload.status) ? job.payload.status as ClaimClass : "queued";
  const base = recordedVersion(items, job?.payload.baseArtifactId), made = recordedVersion(items, job?.payload.artifactId);
  const what = how === "correction" ? `${name}: a corrected pass${base !== null ? ` revising version ${base}` : ""}` : how === "specialist" ? `${name}'s pass` : `${name}: a planning pass`;
  const unread = how === "correction" ? `the corrected ${name} pass was queued` : how === "specialist" ? `${name.replace(/^The /, "the ")}'s pass was queued` : `the ${name} planning pass was queued`;
  return { claim: status, subject: { kind: "planning-job", id: jobId, version: null, label: what }, records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread,
    text: () => status === "queued" ? `${what} is queued.` : status === "running" ? `${what} is running.`
      : status === "completed" ? `${what} finished${made !== null ? ` as version ${made}` : ""}.` : status === "failed" ? `${what} failed.` : `${what} was cancelled.` };
}
/** An accepted planning version: the artist's decision, said as history when it has since been replaced. */
function acceptedCandidate(stage: string, key: string, version: number, label: string | null): Candidate {
  const name = `${directorStageLabel(stage, label)} version ${version}`;
  const subject = { kind: "planning", id: directorPlanningEntityId(stage, key), version, label: name };
  return { claim: "accepted", subject, records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: `${name} is accepted`,
    text: basis => basis.some(row => row.standing === "current") ? `${name} is accepted.` : basis.some(row => row.standing === "stale")
      ? `${name} is accepted; its inputs have changed since.` : `${name} was accepted and has since been superseded.`,
    otherwise: { claim: "current", subject, text: basis => basis[0]?.actor ? `${name} is the accepted version, decided by ${actorWords(basis[0].actor)}, not by you.`
      : `${name} is the accepted version; the record does not say who decided it.` } };
}
export function actorWords(actor: string): string {
  return actor === "agent" ? "a simulated filmmaker" : actor === "autopilot" ? "the Director's retired autopilot" : actor === "import" ? "an import" : `“${actor}”`;
}

/* ── the planning owner ──────────────────────────────────────────────────────────────────────────────────────────── */

type PlanningBinding = { readonly stage: string; readonly key: string; readonly artifactId: string; readonly artifactVersion: number };
export type DirectorOutcomePlanningCommand =
  | { readonly kind: "accept-notes" | "accept-planning"; readonly binding: PlanningBinding; readonly continueTextPlanning?: boolean }
  | { readonly kind: "choose-pitch"; readonly binding: PlanningBinding; readonly choice: string; readonly continueTextPlanning?: boolean }
  | { readonly kind: "request-correction"; readonly binding: PlanningBinding }
  | { readonly kind: "continue-text-planning"; readonly binding: PlanningBinding }
  | { readonly kind: "continue-from-look" | "new-looks" };
export const DIRECTOR_OUTCOME_PLANNING_COMMANDS: ReadonlySet<string> = new Set(["accept-notes", "accept-planning", "choose-pitch", "request-correction", "continue-text-planning",
  "continue-from-look", "new-looks"]);

export interface DirectorPlanningOutcomeInput {
  readonly projectId: string;
  readonly command: DirectorOutcomePlanningCommand;
  /** `executeDirectorPlanningCommand`'s result: its `operation` is the owner's body, `continuation` the next pass. */
  readonly result: { readonly operation?: unknown; readonly continuation?: { readonly status: string; readonly stage?: string; readonly key?: string; readonly label?: string; readonly planningJobId?: string };
    /** The pictures the press authorized with its looks, and the style it accepted with its look (2026-12-04). */
    readonly previewsAuthorizationId?: string | null; readonly acceptedStyle?: { readonly key: string; readonly version: number } | null };
  /** The planning versions accepted before the command (the route's pre-command reading), to say what it replaced. */
  readonly before: readonly { readonly id: string; readonly kind: string; readonly key: string; readonly version: number; readonly status: string }[];
  /** The labels the stage table gives a key (a place's or scene's name), from the same reading. */
  readonly keyLabel?: (stage: string, key: string) => string | null;
  /** `directorOperationEvidence` over the post-command reread. */
  readonly evidence: readonly EvidenceItem[];
}
const field = (value: unknown, key: string): unknown => value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;

/** The planning owner's command (accept notes or a stage, choose a pitch, request a correction, continue planning), as recorded. */
export function directorPlanningCommandOutcome(input: DirectorPlanningOutcomeInput): DirectorTurnOutcome {
  const { command, result, evidence } = input, candidates: Candidate[] = [], label = input.keyLabel ?? (() => null);
  if (command.kind === "accept-notes" || command.kind === "accept-planning" || command.kind === "choose-pitch") {
    const stage = command.kind === "accept-notes" ? "film-notes" : command.kind === "choose-pitch" ? "film-look" : command.binding.stage;
    const artifact = field(result.operation, "artifact"), version = field(artifact, "version"), id = field(artifact, "id");
    const key = typeof field(artifact, "key") === "string" ? field(artifact, "key") as string : command.binding.key, kind = field(artifact, "kind");
    if (typeof version === "number") candidates.push(acceptedCandidate(stage, key, version, label(stage, key)));
    /* The version it replaced as the accepted one, said as history when the reread shows it superseded. */
    for (const prior of input.before.filter(row => row.status === "accepted" && row.kind === kind && row.key === key && row.id !== id)) {
      const name = `${directorStageLabel(stage, label(stage, key))} version ${prior.version}`;
      candidates.push({ claim: "superseded", subject: { kind: "planning", id: directorPlanningEntityId(stage, key), version: prior.version, label: name },
        records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: `${name} is superseded`, text: () => `${name}, accepted before, is now superseded.` });
    }
  }
  if (result.acceptedStyle) candidates.push(acceptedCandidate("film-design-style", result.acceptedStyle.key, result.acceptedStyle.version, null));
  if (result.previewsAuthorizationId) candidates.push({ claim: "current", subject: { kind: "allowance", id: result.previewsAuthorizationId, version: null, label: "the looks' pictures" },
    records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: "the looks' pictures were authorized",
    text: basis => `One picture for each look is authorized: at most ${typeof basis[0]?.payload.max === "number" ? basis[0].payload.max : 3} new images.` });
  const continuation = result.continuation;
  if (continuation?.status === "queued" && continuation.planningJobId && continuation.stage)
    candidates.push(jobCandidate(evidence, continuation.planningJobId, directorStageLabel(continuation.stage, continuation.label ?? label(continuation.stage, continuation.key ?? "")), "pass"));
  if (command.kind === "request-correction") {
    const jobId = field(result.operation, "planningJobId"), name = directorStageLabel(command.binding.stage, label(command.binding.stage, command.binding.key));
    if (typeof jobId === "string") candidates.push(jobCandidate(evidence, jobId, name, "correction"));
    else candidates.push({ claim: "requested", subject: { kind: "planning-press", id: directorPlanningEntityId(command.binding.stage, command.binding.key), version: null, label: name },
      records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: `your correction for ${name} was recorded`,
      text: () => `Your correction for ${name} is recorded; it starts by itself once its pictures are read.` });
  }
  return settle(input.projectId, candidates, evidence, true);
}

/* ── the story owner ─────────────────────────────────────────────────────────────────────────────────────────────── */

export const DIRECTOR_OUTCOME_STORY_COMMANDS: ReadonlySet<string> = new Set(["propose-story", "revise-story", "adopt-story", "start-film-planning"]);
export interface DirectorStoryOutcomeInput {
  readonly projectId: string;
  readonly command: { readonly kind: string };
  /** `executeDirectorStoryCommand`'s result. */
  readonly result: { readonly story?: { readonly binding: { readonly revision: number } } | null; readonly storyDecision?: { readonly planningJobId: string | null } | null;
    readonly planningJobId?: string | null };
  /** `directorOperationEvidence` over the post-command reread, plus `directorStoryProposalEvidence` for a draft this turn wrote. */
  readonly evidence: readonly EvidenceItem[];
}
/** The story owner's command (propose or revise a draft, adopt one, start Film Notes), as recorded. */
export function directorStoryCommandOutcome(input: DirectorStoryOutcomeInput): DirectorTurnOutcome {
  const { command, result, evidence } = input, candidates: Candidate[] = [];
  if ((command.kind === "propose-story" || command.kind === "revise-story") && result.story) {
    const revision = result.story.binding.revision, name = `Story draft ${revision}`;
    candidates.push({ claim: "proposed", subject: { kind: "story", id: "story", version: revision, label: name }, text: () => `${name} is proposed; it is not adopted.` });
  }
  if (command.kind === "adopt-story" && result.story === undefined && result.storyDecision) {
    const adopted = evidence.find(row => row.entity.kind === "story" && row.kind === "decision")?.entity.version ?? null;
    const name = adopted === null ? "The story" : `Story version ${adopted}`, subject = { kind: "story", id: "story", version: adopted, label: name };
    candidates.push({ claim: "accepted", subject, records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: "the story was adopted", text: () => `${name} is adopted.`,
      otherwise: { claim: "current", subject, text: basis => basis[0]?.actor ? `${name} is the adopted story, adopted by ${actorWords(basis[0].actor)}, not by you.`
        : `${name} is the adopted story; the record does not say who adopted it.` } });
  }
  const jobId = command.kind === "adopt-story" ? result.storyDecision?.planningJobId : command.kind === "start-film-planning" ? result.planningJobId : null;
  if (jobId) candidates.push(jobCandidate(evidence, jobId, planningStageName("film-notes"), "pass"));
  return settle(input.projectId, candidates, evidence, true);
}

/* ── the Editor's apply ──────────────────────────────────────────────────────────────────────────────────────────── */

/** The reviewed edit `executeDirectorEditSequenceReview` applied, against the Editor as the reread project holds it. */
export function directorEditApplyOutcome(input: { readonly projectId: string; readonly applied: { readonly entryId?: string; readonly replayed: boolean };
  readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  const id = input.applied.entryId ?? "", subject = { kind: "edit-entry", id: id || "unrecorded", version: null, label: "the reviewed edit" };
  const state = input.evidence.find(row => row.entity.kind === "edit-entry" && row.entity.id === id && row.kind === "state");
  const candidates: Candidate[] = [{ claim: "completed", subject, records: DIRECTOR_EDITOR_RECORDS_ENTITY, unread: "the reviewed edit was saved",
    text: () => input.applied.replayed ? "The reviewed edit was already saved in the Editor's history." : "The reviewed edit is saved in the Editor's history." }];
  if (state) candidates.push(state.standing === "current"
    ? { claim: "current", subject, text: () => "It is the Editor's current sequence." }
    : { claim: "superseded", subject, text: () => "A later edit has since replaced it as the Editor's current sequence." });
  return settle(input.projectId, candidates, input.evidence, true);
}

/* ── the motion specialist's pass ───────────────────────────────────────────────────────────────────────────────── */

/** The specialist's planning pass behind a motion draft, as its job record holds it now. */
export function directorMotionDraftOutcome(input: { readonly projectId: string; readonly planningJobId: string; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  return settle(input.projectId, [jobCandidate(input.evidence, input.planningJobId, "The motion specialist", "specialist")], input.evidence, true);
}

/* ── the compact line the conversation shows ────────────────────────────────────────────────────────────────────── */

/**
 * Who wrote a message's text, as far as the message records it: the model (delivered), the model (held back), a model call
 * that failed, or no model. A reply that opens with the server's operational paragraph (`operationalLead`) and then has a
 * model part is two writers (P2, 2026-11-27): "lead-" names the server's paragraph first, then what became of the model's part.
 */
export type DirectorTurnTextWriter = "model" | "withheld" | "failed" | "lead-model" | "lead-withheld" | "lead-failed" | null;
export function directorTurnTextWriter(conversation: { readonly reading?: { readonly modelInvoked?: boolean; readonly status?: string;
  readonly provenance?: { readonly delivery?: { readonly delivered?: boolean } } }; readonly outcome?: Pick<DirectorTurnOutcome, "reply">;
  readonly operationalLead?: { readonly text?: string } } | null | undefined): DirectorTurnTextWriter {
  const reading = conversation?.reading;
  const writer: DirectorTurnTextWriter = reading?.modelInvoked
    ? reading.status === "failed" ? "failed" : reading.provenance?.delivery?.delivered === true ? "model" : "withheld"
    : conversation?.outcome?.reply ?? null;
  return writer && conversation?.operationalLead?.text ? `lead-${writer as "model" | "withheld" | "failed"}` : writer;
}
const UNCHANGED_LINE: Record<Exclude<DirectorTurnTextWriter, null>, string> = {
  model: "Model-written reply · this turn saved nothing", withheld: "Reply withheld · this turn saved nothing", failed: "No model reply · this turn saved nothing",
  "lead-model": "Studio-written status, then a model-written reply · this turn saved nothing",
  "lead-withheld": "Studio-written status; the model's reply was withheld · this turn saved nothing",
  "lead-failed": "Studio-written status; no model reply · this turn saved nothing",
};
/**
 * The outcome as the message shows it, apart from the message text: a model-written reply is labelled as one only when
 * the model's words were delivered, a held-back or failed one as such, each with what its turn saved (nothing); a
 * command turn lists what it recorded, and separately what could not be read. Null for a message without an outcome,
 * which renders exactly as before.
 */
export function directorTurnOutcomeLines(outcome: DirectorTurnOutcome | null | undefined, writer: DirectorTurnTextWriter, messageText?: string | null): { readonly recorded: string; readonly unread: string | null } | null {
  if (!outcome || outcome.version !== DIRECTOR_TURN_OUTCOME_VERSION || !Array.isArray(outcome.statements)) return null;
  const stated = outcome.statements.filter(row => row.claim !== "unknown" && row.claim !== "unchanged").map(row => row.text);
  /* Not said twice (S1 boundary): a statement the server-built confirmation above already says word for word is not
     repeated; when that is all of them, the line only says the records confirm it. Model text is never passed here. */
  const recorded = writer === null && messageText ? stated.filter(row => !messageText.includes(row)) : stated;
  if (stated.length && !recorded.length) return { recorded: "Recorded · confirmed in the records", unread: outcome.statements.some(row => row.claim === "unknown")
    ? outcome.statements.filter(row => row.claim === "unknown").map(row => row.text).join(" ") : null };
  const unread = outcome.statements.filter(row => row.claim === "unknown").map(row => row.text);
  if (!recorded.length && outcome.statements.some(row => row.claim === "unchanged"))
    return { recorded: writer ? UNCHANGED_LINE[writer] : "This turn saved nothing", unread: null };
  return { recorded: recorded.length ? `Recorded: ${recorded.join(" ")}` : "Recorded: nothing the records confirm", unread: unread.length ? unread.join(" ") : null };
}
