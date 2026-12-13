/**
 * DIRECTOR AWARENESS v1: WHAT A DIRECTOR TURN KNEW, AND WHERE EACH PART OF IT CAME FROM (grounded-context milestone, unit
 * 1; gap analysis §4.1, §4.3 and §4.4, 2026-11-25).
 *
 * One pure function builds the contract from the reads a Director turn already makes: the conversation snapshot
 * (`readDirectorConversation`, with its state retrieval, planning versions, story adoption and verdicts), the project,
 * the step the turn read (the Film card's or the program's), the model routing's choice when the turn made one, and one
 * machine reading taken in process at the start of the turn (`awareness-machine-server.ts`). It stores nothing and asks
 * no model: the owners stay the only truth, and the contract only says what each of them held when the turn read it.
 *
 * ELEVEN FIELDS, EACH WITH ITS STANDING AND ITS SOURCES (owner, and the sha or version it read):
 *   request       INTENT. The artist's own words: this message, earlier artist turns, the brief, the treatment, the
 *                 Start-page idea. What was asked for, never what the film is.
 *   proposals     PROPOSAL. Unaccepted work: planning drafts, the story draft waiting, the question waiting for a
 *                 decision, motion previews not saved. Identities only, never their text.
 *   accepted      DECISION. The artist's decisions: accepted planning versions, the story adoption, the board
 *                 approval, saved still and motion instructions, the artist's own verdicts, the cut's approvals.
 *   superseded    HISTORY. Earlier and rejected planning versions, each with what replaced it; never current.
 *   generated     STATE. Stills, clips and concept proofs made, counted.
 *   film          STATE. The film as its records hold it: Shots, scenes, labels as ranges, target, places, board, cut.
 *   running       LIVE. This film's jobs (project-scoped) and one machine reading, each stamped with its read time.
 *                 A project-scoped idle is never a machine idle.
 *   failures      STATE. Failed planning keys, failed Shots, read errors, and the guardian's holds.
 *   capabilities  DECLARED. The closed operations, the unsupported ones, this host's motion and what is paused.
 *   unverified    UNVERIFIED. Media not bound to a receipt, pictures nobody recorded looking at, unqualified
 *                 workflows, and what this turn did not read.
 *   next          STATE. The one current step, from the owner that was read.
 *
 * MODEL INFERENCE IS NEVER A FIELD. No earlier Director reply, Room Pass reasoning or model-written finding is read
 * into the contract: the history is read for the artist's own turns, and the Director's recorded proposals by their
 * identities. Counts are numbers and words. This unit records the contract (`DirectorConversationReading.awareness`);
 * it does not change what any model reads.
 *
 * RECORDED ONCE, BOUND EVERYWHERE ELSE (review of 17f2fc57). The contract is stored once, keyed by its sha, in its own
 * Director-ledger row (`awareness-store-server.ts`); the turn's reading and its Room Pass carry only the binding
 * (`DirectorAwarenessBinding`: version, sha, stateSourceSha), because every message's reading rides the five-second
 * transcript poll and every request row. Inputs that are large or never change between turns (the brief, the
 * treatment, the catalogues) are recorded by reference, owner and sha, and expanded on the audit read
 * (`expandDirectorAwareness`), which says when an owner has changed since.
 *
 * Pure: no store, model, tokenizer or clock beyond the readings it is given.
 */
import { createHash } from "node:crypto";
import type { FilmNextStepView } from "./film-next-step";
import { filmPlaceNames, filmStepWords } from "./film-next-step";
import type { DirectorProgram } from "./program";
import type { DirectorConversationMessage, DirectorConversationSnapshot, DirectorModelBasis, DirectorStateRetrieval } from "./conversation-types";
import { directorClipKeptByArtist, directorFilmNow, directorStillKeptByArtist } from "./film-now";
import { directorShotRanges } from "./shot-digest";
import { directorObservedShots } from "./fact-claims";
import { directorQualityUnfinished } from "./quality-review-stop";
import { DIRECTOR_OPERATIONS, DIRECTOR_OPERATION_KINDS, DIRECTOR_UNSUPPORTED_OPERATION_IDS, directorUnsupportedOperationElsewhere } from "./operation-catalogue";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import { capRevisionScope, planningRevisionScope, revisionScopeSentence } from "@/lib/projects/planning/revision-scope";
import { storyboardApprovalState } from "@/lib/projects/board-approval";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { ltxMotionCapabilitiesOn } from "@/lib/comfy/ltx-package-selection";
import { studioCapability } from "@/lib/studio/kernel/capability";
import type { Project } from "@/lib/projects/types";

export const DIRECTOR_AWARENESS_VERSION = "director-awareness-v1" as const;
export const DIRECTOR_AWARENESS_FIELDS = Object.freeze(["request", "proposals", "accepted", "superseded", "generated", "film", "running", "failures",
  "capabilities", "unverified", "next"] as const);
export type DirectorAwarenessFieldName = typeof DIRECTOR_AWARENESS_FIELDS[number];

/**
 * What a field's facts ARE: the artist's intent, the Director's proposal, the artist's decision, history, recorded state,
 * a live reading, the catalogue's declaration, or what is not verified. Fixed per field; a reader never infers it.
 */
export type DirectorAwarenessStanding = "intent" | "proposal" | "decision" | "history" | "state" | "live" | "declared" | "unverified";
export const DIRECTOR_AWARENESS_STANDING = Object.freeze({
  request: "intent", proposals: "proposal", accepted: "decision", superseded: "history", generated: "state", film: "state",
  running: "live", failures: "state", capabilities: "declared", unverified: "unverified", next: "state",
} as const satisfies Record<DirectorAwarenessFieldName, DirectorAwarenessStanding>);

/**
 * Where a field's facts came from: the owner that holds them, and the sha or version of what was read. The owner ids:
 *   director_ledger:artist-turns, director_ledger:motion-preview  the conversation's saved rows (`lib/projects/director.ts`)
 *   project, project.brief, project.treatment, project.shots:*    the project store, as the retrieval's `projectSourceSha` read it
 *   planning_artifacts:draft|accepted|replaced, planning:failed     the planning versions and stage table the conversation read
 *   story:draft, story:adoption                                     the story owner (`story-adoption-server.ts`)
 *   conversation:question                                           the conversation's open decision question
 *   board:approval                                                  `storyboardApprovalState` (`board-approval.ts`)
 *   receipts:verdicts, retrieval:media|jobs|bindings                the state retrieval (`readDirectorStateRetrieval`), by its sourceSha
 *   cut                                                             the saved cut reading (Editor sequence, frame cut, master)
 *   proofs, quality-review                                          concept proofs; the recorded quality review
 *   machine:ledger, guardian:holds                                  the machine reading (`awareness-machine-server.ts`)
 *   routing:planner                                                 the turn's model routing (`model-routing.ts`)
 *   catalogue:operations|unsupported|ltx-motion|packages, capability:paused   the code catalogues, by the sha of what was read
 *   film-card, program, production:next                             the step's owner (`readDirectorFilmStep`, `directorProgram`, the production reading)
 */
export interface DirectorAwarenessSource {
  readonly owner: string;
  /** A content, source or catalogue sha-256; null when the owner keeps none or nothing was read. */
  readonly sha: string | null;
  /** The version read, where the owner versions its records; null otherwise. */
  readonly version: number | null;
}
/** A count, as a number and in words ("40", "forty"). */
export interface DirectorAwarenessCount { readonly n: number; readonly words: string }
/** Some of the artist's own words: the text (cut to a bound), its whole length and the sha-256 of the whole. */
export interface DirectorAwarenessWords { readonly text: string; readonly chars: number; readonly sha256: string; readonly cut: boolean }
/** An input recorded by reference: its owner, the sha-256 of the whole and its length. The audit read expands it. */
export interface DirectorAwarenessRef { readonly owner: string; readonly sha256: string; readonly chars: number }

interface Field<S extends DirectorAwarenessStanding> { readonly standing: S; readonly sources: readonly DirectorAwarenessSource[] }
/** A planning key, named the way the card names it. */
interface KeyName { readonly stage: string; readonly name: string; readonly key: string; readonly label: string | null }

