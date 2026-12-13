/**
 * WHAT THE REMAINING COMMAND FAMILIES DID, SAID BY THE SERVER (S1 boundary completion pass, 2026-11-27;
 * docs/DIRECTOR_FOUNDATION.md "Command family reconciliation").
 *
 * Production verdicts and allowances, the cut, still direction, the Board, film intake, character references, motion,
 * assets, proofs, locations, the quality review and create-film. Each statement names the fact the OWNER'S RESULT
 * reports (the verdict on these bytes, this allowance, this saved revision, this export) as a fact-keyed subject, and is
 * kept only when `evidenceSupports` finds that very fact in the post-command reread (`command-evidence.ts`). A different
 * fact in the records is `no-entity`: the statement is dropped and recorded under `unsupported`. A reread that failed is
 * said as "could not be read", never as done or as nothing. The words mirror the confirmation's own lead sentence where
 * there is one, so the compact Recorded line can say "confirmed" instead of repeating it (`directorTurnOutcomeLines`).
 *
 * Pure: no store, clock or model. Same kernel table, same `settle` as the planning and story owners (`turn-outcome.ts`).
 */
import { evidenceItem, evidenceSha, type EvidenceItem } from "@/lib/studio/kernel/evidence";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import { DIRECTOR_PLANNING_RECORDS_ENTITY, directorEvidenceScope, directorPlanningEntityId } from "./evidence-view";
import { actorWords, settleDirectorOutcome, type DirectorOutcomeCandidate, type DirectorTurnOutcome } from "./turn-outcome";

/** The command families' records entity and the GPU ledger's (`command-evidence.ts` writes their items). */
export const DIRECTOR_COMMAND_RECORDS = "command-records";
export const DIRECTOR_RUN_RECORDS = "run-records";
/** The unread items of the other reads a command can need: a library location, a created film, a quality review. */
export const DIRECTOR_LOCATION_RECORDS = "location-records";
export const DIRECTOR_FILM_RECORDS = "film-records";
export const DIRECTOR_QUALITY_REVIEW_RECORDS = "quality-review-records";
type Candidate = DirectorOutcomeCandidate;
type Bag = Record<string, unknown>;
const field = (value: unknown, key: string): unknown => value && typeof value === "object" && !Array.isArray(value) ? (value as Bag)[key] : undefined;
const str = (value: unknown): string | null => typeof value === "string" && value ? value : null;
const num = (basis: readonly EvidenceItem[], key: string): number | null => { const value = basis[0]?.payload[key]; return typeof value === "number" ? value : null; };
const text = (basis: readonly EvidenceItem[], key: string): string | null => { const value = basis[0]?.payload[key]; return typeof value === "string" ? value : null; };
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const shotWords = (basis: readonly EvidenceItem[], fallback = "this Shot") => { const shot = num(basis, "shot"); return shot === null ? fallback : `Shot ${shot}`; };

/** A fact in the project's records: said only when the reread holds exactly it; said as unread when the records were not read. */
function fact(claim: Candidate["claim"], kind: string, id: string | null, label: string, say: (basis: readonly EvidenceItem[]) => string, unread: string,
  otherwise?: (basis: readonly EvidenceItem[]) => string, records = DIRECTOR_COMMAND_RECORDS): Candidate {
  /* A result that does not name its fact still makes the statement, about an id no record holds: dropped as no-entity. */
  const subject = { kind, id: id || "unrecorded", version: null, label };
  return { claim, subject, records, unread, text: say,
    ...(otherwise ? { otherwise: { claim: "current" as const, subject, text: otherwise } } : {}) };
}
/** A Run the result names, with the status its ledger record holds now (the worker may already have taken it). */
function runCandidate(items: readonly EvidenceItem[], runId: string | null, name: string): Candidate | null {
  if (!runId) return null;
  const row = items.find(item => item.entity.kind === "run" && item.entity.id === runId && item.kind === "execution");
  const status = typeof row?.payload.status === "string" ? row.payload.status as Candidate["claim"] : "queued";
  const what = `${name} Run`;
  return { claim: status, subject: { kind: "run", id: runId, version: null, label: what }, records: DIRECTOR_RUN_RECORDS, unread: `the ${what.replace(/^The /, "")} was recorded`,
    text: () => status === "queued" ? `${what} is queued.` : status === "running" ? `${what} is running.` : status === "completed" ? `${what} finished.`
      : status === "failed" ? `${what} failed.` : `${what} was stopped.` };
}
const settle = (projectId: string, candidates: readonly (Candidate | null)[], evidence: readonly EvidenceItem[]) =>
  settleDirectorOutcome(projectId, candidates.filter((row): row is Candidate => !!row), evidence, true);
