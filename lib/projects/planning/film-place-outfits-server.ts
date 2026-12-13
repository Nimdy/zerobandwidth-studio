import "server-only";

import { randomInt, randomUUID } from "node:crypto";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { BrainError, brainChat } from "@/lib/brain/client";
import { extractJson, filmPlaceOutfitMessages, filmPlaceOutfitSuggestion, rollPlaceOutfitDirection, type ChatMsg, type FilmPlaceOutfitContext } from "@/lib/brain/prompts";
import { filmStillWords } from "@/lib/director/film-still-step";
import { instructionParagraphs } from "@/lib/projects/artist-still-direction";
import { previewStillDirection, projectStillDirection, StillDirectionError } from "@/lib/projects/artist-still-direction-server";
import { addApprovedOutfitLook, getCharacter } from "@/lib/projects/character-store";
import { characterTextError } from "@/lib/projects/character-text";
import { DestructiveMaintenanceBusyError, withLibrarySourceMutationMaintenance } from "@/lib/projects/destructive-admission";
import { filmPlaceOutfitLabel, filmOutfitTextRefusal, filmPlaceSeason, tidyGarments } from "@/lib/projects/film-outfit-words";
import {
  FILM_OUTFIT_PREVIEW_EVIDENCE_EPOCH, FILM_OUTFIT_PREVIEW_RESOURCE_TYPE, createFilmOutfitPreviewPayload, filmOutfitPreviewImageSlot,
  filmOutfitPreviewPackageFor, filmOutfitPreviewRunInputPlans, filmOutfitPreviewSourceSha256, parseFilmOutfitPreviewSourceSnapshot,
} from "@/lib/projects/film-outfit-preview-workflow-package-contract";
import { activateWorkflowPackageJob, activeWorkflowPackageJobForResource, createWorkflowPackageJobAdmitting, failWorkflowPackageJobAdmission, getJob, type JobRecord } from "@/lib/projects/gpu-job-store";
import { listLocations } from "@/lib/projects/location-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { PROJECT_KEYFRAME_MAX_SEED } from "@/lib/projects/project-keyframe-workflow-package-contract";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { defaultStillEngineOn, stillEngineHardwareRefusal, stillEngineLabel, type StillEngine } from "@/lib/projects/still-engine";
import { claimFilmOutfitPreview, getProject, setFilmOutfit } from "@/lib/projects/store";
import type { Character, CharacterLookImageProvenance, ComfyRef, FilmOutfitPreviewV1, FilmOutfitV1, Project, Shot } from "@/lib/projects/types";
import { assertWorkflowPackageJobPayloadMatchesCompilationModelManifest } from "@/lib/projects/workflow-package-job-contract";
import { discardUnregisteredWorkflowPackageRunInputBundle, registerWorkflowPackageRunInputBundleInCurrentTransaction, stageWorkflowPackageRunInput } from "@/lib/projects/workflow-package-run-inputs";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION } from "@/lib/receipts/types";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { currentAcceptedPlanningArtifact } from "./artifact-store";
import { parseFilmPlaceV1 } from "./film-design";
import { refusalText } from "@/lib/server/refusal-text";
import { acceptedFilmPitch } from "./film-design-server";
import { filmPlaceHome } from "./film-place-home-server";
import { FILM_ARTIFACT_KINDS } from "./film-types";

/**
 * OUTFITS BY PLACE (owner, 2026-12-06: "based on the location make a recommendation for the outfit to be added and show
 * the preview and also make sure if approved for use it saves to the chars canvas"). For one cast person: every place of
 * the film's chosen look where that person is a shot's one cast member, with what the place is (season, setting, light,
 * picture), the outfit set there, and the latest preview. Three doors act on a place: the Director's suggestion (the CPU
 * brain, nothing written), one preview still (the guarded worker, receipted, never a shot's still) and the approval (a
 * Look on her Canvas, then the place's outfit naming it). Stills already accepted keep their words.
 */
export class FilmPlaceOutfitError extends Error {
  readonly status: number;
  constructor(message: string, status = 409) { super(message); this.name = "FilmPlaceOutfitError"; this.status = status; }
}