export interface DirectorAwarenessRequest extends Field<"intent"> {
  readonly message: DirectorAwarenessWords;
  /** The artist's turns before this one; the most recent are kept, oldest first. */
  readonly earlierTurns: DirectorAwarenessCount;
  readonly recent: readonly DirectorAwarenessWords[];
  /** By reference: the brief and the treatment are the same on most turns, and the project holds them. */
  readonly brief: DirectorAwarenessRef | null;
  readonly treatment: DirectorAwarenessRef | null;
  /** The Start-page idea that opened this conversation, as its artist turn. */
  readonly startingIdea: { readonly messageId: string } | null;
}
export interface DirectorAwarenessProposals extends Field<"proposal"> {
  readonly count: DirectorAwarenessCount;
  readonly planning: readonly (KeyName & { readonly version: number; readonly origin: string; readonly contentSha: string; readonly stale: boolean;
    readonly blocks: number; readonly gates: number })[];
  /** `title` is the draft's own title, words a model wrote unless the artist formatted the draft (`titleWrittenBy`). */
  readonly story: { readonly revision: number; readonly messageId: string; readonly contentSha: string; readonly title: string;
    readonly titleWrittenBy: "model" | "artist"; readonly stale: boolean } | null;
  /** The version the conversation's open question asks about, waiting for the artist's decision. */
  readonly question: (KeyName & { readonly version: number; readonly contentSha: string }) | null;
  /** Motion previews the Director drafted that no Shot saved, by Shot. */
  readonly motion: readonly { readonly shot: number; readonly candidateSha256: string }[];
}
/** An accepted planning version, with who decided it. */
export type DirectorAwarenessDecided = KeyName & { readonly version: number; readonly contentSha: string; readonly decidedBy: string | null;
  readonly decidedAt: string | null; readonly current: boolean };
export interface DirectorAwarenessAccepted extends Field<"decision"> {
  /** The artist's own decisions only; what an agent or the retired autopilot decided is in `byAgent`. */
  readonly count: DirectorAwarenessCount;
  /** Accepted versions the artist decided (`decidedBy` "artist"). */
  readonly planning: readonly DirectorAwarenessDecided[];
  readonly story: { readonly revision: number | null; readonly messageId: string; readonly contentSha: string; readonly adoptedAt: string | null } | null;
  /** A recorded adoption that no longer counts, and why (the story owner's cause). */
  readonly storyLapsed: string | null;
  /** The board's approval; `byArtist` false when the retired autopilot or an agent approved it (counted in `byAgent`). */
  readonly board: { readonly approved: boolean; readonly stale: boolean; readonly by: string | null; readonly byArtist: boolean; readonly at: string | null } | null;
  readonly stillDirections: DirectorAwarenessRanged;
  readonly motionInstructions: DirectorAwarenessRanged;
  /** The artist's own verdicts on the current media (actor "human"); a simulated filmmaker's are in `byAgent`. */
  readonly verdicts: { readonly stillsKept: DirectorAwarenessRanged; readonly stillsRejected: DirectorAwarenessRanged; readonly clipsKept: DirectorAwarenessRanged;
    readonly clipsRejected: DirectorAwarenessRanged; readonly read: boolean };
  /**
   * DECIDED, BUT NOT BY THE ARTIST: accepted versions whose `decidedBy` is anyone but "artist" (an agent, an import, the
   * retired autopilot), a board approval the autopilot or an agent made, and a simulated filmmaker's verdicts. Recorded,
   * never counted as the artist's.
   */
  readonly byAgent: { readonly count: DirectorAwarenessCount; readonly planning: readonly DirectorAwarenessDecided[]; readonly board: boolean;
    readonly verdicts: DirectorAwarenessCount };
  readonly cut: { readonly releaseApproval: "approved" | "rejected" | "not-recorded" | null; readonly filmComplete: boolean; readonly masterApproved: boolean | null };
  readonly grants: readonly { readonly scope: string; readonly status: string; readonly remaining: number }[];
}
/** A count and the Shots it covers, as ranges ("1–14 and 20"). */
export interface DirectorAwarenessRanged { readonly count: DirectorAwarenessCount; readonly shots: string }
export interface DirectorAwarenessSuperseded extends Field<"history"> {
  readonly count: DirectorAwarenessCount;
  readonly planning: readonly (KeyName & { readonly superseded: number; readonly rejected: number; readonly versions: readonly number[];
    readonly replacedBy: number | null; readonly change: string | null })[];
  /** Story drafts written before the current one and never adopted. */
  readonly storyDrafts: DirectorAwarenessCount;
}
export interface DirectorAwarenessMedia { readonly made: DirectorAwarenessRanged; readonly missing: DirectorAwarenessRanged; readonly bound: DirectorAwarenessCount }
export interface DirectorAwarenessGenerated extends Field<"state"> {
  readonly shots: DirectorAwarenessCount;
  readonly stills: DirectorAwarenessMedia;
  readonly clips: DirectorAwarenessMedia;
  /** "read": every current file was identified in this reading; "omitted": a polled reading identified none; "unread": no retrieval. */
  readonly evidence: "read" | "omitted" | "unread";
  readonly proofs: { readonly completed: DirectorAwarenessCount; readonly pending: DirectorAwarenessCount; readonly failed: DirectorAwarenessCount };
}
export interface DirectorAwarenessFilm extends Field<"state"> {
  readonly name: string;
  readonly isFilm: boolean;
  readonly shots: DirectorAwarenessCount;
  readonly scenes: DirectorAwarenessCount | null;
  /** Shots by label, as ranges, in Shot order; at most six, each label cut at 60 characters, then how many more. */
  readonly labels: readonly { readonly label: string; readonly shots: string; readonly count: DirectorAwarenessCount }[];
  readonly moreLabels: number;
  readonly targetSeconds: number | null;
  readonly shotSeconds: number;
  readonly places: { readonly names: readonly string[]; readonly source: string } | null;
  readonly board: { readonly panels: DirectorAwarenessCount } | null;
  readonly cut: { readonly sequence: { readonly revision: number; readonly seconds: number | null; readonly exports: DirectorAwarenessCount } | null;
    readonly frameCutSeconds: number | null; readonly master: { readonly seconds: number | null; readonly approved: boolean } | null } | null;
}
/**
 * ONE MACHINE READING, taken in process once per turn: the whole GPU ledger and planning queue (every project), the
 * guardian's hold notes and the planner's in-process flags. No GPU, no model server and no poll. Null on the contract
 * when the turn did not read it.
 */
export interface DirectorAwarenessMachine {
  readonly readAt: string;
  readonly ledger: { readonly active: number; readonly thisProject: number; readonly otherProjects: number; readonly kinds: readonly string[] };
  readonly planning: { readonly queued: number; readonly running: number; readonly thisProject: number; readonly otherProjects: number };
  readonly holds: readonly { readonly kind: "passes-held" | "render-waits"; readonly message: string; readonly since: string }[];
  readonly planner: { readonly workInFlight: boolean; readonly stopping: boolean };
  /** A read that failed, in its owner's words; the reading then claims nothing about the machine. */
  readonly error: string | null;
}
export interface DirectorAwarenessRunning extends Field<"live"> {
  /** "YYYY-MM-DD HH:MM:SS" (UTC) of the machine reading; null when the machine was not read. */
  readonly asOf: string | null;
  readonly project: { readonly read: boolean; readonly asOf: string | null; readonly queued: DirectorAwarenessCount; readonly running: DirectorAwarenessCount;
    readonly jobs: readonly { readonly kind: string; readonly step: string | null; readonly shot: number | null; readonly status: string }[];
    /** Nothing of THIS film is queued or running; null when its jobs were not read. Never a statement about the machine. */
    readonly idle: boolean | null };
  readonly machine: DirectorAwarenessMachine | null;
  /** The machine's whole ledger and planning queue were read and hold nothing; null when not read or the read failed. */
  readonly machineIdle: boolean | null;
  /** The 35B planner as the turn's model routing found it; null when the turn's routing read nothing. */
  readonly planner: { readonly basis: DirectorModelBasis } | null;
}
export interface DirectorAwarenessFailures extends Field<"state"> {
  readonly count: DirectorAwarenessCount;
  readonly planning: readonly (KeyName & { readonly error: string | null; readonly at: string | null })[];
  readonly shots: DirectorAwarenessRanged & { readonly errors: readonly { readonly shot: number; readonly error: string }[] };
  readonly reads: readonly string[];
  readonly holds: DirectorAwarenessMachine["holds"];
}
/**
 * The catalogues, by reference: the same on every turn until a deploy changes them. Each list's owner and sha are the
 * field's sources; the lists themselves are expanded on the audit read (`DirectorAwarenessCapabilityLists`).
 */