const whose = (basis: readonly EvidenceItem[]) => basis[0]?.actor === "agent" ? "The simulated filmmaker's" : basis[0]?.actor ? `${actorWords(basis[0].actor)}'s` : "An unattributed";

/* ── (1) production: verdicts, allowances, authorized Runs, review attribution ──────────────────────────────────── */

export interface DirectorProductionOutcomeInput {
  readonly projectId: string;
  readonly command: { readonly kind: string; readonly authorizationId?: string; readonly shotId?: string };
  /** `executeDirectorProductionCommand`'s result. */
  readonly result: unknown;
  /** `directorCommandEvidence` over the post-command reads (the project, its conversation and the Runs the result names). */
  readonly evidence: readonly EvidenceItem[];
}
const KEEP = (verdict: string) => verdict === "approved" ? "KEEP" : "REJECT";

/*
 * A REPLAYED CLIP DECISION (P2, 2026-11-27). A clip-verdict request that is replayed (a reconnect, or a recovery after its
 * acknowledgement was lost) never records its decision again: the receipt keeps its original event, under the request's
 * own event key. When a newer decision has been recorded since, the original no longer stands, and "is recorded" would
 * say the wrong thing. These sentences say which: the original event and when, that a newer decision superseded it (whose,
 * and when), and the current decision. The owner's confirmation (`production-commands.ts`, from its own receipt read) and
 * the outcome (from the post-command receipt read) use exactly these words, so the Recorded line confirms the
 * confirmation instead of contradicting it. Pure.
 */
export interface DirectorClipVerdictEventWords { readonly eventId: string; readonly verdict: "approved" | "rejected"; readonly actor: string; readonly recordedAt: string }
/** What a replayed clip-verdict request found in the receipt after its owner returned. */
export interface DirectorClipVerdictReplay {
  /** The request's own receipt event key (`human-verdict:director:<requestId>`). */
  readonly eventKey: string;
  /** Whether the receipt could be read after the owner returned. */
  readonly read: boolean;
  /** This request's original decision event, as the receipt holds it; null when not read or not held. */
  readonly original: DirectorClipVerdictEventWords | null;
  /** The receipt's latest human decision now; null when not read or none is held. */
  readonly current: DirectorClipVerdictEventWords | null;
  /** True when a newer decision is the current one, false when the original still is; null when that could not be read. */
  readonly superseded: boolean | null;
}
/** A receipt time in words: " on 2026-11-27 at 14:03 UTC"; an unreadable stamp says nothing. */
export function directorRecordedWhen(iso: string | null | undefined): string {
  const at = typeof iso === "string" ? /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso) : null;
  return at ? ` on ${at[1]} at ${at[2]} UTC` : "";
}
const decidedBy = (actor: string) => actor === "agent" ? "by the simulated filmmaker" : actor === "human" || actor === "artist" ? "by you" : "by an unattributed reviewer";
const decisionOf = (actor: string) => actor === "agent" ? "The simulated filmmaker's" : actor === "human" || actor === "artist" ? "Your" : "An unattributed";
const shotName = (shotIndex: number | null) => shotIndex === null ? "this Shot" : `Shot ${shotIndex}`;
export function directorClipVerdictSupersededWords(shotIndex: number | null, original: Pick<DirectorClipVerdictEventWords, "verdict" | "actor" | "recordedAt">): string {
  return `${decisionOf(original.actor)} ${KEEP(original.verdict)} decision on ${shotName(shotIndex)}'s clip, recorded${directorRecordedWhen(original.recordedAt)}, is superseded by a newer decision.`;
}
export function directorClipVerdictCurrentWords(shotIndex: number | null, current: Pick<DirectorClipVerdictEventWords, "verdict" | "actor" | "recordedAt">): string {
  return `The current decision on ${shotName(shotIndex)}'s clip is ${KEEP(current.verdict)}, ${decidedBy(current.actor)}, recorded${directorRecordedWhen(current.recordedAt)}.`;
}
export function directorClipVerdictStillCurrentWords(shotIndex: number | null, original: Pick<DirectorClipVerdictEventWords, "verdict" | "actor">): string {
  return `${decisionOf(original.actor)} ${KEEP(original.verdict)} decision on ${shotName(shotIndex)}'s clip is the current decision.`;
}
/** The receipt's records entity for a replayed decision's own read (`command-evidence.ts`). */
export const DIRECTOR_RECEIPT_RECORDS = "receipt-records";
function replayOf(result: unknown): DirectorClipVerdictReplay | null {
  const replay = field(result, "replay");
  return replay && typeof replay === "object" && typeof field(replay, "eventKey") === "string" ? replay as DirectorClipVerdictReplay : null;
}
/**
 * A replayed clip decision's statements, each checked against the post-command receipt read: superseded, with the current
 * decision; or, when the owner could not read which, whether it is still the current decision. Never "is recorded" over
 * a decision a newer one superseded.
 */