export type FilmOutfitPreviewPhase = "queued" | "drawing" | "done" | "failed";
export interface FilmPlaceOutfitPlaceV1 {
  readonly placeId: string;
  readonly name: string;
  readonly season: string | null;
  /** "Spring · Fjord of Sildal": the row's title and the name an approved outfit's Look is saved under. */
  readonly label: string;
  readonly setting: "interior" | "exterior" | null;
  readonly timeOfDay: string | null;
  readonly placeLine: string | null;
  readonly picture: ComfyRef | null;
  /** This person's shots here where they are the one cast member, in film order. */
  readonly shotIds: readonly string[];
  readonly outfit: FilmOutfitV1 | null;
  readonly preview: (FilmOutfitPreviewV1 & { readonly phase: FilmOutfitPreviewPhase }) | null;
}
export interface FilmPlaceOutfitCardV1 {
  readonly characterId: string;
  readonly name: string;
  readonly pronoun: string | null;
  readonly looks: readonly { readonly id: string; readonly name: string; readonly description: string; readonly image: ComfyRef | null }[];
  readonly filmOutfit: FilmOutfitV1 | null;
  readonly places: readonly FilmPlaceOutfitPlaceV1[];
}

interface PlaceFacts {
  readonly row: FilmPlaceOutfitPlaceV1;
  readonly light: string | null;
  readonly palette: readonly string[];
}

function previewPhase(preview: FilmOutfitPreviewV1, active: (id: string) => JobRecord | null): FilmOutfitPreviewPhase {
  if (preview.image) return "done";
  if (preview.error) return "failed";
  const job = active(preview.id);
  return !job ? "failed" : job.status === "claimed" || job.status === "running" ? "drawing" : "queued";
}

async function readCard(projectId: string, characterId: string, active: (id: string) => JobRecord | null = (id) => activeWorkflowPackageJobForResource(FILM_OUTFIT_PREVIEW_RESOURCE_TYPE, id)) {
  const project = await getProject(projectId);
  if (!project) throw new FilmPlaceOutfitError("Project not found.", 404);
  const character = await getCharacter(characterId);
  const cast = new Set([...Object.keys(project.castDescriptors ?? {}), ...project.shots.flatMap((shot) => shot.castMemberIds ?? [])]);
  if (!character || !cast.has(characterId)) throw new FilmPlaceOutfitError("This person is not cast in this film.", 404);
  const pitch = acceptedFilmPitch(project);
  const panels = new Map((project.storyboardBoard?.panels ?? []).map((panel) => [panel.id, panel]));
  const alone = [...project.shots].sort((a, b) => a.index - b.index)
    .filter((shot) => (shot.castMemberIds ?? []).length === 1 && shot.castMemberIds![0] === characterId);
  const placeOf = (shot: Shot) => (shot.storyboardPanelId ? panels.get(shot.storyboardPanelId)?.plan?.placeId : null) ?? null;
  const locations = pitch ? await listLocations() : [];
  const facts: PlaceFacts[] = [];
  for (const place of pitch?.places ?? []) {
    const shotIds = alone.filter((shot) => placeOf(shot) === place.id).map((shot) => shot.id);
    if (!shotIds.length) continue;
    const designed = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.place, place.id);
    const parsed = designed ? parseFilmPlaceV1(designed.content) : null;
    const design = parsed?.ok ? parsed.value : null;
    const locationId = await filmPlaceHome(project, place).catch(() => undefined);
    const season = filmPlaceSeason([place.name, place.oneLine, place.paletteGroup,
      ...(pitch!.story.filter((scene) => scene.placeIds.includes(place.id)).map((scene) => scene.intention)),
      ...(pitch!.keyFrames.filter((frame) => frame.placeId === place.id).map((frame) => frame.words))]);
    const preview = project.filmOutfitPreviews?.[characterId]?.[place.id] ?? null;
    facts.push({
      row: {
        placeId: place.id, name: place.name, season, label: filmPlaceOutfitLabel(season, place.name),
        setting: design?.setting ?? place.setting ?? null, timeOfDay: design?.timeOfDay ?? place.timeOfDay ?? null, placeLine: place.oneLine || null,
        picture: locations.find((location) => location.id === locationId)?.image ?? null, shotIds,
        outfit: project.filmPlaceOutfits?.[characterId]?.[place.id] ?? null,
        preview: preview ? { ...preview, phase: previewPhase(preview, active) } : null,
      },
      light: design?.practicalLights.length ? design.practicalLights.join(", ") : null,
      palette: pitch!.palette.filter((colour) => colour.group === place.paletteGroup).map((colour) => colour.name),
    });
  }
  const card: FilmPlaceOutfitCardV1 = {
    characterId, name: project.castDescriptors?.[characterId]?.name ?? character.name, pronoun: character.castForm?.pronoun ?? null,
    looks: (character.looks ?? []).map((look) => ({ id: look.id, name: look.name, description: look.description, image: look.image ?? null })),
    filmOutfit: project.filmOutfits?.[characterId] ?? null, places: facts.map((fact) => fact.row),
  };
  return { project, character, pitch, card, facts };
}