export interface DirectorAwarenessCapabilities extends Field<"declared"> {
  readonly host: string;
  readonly operations: { readonly count: DirectorAwarenessCount; readonly generating: DirectorAwarenessCount };
}
export interface DirectorAwarenessCapabilityLists {
  readonly families: readonly { readonly family: string; readonly count: number }[];
  readonly unsupported: readonly { readonly id: string; readonly label: string; readonly elsewhere: boolean }[];
  readonly motion: readonly string[];
  readonly paused: readonly { readonly id: string; readonly label: string }[];
}
export interface DirectorAwarenessUnverified extends Field<"unverified"> {
  readonly unbound: { readonly stills: DirectorAwarenessRanged; readonly clips: DirectorAwarenessRanged };
  readonly mediaUnread: boolean;
  /** Shots whose pictures someone recorded looking at (a review frame, a verdict note); the rest are unseen. */
  readonly pixels: { readonly observed: DirectorAwarenessRanged; readonly unobserved: DirectorAwarenessCount };
  /** Workflows this film's Shots use that are not qualified here (not sovereign, not eligible, or missing weights). */
  readonly packages: readonly { readonly status: string; readonly shots: DirectorAwarenessCount }[];
  readonly qualityReview: "none" | "current" | "incomplete" | "stale" | "running" | "unread";
  /** What this turn did not read: "the machine", "the film's step", "the planner", "the media files", "the project records". */
  readonly unread: readonly string[];
}
export interface DirectorAwarenessNext extends Field<"state"> {
  /** The owner the step was read from: the Film card, the Director program, the production reading, or none. */
  readonly from: "film-card" | "program" | "production" | "none";
  readonly step: string | null;
  readonly title: string | null;
  readonly ask: string | null;
}

export interface DirectorAwarenessFields {
  readonly request: DirectorAwarenessRequest;
  readonly proposals: DirectorAwarenessProposals;
  readonly accepted: DirectorAwarenessAccepted;
  readonly superseded: DirectorAwarenessSuperseded;
  readonly generated: DirectorAwarenessGenerated;
  readonly film: DirectorAwarenessFilm;
  readonly running: DirectorAwarenessRunning;
  readonly failures: DirectorAwarenessFailures;
  readonly capabilities: DirectorAwarenessCapabilities;
  readonly unverified: DirectorAwarenessUnverified;
  readonly next: DirectorAwarenessNext;
}
export interface DirectorAwareness {
  readonly version: typeof DIRECTOR_AWARENESS_VERSION;
  readonly projectId: string;
  /** The state reading this contract is bound to (`DirectorStateRetrieval.sourceSha`); null when no retrieval was read. */
  readonly stateSourceSha: string | null;
  readonly recordsSha: string | null;
  readonly observedAt: string | null;
  readonly fields: DirectorAwarenessFields;
  /** sha-256 over everything above: what a Room Pass binds to. */
  readonly sha256: string;
}
/** What a turn's reading and its Room Pass carry of the contract: its version, its sha and the state it read. */
export interface DirectorAwarenessBinding {
  readonly version: typeof DIRECTOR_AWARENESS_VERSION;
  readonly sha256: string;
  readonly stateSourceSha: string | null;
}
/**
 * The references, expanded from their owners as they are now: the words or lists when the owner still holds what the
 * contract read (the same sha), "changed" when it no longer does, null when there was nothing to read.
 */
export interface DirectorAwarenessExpansion {
  readonly brief: DirectorAwarenessWords | "changed" | null;
  readonly treatment: DirectorAwarenessWords | "changed" | null;
  readonly capabilities: DirectorAwarenessCapabilityLists | "changed";
}

export interface DirectorAwarenessInput {
  readonly project: Project;
  readonly snapshot: DirectorConversationSnapshot | null | undefined;
  /** The artist's message this turn. */
  readonly message: string;
  /** The saved conversation before this message; only the artist's turns are read from it. */
  readonly history?: readonly Pick<DirectorConversationMessage, "id" | "role" | "text" | "conversation">[] | null;
  /** The Film card's step, when the turn read it. */
  readonly filmStep?: FilmNextStepView | null;
  /** The Director program, when the turn read it. */
  readonly program?: DirectorProgram | null;
  /** The machine reading taken once at the start of the turn; null when not read. */
  readonly machine: DirectorAwarenessMachine | null;
  /** The model routing's basis, when the turn's routing read the planner. */
  readonly plannerBasis?: DirectorModelBasis | null;
  readonly hardwareProfileId: string;
}

/* ── small pure helpers ─────────────────────────────────────────────────────────────────────────────────────────── */

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen",
  "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** A whole number in words ("forty-two", "one hundred and five"); digits beyond a million, or for anything else. */
export function directorNumberWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0 || n >= 1_000_000) return String(n);
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ""}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${directorNumberWords(n % 100)}` : ""}`;
  const rest = n % 1000;
  return `${directorNumberWords(Math.floor(n / 1000))} thousand${rest ? `${rest < 100 ? " and " : " "}${directorNumberWords(rest)}` : ""}`;
}
export const directorAwarenessCount = (n: number): DirectorAwarenessCount => ({ n, words: directorNumberWords(n) });
const ranged = (indexes: readonly number[]): DirectorAwarenessRanged => ({ count: directorAwarenessCount(new Set(indexes).size), shots: indexes.length ? directorShotRanges(indexes) : "" });
const sha256 = (value: unknown) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const source = (owner: string, sha: string | null, version: number | null = null): DirectorAwarenessSource => ({ owner, sha, version });
/** The artist's words, kept to a bound with the sha of the whole. */
const WORDS_MAX = 1200, TURN_MAX = 400, RECENT_TURNS = 3, MAX_ROWS = 8, MAX_LABELS = 6, LABEL_MAX = 60;
function words(text: string, max = WORDS_MAX): DirectorAwarenessWords {
  const whole = text.trim();
  return { text: whole.length > max ? whole.slice(0, max) : whole, chars: whole.length, sha256: sha256(whole), cut: whole.length > max };
}
/** "YYYY-MM-DD HH:MM:SS" (UTC) of an ISO time, the date with the time; null when there is none. */
export function directorAwarenessClock(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : `${at.toISOString().slice(0, 10)} ${at.toISOString().slice(11, 19)}`;
}
/** A text input by reference: its owner, the sha of the whole and its length; null when it is empty. */
function reference(owner: string, text: string | null | undefined): DirectorAwarenessRef | null {
  const whole = text?.trim() ?? "";
  return whole ? { owner, sha256: sha256(whole), chars: whole.length } : null;
}

type Snapshot = DirectorConversationSnapshot;
/** The decision actor the planning store and the board record for the artist's own press. */
const ARTIST = "artist";
type Artifact = Snapshot["state"]["artifacts"][number];

/** The stage that writes a planning kind, from the stage table this reading holds. */
function stageOf(snapshot: Snapshot | null, kind: string): string {
  return snapshot?.state.planningStages.find(row => row.kind === kind)?.stage ?? kind;
}
/** A planning key, named the way the card names it: its stage's name, and a place's or a scene's own name. */
function stageKeyName(snapshot: Snapshot | null, stage: string, key: string, places: Record<string, string>): KeyName {
  const row = snapshot?.state.planningStages.find(entry => entry.stage === stage)?.keys.find(entry => entry.key === key);
  return { stage, name: planningStageName(stage), key, label: key ? places[key] ?? row?.label ?? null : null };
}
const keyName = (snapshot: Snapshot | null, kind: string, key: string, places: Record<string, string>): KeyName => stageKeyName(snapshot, stageOf(snapshot, kind), key, places);
function findingCounts(artifact: Artifact): { blocks: number; gates: number } {
  const severity = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? String((value as Record<string, unknown>).severity) : "";
  return { blocks: artifact.findings.filter(row => severity(row) === "block").length, gates: artifact.findings.filter(row => severity(row) === "gate").length };
}

/* ── the fields ─────────────────────────────────────────────────────────────────────────────────────────────────── */

function requestField(input: DirectorAwarenessInput): DirectorAwarenessRequest {
  /* THE ARTIST'S TURNS ONLY: a reply is the Director's, never intent and never read here. */
  const artist = (input.history ?? []).filter(row => row.role === "user");
  const opening = artist.find(row => row.conversation?.startingIdea === "brief") ?? null;
  const brief = reference("project.brief", input.project.brief), treatment = reference("project.treatment", input.project.treatment);
  return { standing: "intent",
    sources: [source("director_ledger:artist-turns", sha256(artist.map(row => [row.id, row.text]))),
      source("project.brief", brief?.sha256 ?? null), source("project.treatment", treatment?.sha256 ?? null)],
    message: words(input.message), earlierTurns: directorAwarenessCount(artist.length), recent: artist.slice(-RECENT_TURNS).map(row => words(row.text, TURN_MAX)),
    brief, treatment, startingIdea: opening ? { messageId: opening.id } : null };
}