function replayedClipCandidates(verdict: unknown, replay: DirectorClipVerdictReplay): Candidate[] {
  const shotId = str(field(verdict, "shotId")), sha = str(field(verdict, "artifactSha256")), value = str(field(verdict, "verdict"));
  if (!shotId || !sha || (value !== "approved" && value !== "rejected")) return [];
  const own = fact("current", "clip-verdict-request", `${replay.eventKey}:${value}`, "the replayed clip decision",
    basis => directorClipVerdictStillCurrentWords(num(basis, "shot"), { verdict: value, actor: text(basis, "actor") ?? "" }),
    "the replayed clip decision is the current one", undefined, DIRECTOR_RECEIPT_RECORDS);
  if (replay.superseded !== true || !replay.current) return [own];
  const current = replay.current;
  return [
    { ...own, claim: "superseded", text: basis => directorClipVerdictSupersededWords(num(basis, "shot"), { verdict: value, actor: text(basis, "actor") ?? "", recordedAt: text(basis, "recordedAt") ?? "" }) },
    fact("current", "clip-verdict-request-current", `${current.eventId}:${current.verdict}`, "the current clip decision",
      basis => directorClipVerdictCurrentWords(num(basis, "shot"), { verdict: current.verdict, actor: text(basis, "actor") ?? "", recordedAt: text(basis, "recordedAt") ?? "" }),
      "the current clip decision was read", undefined, DIRECTOR_RECEIPT_RECORDS),
  ];
}