/** The card the Still step draws for one person. A read. */
export async function filmPlaceOutfitCard(projectId: string, characterId: string): Promise<FilmPlaceOutfitCardV1> {
  return (await readCard(projectId, characterId)).card;
}

function requestOf(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new FilmPlaceOutfitError("A request object is required.", 400);
  const body = raw as Record<string, unknown>;
  const unknown = Object.keys(body).find((key) => !keys.includes(key));
  if (unknown) throw new FilmPlaceOutfitError(`Unknown field ${unknown}.`, 400);
  if (typeof body.characterId !== "string" || !body.characterId || typeof body.placeId !== "string" || !body.placeId) {
    throw new FilmPlaceOutfitError("characterId and placeId are required.", 400);
  }
  return body;
}
async function readPlace(projectId: string, body: Record<string, unknown>) {
  const read = await readCard(projectId, body.characterId as string);
  const fact = read.facts.find((row) => row.row.placeId === body.placeId);
  if (!fact) throw new FilmPlaceOutfitError("That place is not one where this person is a shot's one cast member in this film.", 409);
  return { ...read, fact };
}

/** What the brain is told about one place: the person's form only, the place, and the film's look. Never a name. */
export function filmPlaceOutfitContext(character: Pick<Character, "castForm">, pitch: { readonly medium: { readonly phrase: string }; readonly worldSentence: string },
  fact: PlaceFacts, direction: string, avoid: string | null): FilmPlaceOutfitContext {
  return {
    form: character.castForm?.form?.trim() || "a person", place: fact.row.name, season: fact.row.season, setting: fact.row.setting,
    timeOfDay: fact.row.timeOfDay, placeLine: fact.row.placeLine, light: fact.light, medium: pitch.medium.phrase || null,
    world: pitch.worldSentence || null, palette: fact.palette, direction, avoid,
  };
}

export interface FilmPlaceOutfitSuggestDependencies {
  chat(messages: ChatMsg[], options: { json: true; maxTokens: number; temperature: number }): Promise<string>;
  random(): number;
}
const SUGGEST_DEFAULTS: FilmPlaceOutfitSuggestDependencies = { chat: (messages, options) => brainChat(messages, options), random: Math.random };

/**
 * THE DIRECTOR'S OUTFIT FOR ONE PLACE, from the CPU brain: one line of garments and why. Nothing is written; the artist
 * previews, edits or approves it. "Another suggestion" is the same call with the outfit on screen as `avoid` and a new
 * rolled direction. A reply naming the person or the place, or copying the place's colours, is asked again once.
 */
export async function suggestFilmPlaceOutfit(projectId: string, raw: unknown, overrides: Partial<FilmPlaceOutfitSuggestDependencies> = {}) {
  const dependencies = { ...SUGGEST_DEFAULTS, ...overrides };
  const body = requestOf(raw, ["characterId", "placeId", "avoid"]);
  if (body.avoid !== undefined && body.avoid !== null && (typeof body.avoid !== "string" || body.avoid.length > 400)) throw new FilmPlaceOutfitError("avoid is the outfit shown now.", 400);
  const { character, pitch, card, fact } = await readPlace(projectId, body);
  const direction = rollPlaceOutfitDirection(dependencies.random);
  const messages = filmPlaceOutfitMessages(filmPlaceOutfitContext(character, pitch!, fact, direction, typeof body.avoid === "string" && body.avoid.trim() ? body.avoid.trim() : null));
  let last = "The suggestion could not be read. Ask for another.";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let parsed: unknown;
    try {
      parsed = extractJson(await dependencies.chat(attempt ? [...messages, { role: "user", content: `${last} Return ONLY the JSON object.` }] : messages,
        { json: true, maxTokens: 300, temperature: attempt ? 0.6 : 0.85 }));
    } catch (error) {
      if (error instanceof BrainError) throw new FilmPlaceOutfitError(error.message, error.status);
      continue;
    }
    const read = filmPlaceOutfitSuggestion(parsed, { name: card.name, place: fact.row.name, palette: fact.palette });
    if (read.ok) return { suggestion: { text: read.text, reason: read.reason, direction } };
    last = read.error;
  }
  throw new FilmPlaceOutfitError(last, 502);
}

