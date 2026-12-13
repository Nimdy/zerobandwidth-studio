import { STORYBOARD_MAX_SEED } from "@/lib/projects/storyboard-board-types";
import type { PlanningParse } from "./director-types";
import { FILM_COMPOSER_VERSION, composeFilmScene, type FilmCompositionResult } from "./film-compose";
import { FILM_COMPOSER_VERSIONS, type FilmComposerVersion } from "@/lib/projects/film-board-types";
import { readFilmShotPlan, type FilmShotPlanV1, type FilmScenePlanV1, type FilmPlanMaterial } from "./film-plan";
import { planningJsonValue, planningSha } from "./staleness";
import type { FilmShotAdapterV1, FilmTrainedAdapterV1 } from "@/lib/projects/film-adapter-lane";
import { ADAPTER_STATES, adapterTriggerProblem } from "@/lib/adapters/adapter-registry";

/** Recomposition inputs for proposed text only. This is not acceptance of image bytes. */
export interface FilmPreviewContextV1 {
  readonly runSeed: number;
  readonly names: readonly string[];
  /** D5 snapshot only; actual ordered render images are previewed/accepted later on the existing still path. */
  readonly wardrobeReferenceSha256ByCharacter: Readonly<Record<string, string | null>>;
  /**
   * The cast's registered adapters when the list was planned (film-panel@8, 2026-11-20): the inputs of the one rule that
   * decides which shots render with a trained adapter and name its trigger (`filmShotAdapterLane`). Recorded so a
   * proposal recomposes byte for byte whatever the registry later holds; a change there is drift at admission, never a
   * silent rewrite of accepted words. Absent when the cast had none, and on every earlier proposal.
   */
  readonly trainedAdapters?: readonly FilmTrainedAdapterV1[];
}
export interface FilmRecordedPreviewShotV1 {
  readonly shotId: string; readonly slot: number; readonly seed: number;
  readonly durationFrames: number; readonly fps: number;
  readonly sketchPrompt: string; readonly stillInstruction: string; readonly motionInstruction: string;
  readonly picture: { readonly shotSize: string; readonly subjectPlacement: string; readonly subjectPosture: string; readonly castExcluded: boolean };
  /** The trained adapter the motion words were composed for; present only then. */
  readonly adapter?: FilmShotAdapterV1;
}
export interface FilmShotProposalV1 {
  readonly version: 1;
  readonly plan: FilmShotPlanV1;
  readonly preview: FilmPreviewContextV1 & {
    readonly composerVersion: FilmComposerVersion;
    readonly referenceSnapshotPurpose: "wardrobe-confirmation-only";
    readonly shots: readonly FilmRecordedPreviewShotV1[];
    readonly notes: Extract<FilmCompositionResult, {ok:true}>["notes"];
  };
}
function plain(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype; }
function fail(message: string): never { throw new Error(message); }
/** The recorded adapter snapshot, read strictly: each row exactly its five fields, bounded. */
function trainedAdapters(value: unknown): readonly FilmTrainedAdapterV1[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 256) fail("The Film trained-adapter snapshot is invalid.");
  return value.map((row) => {
    if (!plain(row) || Object.keys(row).sort().join(",") !== "characterId,sha256,state,subject,trigger"
      || typeof row.characterId !== "string" || !row.characterId || row.characterId.length > 200
      || typeof row.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(row.sha256)
      || typeof row.subject !== "string" || !row.subject.trim() || row.subject.length > 80
      || typeof row.trigger !== "string" || adapterTriggerProblem(row.trigger) !== null
      || !(ADAPTER_STATES as readonly unknown[]).includes(row.state)) fail("The Film trained-adapter snapshot is invalid.");
    return { characterId: row.characterId as string, sha256: row.sha256 as string, subject: row.subject as string, trigger: row.trigger as string, state: row.state as FilmTrainedAdapterV1["state"] };
  });
}
function context(value: unknown): FilmPreviewContextV1 {
  if (!plain(value) || Object.keys(value).some((key) => !["runSeed", "names", "wardrobeReferenceSha256ByCharacter", "trainedAdapters"].includes(key))) fail("The Film preview context has unsupported fields.");
  const { runSeed, names, wardrobeReferenceSha256ByCharacter: references } = value;
  if (!Number.isSafeInteger(runSeed) || typeof runSeed !== "number" || runSeed < 0 || runSeed > STORYBOARD_MAX_SEED) fail("The Film preview needs its recorded integer run seed.");
  if (!Array.isArray(names) || names.length > 256 || !Array.from(names).every((name) => typeof name === "string" && name.length > 0 && name.length <= 200)) fail("The Film preview needs its exact bounded name snapshot.");
  if (!plain(references) || Object.keys(references).length > 256 || Object.entries(references).some(([id,sha]) => !id || id.length > 200 || !(sha === null || typeof sha === "string" && /^[a-f0-9]{64}$/.test(sha)))) fail("The Film wardrobe-reference snapshot is invalid.");
  return { runSeed, names: [...names], wardrobeReferenceSha256ByCharacter: { ...references } as Record<string,string|null>,
    ...(Object.hasOwn(value, "trainedAdapters") ? { trainedAdapters: trainedAdapters(value.trainedAdapters) } : {}) };
}
/**
 * A recorded proposal's composer inputs, carried whole into a proposal rebuilt from it (an artist's edit, a structure
 * edit): the same seed, names, wardrobe references and trained adapters, never today's. One owner, so a rebuild cannot
 * keep three of them and drop the fourth.
 */