export function directorProductionCommandOutcome(input: DirectorProductionOutcomeInput): DirectorTurnOutcome {
  const { command, result, evidence } = input, verdict = field(result, "verdict"), candidates: (Candidate | null)[] = [];
  /* A replayed clip decision (P2): a superseded or unread one is said as such, never as "is recorded". */
  const replay = command.kind === "record-clip-verdict" ? replayOf(result) : null;
  if (replay && replay.superseded !== false) return settle(input.projectId, replayedClipCandidates(verdict, replay), evidence);
  const decided = (stage: "clip" | "image") => {
    const shotId = str(field(verdict, "shotId")), sha = str(field(verdict, "artifactSha256")), value = str(field(verdict, "verdict"));
    if (!shotId || !sha || !value) return null;
    const what = (basis: readonly EvidenceItem[]) => stage === "clip" ? `${KEEP(value)} decision on ${shotWords(basis)}'s clip` : `${value} visual verdict on ${shotWords(basis)}'s opening image`;
    return fact("accepted", `${stage}-verdict`, `${shotId}:${sha}:${value}`, `the ${stage} verdict`, basis => `Your ${what(basis)} is recorded.`,
      `the ${stage === "clip" ? "clip decision" : "image verdict"} was recorded`, basis => `${whose(basis)} ${what(basis)} is recorded, not yours.`);
  };
  if (command.kind === "record-clip-verdict") candidates.push(decided("clip"));
  if (command.kind === "record-image-verdict") candidates.push(decided("image"));
  if (command.kind === "correct-clip-review-attribution") candidates.push(fact("current", "clip-verdict-event", str(field(result, "eventId")) && `${field(result, "eventId")}:agent`,
    "the clip review's attribution", basis => `${shotWords(basis)}'s exact clip review is attributed to the simulated filmmaker (agent).`, "the clip review's attribution was corrected"));
  const allowance = (id: string | null, say: (basis: readonly EvidenceItem[]) => string) => fact("current", "allowance", id, "the generation allowance", say, "the generation allowance was recorded");
  if (command.kind === "authorize-production-stills") candidates.push(allowance(str(field(field(result, "authorization"), "authorizationId")),
    basis => `Recorded at most ${plural(num(basis, "max") ?? 0, "new still Run")} for ${plural(num(basis, "targets") ?? 0, "exact Shot source")}.`));
  if (command.kind === "extend-generation-budget") candidates.push(allowance(command.authorizationId ?? null,
    basis => `This allowance now allows ${plural(num(basis, "max") ?? 0, "new Run")}; ${num(basis, "used") ?? 0} used, ${num(basis, "remaining") ?? 0} remaining.`));
  if (command.kind === "render-authorized-still") candidates.push(runCandidate(evidence, str(field(result, "runId")), "The authorized still"));
  if (command.kind === "authorize-production-clip") {
    candidates.push(allowance(str(field(field(result, "authorization"), "authorizationId")),
      basis => `${num(basis, "used") ?? 0} of ${plural(num(basis, "max") ?? 0, "new-Run unit")} are reserved for this motion test; ${num(basis, "remaining") ?? 0} remain.`));
    candidates.push(runCandidate(evidence, str(field(result, "runId")), "The motion test"));
  }
  return settle(input.projectId, candidates, evidence);
}

/* ── (2) the cut ─────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface DirectorCutOutcomeInput {
  readonly projectId: string;
  readonly command: { readonly kind: string; readonly shotId?: string; readonly inFrame?: number; readonly outFrame?: number; readonly holdFrames?: number };
  /** `executeDirectorCutCommand`'s result. */
  readonly result: { readonly replayed?: boolean; readonly export?: { readonly ref: unknown } | null };
  /** The timeline owner's edit identity of the project the result returned (`projectTimelineEditExpected(result.project)`). */
  readonly resultCut: string | null;
  readonly evidence: readonly EvidenceItem[];
}
export function directorCutCommandOutcome(input: DirectorCutOutcomeInput): DirectorTurnOutcome {
  const { command, result, evidence } = input, candidates: (Candidate | null)[] = [];
  if (command.kind === "enable-exact-cut" || command.kind === "trim-exact-take")
    candidates.push(fact("current", "cut", input.resultCut, "the saved cut", () => result.replayed ? "This exact cut edit was already saved." : "The exact reviewed frame cut is saved.", "the cut was saved"));
  if (command.kind === "trim-exact-take" && command.shotId !== undefined)
    candidates.push(fact("current", "cut-take", `${command.shotId}:${command.inFrame}:${command.outFrame}:${command.holdFrames}`, "the trimmed take",
      basis => `${shotWords(basis)} now keeps source frames [${num(basis, "inFrame")}, ${num(basis, "outFrame")}) at 1×, with no hold.`, "the trim was saved"));
  if (command.kind === "export-exact-cut") {
    const ref = result.export?.ref as { type?: string; subfolder?: string; filename?: string } | undefined;
    candidates.push(fact("completed", "cut-export", ref?.filename ? `${ref.type}/${ref.subfolder ?? ""}/${ref.filename}` : null, "the provisional export", basis => {
      const seconds = num(basis, "seconds"), takes = num(basis, "clipCount");
      return `The ${seconds === null ? "" : `${seconds.toFixed(3)}-second `}provisional movie export is saved${takes === null ? "" : `, with ${plural(takes, "selected take")}`}.`;
    }, "the provisional export was saved"));
  }
  return settle(input.projectId, candidates, evidence);
}