/* The preview's own words: where the person is in the frame, then the outfit last. A walk toward the camera shows the
   whole outfit from the front; the place's picture (Image 1) carries the place, so no word describes it (§8cv, §8de). */
function previewMoment(cast: { readonly form: string; readonly pronoun: string }): string {
  const noun = cast.form.trim().replace(/^(?:a|an|the)\s+/i, "");
  return cast.pronoun === "she" ? "She walks toward the camera." : cast.pronoun === "he" ? "He walks toward the camera."
    : cast.pronoun === "they" ? "They walk toward the camera." : `The ${noun} walks toward the camera.`;
}

export interface FilmOutfitPreviewAdmissionDependencies {
  projectDirection: typeof projectStillDirection;
  previewDirection: typeof previewStillDirection;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInputs: typeof discardUnregisteredWorkflowPackageRunInputBundle;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  claim: typeof claimFilmOutfitPreview;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  activeJob(id: string): JobRecord | null;
  ensureWorker(): void;
  hardwareProfileId(): string;
  randomUuid(): string;
  seed(): number;
}
const ADMISSION_DEFAULTS: FilmOutfitPreviewAdmissionDependencies = {
  projectDirection: projectStillDirection, previewDirection: previewStillDirection, compile: compileWorkflowPackage,
  stageInput: stageWorkflowPackageRunInput, discardInputs: discardUnregisteredWorkflowPackageRunInputBundle,
  createAdmitting: createWorkflowPackageJobAdmitting, prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction, claim: claimFilmOutfitPreview,
  activate: activateWorkflowPackageJob, failAdmission: failWorkflowPackageJobAdmission,
  activeJob: (id) => activeWorkflowPackageJobForResource(FILM_OUTFIT_PREVIEW_RESOURCE_TYPE, id), ensureWorker: ensureGpuJobWorker,
  hardwareProfileId: () => currentRuntimePolicy().id, randomUuid: randomUUID, seed: () => randomInt(0, PROJECT_KEYFRAME_MAX_SEED),
};

/** The shot whose pictures the preview starts from: a wide one of this person here when there is one, else the first. */
function previewShot(project: Project, shotIds: readonly string[]): Shot {
  const shots = shotIds.map((id) => project.shots.find((shot) => shot.id === id)!).filter(Boolean);
  const sizeOf = (shot: Shot) => project.storyboardBoard?.panels.find((panel) => panel.id === shot.storyboardPanelId)?.shotSize ?? null;
  return shots.find((shot) => sizeOf(shot) === "wide") ?? shots[0];
}

/**
 * ONE PREVIEW STILL OF THIS OUTFIT AT THIS PLACE, through the guarded worker (one GPU job at a time, the residency
 * guardian, the heavy-work lock): the place's picture and the person's reference exactly as a still of theirs at this
 * place would bind them (the shot's own still direction draft, previewed and hashed by the still-direction server), the
 * preview's words, a klein still package and a fresh seed. The Run is receipted; its picture lands on the preview.
 */