/** The newest draft or accepted version of each planning key, and every version, from the reading's planning records. */
function planningKeys(snapshot: Snapshot | null) {
  const keys = new Map<string, Artifact[]>();
  for (const row of snapshot?.state.artifacts ?? []) keys.set(`${row.kind}\u0000${row.key}`, [...keys.get(`${row.kind}\u0000${row.key}`) ?? [], row]);
  return [...keys.values()].map(versions => {
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    return { versions: sorted, accepted: sorted.find(row => row.status === "accepted") ?? null, draft: sorted.find(row => row.status === "draft") ?? null };
  });
}

function proposalsField(input: DirectorAwarenessInput, snapshot: Snapshot | null, places: Record<string, string>): DirectorAwarenessProposals {
  const planning = planningKeys(snapshot).flatMap(({ accepted, draft }) => draft && (!accepted || draft.version > accepted.version)
    ? [{ ...keyName(snapshot, draft.kind, draft.key, places), version: draft.version, origin: draft.origin, contentSha: draft.contentSha, stale: draft.stale, ...findingCounts(draft) }] : []);
  const story = snapshot?.state.story, proposal = story?.proposal ?? null;
  const waiting = proposal && story?.adoption?.proposalMessageId !== proposal.binding.messageId ? proposal : null;
  const question = snapshot?.question && snapshot.question.status === "draft" ? snapshot.question.binding : null;
  /* A preview is proposed until a Shot saves it (`promptAuthorship` names the candidate it accepted). */
  const saved = new Set(input.project.shots.flatMap(shot => shot.promptAuthorship ? [shot.promptAuthorship.candidateSha256] : []));
  const latest = new Map<string, { shot: number; candidateSha256: string }>();
  for (const row of snapshot?.messages ?? []) {
    const candidate = row.role === "assistant" ? row.conversation?.motionCandidate : undefined;
    const shot = candidate ? input.project.shots.find(entry => entry.id === candidate.shotId) : undefined;
    if (candidate && shot) latest.set(shot.id, { shot: shot.index, candidateSha256: candidate.candidateSha256 });
  }
  const motion = [...latest.values()].filter(row => !saved.has(row.candidateSha256)).sort((a, b) => a.shot - b.shot);
  return { standing: "proposal",
    sources: [source("planning_artifacts:draft", sha256(planning.map(row => row.contentSha))),
      source("story:draft", waiting?.binding.contentSha ?? null, waiting?.binding.revision ?? null),
      source("conversation:question", question?.contentSha ?? null, question?.artifactVersion ?? null),
      source("director_ledger:motion-preview", sha256(motion.map(row => row.candidateSha256)))],
    count: directorAwarenessCount(planning.length + (waiting ? 1 : 0) + motion.length),
    planning: planning.slice(0, MAX_ROWS * 2),
    story: waiting ? { revision: waiting.binding.revision, messageId: waiting.binding.messageId, contentSha: waiting.binding.contentSha, title: waiting.content.title,
      titleWrittenBy: waiting.origin === "artist-formatting" ? "artist" : "model", stale: !!story?.stale } : null,
    question: question ? { ...stageKeyName(snapshot, question.stage, question.key, places), version: question.artifactVersion, contentSha: question.contentSha } : null,
    motion };
}

function acceptedField(input: DirectorAwarenessInput, snapshot: Snapshot | null, retrieval: DirectorStateRetrieval | null, places: Record<string, string>): DirectorAwarenessAccepted {
  const project = input.project;
  const decided = planningKeys(snapshot).flatMap(({ accepted }) => accepted
    ? [{ ...keyName(snapshot, accepted.kind, accepted.key, places), version: accepted.version, contentSha: accepted.contentSha, decidedBy: accepted.decidedBy,
      decidedAt: accepted.decidedAt, current: !accepted.stale }] : []);
  /* THE ARTIST'S OWN DECISIONS ONLY (review of 17f2fc57): "agent" (a simulated filmmaker's accept), an import or anything
     else is decided, but not by the artist. */
  const planning = decided.filter(row => row.decidedBy === ARTIST), agentPlanning = decided.filter(row => row.decidedBy !== ARTIST);
  const story = snapshot?.state.story, adopted = story?.adoption && story.adoptedProposal ? story.adoptedProposal : null;
  const board = project.storyboardBoard ? storyboardApprovalState(project) : null;
  /* The retired autopilot wrote "autopilot"; an agent reviewer is recorded as the decision's source beside "artist". A
     legacy approval (no record, so no actor) is neither the artist's nor an agent's: who made it is not recorded. */
  const agentReviewed = project.storyboardBoard?.approval?.decisionSource?.actor === "agent";
  const boardByArtist = !!board?.approved && board.by === ARTIST && !agentReviewed;
  const shots = retrieval?.shots ?? [];
  const human = (media: DirectorStateRetrieval["shots"][number]["still"], verdict: string) => media?.receiptBound && media.verdict?.actor === "human" && media.verdict.verdict === verdict;
  const verdicts = {
    stillsKept: ranged(shots.filter(directorStillKeptByArtist).map(row => row.index)),
    stillsRejected: ranged(shots.filter(row => human(row.still, "rejected")).map(row => row.index)),
    clipsKept: ranged(shots.filter(directorClipKeptByArtist).map(row => row.index)),
    clipsRejected: ranged(shots.filter(row => human(row.clip, "rejected") || row.manualReview?.status === "current" && row.manualReview.verdict === "reshoot").map(row => row.index)),
    read: !!retrieval && !retrieval.mediaEvidence,
  };
  const agentVerdicts = shots.filter(row => row.still?.verdict?.actor === "agent").length + shots.filter(row => row.clip?.verdict?.actor === "agent").length;
  const agentBoard = !!board?.approved && (board.by === "autopilot" || board.by === ARTIST && agentReviewed);
  const cut = retrieval?.cut ?? snapshot?.state.production?.cut ?? null;
  const grants = (retrieval?.budgets ?? []).filter(row => row.status === "active" || row.remainingNewRuns > 0)
    .map(row => ({ scope: row.scope, status: row.status, remaining: row.remainingNewRuns }));
  const stillDirections = ranged(project.shots.filter(shot => !!shot.stillDirection).map(shot => shot.index));
  const motionInstructions = ranged(project.shots.filter(shot => !!shot.promptAuthorship).map(shot => shot.index));
  return { standing: "decision",
    sources: [source("planning_artifacts:accepted", sha256(planning.map(row => row.contentSha))),
      source("story:adoption", story?.adoption?.contentSha ?? null, adopted?.binding.revision ?? null),
      source("board:approval", project.storyboardBoard?.approval?.contentSha256 ?? null),
      source("receipts:verdicts", retrieval?.sourceSha ?? null),
      source("project.shots:instructions", retrieval?.projectSourceSha ?? null),
      source("cut", cut?.sequence?.sourceSha256 ?? cut?.edit.sourceSha ?? null, cut?.sequence?.revision ?? null)],
    count: directorAwarenessCount(planning.length + (adopted ? 1 : 0) + (boardByArtist ? 1 : 0) + stillDirections.count.n + motionInstructions.count.n
      + verdicts.stillsKept.count.n + verdicts.clipsKept.count.n),
    planning,
    story: adopted ? { revision: adopted.binding.revision, messageId: adopted.binding.messageId, contentSha: adopted.binding.contentSha,
      adoptedAt: project.directorStoryAdoption?.adoptedAt ?? null } : null,
    storyLapsed: story?.lapsed?.cause ?? null,
    board: board ? { approved: board.approved, stale: board.stale, by: board.by, byArtist: boardByArtist, at: board.at } : null,
    stillDirections, motionInstructions, verdicts,
    byAgent: { count: directorAwarenessCount(agentPlanning.length + (agentBoard ? 1 : 0) + agentVerdicts), planning: agentPlanning, board: agentBoard,
      verdicts: directorAwarenessCount(agentVerdicts) },
    cut: { releaseApproval: cut?.sequence?.releaseApproval ?? null, filmComplete: !!cut?.sequence?.filmComplete?.standing, masterApproved: cut?.master ? cut.master.approved : null },
    grants };
}

