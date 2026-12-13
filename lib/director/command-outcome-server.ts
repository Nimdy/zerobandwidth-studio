import "server-only";
/**
 * THE REMAINING COMMAND FAMILIES' OUTCOME, READ AND SETTLED (S1 boundary completion pass, 2026-11-27).
 *
 * The route hands a command and its owner's result here; this reads what the outcome needs AFTER the command (the
 * project and its conversation, every Run the result names, a created film, a library location) and settles the
 * family's statements against it (`turn-outcome-commands.ts`). A command with no write authority (show the cut, a still
 * preview, the Board review, the reference readiness, a picture-change preview) says it saved nothing.
 *
 * Refusals: each family names the writes it can make outside the project's records sha (`DIRECTOR_COMMAND_WRITES`); the
 * route reads them before the owner runs and again after a refusal, and "saved nothing" needs both equal. A family whose
 * write no read here can see (a literal motion preview's issued candidate) is never "nothing" once its owner ran.
 */
import { getProjectReadOnly, listProjectsReadOnly } from "@/lib/projects/store";
import { readJobByIdReadOnly, readProjectJobStatesReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import { projectTimelineEditExpected } from "@/lib/projects/timeline-edit-authority";
import type { Project } from "@/lib/projects/types";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { readDirectorConversation } from "./project-conversation-server";
import { directorCommandEvidence, directorCommandRefusalDigest, type DirectorCommandWrites } from "./command-evidence";
import { directorOperationEvidence } from "./evidence-view";
import { directorRefusalDigest } from "./refusal-digest";
import { directorBoardProductionPanelSha } from "./board-production-commands";
import type { DirectorConversationSnapshot } from "./conversation-types";
import { directorRefusedCommandOutcome, directorUnchangedOutcome, directorUnconfirmedOutcome, type DirectorTurnOutcome, type DirectorTurnRecord } from "./turn-outcome";
import {
  directorAssetCommandOutcome, directorBoardCommandOutcome, directorCharacterReferenceOutcome, directorCreateFilmOutcome, directorCutCommandOutcome,
  directorFilmIntakeOutcome, directorIssuedProposalOutcome, directorLocationCommandOutcome, directorMotionSaveOutcome, directorProductionCommandOutcome,
  directorProofCommandOutcome, directorQualityReviewOutcome, directorStillDirectionOutcome,
} from "./turn-outcome-commands";

export type DirectorCommandFamily = "production" | "cut" | "still-direction" | "board" | "film-intake" | "character-reference" | "motion" | "asset" | "proof" | "location" | "create-film";
const FAMILY: Record<string, DirectorCommandFamily> = {
  ...Object.fromEntries(["authorize-production-clip", "authorize-production-stills", "extend-generation-budget", "render-authorized-still", "record-image-verdict",
    "record-clip-verdict", "correct-clip-review-attribution", "shoot-shots-as-one-take"].map(kind => [kind, "production" as const])),
  ...Object.fromEntries(["review-cut", "enable-exact-cut", "trim-exact-take", "export-exact-cut"].map(kind => [kind, "cut" as const])),
  "preview-still-direction": "still-direction", "save-still-direction": "still-direction",
  ...Object.fromEntries(["review-board-production", "approve-build-board-production", "authorize-board-panel-sketch", "edit-board-panel-words", "accept-board-picture-edit"].map(kind => [kind, "board" as const])),
  "configure-film-intake": "film-intake",
  ...Object.fromEntries(["reuse-character-source-full-body", "inspect-character-references", "prepare-character-reference", "authorize-character-reference",
    "review-character-reference", "adopt-character-reference"].map(kind => [kind, "character-reference" as const])),
  "save-motion-candidate": "motion", "preview-literal-motion": "motion",
  ...Object.fromEntries(["prepare-assets", "authorize-asset-candidates", "authorize-asset-batch", "pick-asset-candidate", "make-asset-official", "cancel-asset-candidates",
    "carry-forward-asset-cast", "draw-asset-variant", "animate-asset-variant", "pick-asset-variant", "make-asset-variant-official"].map(kind => [kind, "asset" as const])),
  "authorize-proofs": "proof", "cancel-proofs": "proof", "select-location": "location", "create-location": "location", "create-film": "create-film",
};
/** The command family a closed command belongs to; null for the planning and story owners, which `turn-outcome.ts` states. */
export const directorCommandFamily = (kind: string): DirectorCommandFamily | null => Object.hasOwn(FAMILY, kind) ? FAMILY[kind] : null;
/** Commands with no write authority: what they show is read, and their turn saved nothing. */
/* "shoot-shots-as-one-take" answers with a card whose own press queues the take (2026-12-10); the turn itself writes nothing. */
const READ_ONLY = new Set(["review-cut", "preview-still-direction", "review-board-production", "inspect-character-references", "shoot-shots-as-one-take"]);
/**
 * WHAT EACH FAMILY CAN WRITE OUTSIDE THE RECORDS SHA (and the base refusal digest): compared before and after a refused
 * command. `false`: a write no read here sees, so a refusal after its owner ran is never "nothing".
 */
export const DIRECTOR_COMMAND_WRITES: Readonly<Record<DirectorCommandFamily, readonly (keyof DirectorCommandWrites)[] | false>> = {
  production: ["project", "runs"], cut: ["project"], "still-direction": ["project"], board: ["project", "runs"], "film-intake": ["project"],
  "character-reference": ["characterReferences", "assets", "runs", "library"], motion: ["project"], asset: ["project", "assets", "runs", "library"],
  proof: ["runs"], location: ["library"], "create-film": ["projects"],
};
/** The literal motion preview issues an immutable candidate into a store no read here covers. */
const UNDIGESTED = new Set(["preview-literal-motion"]);

export interface DirectorCommandReaders {
  readonly project: (id: string) => Promise<Project | null>;
  readonly conversation: (project: Project, options?: { readonly mediaEvidence?: boolean }) => Promise<DirectorConversationSnapshot>;
  readonly job: typeof readJobByIdReadOnly;
  readonly jobStates: typeof readProjectJobStatesReadOnly;
  readonly library: () => Promise<string>;
  readonly projects: () => Promise<readonly string[]>;
  readonly locationName: (id: string) => Promise<string | null>;
  /** A Run's generation receipt (a replayed clip decision's events). */
  readonly receipt: (runId: string) => ReturnType<typeof readGenerationReceipt>;
}
const READERS: DirectorCommandReaders = {
  project: getProjectReadOnly,
  conversation: (project, options) => readDirectorConversation(project, {}, options ?? {}),
  job: readJobByIdReadOnly, jobStates: readProjectJobStatesReadOnly,
  library: async () => {
    const [characters, places] = await Promise.all([(await import("@/lib/projects/character-store")).characterLibraryMarker(), (await import("@/lib/projects/location-store")).locationLibraryMarker()]);
    /* No library file yet is a state ("none"), not a failed read; a read that throws is null (`directorCommandWrites`). */
    return `${characters ?? "none"}|${places ?? "none"}`;
  },
  projects: async () => (await listProjectsReadOnly()).map(row => row.id).sort(),
  locationName: async id => (await (await import("@/lib/projects/location-store")).listLocations()).find(row => row.id === id)?.name ?? null,
  receipt: runId => readGenerationReceipt(runId),
};

/**
 * A REPLAYED CLIP DECISION'S RECEIPT, READ AGAIN (P2): only when the owner's result says the request was replayed. Its
 * human-verdict events in order, each with its request key; a read that throws is `read: false`, never a guess.
 */
function replayedVerdictReceipt(deps: DirectorCommandReaders, command: { readonly kind: string } & Record<string, unknown>, result: unknown, project: Project | null) {
  const replay = field(result, "replay"), runId = str(command.runId);
  if (command.kind !== "record-clip-verdict" || !replay || typeof replay !== "object" || !runId) return null;
  const shotIndex = project?.shots.find(row => row.id === command.shotId)?.index ?? null;
  try {
    const events = deps.receipt(runId).history.filter(event => event.link === "human-verdict" && event.state === "present").map(event => {
      const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, unknown> : {};
      return { eventId: event.eventId, eventKey: event.eventKey, verdict: String(payload.verdict ?? ""), actor: String(payload.actor ?? ""), recordedAt: event.recordedAt,
        artifactSha256: str(payload.artifactSha256) };
    });
    return { runId, shotIndex, read: true, events };
  } catch (error) { console.error("A replayed clip decision's receipt could not be read again", error); return { runId, shotIndex, read: false, events: [] }; }
}

/**
 * The family's writes outside the records sha, read now: the project (from the reading in hand), the readings in hand
 * (assets, character references), and the reads this needs (the project's Runs, the library marker, the project list).
 * A component that could not be read is null, and the digest it feeds is then null ("could not be confirmed").
 */
export async function directorCommandWrites(family: DirectorCommandFamily, side: { readonly projectId: string; readonly project: Project | null; readonly snapshot: DirectorConversationSnapshot | null },
  readers: Partial<DirectorCommandReaders> = {}): Promise<DirectorCommandWrites | null> {
  const deps = { ...READERS, ...readers }, parts = DIRECTOR_COMMAND_WRITES[family];
  if (!parts) return null;
  const out: Record<string, unknown> = {};
  const attempt = async <T>(read: () => Promise<T> | T): Promise<T | null> => { try { return await read(); } catch (error) { console.error("A Director command's refusal read failed", error); return null; } };
  for (const part of parts) {
    if (part === "project") out.project = side.project && side.project.id === side.projectId ? side.project : null;
    if (part === "runs") out.runs = await attempt(() => deps.jobStates(side.projectId));
    if (part === "library") out.library = await attempt(() => deps.library());
    if (part === "projects") out.projects = await attempt(() => deps.projects());
    if (part === "assets") out.assets = side.snapshot && !side.snapshot.state.assets?.error ? side.snapshot.state.assets ?? "none" : null;
    if (part === "characterReferences") out.characterReferences = side.snapshot && !side.snapshot.state.characterReferences?.error ? side.snapshot.state.characterReferences ?? "none" : null;
  }
  return out as DirectorCommandWrites;
}

/**
 * A command whose owner was called and then something threw: "saved nothing" only when the records sha, the base refusal
 * digest and this family's writes are all equal before and after; otherwise, or when anything was not read, the change
 * could not be confirmed. Planning and story commands pass no family and keep the base digest alone.
 */
export function directorOwnedRefusalOutcome(input: { readonly projectId: string; readonly turn: DirectorTurnRecord; readonly kind: string;
  readonly before: { readonly project: Project; readonly snapshot: DirectorConversationSnapshot; readonly writes: DirectorCommandWrites | null | undefined };
  readonly after: { readonly project: Project | null; readonly snapshot: DirectorConversationSnapshot | null; readonly writes: DirectorCommandWrites | null | undefined } | null;
  readonly pressesWritten: Parameters<typeof directorRefusalDigest>[0]["pressesWritten"] }): DirectorTurnOutcome {
  const family = directorCommandFamily(input.kind);
  if (family && (DIRECTOR_COMMAND_WRITES[family] === false || UNDIGESTED.has(input.kind))) return directorUnconfirmedOutcome(input);
  const digest = (side: { project: Project | null; snapshot: DirectorConversationSnapshot | null; writes: DirectorCommandWrites | null | undefined }, presses: typeof input.pressesWritten) => {
    const base = directorRefusalDigest({ projectId: input.projectId, snapshot: side.snapshot, project: side.project, pressesWritten: presses });
    return !family ? base : side.writes ? directorCommandRefusalDigest(base, side.writes) : null;
  };
  return directorRefusedCommandOutcome({ projectId: input.projectId, turn: input.turn,
    before: { recordsSha: input.before.snapshot.state.retrieval?.recordsSha ?? null, readAt: input.before.snapshot.state.retrieval?.observedAt ?? null, digest: digest(input.before, []) },
    after: input.after?.snapshot ? { recordsSha: input.after.snapshot.state.retrieval?.recordsSha ?? null, readAt: input.after.snapshot.state.retrieval?.observedAt ?? null,
      digest: digest(input.after, input.pressesWritten) } : null });
}

const VERDICTS = new Set(["record-clip-verdict", "record-image-verdict", "correct-clip-review-attribution"]);
const field = (value: unknown, key: string): unknown => value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
const str = (value: unknown) => typeof value === "string" && value ? value : null;

/**
 * A family command's outcome after its owner returned: read the project and its conversation again (an exact reading
 * only where a statement needs the verdict on exact bytes; a polled reading otherwise, which reads no media), the Runs and
 * the films and places the result names, and settle the family's statements against those reads. Never throws: a read
 * that failed is an unread item, said as such.
 */
export async function directorCommandOutcomeAfter(input: { readonly projectId: string; readonly turn: DirectorTurnRecord; readonly command: { readonly kind: string } & Record<string, unknown>;
  readonly result: unknown; readonly before: { readonly project: Project; readonly snapshot: DirectorConversationSnapshot };
  /** The post-command reread the route already took (the planning and story paths); read here otherwise. */
  readonly reread?: { readonly project: Project | null; readonly snapshot: DirectorConversationSnapshot | null } }, readers: Partial<DirectorCommandReaders> = {}): Promise<DirectorTurnOutcome> {
  const deps = { ...READERS, ...readers }, { projectId, command, result } = input, kind = command.kind;
  /* No write authority: a read, or a preview the owner prepared and did not save. */
  if (READ_ONLY.has(kind) || kind === "edit-board-panel-words" && field(result, "boardPictureEditReview") !== undefined)
    return directorUnchangedOutcome({ projectId, turn: input.turn });
  if (kind === "preview-literal-motion") {
    const candidate = field(result, "motionCandidate"), shot = field(result, "shot");
    return directorIssuedProposalOutcome({ projectId, kind: "motion-candidate", id: str(field(candidate, "id")), sha256: str(field(candidate, "candidateSha256")), origin: "human",
      owner: "prompt_candidates", words: `Shot ${field(shot, "index") ?? "?"}: your exact motion words are proposed; they are not saved.` });
  }
  if (kind === "prepare-character-reference") {
    const preview = field(result, "characterReference"), candidate = field(preview, "candidate");
    return directorIssuedProposalOutcome({ projectId, kind: "reference-instructions", id: str(field(candidate, "id")), sha256: str(field(candidate, "candidateSha256")),
      origin: "exactPrompt" in command ? "human" : "system", owner: "character_reference_candidates",
      words: `${str(field(preview, "name")) ?? "This character"}'s ${field(preview, "targetView") === "body" ? "Full Body" : "Headshot"} instructions are proposed; no image is authorized.` });
  }
  let project: Project | null = input.reread?.project ?? null, reread: DirectorConversationSnapshot | null = input.reread?.snapshot ?? null;
  if (!input.reread) try { project = await deps.project(projectId); } catch (error) { console.error("The Director's post-command project read failed", error); }
  if (project && !input.reread) try { reread = await deps.conversation(project, VERDICTS.has(kind) ? {} : { mediaEvidence: false }); }
  catch (error) { console.error("The Director's post-command conversation read failed", error); }
  const runIds = [str(field(result, "runId")), str(field(field(result, "authorization"), "runId"))].filter((row): row is string => !!row);
  const runs = [...new Set(runIds)].map(id => { try { const read = deps.job(id); return { id, job: read.job, error: read.error }; }
    catch (error) { return { id, job: null, error: error instanceof Error ? error.message : "The Run could not be read." }; } });
  const createdId = kind === "create-film" ? str(field(result, "createdProjectId")) : null;
  let created: { id: string; project: Project | null; read: boolean } | null = null;
  if (createdId) try { created = { id: createdId, project: await deps.project(createdId), read: true }; } catch { created = { id: createdId, project: null, read: false }; }
  const locationId = kind === "create-location" ? str(field(field(result, "operation"), "createdLocationId")) : null;
  let location: { id: string; name: string | null; read: boolean } | null = null;
  if (locationId) try { location = { id: locationId, name: await deps.locationName(locationId), read: true }; } catch { location = { id: locationId, name: null, read: false }; }
  const family = directorCommandFamily(kind);
  const planning = family === "board" || family === "asset" || family === "location" ? directorOperationEvidence({ projectId, reread }) : [];
  const verdictReceipt = replayedVerdictReceipt(deps, command, result, project ?? input.before.project);
  const evidence = [...directorCommandEvidence({ projectId, project, reread, runs, created, location, verdictReceipt }), ...planning];
  const shot = field(result, "shot"), before = input.before.project;
  switch (family) {
    case "production": return directorProductionCommandOutcome({ projectId, command, result, evidence });
    case "cut": {
      const saved = field(result, "project") as Project | undefined;
      let resultCut: string | null = null;
      try { resultCut = saved && saved.id === projectId ? projectTimelineEditExpected(saved) : null; } catch { resultCut = null; }
      return directorCutCommandOutcome({ projectId, command, result: result as Parameters<typeof directorCutCommandOutcome>[0]["result"], resultCut, evidence });
    }
    case "still-direction": return directorStillDirectionOutcome({ projectId, shotId: str(field(shot, "id")) ?? "", revision: str(field(field(shot, "stillDirection"), "revision")),
      replayed: field(result, "replayed") === true, evidence });
    case "motion": return directorMotionSaveOutcome({ projectId, shotId: str(field(shot, "id")) ?? "", candidateId: str(field(result, "candidateId")), evidence });
    case "film-intake": {
      const saved = field(result, "project") as Project | undefined;
      return directorFilmIntakeOutcome({ projectId, settings: saved ? { seconds: saved.targetDurationSeconds ?? null, castPolicy: saved.castPolicy ?? null,
        library: saved.directorCastsLibrary ?? null } : null, evidence });
    }
    case "board": {
      const panel = field(result, "panel") as Parameters<typeof directorBoardProductionPanelSha>[0] | undefined;
      return directorBoardCommandOutcome({ projectId, command, result, evidence, board: { id: before.storyboardBoard?.id ?? null, contentSha256: str(field(command.binding, "contentSha256")) },
        panel: panel && typeof panel === "object" ? { id: panel.id, sha: directorBoardProductionPanelSha(panel), number: panel.order + 1 } : null });
    }
    case "character-reference": return directorCharacterReferenceOutcome({ projectId, command, result, evidence });
    case "asset": return directorAssetCommandOutcome({ projectId, command, result, evidence });
    case "proof": return directorProofCommandOutcome({ projectId, command, result: result as { authorizationId?: string }, evidence });
    case "location": {
      const binding = command.binding as { key: string };
      const label = input.before.snapshot.state.planningStages.find(row => row.stage === "film-design-place")?.keys.find(row => row.key === binding.key)?.label ?? null;
      return directorLocationCommandOutcome({ projectId, command: { kind, binding }, result: result as { operation?: unknown }, label, evidence });
    }
    case "create-film": return directorCreateFilmOutcome({ projectId, createdProjectId: createdId, evidence });
    default: return directorUnconfirmedOutcome({ projectId, turn: input.turn });
  }
}

/** A quality review the turn requested, as its record holds it now (`readDirectorQualityReview` by its request). */
export async function directorQualityReviewOutcomeAfter(input: { readonly projectId: string; readonly requestId: string },
  read: (projectId: string, requestId: string) => Promise<import("./quality-review-types").DirectorQualityReviewReading | null> = async (projectId, requestId) =>
    (await import("./quality-review-server")).readDirectorQualityReviewRequest(projectId, requestId)): Promise<DirectorTurnOutcome> {
  let qualityReview: { read: boolean; reading: import("./quality-review-types").DirectorQualityReviewReading | null };
  try { qualityReview = { read: true, reading: await read(input.projectId, input.requestId) }; } catch (error) { console.error("Re-reading the quality review failed", error); qualityReview = { read: false, reading: null }; }
  const evidence = directorCommandEvidence({ projectId: input.projectId, project: null, reread: null, qualityReview })
    .filter(row => row.entity.kind !== "command-records");
  return directorQualityReviewOutcome({ projectId: input.projectId, requestId: input.requestId, evidence });
}