/* ── (3) still direction · (7) motion · (5) film intake ─────────────────────────────────────────────────────────── */

export function directorStillDirectionOutcome(input: { readonly projectId: string; readonly shotId: string; readonly revision: string | null; readonly replayed: boolean; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  return settle(input.projectId, [fact("current", "still-direction", input.revision && `${input.shotId}:${input.revision}`, "the opening still instruction",
    basis => `${shotWords(basis)}'s exact opening still instruction is ${input.replayed ? "already " : ""}saved.`, "the opening still instruction was saved")], input.evidence);
}
export function directorMotionSaveOutcome(input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string | null; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  return settle(input.projectId, [fact("current", "motion-instruction", input.candidateId && `${input.shotId}:${input.candidateId}`, "the motion instruction",
    basis => `${shotWords(basis)}'s exact motion instruction is saved.`, "the motion instruction was saved")], input.evidence);
}
/**
 * A proposal the owner issued into its own immutable store (a literal motion preview, a character reference's
 * instructions). It is bound to the message being written, so no reread holds it yet: the owner's binding is the record,
 * as for a story draft (`directorStoryProposalEvidence`).
 */
export function directorIssuedProposalOutcome(input: { readonly projectId: string; readonly kind: string; readonly id: string | null; readonly sha256: string | null;
  readonly origin: "human" | "system"; readonly owner: string; readonly words: string }): DirectorTurnOutcome {
  if (!input.id) return settle(input.projectId, [], []);
  const item = evidenceItem({ scope: directorEvidenceScope(input.projectId), entity: { kind: input.kind, id: input.id, version: null }, kind: "proposal", standing: "current",
    origin: input.origin, source: { owner: input.owner, ref: input.id, revision: null, sha256: evidenceSha(input.sha256) } });
  return settle(input.projectId, [{ claim: "proposed", subject: { kind: input.kind, id: input.id, version: null, label: input.words }, text: () => input.words }], [item]);
}
export function directorFilmIntakeOutcome(input: { readonly projectId: string; readonly settings: { readonly seconds: number | null; readonly castPolicy: string | null; readonly library: boolean | null } | null; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  const s = input.settings;
  return settle(input.projectId, [fact("current", "film-settings", s && `${s.seconds ?? "none"}:${s.castPolicy ?? "none"}:${s.library === false ? "off" : "on"}`, "the film settings",
    basis => `This film is saved at ${num(basis, "seconds")} seconds, with existing-library casting ${s?.library === false ? "off" : "on"}.`, "the film settings were saved")], input.evidence);
}

/* ── (4) the Board ───────────────────────────────────────────────────────────────────────────────────────────────── */

export interface DirectorBoardOutcomeInput {
  readonly projectId: string;
  readonly command: { readonly kind: string; readonly binding?: unknown };
  readonly result: unknown;
  /** The Board the command bound (its id and content sha) and, for a word edit, the saved panel's id and sha, from the result. */
  readonly board: { readonly id: string | null; readonly contentSha256: string | null };
  readonly panel?: { readonly id: string; readonly sha: string; readonly number: number } | null;
  readonly evidence: readonly EvidenceItem[];
}
export function directorBoardCommandOutcome(input: DirectorBoardOutcomeInput): DirectorTurnOutcome {
  const { command, result, evidence } = input, candidates: (Candidate | null)[] = [];
  if (command.kind === "edit-board-panel-words" && input.panel)
    candidates.push(fact("current", "board-panel", `${input.panel.id}:${input.panel.sha}`, "the panel's words", () => `Panel ${input.panel!.number}'s exact quoted picture words are saved.`, "the panel's words were saved"));
  if (command.kind === "accept-board-picture-edit") {
    const artifact = field(field(field(result, "result"), "body"), "artifact"), version = field(artifact, "version"), key = str(field(artifact, "key")) ?? "";
    if (typeof version === "number") {
      const name = `${planningStageName("film-shots")} version ${version}`, subject = { kind: "planning", id: directorPlanningEntityId("film-shots", key), version, label: name };
      candidates.push({ claim: "accepted", subject, records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: `${name} is accepted`, text: () => `${name} is accepted.`,
        otherwise: { claim: "current", subject, text: basis => `${name} is the accepted version, decided by ${basis[0]?.actor ? actorWords(basis[0].actor) : "an unrecorded actor"}, not by you.` } });
    }
  }
  if (command.kind === "approve-build-board-production") {
    const board = input.board;
    candidates.push(fact("accepted", "board-approval", board.id && board.contentSha256 && `${board.id}:${board.contentSha256}`, "the Board approval",
      () => "This exact Board is approved.", "the Board was approved", basis => `This exact Board is approved by ${basis[0]?.actor ? actorWords(basis[0].actor) : "an unrecorded actor"}, not by you.`));
    candidates.push(fact("current", "board-built", board.id && `${board.id}:all`, "the Board's production Shots",
      basis => `Every panel of this Board has its production Shot (${plural(num(basis, "shots") ?? 0, "Shot")}).`, "the Board's production Shots were built"));
  }
  if (command.kind === "authorize-board-panel-sketch") candidates.push(runCandidate(evidence, str(field(result, "runId")), "The panel sketch"));
  return settle(input.projectId, candidates, evidence);
}

/* ── (6) character references ───────────────────────────────────────────────────────────────────────────────────── */

const VIEW: Record<string, string> = { headshot: "Headshot", body: "Full Body" };
export function directorCharacterReferenceOutcome(input: { readonly projectId: string; readonly command: { readonly kind: string; readonly characterId?: string; readonly verdict?: string; readonly adopt?: boolean };
  readonly result: unknown; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  const { command, result, evidence } = input, preview = field(result, "characterReference"), candidates: (Candidate | null)[] = [];
  const person = str(field(preview, "characterId")), view = str(field(preview, "targetView")), name = str(field(preview, "name")) ?? "This character";
  const named = `${name}'s ${VIEW[view ?? ""] ?? "reference"}`;
  if (command.kind === "reuse-character-source-full-body") candidates.push(fact("current", "reference-reuse", command.characterId ? `${command.characterId}:body` : null, "the reused source",
    basis => `${text(basis, "name") ?? "This character"}'s reviewed original image is reused as Full Body inventory.`, "the original image was reused"));
  if (command.kind === "authorize-character-reference") candidates.push(runCandidate(evidence, str(field(field(result, "authorization"), "runId")), `${named} reference`));
  if (command.kind === "review-character-reference" && person && view) {
    const verdict = command.verdict ?? "pass";
    candidates.push(fact("accepted", "reference-review", `${person}:${view}:${verdict}`, "the reference review", () => `Your ${verdict} review of ${named} output is recorded.`,
      "the reference review was recorded", basis => `${whose(basis)} ${verdict} review of ${named} output is recorded, not yours.`));
  }
  if ((command.kind === "adopt-character-reference" || command.kind === "review-character-reference" && command.adopt && (command.verdict ?? "pass") === "pass") && person && view)
    candidates.push(fact("accepted", "reference-adopted", `${person}:${view}`, "the adopted reference", () => `${named} is adopted.`, "the reference was adopted",
      basis => `${named} is adopted by ${basis[0]?.actor ? actorWords(basis[0].actor) : "an unrecorded actor"}, not by you.`));
  return settle(input.projectId, candidates, evidence);
}

/* ── (8) assets · (9) proofs ─────────────────────────────────────────────────────────────────────────────────────── */

export function directorAssetCommandOutcome(input: { readonly projectId: string; readonly command: Bag & { readonly kind: string }; readonly result: unknown; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  const { command, result, evidence } = input, candidates: (Candidate | null)[] = [], kind = command.kind;
  const id = (key: string) => str(command[key]);
  if (kind === "prepare-assets") candidates.push(fact("current", "asset-phase", str(field(result, "phaseId")), "the asset phase",
    basis => `The asset cards are prepared: ${plural(num(basis, "cards") ?? 0, "card")}${num(basis, "variants") ? ` and ${plural(num(basis, "variants")!, "drawn variant")}` : ""}.`, "the asset cards were prepared"));
  if (kind === "authorize-asset-candidates" || kind === "authorize-asset-batch") candidates.push(fact("current", "allowance", str(field(result, "authorizationId")), "the asset allowance",
    basis => `An asset allowance of at most ${plural(num(basis, "max") ?? 0, "new candidate image")} is recorded; ${num(basis, "used") ?? 0} used.`, "the asset allowance was recorded"));
  if (kind === "cancel-asset-candidates") candidates.push(fact("current", "allowance", id("authorizationId"), "the asset allowance",
    basis => `This asset allowance is ${text(basis, "status") ?? "recorded"}.`, "the asset allowance was stopped"));
  if (kind === "pick-asset-candidate") candidates.push(fact("current", "asset-pick", id("cardId") && id("conceptId") && `${id("cardId")}:${id("conceptId")}`, "the candidate pick",
    basis => `Your pick for ${text(basis, "name") ?? "this card"} is recorded; it is not official yet.`, "the pick was recorded"));
  if (kind === "make-asset-official") candidates.push(fact("current", "asset-official", id("cardId") && str(field(result, "officialId")) && `${id("cardId")}:${field(result, "officialId")}`, "the official record",
    basis => `${text(basis, "name") ?? "This asset"} is an official Canvas ${text(basis, "kind") === "place" ? "location" : "character"}.`, "the asset was made official"));
  if (kind === "pick-asset-variant") candidates.push(fact("current", "variant-pick", id("variantId") && id("runId") && `${id("variantId")}:${id("runId")}`, "the variant pick",
    basis => `Your pick of ${text(basis, "name") ?? "this variant"} is recorded; it is not official yet.`, "the pick was recorded"));
  if (kind === "make-asset-variant-official") candidates.push(fact("current", "variant-official", id("variantId") && str(field(result, "officialId")) && `${id("variantId")}:${field(result, "officialId")}`,
    "the official record", basis => `${text(basis, "name") ?? "This variant"} is an official Canvas character.`, "the variant was made official"));
  if (kind === "draw-asset-variant" || kind === "animate-asset-variant") candidates.push(fact("current", "variant-runs", id("variantId"), "the variant's Runs",
    basis => `${text(basis, "name") ?? "This variant"} has ${plural(num(basis, "runs") ?? 0, "drawn candidate Run")} recorded.`, "the variant's Runs were recorded"));
  if (kind === "carry-forward-asset-cast") {
    const artifactId = str(field(result, "artifactId")), row = artifactId ? evidence.find(item => item.source.owner === "planning_artifacts" && item.source.ref === artifactId) : undefined;
    if (row) candidates.push({ claim: "proposed", subject: { kind: row.entity.kind, id: row.entity.id, version: row.entity.version, label: "the cast-link pitch draft" },
      records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: "the cast-link pitch draft was saved",
      text: () => `${planningStageName("film-look")} version ${row.entity.version} is drafted with the adopted cast linked; it is not accepted.` });
    else candidates.push({ claim: "proposed", subject: { kind: "planning-artifact", id: artifactId ?? "unrecorded", version: null, label: "the cast-link pitch draft" },
      records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: "the cast-link pitch draft was saved", text: () => "The cast-link pitch draft is saved; it is not accepted." });
  }
  return settle(input.projectId, candidates, evidence);
}
export function directorProofCommandOutcome(input: { readonly projectId: string; readonly command: { readonly kind: string; readonly authorizationId?: string }; readonly result: { readonly authorizationId?: string }; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  const cancel = input.command.kind === "cancel-proofs";
  return settle(input.projectId, [fact("current", "allowance", input.result.authorizationId ?? input.command.authorizationId ?? null, "the proof allowance",
    basis => cancel ? `This proof allowance is ${text(basis, "status") ?? "recorded"}.` : `A proof allowance of at most ${plural(num(basis, "max") ?? 0, "new Run")} is recorded; ${num(basis, "used") ?? 0} used.`,
    cancel ? "the proof allowance was stopped" : "the proof allowance was recorded")], input.evidence);
}

/* ── (10) locations · (11) the quality review · (12) create-film ────────────────────────────────────────────────── */

export function directorLocationCommandOutcome(input: { readonly projectId: string; readonly command: { readonly kind: string; readonly binding: { readonly key: string } };
  readonly result: { readonly operation?: unknown }; readonly label: string | null; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  const artifact = field(input.result.operation, "artifact"), version = field(artifact, "version"), created = str(field(input.result.operation, "createdLocationId"));
  const stage = "film-design-place", name = `${planningStageName(stage)}${input.label ? ` · ${input.label}` : ""}${typeof version === "number" ? ` version ${version}` : ""}`;
  const candidates: (Candidate | null)[] = [];
  if (created) candidates.push(fact("current", "location", created, "the created location", basis => `${text(basis, "name") ?? "The new place"} is in Canvas Locations.`,
    "the location was created", undefined, DIRECTOR_LOCATION_RECORDS));
  if (typeof version === "number") candidates.push({ claim: "proposed", subject: { kind: "planning", id: directorPlanningEntityId(stage, input.command.binding.key), version, label: name },
    records: DIRECTOR_PLANNING_RECORDS_ENTITY, unread: `${name} was drafted`, text: () => `${name} is drafted with the linked location; it is not accepted.` });
  return settle(input.projectId, candidates, input.evidence);
}
/** A quality review the command requested, as its record holds it now. */
export function directorQualityReviewOutcome(input: { readonly projectId: string; readonly requestId: string | null; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  const row = input.requestId ? input.evidence.find(item => item.entity.kind === "quality-review" && item.entity.id === input.requestId) : undefined;
  const status = typeof row?.payload.status === "string" ? row.payload.status as Candidate["claim"] : "queued";
  return settle(input.projectId, [input.requestId ? { claim: status, subject: { kind: "quality-review", id: input.requestId, version: null, label: "the quality review" },
    records: DIRECTOR_QUALITY_REVIEW_RECORDS, unread: "the quality review was requested",
    text: basis => status === "queued" ? "The quality review is queued." : status === "running" ? "The quality review is running." : status === "failed" ? "The quality review failed."
      : `The quality review finished${basis[0]?.payload.incomplete === true ? ", but part of it was not reviewed" : ""}: ${plural(num(basis, "findings") ?? 0, "finding")} from ${plural(num(basis, "frames") ?? 0, "sampled frame")}.` } : null], input.evidence);
}
export function directorCreateFilmOutcome(input: { readonly projectId: string; readonly createdProjectId: string | null; readonly evidence: readonly EvidenceItem[] }): DirectorTurnOutcome {
  return settle(input.projectId, [fact("current", "film", input.createdProjectId, "the new film", basis => `“${text(basis, "name") ?? "The new film"}”, a separate ${num(basis, "seconds") ?? "?"}-second film, is created.`,
    "the new film was created", undefined, DIRECTOR_FILM_RECORDS)], input.evidence);
}