function supersededField(input: DirectorAwarenessInput, snapshot: Snapshot | null, places: Record<string, string>): DirectorAwarenessSuperseded {
  const keys = planningKeys(snapshot).flatMap(({ versions, accepted, draft }) => {
    const earlier = versions.filter(row => row.status === "superseded" || row.status === "rejected");
    if (!earlier.length) return [];
    const replacement = accepted ?? draft;
    return [{ earlier, replacement, name: keyName(snapshot, earlier[0].kind, earlier[0].key, places) }];
  });
  /* THE CHANGE FROM THE LATEST REPLACED VERSION TO WHAT REPLACED IT, said by the one scope owner, for the first keys only:
     a scope reads whole versions, and a long take holds many. */
  const planning = keys.map(({ earlier, replacement, name }, at) => {
    let change: string | null = null;
    if (replacement && at < MAX_ROWS) try {
      change = revisionScopeSentence(capRevisionScope(planningRevisionScope(name.stage, earlier[0].content, replacement.content)), earlier[0].version);
    } catch { change = null; }
    return { ...name, superseded: earlier.filter(row => row.status === "superseded").length, rejected: earlier.filter(row => row.status === "rejected").length,
      versions: earlier.slice(0, 6).map(row => row.version), replacedBy: replacement?.version ?? null, change };
  });
  const story = snapshot?.state.story;
  const current = new Set([story?.proposal?.binding.messageId, story?.adoptedProposal?.binding.messageId].filter(Boolean));
  const storyDrafts = (snapshot?.messages ?? []).filter(row => row.role === "assistant" && row.conversation?.story && !current.has(row.conversation.story.binding.messageId)).length;
  return { standing: "history",
    sources: [source("planning_artifacts:replaced", sha256(keys.flatMap(row => row.earlier.map(entry => entry.contentSha))))],
    count: directorAwarenessCount(keys.reduce((sum, row) => sum + row.earlier.length, 0)), planning: planning.slice(0, MAX_ROWS * 2),
    storyDrafts: directorAwarenessCount(storyDrafts) };
}

function media(shots: readonly DirectorStateRetrieval["shots"][number][], fromProject: readonly { index: number; has: boolean }[], kind: "still" | "clip"): DirectorAwarenessMedia {
  /* The retrieval's rows when there is one (every current file, identified); the project's Shots otherwise. */
  const made = shots.length ? shots.filter(row => row[kind]).map(row => row.index) : fromProject.filter(row => row.has).map(row => row.index);
  const all = shots.length ? shots.map(row => row.index) : fromProject.map(row => row.index);
  return { made: ranged(made), missing: ranged(all.filter(index => !made.includes(index))), bound: directorAwarenessCount(shots.filter(row => row[kind]?.receiptBound).length) };
}

function generatedField(input: DirectorAwarenessInput, snapshot: Snapshot | null, retrieval: DirectorStateRetrieval | null): DirectorAwarenessGenerated {
  const shots = retrieval?.shots ?? [], proofs = snapshot?.state.proofs ?? [];
  return { standing: "state",
    sources: [source("retrieval:media", retrieval?.sourceSha ?? null),
      source("proofs", sha256(proofs.map(row => [row.conceptId, row.runId, row.status])))],
    shots: directorAwarenessCount(input.project.shots.length),
    stills: media(shots, input.project.shots.map(shot => ({ index: shot.index, has: !!shot.keyframe })), "still"),
    clips: media(shots, input.project.shots.map(shot => ({ index: shot.index, has: !!shot.clip })), "clip"),
    evidence: !retrieval ? "unread" : retrieval.mediaEvidence ? "omitted" : "read",
    proofs: { completed: directorAwarenessCount(proofs.filter(row => row.status === "completed").length), pending: directorAwarenessCount(proofs.filter(row => row.status === "pending").length),
      failed: directorAwarenessCount(proofs.filter(row => row.status === "failed").length) } };
}