export async function admitFilmOutfitPreview(projectId: string, raw: unknown, overrides: Partial<FilmOutfitPreviewAdmissionDependencies> = {}) {
  const dependencies = { ...ADMISSION_DEFAULTS, ...overrides };
  const body = requestOf(raw, ["characterId", "placeId", "text"]);
  const text = typeof body.text === "string" ? tidyGarments(body.text.trim()) : "";
  const { project, character, card, fact } = await readPlace(projectId, body);
  const refused = filmOutfitTextRefusal(text, card.name);
  if (refused) throw new FilmPlaceOutfitError(refused, 400);
  const previous = fact.row.preview;
  if (previous && dependencies.activeJob(previous.id)) throw new FilmPlaceOutfitError("This place's preview is still being drawn. It lands here when it is done.");
  const form = character.castForm;
  if (!form?.form || !form.pronoun) throw new FilmPlaceOutfitError(`${card.name}'s Canvas entry does not say what ${card.name} is (a woman, a man…), so the preview could not name them. Set it on the Canvas first.`);
  const shot = previewShot(project, fact.row.shotIds);
  let inputs;
  let words: string;
  try {
    const read = await dependencies.projectDirection(projectId, shot.id);
    if (!read.draft) throw new FilmPlaceOutfitError("Shot pictures could not be read for this place.");
    const studio = instructionParagraphs(read.draft.exactInstruction).filter((paragraph) => paragraph.system).map((paragraph) => paragraph.text);
    words = [...studio, filmStillWords(previewMoment(form), { form: form.form, pronoun: form.pronoun }, text, "wide").text].join("\n\n");
    const { preview } = await dependencies.previewDirection(projectId, shot.id, { expected: read.expected, draft: { ...read.draft, exactInstruction: words } });
    inputs = preview.direction.inputs.map((input) => ({ ref: { ...input.ref }, sha256: input.sha256, byteLength: input.byteLength }));
  } catch (error) {
    if (error instanceof FilmPlaceOutfitError) throw error;
    if (error instanceof StillDirectionError) throw new FilmPlaceOutfitError(`The place's pictures could not be read: ${error.message}`, error.status === 404 ? 404 : 409);
    throw error;
  }
  if (!inputs.length) throw new FilmPlaceOutfitError("This place has no picture to draw the preview in yet.");
  const profile = dependencies.hardwareProfileId();
  const engine: StillEngine | null = shot.stillEngine && !stillEngineHardwareRefusal(shot.stillEngine, profile) ? shot.stillEngine : defaultStillEngineOn(profile);
  if (!engine) throw new FilmPlaceOutfitError("Outfit previews draw with FLUX.2 klein, and this machine does not have it.");
  const hardware = stillEngineHardwareRefusal(engine, profile);
  if (hardware) throw new FilmPlaceOutfitError(hardware);
  const previewId = dependencies.randomUuid(), runId = dependencies.randomUuid();
  let source;
  try {
    source = parseFilmOutfitPreviewSourceSnapshot({ version: 1, kind: "film-outfit-preview", projectId, characterId: card.characterId, placeId: fact.row.placeId,
      previewId, shotId: shot.id, text, exactInstruction: words, inputs, engine, seed: dependencies.seed(), width: shot.width, height: shot.height });
  } catch (error) {
    throw new FilmPlaceOutfitError(refusalText(error, "The preview could not be prepared.", "film outfit preview source"));
  }
  let resolved;
  try { resolved = filmOutfitPreviewPackageFor(source); } catch (error) {
    throw new FilmPlaceOutfitError(refusalText(error, "No still package fits this preview.", "film outfit preview package"));
  }
  const hostRefusal = workflowPackagesHostRefusal(stillEngineLabel(engine, true), [resolved.artifactId], profile);
  if (hostRefusal) throw new FilmPlaceOutfitError(hostRefusal);
  const sourceSha256 = filmOutfitPreviewSourceSha256(source);
  const payload = createFilmOutfitPreviewPayload({ runId, source });
  const plans = filmOutfitPreviewRunInputPlans({ runId, source });
  let compilation;
  try {
    compilation = await dependencies.compile({ ...resolved, bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    console.error("film outfit preview compile", error);
    throw new FilmPlaceOutfitError("The pinned still package is unavailable on this machine; no preview was started.", 503);
  }
  const staged: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>[] = [];
  try {
    for (const [index, plan] of plans.entries()) {
      const picture = source.inputs[index];
      staged.push(await dependencies.stageInput({ runId, role: plan.role, ordinal: plan.ordinal, mediaKind: "image", sourcePath: refToPath(picture.ref),
        extension: plan.extension, expectedSource: { sha256: picture.sha256, byteLength: picture.byteLength } }));
    }
  } catch (error) {
    if (staged.length) await dependencies.discardInputs(staged).catch(() => undefined);
    throw new FilmPlaceOutfitError(refusalText(error, "The pictures could not be frozen for this preview.", "film outfit preview staging"));
  }
  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({ id: runId, resourceType: FILM_OUTFIT_PREVIEW_RESOURCE_TYPE, resourceId: previewId,
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        const receipt = dependencies.prepareReceipt({ runId: created.id, evidenceEpoch: payload.evidenceEpoch, rawIntent: payload.intent, resource: payload.resource, compilation,
          preparedInputArtifacts: staged.map((entry, index) => ({ role: entry.role, mediaKind: entry.mediaKind, cardinality: "one" as const,
            slotId: filmOutfitPreviewImageSlot(index), artifact: { sha256: entry.sha256, byteLength: entry.byteLength, locator: entry.locator } })) });
        dependencies.registerInputBundle({ prepared: staged, receiptEvents: receipt.events });
      } });
  } catch (error) {
    await dependencies.discardInputs(staged).catch(() => undefined);
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MAINTENANCE_IN_PROGRESS")) throw new FilmPlaceOutfitError("The library is busy with maintenance; no preview was started.", 409);
    if (message.includes("ACTIVE_JOB_EXISTS")) throw new FilmPlaceOutfitError("A preview for this place is already running.", 409);
    console.error("film outfit preview admission", error);
    throw new FilmPlaceOutfitError("The preview Run could not be committed; no preview was started.", 503);
  }
  const identity = { id: job.id, resourceType: FILM_OUTFIT_PREVIEW_RESOURCE_TYPE, resourceId: previewId };
  const claim = await dependencies.claim(projectId, { id: previewId, characterId: card.characterId, placeId: fact.row.placeId, text, words, sourceSha256, runId: job.id });
  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    dependencies.failAdmission(identity, "The preview's place could not be claimed.");
    throw new FilmPlaceOutfitError(claim.outcome === "missing" ? "Project not found." : "Another preview took this place first.", claim.outcome === "missing" ? 404 : 409);
  }
  const activated = dependencies.activate(identity) ?? getJob(job.id);
  try { dependencies.ensureWorker(); } catch { /* the durable Run is the recovery cursor */ }
  if (!activated || !["queued", "claimed", "running"].includes(activated.status)) throw new FilmPlaceOutfitError("The preview Run exists; its activation awaits reconciliation.", 503);
  return { card: (await readCard(projectId, card.characterId, dependencies.activeJob)).card, runId: job.id };
}