export function filmPreviewContextOf(preview: FilmPreviewContextV1): FilmPreviewContextV1 {
  return { runSeed: preview.runSeed, names: preview.names, wardrobeReferenceSha256ByCharacter: preview.wardrobeReferenceSha256ByCharacter,
    ...(preview.trainedAdapters ? { trainedAdapters: preview.trainedAdapters } : {}) };
}
function frozen<T>(value: T): T { if (value && typeof value === "object") { for (const child of Object.values(value)) frozen(child); Object.freeze(value); } return value; }
function guard<T>(fn: () => T): PlanningParse<T> { try { return {ok:true,value:fn()}; } catch(error) { return {ok:false,error:error instanceof Error ? error.message : "The Film recorded preview is invalid."}; } }
/** Records every proposed byte and the deterministic seed. It neither chooses references nor binds/accepts a still. */
export function createFilmShotProposal(value: FilmShotPlanV1, scenePlan: FilmScenePlanV1, material: FilmPlanMaterial, snapshot: FilmPreviewContextV1,
  /* Only a recorded proposal's reader passes its own; every new proposal is composed by the current composer. */
  composerVersion: FilmComposerVersion = FILM_COMPOSER_VERSION): PlanningParse<FilmShotProposalV1> {
  return guard(() => {
    const parsed = readFilmShotPlan(value,scenePlan,material); if (!parsed.ok) fail(parsed.error);
    const recorded = context(snapshot), plan = parsed.value;
    // A ref identifies this PROPOSAL while its database artifact ID does not yet exist. It never enters stored preview fields.
    const composed = composeFilmScene({ shots:plan, scenePlan, material, artifactId:`film.shots:${plan.sceneId}`, runSeed:recorded.runSeed,
      names:recorded.names, referenceSha256ByCharacter:recorded.wardrobeReferenceSha256ByCharacter, composerVersion, trainedAdapters:recorded.trainedAdapters });
    if (!composed.ok) fail(composed.errors.map((row) => row.message).join(" "));
    return frozen({ version:1, plan, preview:{...recorded,composerVersion,referenceSnapshotPurpose:"wardrobe-confirmation-only",
      shots:composed.shots.map(({shotId,slot,panel,stillInstruction,motionInstruction,adapter}) => ({shotId,slot,seed:panel.seed,
        durationFrames:panel.film.durationFrames,fps:panel.film.fps,sketchPrompt:panel.sketchPrompt,stillInstruction,motionInstruction,
        picture:{shotSize:panel.shotSize,subjectPlacement:panel.subjectPlacement,subjectPosture:panel.subjectPosture,castExcluded:panel.castExcluded},
        ...(adapter ? { adapter } : {})})),notes:composed.notes} });
  });
}
/** Validates derived preview bytes against the RECORDED snapshot. Never substitutes today's seed, names or reference hash. */
export function readFilmShotProposal(value: unknown, scenePlan: FilmScenePlanV1, material: FilmPlanMaterial): PlanningParse<FilmShotProposalV1> {
  return guard(() => {
    if (!plain(value) || value.version !== 1 || Object.keys(value).sort().join(",") !== "plan,preview,version" || !plain(value.preview)) fail("The Film shot proposal needs its exact recorded plan and preview.");
    const preview = value.preview;
    if (!FILM_COMPOSER_VERSIONS.includes(preview.composerVersion as FilmComposerVersion) || preview.referenceSnapshotPurpose !== "wardrobe-confirmation-only") fail("The Film preview has an unsupported composer or reference authority. Review a new proposal; old accepted bytes are not rewritten.");
    const plan = readFilmShotPlan(value.plan,scenePlan,material); if (!plan.ok) fail(plan.error);
    const result = createFilmShotProposal(plan.value,scenePlan,material,context({runSeed:preview.runSeed,names:preview.names,wardrobeReferenceSha256ByCharacter:preview.wardrobeReferenceSha256ByCharacter,
      ...(Object.hasOwn(preview,"trainedAdapters") ? {trainedAdapters:preview.trainedAdapters} : {})}),preview.composerVersion as FilmComposerVersion);
    if (!result.ok) fail(result.error);
    if (planningSha(planningJsonValue(value)) !== planningSha(planningJsonValue(result.value))) fail("The Film preview differs from its recorded words, frame hold, picture, seed or composer inputs.");
    return result.value;
  });
}
/** Preserves the earlier pure plan reader for historical/dormant prototypes; current projection requires a recorded preview. */
export function readFilmShotContent(value: unknown, scenePlan: FilmScenePlanV1, material: FilmPlanMaterial): PlanningParse<{ readonly plan: FilmShotPlanV1; readonly proposal: FilmShotProposalV1 | null }> {
  if (plain(value) && Object.hasOwn(value,"preview")) {
    const read = readFilmShotProposal(value,scenePlan,material); return read.ok ? {ok:true,value:{plan:read.value.plan,proposal:read.value}} : read;
  }
  const read = readFilmShotPlan(value,scenePlan,material); return read.ok ? {ok:true,value:{plan:read.value,proposal:null}} : read;
}
/** Actual artifact ID is supplied only at projection. Previewed words/seed must remain exact. */
export function composeRecordedFilmShotProposal(value: FilmShotProposalV1, scenePlan: FilmScenePlanV1, material: FilmPlanMaterial, artifactId: string): FilmCompositionResult {
  const read = readFilmShotProposal(value,scenePlan,material); if (!read.ok) return {ok:false,errors:[{code:"preview",message:read.error}]};
  return composeFilmScene({shots:read.value.plan,scenePlan,material,artifactId,runSeed:read.value.preview.runSeed,names:read.value.preview.names,
    referenceSha256ByCharacter:read.value.preview.wardrobeReferenceSha256ByCharacter,composerVersion:read.value.preview.composerVersion,
    trainedAdapters:read.value.preview.trainedAdapters});
}
