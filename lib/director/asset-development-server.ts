import type { StoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";
import "server-only";
import { createHash, randomInt } from "node:crypto";
import { readExistingDirectorLedger } from "./read-store";
import { directorAssetBindingCurrent } from "./story-adoption-server";
import { writeLedger } from "./service";
import { cockpitDb } from "@/lib/server/sqlite";
import { readDirectorStory } from "./story-development-server";
import { getProjectReadOnly, setStoryboardCasting, markStoryboardCastingCardOfficial } from "@/lib/projects/store";
import { createCharacter, getCharacter, updateCharacter } from "@/lib/projects/character-store";
import { createLocation, getLocation } from "@/lib/projects/location-store";
import { directorStorySourceSha } from "@/lib/projects/director-story-source";
import { parseCharacterCastForm } from "@/lib/projects/character-cast-form";
import { resolveCharacterSource } from "@/lib/projects/character-source";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { castingCandidateConcepts, pickCastingCandidate } from "@/lib/projects/casting-design-server";
import { createStoryboardCastingOfficial } from "@/lib/projects/casting-official-server";
import { getPlanningArtifact, currentAcceptedPlanningArtifact, planningTransaction, PlanningError } from "@/lib/projects/planning/artifact-store";
import { refusalText } from "@/lib/server/refusal-text";
import { planningJsonValue, planningSha, type PlanningArtifact } from "@/lib/projects/planning/staleness";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { MEDIUM_CASTS, mediumSupportsCharacterEmbodiment } from "@/lib/projects/planning/look-types";
import { parseFilmDesignStyleV1 } from "@/lib/projects/planning/film-design";
import { planningCastLibrary, planningCastableLibrary, currentPlanningInputShas } from "@/lib/projects/planning/sources-server";
import { planningDigestSha, type PlanningCastDigest } from "@/lib/projects/planning/sources";
import { filmEffectiveAdoptedRows, filmLibraryOverrides } from "@/lib/projects/planning/film-library";
import { saveFilmCastCarryForward, type FilmCastAssetLink } from "@/lib/projects/planning/film-cast-carry-forward-server";
import { activeWorkflowPackageJobForResource, latestWorkflowPackageJobForResource, getJob, type JobRecord } from "@/lib/projects/gpu-job-store";
import { workflowPackageTerminalKind, WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND } from "@/lib/projects/workflow-package-job-contract";
import { storyboardConceptSourceSnapshot, storyboardConceptSourceSha256 } from "@/lib/projects/storyboard-concept-contract";
import { storyboardBoardStyleContract, storyboardConceptEngineDefault, type StoryboardCastingCardV1, type StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import type { Character, CharacterCastFormV1, CharacterDerivedFromV1, ComfyRef, Project } from "@/lib/projects/types";
import type { DirectorAssetBinding, DirectorAssetCommand, DirectorAssetReading, DirectorAssetCandidateReading, DirectorAssetRunStatus, DirectorAssetVariantLane, DirectorAssetVariantReading } from "./asset-development-types";
import { castVariantEmbodiment, castVariantMatches, castVariantName, castVariantPoses, castVariantSourceOffer, castVariantTreatment, CAST_VARIANT_CANDIDATES, CAST_VARIANT_CANVAS, type CastVariantPose, type CastVariantSourceRow } from "./cast-variant";
import type { PitchMediumFamily } from "@/lib/projects/planning/look-types";
import type { FilmPitchV1 } from "@/lib/projects/planning/film-look-types";
import { readLabRun, type LabRunListing } from "@/lib/lab/lab-store";
import type { LabCharacterReferenceOffer } from "@/lib/projects/character-lab-picture-server";
import { readDirectorExecutionBudget, appendDirectorExecutionBudgetIncrement, type DirectorExecutionBudgetReading, type DirectorExecutionBudgetIncrementInput } from "./execution-budget";
import { directorConversationEntry } from "./production-intent";

const PHASE = "project-asset-development", GRANT = "project-asset-authorization", PICK = "project-asset-pick";
const VARIANT_RUNS = "project-asset-variant-runs", VARIANT_PICK = "project-asset-variant-pick";
const ACTIVE = new Set(["authorized", "ready", "admitting", "running"]);
const now = () => new Date().toISOString();
const idFor = (prefix: string, text: string) => `${prefix}-${createHash("sha256").update(text).digest("hex")}`;
const sha = (value: unknown) => planningSha(planningJsonValue(value));
const COMMANDS = ["prepare-assets", "authorize-asset-candidates", "authorize-asset-batch", "pick-asset-candidate", "make-asset-official", "cancel-asset-candidates", "carry-forward-asset-cast",
  "draw-asset-variant", "animate-asset-variant", "pick-asset-variant", "make-asset-variant-official"] as const;
export function isDirectorAssetCommand(command: { readonly kind: string }): command is DirectorAssetCommand { return (COMMANDS as readonly string[]).includes(command.kind); }
/** Closed input parsing; no model answer is interpreted as a plan. */
export function parseDirectorAssetCommand(value: unknown): DirectorAssetCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.kind !== "string" || !(COMMANDS as readonly string[]).includes(raw.kind)) return null;
  const fields: Record<string, readonly string[]> = {
    "prepare-assets": ["kind", "binding"], "carry-forward-asset-cast": ["kind", "binding"], "cancel-asset-candidates": ["kind", "authorizationId"],
    "authorize-asset-candidates": ["kind", "binding", "cardId", "cardSha", "maxNewRuns", "engine"],
    "authorize-asset-batch": ["kind", "binding", "cards", "maxNewRuns", "engine"],
    "pick-asset-candidate": ["kind", "binding", "cardId", "cardSha", "conceptId", "artSha256"],
    "make-asset-official": ["kind", "binding", "cardId", "cardSha", "conceptId", "artSha256", "castForm", "pitchNeedIndex"],
    "draw-asset-variant": ["kind", "binding", "variantId", "variantSha", "maxNewRuns"], "animate-asset-variant": ["kind", "binding", "variantId", "variantSha", "maxNewRuns"],
    "pick-asset-variant": ["kind", "binding", "variantId", "variantSha", "runId", "artSha256"], "make-asset-variant-official": ["kind", "binding", "variantId", "variantSha", "runId", "artSha256"],
  };
  const id = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 200;
  const hash = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
  if (Object.keys(raw).some(key => !fields[String(raw.kind)].includes(key))) throw new PlanningError("This asset action has unsupported fields.", 400);
  if (raw.kind === "cancel-asset-candidates") {
    if (!id(raw.authorizationId)) throw new PlanningError("The exact asset authorization is required.", 400);
    return { kind: raw.kind, authorizationId: raw.authorizationId as string };
  }
  const binding = raw.binding as Record<string, unknown> | undefined;
  const bindingKeys = ["projectId", "storyMessageId", "storyContentSha", "sourceSha", "lookArtifactId", "lookContentSha", "lookInputsSha", "styleArtifactId", "styleContentSha", "styleInputsSha"];
  if (!binding || typeof binding !== "object" || Object.keys(binding).length !== bindingKeys.length || bindingKeys.some(key => !Object.hasOwn(binding, key)
    || (key.endsWith("Sha") ? !hash(binding[key]) : !id(binding[key])))) throw new PlanningError("The exact adopted story, direction and style binding is required.", 400);
  if (raw.kind === "prepare-assets" || raw.kind === "carry-forward-asset-cast") return { kind: raw.kind, binding: binding as unknown as DirectorAssetBinding };
  if (raw.kind === "draw-asset-variant" || raw.kind === "animate-asset-variant" || raw.kind === "pick-asset-variant" || raw.kind === "make-asset-variant-official") {
    if (!id(raw.variantId) || !hash(raw.variantSha)) throw new PlanningError("The exact current character to draw in this look is required.", 400);
    if ((raw.kind === "draw-asset-variant" || raw.kind === "animate-asset-variant")
      && (!Number.isSafeInteger(raw.maxNewRuns) || Number(raw.maxNewRuns) < 1 || Number(raw.maxNewRuns) > CAST_VARIANT_CANDIDATES))
      throw new PlanningError(`Authorize an exact budget of one to ${CAST_VARIANT_CANDIDATES} new Runs.`, 400);
    if ((raw.kind === "pick-asset-variant" || raw.kind === "make-asset-variant-official") && (!id(raw.runId) || !hash(raw.artSha256)))
      throw new PlanningError("The exact finished candidate and its picture's hash are required.", 400);
    return raw as unknown as DirectorAssetCommand;
  }
  if (raw.kind === "authorize-asset-batch") {
    if (!Array.isArray(raw.cards) || raw.cards.length < 1 || raw.cards.length > 12 || raw.cards.some(row => !row || typeof row !== "object" || Object.keys(row).sort().join(",") !== "candidateCount,cardId,cardSha"
      || !id(row.cardId) || !hash(row.cardSha) || !Number.isSafeInteger(row.candidateCount) || row.candidateCount < 1 || row.candidateCount > 3)
      || new Set(raw.cards.map(row => row.cardId)).size !== raw.cards.length || raw.cards.reduce((sum, row) => sum + row.candidateCount, 0) !== raw.maxNewRuns
      || !Number.isSafeInteger(raw.maxNewRuns) || Number(raw.maxNewRuns) > 12 || raw.engine !== undefined && raw.engine !== "z-image-turbo" && raw.engine !== "flux2-klein")
      throw new PlanningError("Authorize unique asset cards, one to three candidates each, and an exact total budget of at most twelve new images.", 400);
    return raw as unknown as DirectorAssetCommand;
  }
  if (!id(raw.cardId) || !hash(raw.cardSha)) throw new PlanningError("The exact current asset card is required.", 400);
  if (raw.kind === "authorize-asset-candidates") {
    if (!Number.isSafeInteger(raw.maxNewRuns) || Number(raw.maxNewRuns) < 1 || Number(raw.maxNewRuns) > 3
      || raw.engine !== undefined && raw.engine !== "z-image-turbo" && raw.engine !== "flux2-klein") throw new PlanningError("Authorize one to three candidate images on an offered concept engine.", 400);
  } else {
    if (!id(raw.conceptId) || !hash(raw.artSha256)) throw new PlanningError("The exact completed candidate and image hash are required.", 400);
    if (raw.kind === "make-asset-official" && (raw.pitchNeedIndex !== undefined && (!Number.isSafeInteger(raw.pitchNeedIndex) || Number(raw.pitchNeedIndex) < 0)
      || raw.castForm !== undefined && !parseCharacterCastForm(raw.castForm).ok)) throw new PlanningError("The character form or explicit cast need is invalid.", 400);
  }
  return raw as unknown as DirectorAssetCommand;
}
export function typedDirectorAssetCommand(text: string, reading: DirectorAssetReading): DirectorAssetCommand | null {
  const clean = directorConversationEntry(text).text;
  const official = typedAssetOfficialCommand(clean, reading);
  if (official) return official;
  const preparation = /^(?:for this (?:new )?film[,.:]?\s*)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?(?:prepare|create|develop)\s+([\s\S]{1,700})$/i.exec(clean);
  const body = preparation?.[1] ?? "";
  const create = !!preparation && !/\b(?:do not|don['’]t|never|not yet)\s+(?:create|prepare|develop)\b/i.test(clean)
    && (/^(?:the\s+)?(?:new\s+|original\s+)?assets[.!?]?$/i.test(body)
      || /\b(?:new|original)\b/i.test(body) && /\b(?:people|characters)\b[\s\S]{0,120}\band\b[\s\S]{0,120}\b(?:places|locations)\b/i.test(body)
      || /^(?:the\s+)?(?:characters\s+and\s+locations|people\s+and\s+places)[.!?]?$/i.test(body));
  if (create) {
    if (!reading.binding) throw new PlanningError(reading.error ?? "Adopt the story, then review and accept its Film direction and style before preparing its new character and location cards. Images require a separate bounded budget.", 409);
    return { kind: "prepare-assets", binding: reading.binding };
  }
  if (!reading.binding || /\b(?:do not|don['’]t|never|not yet)\b/i.test(clean)) return null;
  const detailedBatch = /^(?:please\s+)?authori[sz]e\s+these\s+(\d{1,2})\s+new\s+assets,\s*([1-3])\s+candidates?\s+each,\s*with\s+at\s+most\s+(\d{1,2})\s+new\s+images(?:\s*:\s*([^.!?\n]+))?[.!]?(?:\s+Use the existing film allowance and generate them serially through the DGX worker\.\s+Stop for visual review\.)?$/i.exec(clean);
  if (detailedBatch) {
    const available = reading.cards.filter(card => !card.officialId), count = Number(detailedBatch[1]), candidateCount = Number(detailedBatch[2]), maxNewRuns = Number(detailedBatch[3]);
    const names = detailedBatch[4]?.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).map(name => name.trim().toLowerCase());
    const cards = names ? names.map(name => {
      const matches = available.filter(card => card.name.trim().toLowerCase() === name);
      if (matches.length !== 1) throw new PlanningError("Name each current new asset exactly once before authorizing its candidates.", 409);
      return matches[0];
    }) : available;
    if (!cards.length || cards.length !== count || new Set(cards.map(card => card.cardId)).size !== cards.length
      || maxNewRuns !== count * candidateCount || maxNewRuns > 12)
      throw new PlanningError("Authorize the exact number of unique current assets, one to three candidates each, and a matching total of at most twelve new images.", 409);
    return parseDirectorAssetCommand({ kind: "authorize-asset-batch", binding: reading.binding,
      cards: cards.map(card => ({ cardId: card.cardId, cardSha: card.cardSha, candidateCount })), maxNewRuns });
  }
  const batch = /^(?:please\s+)?authori[sz]e\s+(?:the\s+)?asset\s+concepts,?\s+with\s+at\s+most\s+(\d{1,2})\s+new\s+images[.!]?$/i.exec(clean);
  if (batch) {
    const cards = reading.cards.filter(card => !card.officialId), maxNewRuns = Number(batch[1]);
    if (!cards.length || cards.length > 12 || maxNewRuns !== cards.length) throw new PlanningError("For a phase budget, specify one image per current new asset card or use explicit per-card candidate counts. This request does not imply additional candidates.", 409);
    return { kind: "authorize-asset-batch", binding: reading.binding, cards: cards.map(card => ({ cardId: card.cardId, cardSha: card.cardSha, candidateCount: 1 })), maxNewRuns };
  }
  if (/^(?:please\s+)?(?:link|carry\s+forward)\s+(?:the\s+)?new\s+cast\s+(?:to|into)\s+(?:the\s+)?(?:film\s+)?pitches[.!]?$/i.test(clean)) return { kind: "carry-forward-asset-cast", binding: reading.binding };
  const draw = /^(?:please\s+)?(?:draw|generate)\s+(?:up\s+to\s+)?([1-3])\s+candidates?\s+for\s+(.+?)[.!]?$/i.exec(clean);
  const pick = /^(?:please\s+)?(?:pick|select)\s+candidate\s+([1-3])\s+for\s+(.+?)[.!]?$/i.exec(clean);
  if (!draw && !pick) return null;
  const match = (draw ?? pick)!, cards = reading.cards.filter(card => card.name.toLowerCase() === match[2].trim().toLowerCase());
  if (cards.length !== 1) throw new PlanningError("Name one current asset card exactly.", 409);
  const card = cards[0];
  if (draw) return { kind: "authorize-asset-candidates", binding: reading.binding, cardId: card.cardId, cardSha: card.cardSha, maxNewRuns: Number(draw[1]) };
  const candidate = card.candidates[Number(pick![1]) - 1];
  if (!candidate?.artSha256 || candidate.status !== "completed") throw new PlanningError("That candidate has no completed image to review and pick.", 409);
  return { kind: "pick-asset-candidate", binding: reading.binding, cardId: card.cardId, cardSha: card.cardSha, conceptId: candidate.conceptId, artSha256: candidate.artSha256 };
}

/** An explicit review may adopt only the current picked image and a named cast need. */
function typedAssetOfficialCommand(text: string, reading: DirectorAssetReading): DirectorAssetCommand | null {
  if (text.includes("?")) return null;
  const requests = [...text.matchAll(/(?:^|[.!;\n])\s*(?:please\s+)?make\s+(.+?)\s+official\b/gi)];
  if (!requests.length) return null;
  const request = requests[0];
  const ending = text.slice(request.index! + request[0].length).trim();
  const direction = ending.split(/\bfor\s+(?:the\s+)?/i)[0];
  if (/\b(?:if|unless|once|when|maybe|perhaps|might|later)\b/i.test(direction)) return null;
  if (/\b(?:do not|don['’]t|never|not yet)\b[^.!?;]*$/i.test(text.slice(0, request.index))) return null;
  if (requests.length !== 1) throw new PlanningError("Review and make one exact asset official at a time.", 409);
  if (!reading.binding || reading.error) throw new PlanningError(reading.error ?? "Review the current adopted story, direction and asset phase before making an asset official.", 409);
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const target = request[1].trim().replace(/[‘’]/g, "'");
  const cards = reading.cards.filter(card => {
    const name = escape(card.name);
    return new RegExp(`^(?:${name}|${name}'s\\s+(?:selected|chosen)\\s+(?:reference|image)|(?:the\\s+)?selected\\s+(?:reference|image)\\s+for\\s+${name})$`, "i").test(target);
  });
  if (cards.length !== 1) throw new PlanningError("Name one exact current asset and its selected image.", 409);
  const card = cards[0], name = escape(card.name);
  const reviewed = new RegExp(`\\b(?:I|we)\\s+(?:have\\s+)?reviewed\\s+(?:${name}(?:['’]s)?\\s+(?:selected|chosen)\\s+(?:full[- ](?:figure|body)\\s+)?(?:image|reference)|(?:the\\s+)?selected\\s+(?:full[- ](?:figure|body)\\s+)?(?:image|reference)\\s+(?:for|of)\\s+${name})\\b`, "i");
  if (!reviewed.test(text)) throw new PlanningError(`Confirm that you reviewed ${card.name}'s selected image before making it official.`, 409);
  const candidates = card.candidates.filter(candidate => candidate.conceptId === card.selectedConceptId);
  const candidate = candidates[0];
  if (!card.reviewed || !card.selectedConceptId || candidates.length !== 1 || candidate.status !== "completed"
    || !candidate.runId || !candidate.artSha256 || !/^[a-f0-9]{64}$/.test(candidate.artSha256))
    throw new PlanningError(`Pick and review one exact completed image for ${card.name} before making it official.`, 409);
  const bound = { kind: "make-asset-official" as const, binding: reading.binding, cardId: card.cardId, cardSha: card.cardSha,
    conceptId: candidate.conceptId, artSha256: candidate.artSha256 };
  if (card.kind === "place") {
    if (!/^[.!]*$/.test(ending)) throw new PlanningError("A location reference does not have a character form or cast role. Review its selected image and make the location official.", 409);
    return parseDirectorAssetCommand(bound);
  }
  if (!/\b(?:using|with|as)\s+(?:(?:the|her|his|its|their)\s+)?(?:proposed|reviewed)\s+form\s+and\s+(?:the\s+)?story\s+role\b/i.test(ending))
    throw new PlanningError(`Explicitly confirm ${card.name}'s proposed form and story role, then name one current cast role.`, 409);
  const form = parseCharacterCastForm(card.proposedCastForm);
  if (!form.ok || !form.value) throw new PlanningError(`${card.name} has no valid proposed character form in the adopted story. Review that form before making the reference official.`, 409);
  const role = /\bfor\s+(?:the\s+)?(.+?)\s+role[.!]*$/i.exec(ending)?.[1]?.trim();
  if (!role) throw new PlanningError("Name one exact current cast role or its listed role number; no role was inferred.", 409);
  const ordinal = /^(first|second|third|fourth|fifth|sixth|seventh|eighth|[1-8])(?:\s+listed)?$/i.exec(role);
  let needs: DirectorAssetReading["castNeeds"];
  if (ordinal) {
    const order = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"].indexOf(ordinal[1].toLowerCase());
    const selected = reading.castNeeds[order >= 0 ? order : Number(ordinal[1]) - 1];
    needs = selected ? [selected] : [];
  } else {
    const normalize = (value: string) => value.replace(/^["“]|["”]$/g, "").trim().replace(/^the\s+/i, "").toLowerCase();
    needs = reading.castNeeds.filter(need => normalize(need.needs) === normalize(role));
  }
  if (needs.length !== 1) throw new PlanningError("Choose one exact current cast role. The named role is unavailable or ambiguous; no role was inferred.", 409);
  return parseDirectorAssetCommand({ ...bound, castForm: form.value, pitchNeedIndex: needs[0].index });
}
interface Story {
  binding: { messageId: string; projectId: string; revision: number; contentSha: string; sourceSha: string };
  /** A row with `libraryId` is an existing Canvas record the artist cast by name: it is bound, never drawn or recreated here. */
  content: { title: string; outline: string; characters: { name: string; role: string; design: string; castForm?: CharacterCastFormV1; libraryId?: string }[]; locations: { name: string; description: string; libraryId?: string }[] };
}
/** The adopted story's NEW people and places, in story order; library-cast rows are excluded everywhere a card is made or matched. */
function newStoryAssets(story: Story) {
  return { people: story.content.characters.filter(row => !row.libraryId), places: story.content.locations.filter(row => !row.libraryId) };
}
export interface DirectorAssetPhase {
  schema: "director-assets-v1"; phaseId: string; projectId: string; binding: DirectorAssetBinding; story: Story;
  libraryBefore: PlanningCastDigest; castableBefore: PlanningCastDigest; boardStyleSha: string;
  cardIds: string[]; links: FilmCastAssetLink[]; officialPlaces: { cardId: string; officialId: string; conceptId: string; sha256: string; decisionMessageId: string }[];
  carryForwardArtifactId: string | null; createdAt: string; updatedAt: string;
  /** Library characters the chosen look needs in its own medium (absent on a phase prepared before 2026-11-16: none). */
  variants?: DirectorAssetVariant[];
}
/**
 * A CAST VARIANT, AS PREPARED (2026-11-16): the open need, the library character it is, and the exact words of its three
 * candidates and their clips. Immutable once recorded; the picture it is drawn from is read at the press and bound by
 * the shown `variantSha`, so a picture replaced in Canvas after the artist looked is refused, never silently used.
 */
export interface DirectorAssetVariant {
  variantId: string; needIndex: number; needs: string; why: string; name: string;
  sourceCharacterId: string; sourceName: string; letter: string; family: PitchMediumFamily; medium: string;
  castForm: CharacterCastFormV1; poses: CastVariantPose[];
}
/** The Lab Runs one explicit press admitted for a variant: its three candidates, or the clips made from them. */
export interface DirectorAssetVariantRuns {
  schema: "director-asset-variant-runs-v1"; recordId: string; projectId: string; phaseId: string; variantId: string; variantSha: string;
  purpose: "stills" | "clips"; fromRecordId: string | null; requestId: string; userMessageId: string; maxNewRuns: number;
  source: { characterId: string; view: string; sha256: string } | null; packageId: string;
  runs: { index: number; runId: string; seed: number; inputSha256: string; fromRunId: string | null }[];
  status: "admitting" | "admitted" | "stopped"; error: string | null; createdAt: string; updatedAt: string;
}
interface VariantPick {
  schema: "director-asset-variant-pick-v1"; projectId: string; phaseId: string; variantId: string; variantSha: string; recordId: string;
  runId: string; artSha256: string; userMessageId: string; createdAt: string;
}
interface Member { cardId: string; conceptId: string; sourceSha: string; runId: string | null; charged: boolean; admissionStartedAt: string | null; completed: boolean }
export interface DirectorAssetAuthorization {
  schema: "director-asset-authorization-v1"; authorizationId: string; projectId: string; phaseId: string; requestId: string; userMessageId: string;
  binding: DirectorAssetBinding; cardId: string; cardSha: string; maxNewRuns: number; engine: StoryboardConceptEngine;
  cards: { cardId: string; cardSha: string; candidateCount: number }[];
  authorizationSha: string; status: string; usedRuns: number; members: Member[]; error: string | null; createdAt: string; updatedAt: string;
}
interface Pick {
  schema: "director-asset-pick-v1"; projectId: string; phaseId: string; cardId: string; cardSha: string;
  conceptId: string; runId: string; artSha256: string; userMessageId: string; createdAt: string;
}
const grantIdentity = (a: DirectorAssetAuthorization) => sha({ projectId: a.projectId, phaseId: a.phaseId, requestId: a.requestId,
  userMessageId: a.userMessageId, binding: a.binding, cardId: a.cardId, cardSha: a.cardSha, cards: a.cards, maxNewRuns: a.maxNewRuns, engine: a.engine });
function records<T>(kind: string, projectId?: string): T[] {
  const rows = readExistingDirectorLedger(db => db.prepare(`SELECT action_json FROM director_ledger WHERE kind = ?${projectId ? " AND project_id = ?" : ""} ORDER BY created_at`)
    .all(kind, ...(projectId ? [projectId] : [])) as { action_json: string | null }[]) ?? [];
  return rows.flatMap(row => { try { const value = JSON.parse(row.action_json ?? "null"); return value && typeof value === "object" ? [value as T] : []; } catch { return []; } });
}
function variantRuns(projectId: string): DirectorAssetVariantRuns[] { return records<DirectorAssetVariantRuns>(VARIANT_RUNS, projectId).filter(row => row.schema === "director-asset-variant-runs-v1" && row.projectId === projectId && Array.isArray(row.runs)); }
function variantPicks(projectId: string): VariantPick[] { return records<VariantPick>(VARIANT_PICK, projectId).filter(row => row.schema === "director-asset-variant-pick-v1" && row.projectId === projectId); }
function saveVariantRuns(value: DirectorAssetVariantRuns, previous?: DirectorAssetVariantRuns): boolean {
  if (previous) return cockpitDb().prepare("UPDATE director_ledger SET action_json = ?, updated_at = ? WHERE id = ? AND project_id = ? AND kind = ? AND action_json = ?")
    .run(JSON.stringify(value), value.updatedAt, value.recordId, value.projectId, VARIANT_RUNS, JSON.stringify(previous)).changes === 1;
  return planningTransaction(() => {
    if (cockpitDb().prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(value.recordId)) return false;
    writeLedger({ id: value.recordId, kind: VARIANT_RUNS, projectId: value.projectId, title: `${value.purpose === "stills" ? "Candidates" : "Clips"} · at most ${value.maxNewRuns} new Runs`,
      thought: "Explicit bounded GPU authority through the Lab's own admission; nothing is picked or made official automatically.",
      action: value, status: "approved", where: "design", evidence: [value.userMessageId, value.variantId] });
    return true;
  });
}
function phases(projectId?: string): DirectorAssetPhase[] { return records<DirectorAssetPhase>(PHASE, projectId).filter(p => p.schema === "director-assets-v1" && (!projectId || p.projectId === projectId)); }
function grants(projectId?: string): DirectorAssetAuthorization[] { return records<DirectorAssetAuthorization>(GRANT, projectId).filter(a => a.schema === "director-asset-authorization-v1" && grantIdentity(a) === a.authorizationSha
  && Number.isSafeInteger(a.usedRuns) && a.usedRuns >= 0 && a.usedRuns <= assetBudget(a).effectiveMaxNewRuns && a.maxNewRuns >= 1 && a.maxNewRuns <= 12 && Array.isArray(a.cards)); }
function assetBudget(a:DirectorAssetAuthorization):DirectorExecutionBudgetReading {
  return readDirectorExecutionBudget({projectId:a.projectId,kind:"assets",authorizationId:a.authorizationId,authorizationSha:a.authorizationSha,baseMaxNewRuns:a.maxNewRuns,usedRuns:a.usedRuns});
}
function save<T extends DirectorAssetPhase | DirectorAssetAuthorization>(value: T, previous?: T): boolean {
  const isGrant = "authorizationId" in value, id = isGrant ? value.authorizationId : value.phaseId, kind = isGrant ? GRANT : PHASE;
  if (isGrant && grantIdentity(value) !== value.authorizationSha) throw new PlanningError("The recorded asset budget changed.", 409);
  if (previous) return cockpitDb().prepare("UPDATE director_ledger SET action_json = ?, updated_at = ? WHERE id = ? AND project_id = ? AND kind = ? AND action_json = ?")
    .run(JSON.stringify(value), value.updatedAt, id, value.projectId, kind, JSON.stringify(previous)).changes === 1;
  return planningTransaction(() => {
    if (cockpitDb().prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(id)) return false;
    writeLedger({ id, kind, projectId: value.projectId, title: isGrant ? `Asset candidates · at most ${value.maxNewRuns} new Runs` : "New assets from the accepted story and direction",
      thought: isGrant ? "Explicit bounded GPU authority; no candidate is selected automatically." : "Text-only project asset cards; images and identities remain unaccepted.",
      action: value, status: isGrant ? "approved" : "draft", where: "design", evidence: [value.binding.storyMessageId, value.binding.lookArtifactId, value.binding.styleArtifactId] });
    return true;
  });
}
function authorized(projectId: string, userMessageId: string): boolean {
  const row = readExistingDirectorLedger(db => db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-chat-user'").get(userMessageId, projectId) as { action_json: string } | undefined);
  try { const value = JSON.parse(row?.action_json ?? "null"); return value?.schema === "project-director-message-v1" && value.message?.role === "user" && value.message?.id === userMessageId; } catch { return false; }
}
/**
 * The adopted story as this film casts it: its exact words and binding, with the film's swaps and removals applied
 * to its library rows by their one owner (`filmEffectiveAdoptedRows`). A role whose library record was removed from
 * the film is a new person to develop; a swapped one stays bound, to its replacement. A phase records the story it
 * was prepared from, so a later swap never re-indexes an existing phase's cards.
 */
async function adoptedStory(project: Project): Promise<Story> {
  const reading = await readDirectorStory(project);
  if (!reading.adoption || !reading.adoptedProposal) throw new PlanningError("Adopt the exact current story before developing its new assets.", 409);
  const content = reading.adoptedProposal.content, rows = filmEffectiveAdoptedRows(content, project, []);
  return { binding: { ...reading.adoptedProposal.binding }, content: {
    ...content, characters: rows.characters.map(row => ({ ...row })), locations: rows.locations.map(row => ({ ...row })),
  } };
}
/** A row whose library record this film swapped in (it carries the replacement's id): checked for its record, not its story name. */
function swappedIn(project: Project, kind: "characters" | "locations", libraryId: string): boolean {
  return Object.values(filmLibraryOverrides(project)[kind]).includes(libraryId);
}
export function directorAssetCardSha(card: StoryboardCastingCardV1): string {
  return sha({ id: card.id, kind: card.kind, name: card.name, role: card.role, subject: card.subject ?? "", description: card.description, picture: card.picture, form: card.form ?? null });
}
const conceptSha = (projectId: string, concept: StoryboardConceptV1) => storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(projectId, concept));
const sameBinding = (a: DirectorAssetBinding, b: DirectorAssetBinding) => sha(a) === sha(b);
const patchGrant = (a: DirectorAssetAuthorization, patch: Partial<DirectorAssetAuthorization>) => ({ ...a, ...patch, updatedAt: now() });

export interface DirectorAssetDependencies {
  project: typeof getProjectReadOnly; artifact: typeof getPlanningArtifact; accepted: typeof currentAcceptedPlanningArtifact;
  story(project: Project): Promise<Story>; library: typeof planningCastLibrary; castable: typeof planningCastableLibrary; inputs: typeof currentPlanningInputShas;
  phases(projectId?: string): DirectorAssetPhase[]; grants(projectId?: string): DirectorAssetAuthorization[];
  savePhase(value: DirectorAssetPhase, previous?: DirectorAssetPhase): boolean;
  saveGrant(value: DirectorAssetAuthorization, previous?: DirectorAssetAuthorization): boolean;
  authorized: typeof authorized; setCards: typeof setStoryboardCasting; candidates: typeof castingCandidateConcepts;
  pick: typeof pickCastingCandidate; official: typeof createStoryboardCastingOfficial;
  character: typeof getCharacter; location: typeof getLocation; updateCharacter: typeof updateCharacter; identify: typeof identifyLocalArtifact;
  picks(projectId: string): Pick[]; savePick(pick: Pick, requestId: string): void;
  active(conceptId: string): JobRecord | null; latest(conceptId: string): JobRecord | null; job: typeof getJob;
  admit(projectId: string, conceptId: string, permitted: () => boolean): Promise<string | null>;
  kill(jobId: string): Promise<unknown>; wake(): Promise<void>; carry: typeof saveFilmCastCarryForward;
  budget(a:DirectorAssetAuthorization):DirectorExecutionBudgetReading;
  increment:typeof appendDirectorExecutionBudgetIncrement;
  /* Cast variants (2026-11-16): the Lab's own lanes and admission, the Canvas side's picture handoff, the records. */
  variantRuns(projectId: string): DirectorAssetVariantRuns[];
  saveVariantRuns(value: DirectorAssetVariantRuns, previous?: DirectorAssetVariantRuns): boolean;
  variantPicks(projectId: string): VariantPick[];
  saveVariantPick(value: VariantPick, requestId: string): void;
  referenceOffers(character: Character): Promise<readonly LabCharacterReferenceOffer[]>;
  variantLanes(): Promise<{ stills: DirectorAssetVariantLane & { revisionId: string | null }; clips: DirectorAssetVariantLane }>;
  variantClipRequest(start: { sha256: string; width: number; height: number }, prompt: string, seed: number): Promise<{ request: unknown } | { refusal: string }>;
  labRun(runId: string): LabRunListing | null;
  stageReference(characterId: string, view: string, expectedSha256: string): Promise<{ sha256: string; width: number; height: number }>;
  stageOutput(run: LabRunListing): Promise<{ sha256: string; width: number; height: number }>;
  admitLab(request: unknown, tags: readonly string[]): Promise<{ runId: string; seed: number }>;
  seed(): number;
  variantOfficial(input: { name: string; castForm: CharacterCastFormV1; derivedFrom: CharacterDerivedFromV1; output: { ref: ComfyRef; sha256: string; byteLength: number } }): Promise<{ officialId: string }>;
}
const DEFAULTS: DirectorAssetDependencies = {
  project: getProjectReadOnly, artifact: getPlanningArtifact, accepted: currentAcceptedPlanningArtifact, story: adoptedStory,
  library: planningCastLibrary, castable: planningCastableLibrary, inputs: currentPlanningInputShas,
  phases, grants, savePhase: save, saveGrant: save, authorized, setCards: setStoryboardCasting, candidates: castingCandidateConcepts,
  pick: pickCastingCandidate, official: createStoryboardCastingOfficial, character: getCharacter, location: getLocation, updateCharacter, identify: identifyLocalArtifact,
  picks: projectId => records<Pick>(PICK, projectId),
  savePick: (pick, requestId) => writeLedger({ id: idFor("director-asset-pick", `${pick.projectId}:${requestId}`), kind: PICK, projectId: pick.projectId,
    title: "Artist picked an exact asset candidate", thought: "An explicit selection; not an automated human verdict.", action: pick, status: "approved", where: "design", evidence: [pick.userMessageId, pick.runId, pick.artSha256] }),
  active: id => activeWorkflowPackageJobForResource("storyboard-concept", id), latest: id => latestWorkflowPackageJobForResource("storyboard-concept", id), job: getJob,
  admit: async (projectId, conceptId, permitted) => {
    const { admitStoryboardConceptPreview } = await import("@/lib/projects/storyboard-concept-workflow-package-server");
    const { createWorkflowPackageJobAdmitting } = await import("@/lib/projects/gpu-job-store");
    return (await admitStoryboardConceptPreview({ projectId, conceptId }, { createAdmitting: input => {
      if (!permitted()) throw new PlanningError("Asset authorization changed before admission.", 409);
      return createWorkflowPackageJobAdmitting(input);
    } })).runId;
  },
  kill: async jobId => (await import("@/lib/projects/queue-admin")).killQueueItem({ jobId }),
  wake: async () => (await import("@/lib/projects/render-job-server")).ensureGpuJobWorker(), carry: saveFilmCastCarryForward,
  budget:assetBudget,increment:appendDirectorExecutionBudgetIncrement,
  variantRuns, saveVariantRuns, variantPicks,
  saveVariantPick: (pick, requestId) => writeLedger({ id: idFor("director-asset-variant-pick", `${pick.projectId}:${requestId}`), kind: VARIANT_PICK, projectId: pick.projectId,
    title: "Artist picked an exact drawn candidate", thought: "An explicit selection; not an automated human verdict and not official.", action: pick, status: "approved", where: "design", evidence: [pick.userMessageId, pick.runId, pick.artSha256] }),
  referenceOffers: async character => (await import("./asset-variant-lab-server")).castVariantReferenceOffers(character),
  variantLanes: async () => {
    const lab = await import("./asset-variant-lab-server"), offers = lab.castVariantOffers();
    return { stills: lab.castVariantStillLane(offers), clips: lab.castVariantClipLane(offers, lab.castVariantMasterEncode()) };
  },
  variantClipRequest: async (start, prompt, seed) => {
    const lab = await import("./asset-variant-lab-server");
    return lab.castVariantClipRequest(lab.castVariantOffers(), lab.castVariantMasterEncode(), start, prompt, seed);
  },
  labRun: runId => readLabRun(runId),
  stageReference: async (characterId, view, expected) => (await import("./asset-variant-lab-server")).castVariantStageReference(characterId, view, expected),
  stageOutput: async run => (await import("./asset-variant-lab-server")).castVariantStageOutput(run),
  admitLab: async (request, tags) => (await import("./asset-variant-lab-server")).castVariantAdmit(request, tags),
  seed: () => randomInt(0, 2_147_483_647),
  variantOfficial: async input => (await import("./asset-variant-lab-server")).createCastVariantCharacter(input),
};

function artifactMatches(a: PlanningArtifact | null, projectId: string, kind: string, id: string, content: string, inputs: string): a is PlanningArtifact {
  return !!a && a.projectId === projectId && a.kind === kind && a.id === id && a.status === "accepted" && a.contentSha === content && a.inputsSha === inputs && sha(a.content) === content;
}
interface OfficialReference { officialId: string; sha256: string }
/** References Use already records an explicit image choice on its kept card.
 * Verify that shared owner's exact result; never fabricate a chat pick or form review. */
async function phaseOfficialReferences(project: Project, phase: DirectorAssetPhase, deps: DirectorAssetDependencies) {
  const references = new Map<string, OfficialReference>(), ids = new Set<string>();
  const fresh = newStoryAssets(phase.story);
  const original = [
    ...fresh.people.map(person => ({ kind: "character", name: person.name, role: person.role, description: person.design, picture: person.design })),
    ...fresh.places.map(place => ({ kind: "place", name: place.name, role: "Story location", description: place.description, picture: place.description })),
  ];
  for (const [index, cardId] of phase.cardIds.entries()) {
    const card = project.storyboardBoard?.casting?.find(row => row.id === cardId);
    if (!card?.officialId) continue;
    const recorded = phase.links.some(row => row.cardId === card.id) || phase.officialPlaces.some(row => row.cardId === card.id);
    const expected = original[index];
    if (card.status !== "kept" || ids.has(card.officialId) || phase.libraryBefore.characters.some(row => row.id === card.officialId)
      || !recorded && (!expected || sha({ kind: card.kind, name: card.name, role: card.role, description: card.description, picture: card.picture }) !== sha(expected)
        || card.subject || card.form)) throw new PlanningError("An official reference no longer matches this phase's adopted asset card.", 409);
    ids.add(card.officialId);
    const concept = project.storyboardBoard?.concepts?.find(row => row.id === card.proofConceptId);
    if (!concept?.art) throw new PlanningError("The official reference's selected candidate is unavailable.", 409);
    const candidate = await deps.identify(concept.art.ref);
    await exactCandidate(project, card, concept.id, candidate.sha256, deps);
    if (card.kind === "character") {
      const character = await deps.character(card.officialId), source = resolveCharacterSource(character);
      if (character?.name !== card.name || source.status !== "selected" || source.artifact.artifactSha256 !== candidate.sha256 || source.artifact.byteLength !== candidate.byteLength)
        throw new PlanningError("The official character's Source Artifact differs from its selected reference.", 409);
      const bytes = await deps.identify(source.artifact.ref);
      if (bytes.sha256 !== candidate.sha256 || bytes.byteLength !== candidate.byteLength) throw new PlanningError("The official character's selected image bytes changed.", 409);
    } else {
      const location = await deps.location(card.officialId), bytes = location?.image ? await deps.identify(location.image) : null;
      if (location?.name !== card.name || bytes?.sha256 !== candidate.sha256 || bytes.byteLength !== candidate.byteLength)
        throw new PlanningError("The official location image differs from its selected reference.", 409);
    }
    references.set(card.id, { officialId: card.officialId, sha256: candidate.sha256 });
  }
  return references;
}
async function validateBinding(project: Project, binding: DirectorAssetBinding, deps: DirectorAssetDependencies, phase?: DirectorAssetPhase) {
  /* The same story identity as its adoption (`directorAssetBindingCurrent`): a later name or length change keeps a phase current. */
  const look = deps.artifact(binding.lookArtifactId), style = deps.artifact(binding.styleArtifactId);
  if (!directorAssetBindingCurrent(project, binding, look)) throw new PlanningError("The asset story or project changed. Reload its current review.", 409);
  const story = await deps.story(project);
  if (story.binding.messageId !== binding.storyMessageId || story.binding.contentSha !== binding.storyContentSha) throw new PlanningError("The adopted story is not the one this asset request reviewed.", 409);
  if (!artifactMatches(look, project.id, "film.look", binding.lookArtifactId, binding.lookContentSha, binding.lookInputsSha)
    || !artifactMatches(style, project.id, "film.design.style", binding.styleArtifactId, binding.styleContentSha, binding.styleInputsSha)
    || deps.accepted(project.id, "film.look", "")?.id !== look.id || deps.accepted(project.id, "film.design.style", "")?.id !== style.id)
    throw new PlanningError("Review and accept this exact Film direction and style before developing its assets.", 409);
  const parsed = parseFilmLookV1(look.content), styled = parseFilmDesignStyleV1(style.content);
  /* The Board's style is what a NEW person or place is drawn in, so drawing a card refuses without it (below and in
     `castingCandidateConcepts`). Preparing the cards, a variant drawn from her own pictures in the look's own words,
     picking and making official do not read it (2026-11-16: an accepted style the Board refused to write stopped all of them). */
  if (!parsed.ok || !parsed.value.chosen || !styled.ok) throw new PlanningError("Review and accept this exact Film direction and style before developing its assets.", 409);
  const inputs = await deps.inputs(project);
  for (const artifact of [look, style]) for (const [ref, value] of Object.entries(artifact.inputs)) {
    if (phase && (ref === "source.cast:" || ref === "source.castable:")) continue;
    if (inputs.get(ref) !== value) throw new PlanningError(`The asset phase's ${ref} changed. Review its current sources.`, 409);
  }
  let references = new Map<string, OfficialReference>();
  if (phase) {
    /* A style the Board did not have when the phase was prepared may land on it later (its first write of the same
       accepted style): nothing was drawn under a Board style before that. Any change from a style it had is refused. */
    const boardStyle = sha(project.storyboardBoard?.styleContract ?? null);
    if (!sameBinding(phase.binding, binding) || phase.boardStyleSha !== boardStyle && phase.boardStyleSha !== sha(null)) throw new PlanningError("The asset phase's bound style changed.", 409);
    references = await phaseOfficialReferences(project, phase, deps);
    const ids = new Set([...phase.links.map(row => row.officialId), ...Array.from(references.values(), row => row.officialId)]), library = await deps.library(), castable = await deps.castable(project);
    if (sha({ ...library, characters: library.characters.filter(row => !ids.has(row.id)) }) !== sha(phase.libraryBefore)
      || sha({ ...castable, characters: castable.characters.filter(row => !ids.has(row.id)) }) !== sha(phase.castableBefore))
      throw new PlanningError("Other casting sources changed outside this asset phase.", 409);
  }
  return { story, look, style, pitch: parsed.value.pitches.find(row => row.letter === parsed.value.chosen)!, references };
}
async function requirePhase(projectId: string, binding: DirectorAssetBinding, deps: DirectorAssetDependencies) {
  const project = await deps.project(projectId);
  if (!project) throw new PlanningError("Project not found.", 404);
  const phase = deps.phases(projectId).find(row => sameBinding(row.binding, binding));
  if (!phase) throw new PlanningError("Prepare the new asset cards from this reviewed story and direction first.", 409);
  const source = await validateBinding(project, binding, deps, phase);
  return { project, phase, ...source };
}
function requireCard(project: Project, phase: DirectorAssetPhase, cardId: string, expectedSha: string) {
  const card = project.storyboardBoard?.casting?.find(row => row.id === cardId);
  if (!card || !phase.cardIds.includes(card.id) || card.status === "dropped" || directorAssetCardSha(card) !== expectedSha)
    throw new PlanningError("The exact asset card changed or belongs to another phase. Review it again.", 409);
  return card;
}
async function exactCandidate(project: Project, card: StoryboardCastingCardV1, conceptId: string, artSha256: string, deps: DirectorAssetDependencies) {
  const concept = project.storyboardBoard?.concepts?.find(row => row.id === conceptId);
  if (!card.candidateConceptIds?.includes(conceptId) || !concept?.art || concept.artRunId || deps.active(conceptId)
    || concept.art.sourceSha256 !== conceptSha(project.id, concept)) throw new PlanningError("Review a completed, current candidate belonging to this asset card.", 409);
  const identity = await deps.identify(concept.art.ref);
  if (identity.sha256 !== artSha256) throw new PlanningError("The candidate image changed after review.", 409);
  return { concept, art: concept.art, identity };
}
function sameJob(job: JobRecord | null, member: Member, projectId: string): job is JobRecord {
  const resource = job?.payload?.resource as { id?: string; sourceSha256?: string; sourceSnapshot?: { projectId?: string } } | undefined;
  return !!job && job.kind === "workflow-package" && job.resourceType === "storyboard-concept" && job.resourceId === member.conceptId
    && resource?.id === member.conceptId && resource.sourceSha256 === member.sourceSha && resource.sourceSnapshot?.projectId === projectId;
}

/* ------------------------------------------------------------------ cast variants (2026-11-16) */

const phaseIdFor = (binding: DirectorAssetBinding) => idFor("director-assets", `${binding.projectId}:${sha(binding)}`);

/**
 * The chosen look's open needs that are library characters its medium cannot carry ("Bandwidth" in a drawn look), each
 * with the exact words of its three candidates and clips. Read from the adopted story as this film casts it, the
 * library records' own forms, the accepted style's medium tags and the look's capture; nothing is guessed.
 */
async function variantDefinitions(binding: DirectorAssetBinding, story: Story, pitch: FilmPitchV1, style: PlanningArtifact, deps: DirectorAssetDependencies): Promise<DirectorAssetVariant[]> {
  const embodiment = castVariantEmbodiment(pitch.medium.family);
  if (!embodiment || !pitch.cast.some(member => "needs" in member)) return [];
  const rows: (CastVariantSourceRow & { readonly sourceName: string })[] = [];
  for (const row of story.content.characters) {
    if (!row.libraryId) continue;
    const record = await deps.character(row.libraryId);
    if (!record) continue;
    const form = parseCharacterCastForm(record.castForm ?? row.castForm ?? null);
    rows.push({ name: row.name, libraryId: row.libraryId, castForm: form.ok ? form.value : null, sourceName: record.name });
  }
  const styled = parseFilmDesignStyleV1(style.content);
  const medium = (styled.ok && typeof styled.value.formatTags === "string" ? styled.value.formatTags.trim() : "") || pitch.medium.phrase;
  const treatment = castVariantTreatment(pitch.capture), phaseId = phaseIdFor(binding);
  return castVariantMatches(pitch, rows).flatMap(match => {
    const source = rows.find(row => row.libraryId === match.row.libraryId)!;
    const form = parseCharacterCastForm({ embodiment, form: match.row.castForm!.form, pronoun: match.row.castForm!.pronoun });
    if (!form.ok || !form.value) return [];
    return [{ variantId: idFor("director-asset-variant", `${phaseId}:${match.needIndex}:${match.row.libraryId}`), needIndex: match.needIndex, needs: match.needs, why: match.why,
      name: castVariantName(source.sourceName, pitch.medium.family), sourceCharacterId: match.row.libraryId, sourceName: source.sourceName, letter: pitch.letter,
      family: pitch.medium.family, medium, castForm: form.value, poses: castVariantPoses({ medium, treatment, form: form.value }).map(pose => ({ ...pose })) }];
  });
}

/** The approved picture she is drawn from now, by the Canvas side's own offer: her Full Body, her Front, else her identity source. */
async function variantSource(variant: DirectorAssetVariant, deps: DirectorAssetDependencies): Promise<LabCharacterReferenceOffer | null> {
  const character = await deps.character(variant.sourceCharacterId);
  if (!character) return null;
  return castVariantSourceOffer(await deps.referenceOffers(character));
}
/** What the artist was shown: the prepared words and the exact picture, so a press binds both. */
const variantShaOf = (variant: DirectorAssetVariant, source: { readonly view: string; readonly sha256: string } | null) =>
  sha({ variant, source: source ? { characterId: variant.sourceCharacterId, view: source.view, sha256: source.sha256 } : null });

function labRunStatus(run: LabRunListing | null): { status: DirectorAssetRunStatus; error: string | null } {
  if (!run) return { status: "failed", error: "Its Lab Run is no longer readable." };
  if (run.status === "succeeded") return run.output ? { status: "completed", error: null } : { status: "failed", error: "It finished without a picture." };
  if (run.status === "failed" || run.status === "stopped") return { status: "failed", error: run.lastError ?? (run.status === "stopped" ? "It was stopped." : "It failed.") };
  return { status: run.status === "running" || run.status === "claimed" || run.status === "stopping" ? "rendering" : "queued", error: null };
}
const ACTIVE_RUN = new Set(["admitting", "queued", "claimed", "running", "stopping"]);
function latestStills(runs: readonly DirectorAssetVariantRuns[], variantId: string) {
  return runs.filter(row => row.variantId === variantId && row.purpose === "stills").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1) ?? null;
}
function variantRunsActive(runs: readonly DirectorAssetVariantRuns[], deps: DirectorAssetDependencies) {
  return runs.some(record => record.status === "admitting" || record.runs.some(entry => ACTIVE_RUN.has(deps.labRun(entry.runId)?.status ?? "")));
}
const variantTags = (variant: DirectorAssetVariant, what: string) => ["Director", "cast variant", variant.name.slice(0, 40), what];
function requireVariant(phase: DirectorAssetPhase, variantId: string): DirectorAssetVariant {
  const variant = (phase.variants ?? []).find(row => row.variantId === variantId);
  if (!variant) throw new PlanningError("That character is not one this look needs drawn. Reload its current review.", 409);
  return variant;
}

async function variantReadings(projectId: string, phase: DirectorAssetPhase | null, variants: readonly DirectorAssetVariant[], deps: DirectorAssetDependencies): Promise<DirectorAssetVariantReading[]> {
  if (!variants.length) return [];
  const lanes = await deps.variantLanes();
  const runs = phase ? deps.variantRuns(projectId).filter(row => row.phaseId === phase.phaseId) : [];
  const picks = phase ? deps.variantPicks(projectId).filter(row => row.phaseId === phase.phaseId) : [];
  return Promise.all(variants.map(async (variant): Promise<DirectorAssetVariantReading> => {
    let source: LabCharacterReferenceOffer | null = null, error: string | null = null;
    try { source = await variantSource(variant, deps); } catch (cause) { error = cause instanceof Error ? cause.message : "Her pictures could not be read."; }
    const stills = latestStills(runs, variant.variantId);
    if (!source && !error && !stills) error = `${variant.sourceName} has no approved picture to draw from. Add her Full Body in Canvas first.`;
    const clips = stills ? runs.filter(row => row.purpose === "clips" && row.fromRecordId === stills.recordId) : [];
    if (!error) error = [stills, ...clips].filter(Boolean).at(-1)?.error ?? null;
    const candidates = variant.poses.map((pose, index) => {
      const entry = stills?.runs.find(row => row.index === index) ?? null, run = entry ? deps.labRun(entry.runId) : null;
      const state = entry ? labRunStatus(run) : { status: "idle" as const, error: null };
      const clipEntry = clips.flatMap(record => record.runs.filter(row => row.index === index)).at(-1) ?? null;
      return { index, label: pose.label, instruction: pose.instruction, motion: pose.motion, runId: entry?.runId ?? null, status: state.status,
        ref: state.status === "completed" ? run!.output!.ref : null, artSha256: state.status === "completed" ? run!.output!.sha256 : null, error: state.error,
        clip: clipEntry ? { runId: clipEntry.runId, ...labRunStatus(deps.labRun(clipEntry.runId)) } : null };
    });
    const pick = stills ? picks.filter(row => row.variantId === variant.variantId && row.recordId === stills.recordId && deps.authorized(projectId, row.userMessageId)
      && candidates.some(candidate => candidate.runId === row.runId && candidate.artSha256 === row.artSha256)).at(-1) ?? null : null;
    const link = phase?.links.find(row => row.cardId === variant.variantId) ?? null;
    /* Before a drawing, a press binds the words and today's picture; after it, the pick, clips and official bind what was drawn. */
    const shown = !phase ? null : stills ? stills.variantSha : variantShaOf(variant, source);
    return { variantId: variant.variantId, variantSha: shown, needIndex: variant.needIndex, needs: variant.needs, why: variant.why, name: variant.name,
      sourceName: variant.sourceName, sourceCharacterId: variant.sourceCharacterId, letter: variant.letter, family: variant.family, medium: variant.medium, castForm: variant.castForm,
      source: source ? { view: source.view, authority: source.authority, sha256: source.sha256, ref: source.ref } : null,
      redrawSha: phase && stills && source ? variantShaOf(variant, source) : null,
      stills: { offered: lanes.stills.offered, label: lanes.stills.label, packageId: lanes.stills.packageId, refusal: lanes.stills.refusal }, clips: lanes.clips,
      candidates, selectedRunId: link?.conceptId ?? pick?.runId ?? null, officialId: link?.officialId ?? null, error };
  }));
}

/** The four variant commands: two GPU presses with exact budgets, the artist's pick, and making the pick official. */
async function executeVariantCommand(input: { projectId: string; requestId: string; userMessageId: string },
  command: Extract<DirectorAssetCommand, { kind: "draw-asset-variant" | "animate-asset-variant" | "pick-asset-variant" | "make-asset-variant-official" }>,
  current: Awaited<ReturnType<typeof requirePhase>>, deps: DirectorAssetDependencies) {
  const { project, phase } = current, variant = requireVariant(phase, command.variantId);
  const link = phase.links.find(row => row.cardId === variant.variantId);
  const runs = deps.variantRuns(project.id).filter(row => row.phaseId === phase.phaseId), stills = latestStills(runs, variant.variantId);
  if (command.kind === "make-asset-variant-official" && link) {
    if (link.conceptId !== command.runId || link.sourceArtifactSha256 !== command.artSha256) throw new PlanningError(`${variant.name} is already official from another picture; that identity is preserved.`, 409);
    return { text: `${variant.name} is already an official Canvas character. Nothing was recreated.`, officialId: link.officialId };
  }
  if (link) throw new PlanningError(`${variant.name} is already official; her identity is preserved.`, 409);
  if (command.kind === "draw-asset-variant" || command.kind === "animate-asset-variant") {
    const draw = command.kind === "draw-asset-variant";
    const source = draw ? await variantSource(variant, deps) : null;
    if (draw && !source) throw new PlanningError(`${variant.sourceName} has no approved picture to draw from. Add her Full Body in Canvas first; nothing was drawn.`, 409);
    if (draw ? variantShaOf(variant, source) !== command.variantSha : stills?.variantSha !== command.variantSha)
      throw new PlanningError(`${variant.name}'s words or ${variant.sourceName}'s picture changed since you saw them. Review them again; nothing was queued.`, 409);
    /* A reconnect of the same press replays its record; it never admits again. */
    const recordId = idFor("director-asset-variant-runs", `${project.id}:${input.requestId}`);
    const prior = runs.find(row => row.recordId === recordId);
    if (prior) return { text: `This press is already recorded: ${prior.runs.length} of at most ${prior.maxNewRuns} new Runs queued.` };
    if (variantRunsActive(runs, deps)) throw new PlanningError("This look's character is already being drawn or brought to life. Wait for those Runs, or stop them in the queue, before another press.", 409);
    const lanes = await deps.variantLanes();
    let targets: { index: number; pose: CastVariantPose; run: LabRunListing | null }[];
    if (draw) {
      if (!lanes.stills.offered || !lanes.stills.packageId || !lanes.stills.revisionId) throw new PlanningError(lanes.stills.refusal ?? "No image-edit lane is offered on this machine. Nothing was substituted.", 409);
      targets = variant.poses.map((pose, index) => ({ index, pose, run: null }));
    } else {
      if (!stills) throw new PlanningError(`Draw ${variant.name}'s candidates first; a clip is made from a finished picture.`, 409);
      if (!lanes.clips.offered) throw new PlanningError(lanes.clips.refusal ?? "No Image → Video lane is offered on this machine.", 409);
      const clips = runs.filter(row => row.purpose === "clips" && row.fromRecordId === stills.recordId);
      targets = variant.poses.flatMap((pose, index) => {
        const entry = stills.runs.find(row => row.index === index), run = entry ? deps.labRun(entry.runId) : null;
        const clip = clips.flatMap(record => record.runs.filter(row => row.index === index)).at(-1);
        return run?.status === "succeeded" && run.output && (!clip || labRunStatus(deps.labRun(clip.runId)).status === "failed") ? [{ index, pose, run }] : [];
      });
      if (!targets.length) throw new PlanningError("Every finished candidate already has its clip, or none has finished yet.", 409);
    }
    if (command.maxNewRuns !== targets.length) throw new PlanningError(`This press is exactly ${targets.length} new Run${targets.length === 1 ? "" : "s"}; the budget shown must match it.`, 409);
    const stamp = now();
    let record: DirectorAssetVariantRuns = { schema: "director-asset-variant-runs-v1", recordId, projectId: project.id, phaseId: phase.phaseId, variantId: variant.variantId,
      variantSha: command.variantSha, purpose: draw ? "stills" : "clips", fromRecordId: draw ? null : stills!.recordId,
      requestId: input.requestId, userMessageId: input.userMessageId, maxNewRuns: command.maxNewRuns,
      source: draw ? { characterId: variant.sourceCharacterId, view: source!.view, sha256: source!.sha256 } : stills!.source,
      packageId: draw ? lanes.stills.packageId! : lanes.clips.packageId ?? "", runs: [], status: "admitting", error: null, createdAt: stamp, updatedAt: stamp };
    if (!deps.saveVariantRuns(record)) throw new PlanningError("This press was already recorded; reload it.", 409);
    const settle = (patch: Partial<DirectorAssetVariantRuns>) => { const next = { ...record, ...patch, updatedAt: now() }; if (deps.saveVariantRuns(next, record)) record = next; };
    try {
      const staged = draw ? await deps.stageReference(variant.sourceCharacterId, source!.view, source!.sha256) : null;
      for (const target of targets) {
        let request: unknown;
        if (staged) {
          request = { mode: "image", packageId: lanes.stills.packageId, expectedRevision: lanes.stills.revisionId, prompt: target.pose.instruction, negativePrompt: null,
            inputs: [staged.sha256], slotValues: { width: CAST_VARIANT_CANVAS.width, height: CAST_VARIANT_CANVAS.height }, seeds: [deps.seed()] };
        } else {
          const start = await deps.stageOutput(target.run!);
          const built = await deps.variantClipRequest(start, target.pose.motion, deps.seed());
          if ("refusal" in built) throw new PlanningError(built.refusal, 409);
          request = built.request;
        }
        const admitted = await deps.admitLab(request, variantTags(variant, `${draw ? "candidate" : "clip"} ${target.index + 1}`));
        settle({ runs: [...record.runs, { index: target.index, runId: admitted.runId, seed: admitted.seed, inputSha256: staged?.sha256 ?? "", fromRunId: target.run?.runId ?? null }] });
      }
      settle({ status: "admitted" });
    } catch (error) {
      /* Saved on the record and answered in the conversation: a typed refusal keeps its words (P0 #18). */
      const message = refusalText(error, "The press stopped.", "Queueing a cast variant's Runs failed");
      settle({ status: "stopped", error: `${message} ${record.runs.length} of ${targets.length} were queued; nothing else was retried.` });
      throw new PlanningError(`${message} ${record.runs.length} of ${targets.length} new Runs were queued before it stopped; nothing was retried or substituted.`, 409);
    }
    return draw
      ? { text: `I queued ${targets.length} drawings of ${variant.name}, each from ${variant.sourceName}'s own ${source!.view === "body" ? "Full Body" : source!.view} picture in look ${variant.letter}'s medium, through the existing worker. Nothing is picked or made official until you choose.` }
      : { text: `I queued ${targets.length} short clip${targets.length === 1 ? "" : "s"} of ${variant.name}, one from each finished candidate, through the existing worker. Picking stays yours.` };
  }
  if (!stills || stills.variantSha !== command.variantSha) throw new PlanningError(`Review ${variant.name}'s current candidates again; nothing was picked.`, 409);
  const entry = stills.runs.find(row => row.runId === command.runId), run = entry ? deps.labRun(command.runId) : null;
  if (!entry || run?.status !== "succeeded" || !run.output || run.output.sha256 !== command.artSha256) throw new PlanningError("Pick a finished candidate of this exact drawing.", 409);
  if (command.kind === "pick-asset-variant") {
    deps.saveVariantPick({ schema: "director-asset-variant-pick-v1", projectId: project.id, phaseId: phase.phaseId, variantId: variant.variantId, variantSha: command.variantSha,
      recordId: stills.recordId, runId: command.runId, artSha256: command.artSha256, userMessageId: input.userMessageId, createdAt: now() }, input.requestId);
    return { text: `I recorded your pick: ${variant.name}, candidate ${entry.index + 1}. She is not official yet; making her official is your next press.` };
  }
  const pick = deps.variantPicks(project.id).filter(row => row.phaseId === phase.phaseId && row.variantId === variant.variantId && row.recordId === stills.recordId
    && deps.authorized(project.id, row.userMessageId)).at(-1);
  if (!pick || pick.runId !== command.runId || pick.artSha256 !== command.artSha256) throw new PlanningError(`Pick this exact candidate of ${variant.name} before making her official.`, 409);
  if (phase.links.some(row => row.needIndex === variant.needIndex)) throw new PlanningError("This role of the look already has its character.", 409);
  const derivedFrom: CharacterDerivedFromV1 = { version: 1, characterId: variant.sourceCharacterId, name: variant.sourceName,
    reference: { view: stills.source?.view ?? "", sha256: stills.source?.sha256 ?? "" }, medium: variant.medium, family: variant.family,
    projectId: project.id, labRunId: command.runId, artifactSha256: command.artSha256, createdAt: now() };
  const made = await deps.variantOfficial({ name: variant.name, castForm: variant.castForm, derivedFrom, output: { ref: run.output.ref, sha256: run.output.sha256, byteLength: run.output.byteLength } });
  const character = await deps.character(made.officialId), selected = resolveCharacterSource(character);
  if (selected.status !== "selected" || selected.artifact.artifactSha256 !== command.artSha256)
    throw new PlanningError(`The new character's source differs from the picked picture. Canvas record ${made.officialId} is preserved; nothing was deleted.`, 409);
  const castLink: FilmCastAssetLink = { cardId: variant.variantId, officialId: made.officialId, needIndex: variant.needIndex, conceptId: command.runId,
    sourceArtifactSha256: command.artSha256, decisionMessageId: input.userMessageId, variantOf: variant.sourceCharacterId };
  if (!deps.savePhase({ ...phase, links: [...phase.links, castLink], updatedAt: now() }, phase))
    throw new PlanningError(`${variant.name} was created, but this phase changed. Canvas record ${made.officialId} is preserved; reload it.`, 409);
  return { text: `${variant.name} is a new official Canvas character: candidate ${entry.index + 1}, drawn from ${variant.sourceName}'s own picture, as ${variant.castForm.form} (${variant.castForm.embodiment}). ${variant.sourceName} is unchanged. Next, carry her into look ${variant.letter}.`, officialId: made.officialId };
}

/** Called by the canonical conversation ONLY after recording the exact user turn. */
export async function executeDirectorAssetCommand(input: { projectId: string; requestId: string; userMessageId: string; command: DirectorAssetCommand }, overrides: Partial<DirectorAssetDependencies> = {}) {
  const deps = { ...DEFAULTS, ...overrides }, command = input.command;
  if (!deps.authorized(input.projectId, input.userMessageId)) throw new PlanningError("An explicit recorded project user turn is required for this asset action.", 409);
  if (command.kind === "cancel-asset-candidates") {
    const grant = deps.grants(input.projectId).find(row => row.authorizationId === command.authorizationId);
    if (!grant) throw new PlanningError("That asset authorization does not belong to this project.", 404);
    if (!ACTIVE.has(grant.status)) return { text: `This asset authorization is already ${grant.status}.` };
    if (!deps.saveGrant(patchGrant(grant, { status: "cancelled", error: "Cancelled by the artist." }), grant)) throw new PlanningError("The asset authorization changed. Reload it.", 409);
    for (const member of grant.members) { const job = member.runId ? deps.job(member.runId) : deps.active(member.conceptId); if (sameJob(job, member, input.projectId) && !["succeeded", "failed", "stopped"].includes(job.status)) await deps.kill(job.id); }
    return { text: "I stopped this exact asset candidate budget. Completed images are preserved." };
  }
  const project = await deps.project(input.projectId);
  if (!project) throw new PlanningError("Project not found.", 404);
  if (command.kind === "prepare-assets") {
    const source = await validateBinding(project, command.binding, deps);
    const variants = await variantDefinitions(command.binding, source.story, source.pitch, source.style, deps);
    const existing = deps.phases(project.id).find(row => sameBinding(row.binding, command.binding));
    if (existing) {
      /* A phase prepared before cast variants existed gains them on the artist's next prepare; nothing else moves. */
      if (!existing.variants && variants.length) {
        if (!deps.savePhase({ ...existing, variants, updatedAt: now() }, existing)) throw new PlanningError("The asset phase changed; reload it.", 409);
        return { text: `Look ${source.pitch.letter} needs ${variants.map(row => row.name).join(" and ")}: I prepared ${variants.length === 1 ? "that character" : "them"} to be drawn from their own pictures. No images were generated.`, phaseId: existing.phaseId };
      }
      return { text: "These asset cards are already prepared. No images were generated.", phaseId: existing.phaseId };
    }
    const { people, places } = newStoryAssets(source.story);
    const kept = { people: source.story.content.characters.filter(row => row.libraryId), places: source.story.content.locations.filter(row => row.libraryId) };
    // A story that casts existing library records needs no new card for them; an older story (no library rows) keeps its exact bounds.
    if (!people.length && !kept.people.length || people.length > 2 || !places.length && !kept.places.length || places.length > 4) throw new PlanningError("This asset phase supports one or two new characters and one to four new locations.", 422);
    if (!people.length && !places.length && !variants.length) throw new PlanningError("Every person and place in this story is already in your library, so there are no new assets to prepare.", 409);
    for (const row of kept.people) {
      const record = await deps.character(row.libraryId!);
      if (!record || !swappedIn(project, "characters", row.libraryId!) && record.name.trim().toLowerCase() !== row.name.trim().toLowerCase())
        throw new PlanningError(`“${row.name}” was cast from your library, but that character changed or was removed. Nothing was prepared.`, 409);
    }
    for (const row of kept.places) {
      const record = await deps.location(row.libraryId!);
      if (!record || !swappedIn(project, "locations", row.libraryId!) && record.name.trim().toLowerCase() !== row.name.trim().toLowerCase())
        throw new PlanningError(`“${row.name}” was cast from your library, but that place changed or was removed. Nothing was prepared.`, 409);
    }
    const names = [...people, ...places].map(row => row.name);
    if (new Set(names.map(name => name.trim().toLowerCase())).size !== names.length) throw new PlanningError("New asset names must be distinct.", 422);
    const cards = [
      ...people.map(person => ({ kind: "character" as const, name: person.name, role: person.role, description: person.design, picture: person.design, bibleQuote: person.design })),
      ...places.map(place => ({ kind: "place" as const, name: place.name, role: "Story location", description: place.description, picture: place.description, bibleQuote: place.description })),
    ];
    if (cards.some(card => !card.name.trim() || card.name.length > 60 || card.role.length > 200 || !card.description.trim() || card.description.length > 1200 || card.picture.length > 700))
      throw new PlanningError("A story asset exceeds its existing casting-card text limits. Revise and review the story design; nothing was truncated.", 422);
    if (cards.length && project.storyboardBoard?.casting?.length) throw new PlanningError("Existing casting cards are preserved. Resolve them before preparing a new asset phase.", 409);
    const libraryBefore = await deps.library(), castableBefore = await deps.castable(project);
    if (source.look.inputs["source.cast:"] !== planningDigestSha(libraryBefore) || source.look.inputs["source.castable:"] !== planningDigestSha(castableBefore)) throw new PlanningError("The casting sources changed before preparing the asset phase.", 409);
    /* Only a story with new people or places writes casting cards; a look that needs only a variant writes none. */
    const board = cards.length ? await deps.setCards(project.id, cards, "Exact assets from the explicitly adopted story, inside its accepted Film style.") : project.storyboardBoard ?? null;
    if (cards.length && !board) throw new PlanningError("The board disappeared before its asset cards were saved.", 409);
    const stamp = now(), phase: DirectorAssetPhase = { schema: "director-assets-v1", phaseId: phaseIdFor(command.binding), projectId: project.id,
      binding: command.binding, story: source.story, libraryBefore, castableBefore, boardStyleSha: sha(board?.styleContract ?? null), cardIds: cards.length ? board!.casting!.map(card => card.id) : [],
      links: [], officialPlaces: [], carryForwardArtifactId: null, createdAt: stamp, updatedAt: stamp, ...(variants.length ? { variants } : {}) };
    if (!deps.savePhase(phase)) throw new PlanningError("The asset phase was already recorded; reload its cards.", 409);
    const drawn = new Set(variants.map(row => row.sourceCharacterId));
    const library = [...kept.people.filter(row => !drawn.has(row.libraryId!)), ...kept.places].map(row => row.name);
    const variantText = variants.length ? ` Look ${source.pitch.letter} cannot carry ${variants.map(row => row.sourceName).join(" and ")}'s pictures, so I prepared ${variants.map(row => row.name).join(" and ")} to be drawn from ${variants.length === 1 ? "that character's" : "their"} own approved pictures in its medium; the library ${variants.length === 1 ? "record is" : "records are"} unchanged.` : "";
    return { text: `I prepared ${people.length} new character and ${places.length} new location cards from the adopted story and accepted style.${variantText}${library.length ? ` ${library.join(" and ")} ${library.length === 1 ? "stays" : "stay"} bound to ${library.length === 1 ? "its" : "their"} existing library ${library.length === 1 ? "record" : "records"}; no card or duplicate was made.` : ""} They have no images yet. Authorize a bounded candidate budget, then review and pick each exact image.`, phaseId: phase.phaseId };
  }
  const current = await requirePhase(input.projectId, command.binding, deps), { phase } = current;
  if (command.kind === "draw-asset-variant" || command.kind === "animate-asset-variant" || command.kind === "pick-asset-variant" || command.kind === "make-asset-variant-official")
    return executeVariantCommand(input, command, current, deps);
  if (command.kind === "carry-forward-asset-cast") {
    if (phase.carryForwardArtifactId) return { text: "The identity-link Film Pitch draft already awaits explicit direction review.", artifactId: phase.carryForwardArtifactId };
    const artifact = await deps.carry({ projectId: project.id, phaseId: phase.phaseId, binding: phase.binding, libraryBefore: phase.libraryBefore, castableBefore: phase.castableBefore, links: phase.links });
    if (!deps.savePhase({ ...phase, carryForwardArtifactId: artifact.id, updatedAt: now() }, phase)) throw new PlanningError("The cast-link draft was saved, but its phase changed. Reload the current Film Pitches.", 409);
    return { text: "I saved an unaccepted Film Pitch draft linking only the explicitly adopted new cast. Every A/B/C creative word is preserved and chosen is null. Review and choose a direction before continuing; nothing was accepted automatically.", artifactId: artifact.id };
  }
  if (command.kind === "authorize-asset-candidates" || command.kind === "authorize-asset-batch") {
    const allocations = command.kind === "authorize-asset-batch" ? command.cards.map(row => ({ ...row })) : [{ cardId: command.cardId, cardSha: command.cardSha, candidateCount: command.maxNewRuns }];
    if (!allocations.length || allocations.length > 12 || new Set(allocations.map(row => row.cardId)).size !== allocations.length
      || allocations.some(row => !Number.isSafeInteger(row.candidateCount) || row.candidateCount < 1 || row.candidateCount > 3)
      || allocations.reduce((sum, row) => sum + row.candidateCount, 0) !== command.maxNewRuns || command.maxNewRuns > 12
      || command.engine && !["z-image-turbo", "flux2-klein"].includes(command.engine)) throw new PlanningError("Authorize unique asset cards, one to three candidates each, with an exact total budget of at most twelve new Runs.", 400);
    for (const allocation of allocations) if (requireCard(current.project, phase, allocation.cardId, allocation.cardSha).officialId) throw new PlanningError("This asset is already official; its identity is preserved.", 409);
    if (!storyboardBoardStyleContract(current.project.storyboardBoard ?? {} as never)) throw new PlanningError("The accepted direction needs its real Film style on Board before drawing new people and places in it.", 409);
    /* A phase prepared before its style reached the Board binds that style at its first card drawing; from then on any change is refused. */
    if (phase.boardStyleSha === sha(null) && !deps.savePhase({ ...phase, boardStyleSha: sha(current.project.storyboardBoard?.styleContract ?? null), updatedAt: now() }, phase))
      throw new PlanningError("The asset phase changed while its style was bound. Reload it.", 409);
    const id = idFor("director-asset-budget", `${project.id}:${input.requestId}`), prior = deps.grants(project.id).find(row => row.authorizationId === id);
    if (prior) {
      if (sha(prior.cards) !== sha(allocations) || prior.maxNewRuns !== command.maxNewRuns || command.engine && prior.engine !== command.engine) throw new PlanningError("This request already records a different asset budget. Reload it.", 409);
      return { text: `This asset budget is recorded: ${prior.usedRuns}/${prior.maxNewRuns} new Runs committed.`, authorizationId: id };
    }
    if (deps.grants(project.id).some(row => ACTIVE.has(row.status))) throw new PlanningError("An asset candidate budget is already active; wait or stop it before another.", 409);
    const members: Member[] = [];
    let engine = command.engine;
    for (const allocation of allocations) {
      const prepared = await deps.candidates(project.id, allocation.cardId, { engine, redraw: false });
      engine ??= prepared.engine;
      if (engine !== prepared.engine || prepared.conceptIds.length < allocation.candidateCount) throw new PlanningError("The prepared candidates do not match the exact authorized engine and count.", 409);
      const live = await deps.project(project.id);
      if (!live) throw new PlanningError("The project disappeared.", 404);
      requireCard(live, phase, allocation.cardId, allocation.cardSha);
      for (const conceptId of prepared.conceptIds.slice(0, allocation.candidateCount)) {
        const concept = live.storyboardBoard?.concepts?.find(row => row.id === conceptId);
        if (!concept) throw new PlanningError("A prepared candidate is missing.", 409);
        members.push({ cardId: allocation.cardId, conceptId, sourceSha: conceptSha(project.id, concept), runId: null, charged: false, admissionStartedAt: null, completed: false });
      }
    }
    const stamp = now(), grant: DirectorAssetAuthorization = { schema: "director-asset-authorization-v1", authorizationId: id, projectId: project.id, phaseId: phase.phaseId,
      requestId: input.requestId, userMessageId: input.userMessageId, binding: phase.binding, cardId: allocations.length === 1 ? allocations[0].cardId : "*", cardSha: allocations.length === 1 ? allocations[0].cardSha : sha(allocations), cards: allocations, maxNewRuns: command.maxNewRuns,
      engine: engine!, authorizationSha: "", status: "ready", usedRuns: 0, members, error: null, createdAt: stamp, updatedAt: stamp };
    grant.authorizationSha = grantIdentity(grant);
    if (!deps.saveGrant(grant)) throw new PlanningError("This asset budget was already recorded.", 409);
    await deps.wake();
    return { text: `I recorded one budget of at most ${grant.maxNewRuns} new candidate images across ${allocations.length} asset cards. Current matching images are reused without consuming it. The existing worker draws serially; no candidate is selected or made official automatically.`, authorizationId: id };
  }
  const card = requireCard(current.project, phase, command.cardId, command.cardSha);
  if (deps.grants(project.id).some(row => row.cards.some(allocation => allocation.cardId === card.id) && ACTIVE.has(row.status))) throw new PlanningError("Wait for this asset's candidate budget to finish or stop it before selecting an image.", 409);
  const selected = await exactCandidate(current.project, card, command.conceptId, command.artSha256, deps);
  if (command.kind === "pick-asset-candidate") {
    if (card.officialId) throw new PlanningError("This identity is already official.", 409);
    await deps.pick(project.id, card.id, command.conceptId);
    deps.savePick({ schema: "director-asset-pick-v1", projectId: project.id, phaseId: phase.phaseId, cardId: card.id, cardSha: command.cardSha,
      conceptId: command.conceptId, runId: selected.art.runId, artSha256: selected.identity.sha256, userMessageId: input.userMessageId, createdAt: now() }, input.requestId);
    return { text: `I recorded your exact candidate pick for ${card.name}. It is not official yet; adopting it is a separate explicit action.` };
  }
  const review = deps.picks(project.id).find(row => row.phaseId === phase.phaseId && row.cardId === card.id && row.cardSha === command.cardSha && row.conceptId === command.conceptId && row.artSha256 === command.artSha256 && deps.authorized(project.id, row.userMessageId));
  const reference = current.references.get(card.id);
  if ((!review && !reference) || card.proofConceptId !== command.conceptId) throw new PlanningError("Explicitly pick and review this exact current candidate before making it official.", 409);
  let form = null;
  if (card.kind === "character") {
    const parsed = parseCharacterCastForm(command.castForm);
    const need = Number.isSafeInteger(command.pitchNeedIndex) ? current.pitch.cast[command.pitchNeedIndex!] : null;
    if (!parsed.ok || !parsed.value || !need || !("needs" in need) || current.pitch.castForm === "nobody"
      || !MEDIUM_CASTS[current.pitch.medium.family].includes(current.pitch.castForm)
      || !mediumSupportsCharacterEmbodiment(current.pitch.medium.family, parsed.value.embodiment)
      || phase.links.some(row => row.needIndex === command.pitchNeedIndex && row.cardId !== card.id)) throw new PlanningError("Review the new character's form and explicitly assign it to one unfilled need of this chosen direction.", 422);
    form = parsed.value;
  } else if (command.castForm !== undefined || command.pitchNeedIndex !== undefined) throw new PlanningError("A location does not carry a character form or cast need.", 400);
  let createdId: string | null = null;
  try {
    const outcome = reference ? { outcome: "already-official" as const, officialId: reference.officialId } : await deps.official({ projectId: project.id, cardId: card.id }, {
      readBytes: async ref => (await readExactLocalArtifactBytes(ref, selected.identity)).bytes,
      createCharacter: async value => { const record = await createCharacter(value); createdId = record.id; return record; },
      createLocation: async value => { const record = await createLocation(value); createdId = record.id; return record; },
      markOfficial: async (p, c, id) => {
        createdId = id;
        const board = await markStoryboardCastingCardOfficial(p, c, id, { proofConceptId: command.conceptId, updatedAt: card.updatedAt });
        if (!board) throw new PlanningError(`New Canvas record ${id} is preserved but remains unbound because its reviewed card changed.`, 409);
        return board;
      },
    });
    if (outcome.outcome !== "created" && outcome.outcome !== "already-official") throw new PlanningError(`The asset was not made official: ${outcome.outcome}.`, 409);
    createdId = outcome.officialId;
    if (card.kind === "character") {
      await deps.updateCharacter(outcome.officialId, { castForm: form! });
      const character = await deps.character(outcome.officialId), source = resolveCharacterSource(character);
      if (source.status !== "selected" || source.artifact.artifactSha256 !== command.artSha256) throw new PlanningError("The official character's Source Artifact differs from the reviewed candidate.", 409);
      const link: FilmCastAssetLink = { cardId: card.id, officialId: outcome.officialId, needIndex: command.pitchNeedIndex!, conceptId: command.conceptId,
        sourceArtifactSha256: command.artSha256, decisionMessageId: input.userMessageId };
      if (!deps.savePhase({ ...phase, links: [...phase.links.filter(row => row.cardId !== card.id), link], updatedAt: now() }, phase)) throw new PlanningError("The identity was created, but its asset phase changed. Reload its recorded source.", 409);
    } else {
      const location = await deps.location(outcome.officialId), identity = location?.image ? await deps.identify(location.image) : null;
      if (identity?.sha256 !== command.artSha256) throw new PlanningError("The official location image differs from the reviewed candidate.", 409);
      const link = { cardId: card.id, officialId: outcome.officialId, conceptId: command.conceptId, sha256: command.artSha256, decisionMessageId: input.userMessageId };
      if (!deps.savePhase({ ...phase, officialPlaces: [...phase.officialPlaces.filter(row => row.cardId !== card.id), link], updatedAt: now() }, phase)) throw new PlanningError("The location was created, but its phase changed. Reload its exact image binding.", 409);
    }
    return { text: reference ? `${card.name}'s existing official image and identity are preserved. I recorded your explicit ${card.kind === "character" ? "form and story-role review" : "location reference review"}; no asset was recreated.`
      : `${card.name} is a new official Canvas ${card.kind === "character" ? "character with the reviewed hash-bound Source Artifact" : "location with the reviewed exact establishing image frozen to this project"}. Earlier records and candidates are preserved.`, officialId: outcome.officialId };
  } catch (error) {
    if (createdId) throw new PlanningError(`${refusalText(error, "Asset adoption stopped.", "Adopting a Director asset failed")} Canvas record ${createdId} is preserved; no automatic deletion or replacement was attempted.`, 409);
    throw error;
  }
}

/** Explicit extra generation authority does not revive failed, cancelled or refused work. */
export async function extendDirectorAssetBudget(input:Omit<DirectorExecutionBudgetIncrementInput,"kind">,overrides:Partial<DirectorAssetDependencies>={}) {
  const deps={...DEFAULTS,...overrides},grant=deps.grants(input.projectId).find(row=>row.authorizationId===input.authorizationId);
  if(!grant||grant.projectId!==input.projectId||grant.authorizationSha!==input.authorizationSha)throw new PlanningError("The exact asset authorization source changed.",409);
  const replay=deps.budget(grant).increments.find(row=>row.requestId===input.requestId);
  if(replay){if(replay.userMessageId!==input.userMessageId||replay.additionalNewRuns!==input.additionalNewRuns)throw new PlanningError("This request already records a different increment.",409);if(grant.status!=="budget-exhausted")return {text:"This exact asset budget increment is already recorded.",authorizationId:grant.authorizationId};}
  if(grant.status!=="budget-exhausted"||!grant.members.some(member=>!member.completed&&!member.charged))throw new PlanningError("Only an exhausted asset group with outstanding targets can resume; failed, refused and cancelled work stays stopped.",409);
  const {project,phase}=await requirePhase(grant.projectId,grant.binding,deps);
  for(const allocation of grant.cards)requireCard(project,phase,allocation.cardId,allocation.cardSha);
  if(grant.members.some(member=>{const concept=project.storyboardBoard?.concepts?.find(row=>row.id===member.conceptId);return !concept||conceptSha(project.id,concept)!==member.sourceSha;}))throw new PlanningError("An authorized asset target changed; review a fresh scope.",409);
  deps.increment({...input,kind:"assets"});
  if(!deps.saveGrant(patchGrant(grant,{status:"ready",error:null}),grant))throw new PlanningError("The asset group changed while its increment was recorded. Reload the exact grant.",409);
  await deps.wake();
  return {text:`I recorded ${input.additionalNewRuns} additional new Runs for the same outstanding asset targets. Original limits and history are preserved.`,authorizationId:grant.authorizationId};
}

/** Existing GPU worker calls this bounded reconciliation step. No new timer,
 * claim loop or direct Comfy submission; one outstanding child per grant. */
export async function advanceDirectorAssetAuthorizations(stillOwnsWorker: () => boolean, overrides: Partial<DirectorAssetDependencies> = {}): Promise<void> {
  const deps = { ...DEFAULTS, ...overrides };
  for (const original of deps.grants().filter(row => ACTIVE.has(row.status))) {
    if (!stillOwnsWorker()) return;
    let grant = deps.grants(original.projectId).find(row => row.authorizationId === original.authorizationId);
    if (!grant || !ACTIVE.has(grant.status)) continue;
    const stop = (status: string, error: string | null) => { if (stillOwnsWorker()) deps.saveGrant(patchGrant(grant!, { status, error }), grant); };
    try {
      if (!deps.authorized(grant.projectId, grant.userMessageId)) throw new PlanningError("The exact recorded asset authority is unavailable.", 409);
      const { project, phase } = await requirePhase(grant.projectId, grant.binding, deps);
      for (const allocation of grant.cards) requireCard(project, phase, allocation.cardId, allocation.cardSha);
      for (let index = 0; index < grant.members.length; index++) {
        let member = grant.members[index];
        const allocation = grant.cards.find(row => row.cardId === member.cardId);
        const card = allocation ? requireCard(project, phase, allocation.cardId, allocation.cardSha) : null;
        const concept = project.storyboardBoard?.concepts?.find(row => row.id === member.conceptId);
        if (!card?.candidateConceptIds?.includes(member.conceptId) || !concept || conceptSha(project.id, concept) !== member.sourceSha) throw new PlanningError("An authorized asset candidate changed before its Run.", 409);
        const update = (patch: Partial<Member>, changes: Partial<DirectorAssetAuthorization> = {}) => {
          const next = patchGrant(grant!, { ...changes, members: grant!.members.map((row, at) => at === index ? { ...row, ...patch } : row) });
          if (!stillOwnsWorker() || !deps.saveGrant(next, grant)) return false;
          grant = next; member = next.members[index]; return true;
        };
        if (member.completed) continue;
        const active = deps.active(member.conceptId), known = member.runId ? deps.job(member.runId) : active;
        if (sameJob(known, member, grant.projectId)) {
          if (["admitting", "queued", "claimed", "running"].includes(known.status)) { update({ runId: known.id }, { status: "running" }); break; }
          if (known.status !== "succeeded") { stop(workflowPackageTerminalKind(known.result) === WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND ? "guardian-refused" : "failed", known.lastError ?? "Asset candidate stopped. No automatic retry was admitted."); break; }
        }
        if (concept.art && !concept.artRunId && concept.art.sourceSha256 === member.sourceSha
          && (!member.runId || concept.art.runId === member.runId)) {
          await deps.identify(concept.art.ref);
          if (!update({ completed: true, runId: concept.art.runId }, { status: "ready" })) break;
          continue;
        }
        if (member.admissionStartedAt) {
          const latest = deps.latest(member.conceptId);
          if (sameJob(latest, member, grant.projectId) && latest.createdAt >= member.admissionStartedAt) { update({ runId: latest.id }, { status: "running" }); break; }
          stop("blocked", "An interrupted asset admission has no matching recorded Run. No duplicate was submitted."); break;
        }
        if (grant.usedRuns >= deps.budget(grant).effectiveMaxNewRuns) { stop("budget-exhausted", "The explicitly authorized new-image budget is exhausted; drawn candidates are preserved."); break; }
        if (!update({ charged: true, admissionStartedAt: now() }, { usedRuns: grant.usedRuns + 1, status: "admitting" })) break;
        const permitted = () => stillOwnsWorker() && deps.authorized(grant!.projectId, grant!.userMessageId)
          && deps.grants(grant!.projectId).some(row => row.authorizationId === grant!.authorizationId && row.authorizationSha === grant!.authorizationSha && row.status === "admitting");
        const runId = await deps.admit(grant.projectId, member.conceptId, permitted);
        if (runId && permitted()) update({ runId }, { status: "running" });
        break;
      }
      if (grant.members.every(row => row.completed)) stop("completed", null);
    } catch (error) {
      const current = deps.grants(original.projectId).find(row => row.authorizationId === original.authorizationId);
      if (current && ACTIVE.has(current.status) && stillOwnsWorker()) deps.saveGrant(patchGrant(current, { status: "blocked", error: error instanceof Error ? error.message : "Asset development stopped." }), current);
    }
  }
}

/** Durable read only. Looking, refreshing and reconnecting admit nothing. */
export async function readDirectorAssets(projectId: string, overrides: Partial<DirectorAssetDependencies> = {}): Promise<DirectorAssetReading> {
  const deps = { ...DEFAULTS, ...overrides }, project = await deps.project(projectId);
  const empty: DirectorAssetReading = { binding: null, phaseId: null, cards: [], castNeeds: [], authorizations: [], carryForwardArtifactId: null, error: null };
  if (!project) return { ...empty, error: "Project not found." };
  let phase = deps.phases(projectId).at(-1);
  if (!phase) {
    /* An open need of the chosen look is said out loud when nothing can be prepared for it (the Film next step reads it). */
    const accepted = deps.accepted(projectId, "film.look", ""), parsedLook = accepted ? parseFilmLookV1(accepted.content) : null;
    const needs = parsedLook?.ok ? parsedLook.value.pitches.find(row => row.letter === parsedLook.value.chosen)?.cast.some(member => "needs" in member) ?? false : false;
    try {
      const story = await deps.story(project), look = deps.accepted(projectId, "film.look", ""), style = deps.accepted(projectId, "film.design.style", "");
      if (!look || !style) return empty;
      const binding: DirectorAssetBinding = { projectId, storyMessageId: story.binding.messageId, storyContentSha: story.binding.contentSha, sourceSha: directorStorySourceSha(project),
        lookArtifactId: look.id, lookContentSha: look.contentSha, lookInputsSha: look.inputsSha, styleArtifactId: style.id, styleContentSha: style.contentSha, styleInputsSha: style.inputsSha };
      // Nothing new to develop when every adopted person and place is an existing library record the look can carry.
      const fresh = newStoryAssets(story);
      if (!fresh.people.length && !fresh.places.length && !needs) return empty;
      const source = await validateBinding(project, binding, deps);
      const variants = await variantDefinitions(binding, source.story, source.pitch, source.style, deps);
      if (!fresh.people.length && !fresh.places.length && !variants.length) {
        /* Say which: a library character whose form was never recorded cannot be matched to the medium; anything else is the Director's to hear. */
        const unformed: string[] = [];
        for (const row of source.story.content.characters) if (row.libraryId && !(await deps.character(row.libraryId))?.castForm) unformed.push(row.name);
        return { ...empty, unavailable: unformed.length
          ? `Record what ${unformed.join(" and ")} ${unformed.length === 1 ? "is" : "are"} in Canvas (a woman, a man, a being of light…), so the Director can tell whether this look can carry them, or tell the Director who the look needs.`
          : "The chosen look needs a character that is neither new in your story nor in your library. Tell the Director who it should be." };
      }
      return { ...empty, binding, ...(variants.length ? { variants: await variantReadings(projectId, null, variants, deps) } : {}) };
    } catch (cause) { return needs ? { ...empty, unavailable: cause instanceof Error ? cause.message : "The accepted story, look and style could not be read." } : empty; }
  }
  let error: string | null = null, references = new Map<string, OfficialReference>();
  try { references = (await validateBinding(project, phase.binding, deps, phase)).references; } catch (cause) { error = cause instanceof Error ? cause.message : "This asset phase's source changed."; }
  const picks = deps.picks(projectId);
  const cards = await Promise.all(phase.cardIds.map(async cardId => {
    const card = project.storyboardBoard?.casting?.find(row => row.id === cardId);
    if (!card) return null;
    const candidates = await Promise.all((card.candidateConceptIds ?? []).map(async (conceptId, index): Promise<DirectorAssetCandidateReading> => {
      const concept = project.storyboardBoard?.concepts?.find(row => row.id === conceptId), job = deps.active(conceptId);
      const sourceSha = concept ? conceptSha(projectId, concept) : "";
      let identity: { sha256: string; byteLength: number } | null = null, error = concept?.renderError ?? null;
      if (concept?.art && concept.art.sourceSha256 === sourceSha) try { identity = await deps.identify(concept.art.ref); } catch { error = "The candidate's image bytes are unavailable."; }
      return { conceptId, index, runId: job?.id ?? concept?.art?.runId ?? concept?.lastRunId ?? null,
        status: job ? job.status === "running" ? "rendering" : "queued" : identity ? "completed" : error ? "failed" : "idle",
        ref: identity ? concept!.art!.ref : null, sourceSha, artSha256: identity?.sha256 ?? null, byteLength: identity?.byteLength ?? null, error };
    }));
    const castLink = phase!.links.find(row => row.cardId === card.id), official = castLink ?? phase!.officialPlaces.find(row => row.cardId === card.id);
    const reference = references.get(card.id);
    const storyCharacters = phase!.story.content.characters.filter(person => person.name.toLowerCase() === card.name.toLowerCase());
    const proposedForm = storyCharacters.length === 1 ? parseCharacterCastForm(storyCharacters[0].castForm) : null;
    return { cardId: card.id, cardSha: directorAssetCardSha(card), kind: card.kind, name: card.name, role: card.role, description: card.description, picture: card.picture,
      ...(card.kind === "character" ? { proposedCastForm: proposedForm?.ok ? proposedForm.value : null } : {}),
      officialId: card.officialId, selectedConceptId: card.proofConceptId,
      reviewed: !!reference || picks.some(row => row.cardId === card.id && row.cardSha === directorAssetCardSha(card) && row.conceptId === card.proofConceptId
        && candidates.some(candidate => candidate.conceptId === row.conceptId && candidate.artSha256 === row.artSha256)),
      sourceArtifactSha256: reference?.sha256 ?? (official ? "sourceArtifactSha256" in official ? official.sourceArtifactSha256 : official.sha256 : null),
      castLinked: !!reference && !!castLink && castLink.officialId === reference.officialId && castLink.conceptId === card.proofConceptId && castLink.sourceArtifactSha256 === reference.sha256, candidates };
  }));
  const authorizations = deps.grants(projectId).map(grant => ({ authorizationId: grant.authorizationId,authorizationSha:grant.authorizationSha,cardId: grant.cardId, cards: grant.cards.map(row => ({ cardId: row.cardId, candidateCount: row.candidateCount })), status: grant.status, maxNewRuns: grant.maxNewRuns,
    additionalNewRuns:deps.budget(grant).additionalNewRuns,effectiveMaxNewRuns:deps.budget(grant).effectiveMaxNewRuns,remainingNewRuns:deps.budget(grant).remainingNewRuns,
    usedRuns: grant.usedRuns, completedImages: grant.members.filter(row => row.completed).length, reusedImages: grant.members.filter(row => row.completed && !row.charged).length,
    activeRunIds: grant.members.flatMap(member => { const job = member.runId ? deps.job(member.runId) : deps.active(member.conceptId); return sameJob(job, member, projectId) && ["admitting", "queued", "claimed", "running"].includes(job.status) ? [job.id] : []; }), error: grant.error }));
  const look = parseFilmLookV1(deps.artifact(phase.binding.lookArtifactId)?.content);
  const chosen = look.ok ? look.value.pitches.find(row => row.letter === look.value.chosen) : null;
  const castNeeds = chosen?.cast.flatMap((member, index) => {
    if (!("needs" in member)) return [];
    const matches = phase.story.content.characters.filter(person => person.name.trim().toLowerCase() === member.needs.trim().toLowerCase());
    const form = matches.length === 1 ? parseCharacterCastForm(matches[0].castForm) : null;
    return [{ index, needs: member.needs, why: member.why, embodiment: form?.ok && form.value ? form.value.embodiment : chosen.castForm,
      linkedTo: phase.links.find(row => row.needIndex === index)?.officialId ?? null }];
  }) ?? [];
  const variants = await variantReadings(projectId, phase, phase.variants ?? [], deps);
  return { binding: phase.binding, phaseId: phase.phaseId, cards: cards.filter((row): row is NonNullable<typeof row> => row !== null), castNeeds, authorizations, carryForwardArtifactId: phase.carryForwardArtifactId, error,
    ...(variants.length ? { variants } : {}) };
}