export interface FilmPlaceOutfitApproveDependencies {
  readCheckpoint: typeof readWorkflowPackageRuntimeCheckpoint;
  identifyArtifact: typeof identifyLocalArtifact;
  appendEvidence: typeof appendGenerationReceiptEvidence;
  addLook: typeof addApprovedOutfitLook;
  maintain: typeof withLibrarySourceMutationMaintenance;
}
const APPROVE_DEFAULTS: FilmPlaceOutfitApproveDependencies = {
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint, identifyArtifact: identifyLocalArtifact, appendEvidence: appendGenerationReceiptEvidence,
  addLook: addApprovedOutfitLook, maintain: withLibrarySourceMutationMaintenance,
};

/** The receipt-bound provenance of a drawn preview, with the artist's approval recorded on its Run as the human verdict. */
async function approvedPreviewProvenance(preview: FilmOutfitPreviewV1, dependencies: FilmPlaceOutfitApproveDependencies): Promise<CharacterLookImageProvenance> {
  const checkpoint = dependencies.readCheckpoint({ runId: preview.runId!, evidenceEpoch: FILM_OUTFIT_PREVIEW_EVIDENCE_EPOCH });
  const binding = checkpoint.outputs.length === 1 ? checkpoint.outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  if (!binding || !identity || identity.sha256 !== preview.imageSha256) throw new FilmPlaceOutfitError("The preview's picture does not match its receipt. Draw the preview again.");
  const bytes = await dependencies.identifyArtifact(preview.image!);
  if (bytes.sha256 !== identity.sha256 || bytes.byteLength !== identity.byteLength) throw new FilmPlaceOutfitError("The preview's picture changed since it was drawn. Draw the preview again.");
  const appended = dependencies.appendEvidence({
    runId: preview.runId!, evidenceEpoch: FILM_OUTFIT_PREVIEW_EVIDENCE_EPOCH, eventKey: `human-verdict:film-outfit-preview-v1:${preview.runId}`,
    link: "human-verdict", state: "present",
    payload: { contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION, artifactSha256: identity.sha256, verdict: "pass", actor: "artist", note: null,
      decision: "approve-outfit", characterId: preview.characterId, placeId: preview.placeId, runId: preview.runId!, sourceSha256: preview.sourceSha256,
      outputReceiptEventId: binding.latestEvent.eventId, authority: { automatedVerdictAllowed: false } },
  });
  return { version: 1, kind: "reviewed-character-look-adoption", runId: preview.runId!, sourceSha256: preview.sourceSha256,
    outputReceiptEventId: binding.latestEvent.eventId, artifactSha256: identity.sha256, byteLength: identity.byteLength,
    humanVerdictEventId: appended.event.eventId, adopterId: "artist", adoptedAt: appended.event.recordedAt };
}