function filmField(input: DirectorAwarenessInput, snapshot: Snapshot | null, retrieval: DirectorStateRetrieval | null): DirectorAwarenessFilm {
  const project = input.project, now = directorFilmNow(project, snapshot);
  const order: string[] = [], byLabel = new Map<string, number[]>();
  for (const shot of [...project.shots].sort((a, b) => a.index - b.index)) {
    if (!byLabel.has(shot.label)) { order.push(shot.label); byLabel.set(shot.label, []); }
    byLabel.get(shot.label)!.push(shot.index);
  }
  const cut = retrieval?.cut ?? snapshot?.state.production?.cut ?? null;
  return { standing: "state",
    sources: [source("project", retrieval?.projectSourceSha ?? null), source("cut", cut?.sequence?.sourceSha256 ?? cut?.edit.sourceSha ?? null, cut?.sequence?.revision ?? null)],
    name: project.name, isFilm: now.film, shots: directorAwarenessCount(project.shots.length), scenes: now.scenes === null ? null : directorAwarenessCount(now.scenes),
    labels: order.slice(0, MAX_LABELS).map(label => ({ label: label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX)}…` : label,
      shots: directorShotRanges(byLabel.get(label)!), count: directorAwarenessCount(byLabel.get(label)!.length) })),
    moreLabels: Math.max(0, order.length - MAX_LABELS),
    targetSeconds: projectTargetDurationSeconds(project), shotSeconds: project.shots.reduce((sum, shot) => sum + (shot.durationSeconds ?? 0), 0),
    places: now.places ? { names: now.places.names, source: now.places.source } : null,
    board: project.storyboardBoard ? { panels: directorAwarenessCount(project.storyboardBoard.panels?.length ?? 0) } : null,
    cut: cut ? { sequence: cut.sequence ? { revision: cut.sequence.revision, seconds: cut.sequence.seconds, exports: directorAwarenessCount(cut.sequence.exports.length) } : null,
      frameCutSeconds: cut.edit.enabled ? cut.edit.seconds : null, master: cut.master ? { seconds: cut.master.seconds, approved: cut.master.approved } : null } : null };
}

/**
 * WHAT IS RUNNING, AS OF ITS READ (§4.4). This film's jobs come from the state retrieval, which says of itself that it
 * makes "no global idle" claim; the machine line comes only from the machine reading. A film with nothing running is
 * never a machine with nothing running: `machineIdle` is set only from a whole-machine reading that read cleanly.
 */
function runningField(input: DirectorAwarenessInput, snapshot: Snapshot | null, retrieval: DirectorStateRetrieval | null): DirectorAwarenessRunning {
  const jobs = retrieval?.jobs ?? [], machine = input.machine;
  const shotIndex = (shotId: string | null) => shotId ? input.project.shots.find(shot => shot.id === shotId)?.index ?? null : null;
  const read = !!retrieval && retrieval.jobsRead;
  const machineIdle = !machine || machine.error ? null : machine.ledger.active === 0 && machine.planning.queued + machine.planning.running === 0;
  return { standing: "live",
    sources: [source("retrieval:jobs", retrieval?.sourceSha ?? null),
      source("machine:ledger", machine ? sha256(machine) : null),
      source("routing:planner", null)],
    asOf: directorAwarenessClock(machine?.readAt),
    project: { read, asOf: directorAwarenessClock(retrieval?.observedAt), queued: directorAwarenessCount(jobs.filter(row => row.status === "queued").length),
      running: directorAwarenessCount(jobs.filter(row => row.status !== "queued").length),
      jobs: jobs.slice(0, MAX_ROWS).map(row => ({ kind: row.kind, step: row.stage ? planningStageName(row.stage) : null, shot: shotIndex(row.shotId), status: row.status })),
      idle: read ? jobs.length === 0 : null },
    machine, machineIdle, planner: input.plannerBasis ? { basis: input.plannerBasis } : null };
}

function failuresField(input: DirectorAwarenessInput, snapshot: Snapshot | null, retrieval: DirectorStateRetrieval | null, places: Record<string, string>): DirectorAwarenessFailures {
  const planning = (snapshot?.state.planningStages ?? []).filter(row => row.applicable !== false).flatMap(row => row.keys.filter(key => !key.orphaned && key.status === "failed").map(key => {
    const failed = [...key.jobs].filter(job => job.status === "failed").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    return { stage: row.stage, name: planningStageName(row.stage), key: key.key, label: key.key ? places[key.key] ?? key.label ?? null : null,
      error: failed?.error ?? null, at: failed?.updatedAt ?? null };
  }));
  const failedShots = input.project.shots.filter(shot => shot.status === "failed").sort((a, b) => a.index - b.index);
  const reads = [snapshot?.state.error, ...retrieval?.errors ?? [], retrieval?.hardware.error, snapshot?.state.qualityReviewError, input.machine?.error]
    .filter((row): row is string => typeof row === "string" && !!row.trim());
  const holds = input.machine?.holds ?? [];
  return { standing: "state",
    sources: [source("planning:failed", sha256(planning.map(row => [row.stage, row.key, row.at]))),
      source("project.shots:status", retrieval?.projectSourceSha ?? null),
      source("guardian:holds", input.machine ? sha256(holds) : null)],
    count: directorAwarenessCount(planning.length + failedShots.length + reads.length + holds.length),
    planning, shots: { ...ranged(failedShots.map(shot => shot.index)), errors: failedShots.slice(0, 4).map(shot => ({ shot: shot.index, error: shot.error ?? "" })) },
    reads: [...new Set(reads)].slice(0, MAX_ROWS), holds };
}

/** The catalogue's own content, so the version read is its sha. */
const OPERATIONS_SHA = sha256(DIRECTOR_OPERATION_KINDS.map(kind => [kind, DIRECTOR_OPERATIONS[kind]]));
/** The catalogues' lists for a host, as the code holds them now, and each one's owner and sha. */
function capabilityLists(host: string): { readonly lists: DirectorAwarenessCapabilityLists; readonly sources: readonly DirectorAwarenessSource[] } {
  const families = new Map<string, number>();
  for (const kind of DIRECTOR_OPERATION_KINDS) families.set(DIRECTOR_OPERATIONS[kind].family, (families.get(DIRECTOR_OPERATIONS[kind].family) ?? 0) + 1);
  const unsupported = DIRECTOR_UNSUPPORTED_OPERATION_IDS.map(id => ({ id, ...directorUnsupportedOperationElsewhere(id) }));
  const motion = [...ltxMotionCapabilitiesOn(host)];
  const paused = studioCapability().paused.map(row => ({ id: row.id, label: row.label }));
  return { lists: { families: [...families].map(([family, count]) => ({ family, count })), unsupported, motion, paused },
    sources: [source("catalogue:operations", OPERATIONS_SHA), source("catalogue:ltx-motion", sha256(motion)),
      source("capability:paused", sha256(paused)), source("catalogue:unsupported", sha256(unsupported))] };
}
function capabilitiesField(input: DirectorAwarenessInput): DirectorAwarenessCapabilities {
  return { standing: "declared", sources: capabilityLists(input.hardwareProfileId).sources, host: input.hardwareProfileId,
    operations: { count: directorAwarenessCount(DIRECTOR_OPERATION_KINDS.length),
      generating: directorAwarenessCount(DIRECTOR_OPERATION_KINDS.filter(kind => DIRECTOR_OPERATIONS[kind].generation).length) } };
}

function unverifiedField(input: DirectorAwarenessInput, snapshot: Snapshot | null, retrieval: DirectorStateRetrieval | null): DirectorAwarenessUnverified {
  const shots = retrieval?.shots ?? [];
  const unbound = (kind: "still" | "clip") => ranged(shots.filter(row => row[kind] && !row[kind]!.receiptBound && !row[kind]!.evidence).map(row => row.index));
  const quality = snapshot?.state.qualityReview;
  const observed = directorObservedShots(retrieval, quality ?? null);
  const packages = new Map<string, number>();
  for (const shot of shots) for (const id of new Set([shot.stillPackageId, shot.motionPackageId].filter((row): row is string => !!row))) {
    const row = retrieval?.hardware.packages.find(entry => entry.id === id);
    const status = !row ? null : row.operationalStatus !== "sovereign" ? row.operationalStatus : !row.hostEligible ? "not eligible on this machine"
      : row.missingWeights.length ? "missing weights" : null;
    if (status) packages.set(status, (packages.get(status) ?? 0) + 1);
  }
  const unread = [...!input.machine ? ["the machine"] : [], ...filmPlanningApplies(input.project) && !input.filmStep ? ["the film's step"] : [],
    ...!input.plannerBasis ? ["the planner"] : [], ...retrieval?.mediaEvidence ? ["the media files"] : [], ...!retrieval ? ["the project records"] : []];
  return { standing: "unverified",
    sources: [source("retrieval:bindings", retrieval?.sourceSha ?? null), source("quality-review", quality?.sourceSha ?? null),
      source("catalogue:packages", retrieval ? sha256(retrieval.hardware.packages.map(row => [row.id, row.operationalStatus, row.hostEligible])) : null)],
    unbound: { stills: unbound("still"), clips: unbound("clip") }, mediaUnread: !!retrieval?.mediaEvidence,
    pixels: { observed: ranged(observed), unobserved: directorAwarenessCount(Math.max(0, shots.length - observed.length)) },
    packages: [...packages].map(([status, count]) => ({ status, shots: directorAwarenessCount(count) })),
    qualityReview: snapshot?.state.qualityReviewError ? "unread" : quality === undefined ? "unread" : !quality ? "none" : quality.stale ? "stale"
      : quality.status === "queued" || quality.status === "running" ? "running" : directorQualityUnfinished(quality) ? "incomplete" : "current",
    unread };
}

function nextField(input: DirectorAwarenessInput, snapshot: Snapshot | null): DirectorAwarenessNext {
  const step = input.filmStep ?? null, current = input.program?.current ?? null, production = snapshot?.state.production?.nextStep ?? null;
  if (step) return { standing: "state", sources: [source("film-card", snapshot?.state.retrieval?.sourceSha ?? null)],
    from: "film-card", step: filmStepWords(step), title: step.title, ask: step.primary?.label ?? null };
  if (current) return { standing: "state", sources: [source("program", snapshot?.state.retrieval?.sourceSha ?? null)],
    from: "program", step: current.label, title: current.say[0] ?? null, ask: current.ask };
  if (production) return { standing: "state", sources: [source("production:next", snapshot?.state.retrieval?.sourceSha ?? null)],
    from: "production", step: null, title: production, ask: null };
  return { standing: "state", sources: [], from: "none", step: null, title: null, ask: null };
}

/**
 * THE CONTRACT. Built once per turn from what the turn read; the same input gives the same contract, byte for byte.
 * A snapshot of another project reads as no snapshot.
 */
export function buildDirectorAwareness(input: DirectorAwarenessInput): DirectorAwareness {
  const own = input.snapshot && (!input.snapshot.state.retrieval || input.snapshot.state.retrieval.projectId === input.project.id)
    && !input.snapshot.state.artifacts.some(row => row.projectId !== input.project.id) ? input.snapshot : null;
  const retrieval = own?.state.retrieval ?? null;
  const places = filmPlaceNames(own?.state);
  const fields: DirectorAwarenessFields = {
    request: requestField(input),
    proposals: proposalsField(input, own, places),
    accepted: acceptedField(input, own, retrieval, places),
    superseded: supersededField(input, own, places),
    generated: generatedField(input, own, retrieval),
    film: filmField(input, own, retrieval),
    running: runningField(input, own, retrieval),
    failures: failuresField(input, own, retrieval, places),
    capabilities: capabilitiesField(input),
    unverified: unverifiedField(input, own, retrieval),
    next: nextField(input, own),
  };
  const body = { version: DIRECTOR_AWARENESS_VERSION, projectId: input.project.id, stateSourceSha: retrieval?.sourceSha ?? null, recordsSha: retrieval?.recordsSha ?? null,
    observedAt: retrieval?.observedAt ?? null, fields };
  return { ...body, sha256: sha256(body) };
}

/** The sha a contract's body hashes to: what a stored record is checked against before it is read. */
export function directorAwarenessSha(awareness: DirectorAwareness): string {
  const { sha256: _sha, ...body } = awareness;
  return sha256(body);
}
/** What the reading and the Room Pass carry: the version, the sha and the state read, never the contract itself. */
export function directorAwarenessBinding(awareness: DirectorAwareness): DirectorAwarenessBinding {
  return { version: awareness.version, sha256: awareness.sha256, stateSourceSha: awareness.stateSourceSha };
}
/** A reading's binding, or null: a row written before v1, or a value that is not one. */
export function directorAwarenessBindingOf(value: unknown): DirectorAwarenessBinding | null {
  const row = value as Partial<DirectorAwarenessBinding> | null | undefined;
  return row && typeof row === "object" && row.version === DIRECTOR_AWARENESS_VERSION && typeof row.sha256 === "string" && /^[0-9a-f]{64}$/.test(row.sha256)
    && (row.stateSourceSha === null || typeof row.stateSourceSha === "string") ? { version: row.version, sha256: row.sha256, stateSourceSha: row.stateSourceSha ?? null } : null;
}

/**
 * THE AUDIT READ'S EXPANSION: each reference read from its owner as it is now, given back only when the owner still
 * holds what the contract read (the same sha); otherwise "changed", never the newer value in its place.
 */
export function expandDirectorAwareness(awareness: DirectorAwareness, current: { readonly project: Pick<Project, "brief" | "treatment"> }): DirectorAwarenessExpansion {
  const expand = (ref: DirectorAwarenessRef | null, text: string | null | undefined) => !ref ? null
    : text?.trim() && sha256(text.trim()) === ref.sha256 ? words(text) : "changed" as const;
  const request = awareness.fields.request, capabilities = awareness.fields.capabilities;
  const now = capabilityLists(capabilities.host);
  const same = now.sources.every(row => capabilities.sources.some(recorded => recorded.owner === row.owner && recorded.sha === row.sha));
  return { brief: expand(request.brief, current.project.brief), treatment: expand(request.treatment, current.project.treatment), capabilities: same ? now.lists : "changed" };
}

/** A recorded contract, or null: a row written before v1, or a value that is not one. */
export function directorAwarenessOf(value: unknown): DirectorAwareness | null {
  const row = value as Partial<DirectorAwareness> | null | undefined;
  return row && typeof row === "object" && row.version === DIRECTOR_AWARENESS_VERSION && typeof row.sha256 === "string" && row.fields && typeof row.fields === "object"
    && DIRECTOR_AWARENESS_FIELDS.every(field => !!(row.fields as unknown as Record<string, unknown>)[field]) ? row as DirectorAwareness : null;
}

/* ── the sentences ──────────────────────────────────────────────────────────────────────────────────────────────── */

const said = (count: DirectorAwarenessCount, one: string, many = `${one}s`) => `${count.n} (${count.words}) ${count.n === 1 ? one : many}`;
const list = (items: readonly string[]) => items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const quote = (row: DirectorAwarenessWords) => `“${row.text}${row.cut ? "…" : ""}”`;
const keyWords = (row: KeyName) => `${row.name}${row.label ? ` (${row.label})` : ""}`;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
const shotsOf = (row: DirectorAwarenessRanged) => row.count.n ? ` (Shot${row.count.n === 1 ? "" : "s"} ${row.shots})` : "";

const PLANNER_WORDS: Readonly<Record<DirectorModelBasis, string>> = Object.freeze({
  "planner-idle": "the 35B planner model was loaded and idle",
  "planner-not-configured": "the 35B planner model is not set up on this machine",
  "planning-pass": "the 35B planner model was needed by a planning pass",
  renders: "the 35B planner model is released while stills and clips render",
  "gpu-work": "the 35B planner model was not used while the GPU was busy",
  "planner-not-loaded": "the 35B planner model was not loaded",
  "planner-busy": "the 35B planner model was busy with other planner work",
  "planner-unreadable": "the 35B planner model's state could not be read",
  "planner-stopping": "the 35B planner model was being stopped",
});

/** "This turn's request" in the artist's own words: intent, never the film's state. */
/** A referenced text in words: quoted when expanded, otherwise said to be recorded by reference or changed since. */
function referenced(lead: string, ref: DirectorAwarenessRef, expanded: DirectorAwarenessWords | "changed" | null | undefined): string {
  if (expanded && expanded !== "changed") return `${lead}: ${quote(expanded)}`;
  return `${lead} was read this turn (${said(directorAwarenessCount(ref.chars), "character")}); ${expanded === "changed" ? "it has changed since, so its words are not repeated here" : "it is recorded by reference, not repeated here"}.`;
}
function requestSentence(field: DirectorAwarenessRequest, expansion: DirectorAwarenessExpansion | null): string {
  const parts = [`What you asked for, in your own words (your intent, not the film's state): ${quote(field.message)}`];
  if (field.earlierTurns.n) parts.push(`Earlier in this conversation you wrote ${said(field.earlierTurns, "message")}${field.recent.length ? `; the latest: ${field.recent.map(quote).join("; ")}` : "."}`);
  if (field.brief) parts.push(referenced("Your original brief, also your intent and not the film's state", field.brief, expansion?.brief));
  if (field.treatment) parts.push(referenced("Your treatment, your intent", field.treatment, expansion?.treatment));
  return parts.join("\n");
}
function proposalsSentence(field: DirectorAwarenessProposals): string {
  if (!field.count.n && !field.question) return "Nothing is waiting as a proposal: no draft, story draft or motion preview is unaccepted.";
  const parts: string[] = [];
  if (field.planning.length) parts.push(`Drafts not accepted: ${field.planning.map(row => `${keyWords(row)} version ${row.version}${row.origin === "artist-edit" ? " (your own edit)" : ""}${row.stale ? ", out of date" : ""}`).join("; ")}.`);
  if (field.story) parts.push(`Story draft ${field.story.revision} (${field.story.titleWrittenBy === "model" ? "titled by the Director" : "titled"} “${field.story.title}”) is waiting for your review; it is not adopted${field.story.stale ? " and is out of date" : ""}.`);
  if (field.question) parts.push(`The open question asks you to decide on ${keyWords(field.question)} version ${field.question.version}.`);
  if (field.motion.length) parts.push(`Motion previews not saved: Shot${field.motion.length === 1 ? "" : "s"} ${list(field.motion.map(row => String(row.shot)))}.`);
  return `Proposals, not accepted (${said(field.count, "item")}): ${parts.join(" ")}`;
}
function acceptedSentence(field: DirectorAwarenessAccepted): string {
  const parts: string[] = [];
  parts.push(field.story ? `the story (draft ${field.story.revision ?? "?"}) is adopted` : field.storyLapsed ? "an earlier story adoption no longer counts" : "no story is adopted");
  if (field.planning.length) parts.push(`accepted: ${field.planning.map(row => `${keyWords(row)} version ${row.version}${row.current ? "" : " (out of date)"}`).join("; ")}`);
  else parts.push("no planning step is accepted");
  if (field.board) parts.push(field.board.byArtist ? "you approved the board" : field.board.approved ? field.board.by === null ? "the board is approved; who approved it is not recorded"
    : "the board is approved, but not by you" : field.board.stale ? "the board's approval is out of date" : "the board is not approved");
  if (field.stillDirections.count.n) parts.push(`${said(field.stillDirections.count, "Shot")} have a saved opening instruction${shotsOf(field.stillDirections)}`);
  if (field.motionInstructions.count.n) parts.push(`${said(field.motionInstructions.count, "Shot")} have a saved motion instruction${shotsOf(field.motionInstructions)}`);
  if (field.verdicts.read) {
    parts.push(`you kept ${said(field.verdicts.stillsKept.count, "still")}${shotsOf(field.verdicts.stillsKept)} and ${said(field.verdicts.clipsKept.count, "clip")}${shotsOf(field.verdicts.clipsKept)}`);
    if (field.verdicts.stillsRejected.count.n || field.verdicts.clipsRejected.count.n) parts.push(`you sent back ${said(field.verdicts.stillsRejected.count, "still")} and ${said(field.verdicts.clipsRejected.count, "clip")}`);
  } else parts.push("your verdicts on the current pictures were not read this turn");
  if (field.cut.filmComplete) parts.push("you marked the film complete");
  else if (field.cut.releaseApproval === "approved" || field.cut.masterApproved) parts.push("you approved a master");
  const others = field.byAgent;
  const agent = others.count.n ? ` Decided, but not by you (${said(others.count, "decision")}): ${[...others.planning.map(row => `${keyWords(row)} version ${row.version}`),
    ...others.board ? ["the board approval"] : [], ...others.verdicts.n ? [`${said(others.verdicts, "verdict")} by the simulated filmmaker`] : []].join("; ")}.` : "";
  return `Your decisions (${said(field.count, "decision")}): ${parts.join("; ")}.${agent}`;
}
function supersededSentence(field: DirectorAwarenessSuperseded): string {
  if (!field.count.n && !field.storyDrafts.n) return "No earlier version has been replaced.";
  const rows = field.planning.map(row => `${keyWords(row)}: version${row.versions.length === 1 ? "" : "s"} ${list(row.versions.map(String))}${row.replacedBy !== null ? `, replaced by version ${row.replacedBy}` : ""}${row.change ? ` (${row.change.replace(/\.$/, "")})` : ""}`);
  return `History, not current (${said(field.count, "earlier version")}): ${[...rows, ...field.storyDrafts.n ? [`${said(field.storyDrafts, "earlier story draft")} never adopted`] : []].join("; ")}.`;
}
function generatedSentence(field: DirectorAwarenessGenerated): string {
  if (!field.shots.n) return `No Shot is built yet, so no still or clip is made. Concept proofs completed: ${said(field.proofs.completed, "proof")}.`;
  const kind = (row: DirectorAwarenessMedia, one: string) => `${said(row.made.count, one)} made${shotsOf(row.made)}${row.missing.count.n ? `, ${row.missing.count.n} (${row.missing.count.words}) missing${shotsOf(row.missing)}` : ""}`;
  return `Of ${said(field.shots, "Shot")}: ${kind(field.stills, "opening still")}; ${kind(field.clips, "clip")}.${field.evidence === "omitted" ? " The files themselves were not identified in this reading." : ""} Concept proofs completed: ${said(field.proofs.completed, "proof")}.`;
}
function filmSentence(field: DirectorAwarenessFilm): string {
  const parts = [`“${field.name}” has ${said(field.shots, "Shot")}${field.scenes ? ` in ${said(field.scenes, "scene")}` : ""}`];
  if (field.labels.length) parts.push(`labelled ${field.labels.map(row => `${row.label}${shotsOf({ count: row.count, shots: row.shots })}`).join("; ")}${field.moreLabels ? `, and ${field.moreLabels} (${directorNumberWords(field.moreLabels)}) more label${field.moreLabels === 1 ? "" : "s"}` : ""}`);
  parts.push(field.targetSeconds === null ? "no target length is set" : `the target length is ${clock(field.targetSeconds)} (${field.targetSeconds} seconds)`);
  if (field.shots.n) parts.push(`the Shots' durations add to ${clock(field.shotSeconds)}`);
  if (field.places) parts.push(`places: ${list([...field.places.names])} (${field.places.source})`);
  else if (field.isFilm) parts.push("no place is recorded yet");
  if (field.board) parts.push(`the board has ${said(field.board.panels, "panel")}`);
  const cut = field.cut;
  parts.push(cut?.sequence ? `the Editor's cut is at revision ${cut.sequence.revision}${cut.sequence.seconds === null ? "" : `, ${clock(cut.sequence.seconds)} long`}, with ${said(cut.sequence.exports, "export")}`
    : cut?.master ? `a master is saved${cut.master.seconds === null ? "" : `, ${clock(cut.master.seconds)} long`}` : "there is no cut yet");
  return `The film as its records hold it now: ${parts.join("; ")}.`;
}
/**
 * WHAT IS RUNNING, NEVER A FILM'S IDLE AS THE MACHINE'S (§4.4). The film's line says only what this film has; the
 * machine's line is said only from a whole-machine reading, stamped with its time, and otherwise says it was not read.
 */
function runningSentence(field: DirectorAwarenessRunning): string {
  const project = field.project;
  const film = !project.read ? "This film's jobs were not read."
    : `This film${project.asOf ? `, as of ${project.asOf} UTC` : ""}: ${project.idle ? "nothing of this film's is queued or running"
      : `${said(project.queued, "job")} queued and ${said(project.running, "job")} running (${project.jobs.map(row => `${row.step ?? row.kind}${row.shot !== null ? ` for Shot ${row.shot}` : ""}, ${row.status}`).join("; ")})`}.`;
  const machine = field.machine;
  const host = !machine ? "Whether other work is running on this machine was not read, so nothing is said about it."
    : machine.error ? "This machine's job ledger could not be read, so nothing is said about other work on it."
    : field.machineIdle ? `This machine, as of ${field.asOf} UTC: nothing is queued or running on its job ledger or planning queue.`
    : `This machine, as of ${field.asOf} UTC: ${machine.ledger.active} (${directorNumberWords(machine.ledger.active)}) job${machine.ledger.active === 1 ? "" : "s"} on its ledger (${machine.ledger.otherProjects} for other projects) and ${machine.planning.queued + machine.planning.running} (${directorNumberWords(machine.planning.queued + machine.planning.running)}) planning pass${machine.planning.queued + machine.planning.running === 1 ? "" : "es"} queued or running (${machine.planning.otherProjects} for other projects).`;
  const planner = field.planner ? ` At the start of this turn ${PLANNER_WORDS[field.planner.basis]}.` : machine?.planner.stopping ? " The 35B planner model was being stopped." : "";
  return `${film} ${host}${planner}`;
}
function failuresSentence(field: DirectorAwarenessFailures): string {
  if (!field.count.n) return "Nothing has failed or been held, and every record read cleanly.";
  const parts: string[] = [];
  if (field.planning.length) parts.push(`the last pass failed for ${field.planning.map(keyWords).join("; ")}`);
  if (field.shots.count.n) parts.push(`${said(field.shots.count, "Shot")} failed to render${shotsOf(field.shots)}`);
  if (field.holds.length) parts.push(field.holds.map(row => `${row.kind === "passes-held" ? "planning passes are held" : "a render waits for the planner"}: ${row.message}`).join("; "));
  if (field.reads.length) parts.push(`${said(directorAwarenessCount(field.reads.length), "record")} could not be read`);
  return `What failed or is held: ${parts.join("; ")}.`;
}
function capabilitiesSentence(field: DirectorAwarenessCapabilities, expansion: DirectorAwarenessExpansion | null): string {
  const lead = `This conversation can start ${said(field.operations.count, "operation")}, each only at your explicit request, ${field.operations.generating.n} (${field.operations.generating.words}) of them drawing or rendering.`;
  const lists = expansion?.capabilities;
  if (!lists || lists === "changed") return `${lead} ${lists === "changed" ? "The catalogue has changed since this turn, so what it lists is not repeated here." : "What the catalogue lists is recorded by reference, not repeated here."}`;
  const none = lists.unsupported.filter(row => !row.elsewhere).map(row => row.label);
  const elsewhere = lists.unsupported.filter(row => row.elsewhere).map(row => row.label);
  return [lead, elsewhere.length ? `Not from this conversation, but elsewhere in the Studio: ${list(elsewhere)}.` : "",
    none.length ? `Nowhere in this Studio: ${list(none)}.` : "",
    lists.paused.length ? `Paused: ${list(lists.paused.map(row => row.label))}.` : ""].filter(Boolean).join(" ");
}
function unverifiedSentence(field: DirectorAwarenessUnverified): string {
  const parts: string[] = [];
  if (field.mediaUnread) parts.push("the stills and clips were not identified from their files in this reading");
  if (field.unbound.stills.count.n || field.unbound.clips.count.n) parts.push(`${said(field.unbound.stills.count, "still")} and ${said(field.unbound.clips.count, "clip")} are not bound to a render record (uploaded, or their record does not match)`);
  parts.push(field.pixels.observed.count.n ? `someone recorded looking at the pictures of ${said(field.pixels.observed.count, "Shot")}${shotsOf(field.pixels.observed)}; the other ${field.pixels.unobserved.n} (${field.pixels.unobserved.words}) are unseen`
    : "nobody has recorded looking at any Shot's pictures, so how they look is unknown");
  if (field.packages.length) parts.push(field.packages.map(row => `${said(row.shots, "Shot")} use a workflow that is ${row.status}`).join("; "));
  parts.push(field.qualityReview === "none" ? "no quality review is recorded" : field.qualityReview === "stale" ? "the quality review belongs to earlier sources"
    : field.qualityReview === "running" ? "a quality review is running" : field.qualityReview === "unread" ? "the quality review was not read"
    : field.qualityReview === "incomplete" ? "a current quality review is recorded, and part of it was not reviewed" : "a current quality review is recorded");
  if (field.unread.length) parts.push(`not read this turn: ${list([...field.unread])}`);
  return `Not verified: ${parts.join("; ")}.`;
}
function nextSentence(field: DirectorAwarenessNext): string {
  if (field.from === "none") return "The current step was not read this turn.";
  const stop = (text: string | null) => !text ? "" : /[.!?…:]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
  if (field.from === "film-card") return `The one current step, as the film's card says it: ${field.step} — ${stop(field.title)}${field.ask ? ` Its button: “${field.ask}”.` : ""}`;
  if (field.from === "program") return `The one current step: ${stop(field.step)}${field.ask ? ` ${stop(field.ask)}` : ""}`;
  return `The one current step, from the production reading: ${stop(field.title)}`;
}

const SENTENCES: { readonly [F in DirectorAwarenessFieldName]: (field: DirectorAwarenessFields[F], expansion: DirectorAwarenessExpansion | null) => string } = {
  request: requestSentence, proposals: proposalsSentence, accepted: acceptedSentence, superseded: supersededSentence, generated: generatedSentence,
  film: filmSentence, running: runningSentence, failures: failuresSentence, capabilities: capabilitiesSentence, unverified: unverifiedSentence, next: nextSentence,
};

/**
 * One field in plain sentences. Not read into any pack yet (a later unit, accepted only by a blind ablation). With the
 * audit read's expansion the referenced inputs are quoted; without it they are said to be recorded by reference.
 */
export function directorAwarenessSentence<F extends DirectorAwarenessFieldName>(awareness: DirectorAwareness, field: F, expansion: DirectorAwarenessExpansion | null = null): string {
  return SENTENCES[field](awareness.fields[field], expansion);
}
/** Every field in plain sentences, in the contract's order. */
export function directorAwarenessSentences(awareness: DirectorAwareness, expansion: DirectorAwarenessExpansion | null = null): Readonly<Record<DirectorAwarenessFieldName, string>> {
  return Object.fromEntries(DIRECTOR_AWARENESS_FIELDS.map(field => [field, directorAwarenessSentence(awareness, field, expansion)])) as Record<DirectorAwarenessFieldName, string>;
}