/**
 * APPROVE AN OUTFIT FOR A PLACE. With `lookId`, a Look already on the person's Canvas is the outfit: nothing new is made.
 * Otherwise the garments become a Look on the person's Canvas, named for the place ("Spring · Fjord of Sildal"), with the
 * preview of exactly these garments as its picture when one was drawn (receipt-bound, the approval recorded as the Run's
 * human verdict); a Look with that name and those garments already there is reused. Then the place's outfit names the
 * Look. Stills already accepted keep their words; the next still at this place shows the outfit before its press.
 */
export async function approveFilmPlaceOutfit(projectId: string, raw: unknown, overrides: Partial<FilmPlaceOutfitApproveDependencies> = {}) {
  const dependencies = { ...APPROVE_DEFAULTS, ...overrides };
  const body = requestOf(raw, ["characterId", "placeId", "text", "lookId"]);
  if (body.lookId !== undefined && (typeof body.lookId !== "string" || !body.lookId)) throw new FilmPlaceOutfitError("lookId names a Look on this person's Canvas.", 400);
  if (body.text !== undefined && typeof body.text !== "string") throw new FilmPlaceOutfitError("text is the outfit.", 400);
  const { card, character, fact } = await readPlace(projectId, body);
  let lookId: string, created = false, text: string;
  if (typeof body.lookId === "string") {
    const look = character.looks?.find((row) => row.id === body.lookId);
    if (!look) throw new FilmPlaceOutfitError("That Look is not on this person's Canvas.", 404);
    text = tidyGarments(typeof body.text === "string" && body.text.trim() ? body.text.trim() : look.description);
    lookId = look.id;
  } else {
    text = tidyGarments(typeof body.text === "string" ? body.text.trim() : "");
    const refusedText = filmOutfitTextRefusal(text, card.name);
    if (refusedText) throw new FilmPlaceOutfitError(refusedText, 400);
    const tooLong = characterTextError({ name: fact.row.label, description: text }, "look");
    if (tooLong) throw new FilmPlaceOutfitError(tooLong, 400);
    const preview = fact.row.preview?.phase === "done" && fact.row.preview.text === text && fact.row.preview.image && fact.row.preview.runId ? fact.row.preview : null;
    const provenance = preview ? await approvedPreviewProvenance(preview, dependencies) : null;
    let added;
    try {
      added = await dependencies.maintain(card.characterId, "Add film outfit look", () =>
        dependencies.addLook(card.characterId, { name: fact.row.label, description: text, image: preview?.image ?? null, provenance }));
    } catch (error) {
      if (error instanceof DestructiveMaintenanceBusyError) throw new FilmPlaceOutfitError(error.message);
      throw error;
    }
    if (!added) throw new FilmPlaceOutfitError("Character not found.", 404);
    lookId = added.lookId; created = added.created;
  }
  const refused = filmOutfitTextRefusal(text, card.name);
  if (refused) throw new FilmPlaceOutfitError(refused, 400);
  const project = await setFilmOutfit(projectId, card.characterId, { text, source: { kind: "canvas-look", lookId } }, fact.row.placeId);
  if (!project) throw new FilmPlaceOutfitError("Project not found.", 404);
  return { project, lookId, created, card: (await readCard(projectId, card.characterId)).card };
}
