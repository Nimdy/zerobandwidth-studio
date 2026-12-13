import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";
import type { FilmPlannedDialogueV1 } from "./planning/film-plan";
import { parseFilmShotAdapter, type FilmShotAdapterV1 } from "./film-adapter-lane";

/**
 * Every Film composer a recorded draft may name. @1 drafts are read as recorded and never rewritten; @2 (2026-11-19)
 * also says the planned shot size in the still's words; @3 ends the camera's move only on a thing the still names. Owned here, beside the reader, so the board and the composer
 * cannot disagree about which drafts exist. @8 (2026-11-20) names a cast member with a trained adapter by its trigger,
 * as the subject of the motion words, and records the adapter beside them (`filmShotAdapterLane`). @9 (2026-11-21)
 * writes no push-in sentence while a person is in frame, and leaves that move to the model (MEASURED_REFERENCE §8dd).
 * @10 (2026-11-21) leaves a palette group's colours out of a Film still even when only one place uses the group (§8df).
 * @11 (2026-11-22) writes no camera sentence while a person is in frame, and takes where they start out of the clip's
 * words (§8dg). @12 (2026-11-23) leaves out the end of a walk that a frontal still already shows behind the person:
 * the place's furniture deeper than its nearest depth band (§8dk). @13 (2026-11-23, #256) composes grammar around the
 * planner's words, which are sentences: an opener before a sentence names the person in shot and closes, or takes the
 * words' leading article in lower case (`filmOpenerJoin`), and an assigned prop the words already name by a shorter
 * form of its own phrase is not added again as a label (`propNamedShorter`); no word of the planner's is added or
 * dropped. @14 (2026-12-07) composes a prop marked carried on the person in shot ("She carries a weathered leather
 * satchel.") instead of as a bare noun sentence, which drew it on a second, invisible carrier (§8ea). A version's notes are recorded words too
 * (`filmComposerNote`): @6 and @7 write the seen-from-behind note's mark after a bare "the", as take 4's list recorded
 * it ("faces the the far end of the path"); @8 on, with the mark's own article.
 */
export const FILM_COMPOSER_VERSIONS = ["film-panel@1", "film-panel@2", "film-panel@3", "film-panel@4", "film-panel@5", "film-panel@6", "film-panel@7", "film-panel@8", "film-panel@9", "film-panel@10", "film-panel@11", "film-panel@12", "film-panel@13", "film-panel@14"] as const;
export type FilmComposerVersion = (typeof FILM_COMPOSER_VERSIONS)[number];
/** Planning text only: this never approves future images or creates a still-direction acceptance. */
export interface FilmDraftInstructionsV1 {
  readonly version: 1; readonly composerVersion: FilmComposerVersion;
  readonly still: string; readonly motion: string;
  /**
   * The trained adapter these motion words were composed for (film-panel@8 and later): its trigger is their subject,
   * and the clip renders with it on the adapter lane. Absent on every earlier draft and on every shot without one.
   */
  readonly adapter?: FilmShotAdapterV1;
}
/**
 * A DIRECTOR SCENE'S ID (spec §9.4, P1: "scenes are only numbers on the Shot side"). The scene timing divides each story
 * unit (a source scene, `FilmPlannedSceneV1.sceneId`) into the Director's scenes (`sequences`), and until now only the
 * story unit had an id, so every Shot of a one-unit film carried the same one. A scene timing recorded from now on stores
 * each scene's id (v2 sequences, minted here at compile time); one recorded before has none stored, and reads the very
 * same id from its unit and its place among the unit's scenes. A unit the Director never divided is one scene.
 *
 * Browser-safe on purpose: the Board's strip derives an earlier timing's ids with the server's own rule, so no hashing.
 * The id is an identity, not a position: once stored, a later edit of the plan carries it wherever the scene moves.
 */
export function filmDirectorSceneId(unitSceneId: string, number: number): string {
  return `${unitSceneId}-scene-${number}`;
}
const DIRECTOR_SCENE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,239}$/;
/** A stored Director scene id: printable, bounded, safe in a URL path segment and a data attribute. */
export function isFilmDirectorSceneId(value: unknown): value is string {
  return typeof value === "string" && DIRECTOR_SCENE_ID.test(value);
}

/** Client-safe declaration only. Recorded source/artifact verification belongs to the projection owner. */
export interface FilmPanelMetadataV1 {
  /** Absent on earlier historical metadata; current build requires the recorded exact preview. */
  readonly draftInstructions?: FilmDraftInstructionsV1;
  readonly version: 1; readonly timing: "frames";
  readonly sourceSha256: string; readonly clockSha256: string; readonly castPolicySha256: string; readonly scenePlanSha256: string;
  readonly shotPlanSha256: string; readonly artifactId: string;
  /** The STORY UNIT (the source scene of the treatment), as every shot artifact names it. Not the Director's scene. */
  readonly sceneId: string; readonly shotId: string; readonly slot: number;
  /**
   * The DIRECTOR'S SCENE this shot sits in (`filmDirectorSceneId`). Present only when the accepted scene timing stores
   * its scenes' ids (v2 sequences); absent on metadata projected from an earlier timing, whose readers take the scene
   * from the plan by `sceneId` and `slot`. With `shotId`, the shot's `{sceneId, planShotId}` address on the timeline.
   */
  readonly directorSceneId?: string;
  readonly fps: number; readonly startFrame: number; readonly durationFrames: number;
  readonly dialogue: readonly FilmPlannedDialogueV1[]; readonly coverageLineIds: readonly string[];
}
const SHA = /^[a-f0-9]{64}$/;
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim();
const sha = (v: unknown): v is string => typeof v === "string" && SHA.test(v);
const integer = (v: unknown, min = 0): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min;
function row(value: unknown, fields: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  return Object.keys(r).length === fields.length && fields.every((field) => Object.hasOwn(r, field)) ? r : null;
}
function dense(value: unknown, max: number): value is readonly unknown[] {
  if (!Array.isArray(value) || value.length > max) return false;
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) return false;
  return true;
}
function span(value: unknown): { field: string; sourceSha256: string; start: number; end: number; textSha256: string } | null {
  const r = row(value, ["field", "sourceSha256", "start", "end", "textSha256"]);
  return r && ["treatment", "brief"].includes(r.field as string) && sha(r.sourceSha256) && sha(r.textSha256) && integer(r.start) && integer(r.end, 1) && r.end > r.start
    ? r as ReturnType<typeof span> : null;
}
function scalarString(value: unknown): value is string {
  if (typeof value !== "string") return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) { const next = value.charCodeAt(++i); if (!(next >= 0xdc00 && next <= 0xdfff)) return false; }
    else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}
function dialogue(value: unknown, sceneId: string): string | null {
  const r = row(value, ["status", "line", "speakerBinding"]); if (!r || r.status !== "unvoiced") return null;
  const line = row(r.line, ["id", "sceneId", "speaker", "speakerText", "spoken", "text", "characterId"]);
  if (!line || !text(line.id) || !/^line-[a-f0-9]{64}$/.test(line.id) || line.sceneId !== sceneId || !scalarString(line.text)) return null;
  const spoken = span(line.spoken); if (!spoken || line.text.length !== spoken.end - spoken.start) return null;
  if (line.characterId !== null && !text(line.characterId)) return null;
  if (line.speaker === null) { if (line.speakerText !== null) return null; }
  else { const speaker = span(line.speaker);
    if (!speaker || !scalarString(line.speakerText) || speaker.end - speaker.start !== line.speakerText.length || speaker.field !== spoken.field || speaker.sourceSha256 !== spoken.sourceSha256 || speaker.end > spoken.start) return null;
  }
  const binding = row(r.speakerBinding, ["origin", "characterId"]);
  if (!binding || !(binding.origin === "unresolved" && binding.characterId === null || binding.origin === "artist" && text(binding.characterId))) return null;
  return line.id;
}
export function parseFilmPanelMetadata(value: unknown): FilmPanelMetadataV1 | null {
  const has = (key: string) => !!value && typeof value === "object" && Object.hasOwn(value, key);
  const hasDraft = has("draftInstructions"), hasScene = has("directorSceneId");
  const r = row(value, [...(hasDraft ? ["draftInstructions"] : []), ...(hasScene ? ["directorSceneId"] : []), "version", "timing", "sourceSha256", "clockSha256", "castPolicySha256", "scenePlanSha256", "shotPlanSha256", "artifactId", "sceneId", "shotId", "slot", "fps", "startFrame", "durationFrames", "dialogue", "coverageLineIds"]);
  if (!r || r.version !== 1 || r.timing !== "frames" || ![r.sourceSha256, r.clockSha256, r.castPolicySha256, r.scenePlanSha256, r.shotPlanSha256].every(sha)
    || hasScene && !isFilmDirectorSceneId(r.directorSceneId)
    || !text(r.artifactId) || !text(r.sceneId) || !text(r.shotId) || !/^film-shot-[a-f0-9]{64}$/.test(r.shotId) || !integer(r.slot) || r.slot >= 64 || !integer(r.fps, 1) || r.fps > 60
    || !integer(r.startFrame) || !integer(r.durationFrames, 1) || !Number.isSafeInteger(r.startFrame + r.durationFrames)
    || r.durationFrames / r.fps < 1 || r.durationFrames / r.fps > LTX25_MAX_SECONDS
    || !dense(r.dialogue, 4096) || !dense(r.coverageLineIds, 4096) || !r.coverageLineIds.every(text)) return null;
  if (hasDraft) {
    const draftHasAdapter = !!r.draftInstructions && typeof r.draftInstructions === "object" && Object.hasOwn(r.draftInstructions, "adapter");
    const draft = row(r.draftInstructions, ["version", "composerVersion", "still", "motion", ...(draftHasAdapter ? ["adapter"] : [])]);
    if (!draft || draft.version !== 1 || !FILM_COMPOSER_VERSIONS.includes(draft.composerVersion as FilmComposerVersion) || !scalarString(draft.still) || !draft.still.trim() || draft.still.length > 16000
      || !scalarString(draft.motion) || draft.motion.length > 16000) return null;
    /* An adapter only from the composer that records one, well formed, and with its trigger in the words it names. */
    if (draftHasAdapter) {
      const adapter = parseFilmShotAdapter(draft.adapter);
      if (!adapter || FILM_COMPOSER_VERSIONS.indexOf(draft.composerVersion as FilmComposerVersion) < FILM_COMPOSER_VERSIONS.indexOf("film-panel@8")
        || !draft.motion.trimStart().startsWith(adapter.trigger)) return null;
    }
  }
  const ids = r.dialogue.map((entry) => dialogue(entry, r.sceneId as string));
  if (ids.some((id) => id === null) || new Set(ids).size !== ids.length || new Set(r.coverageLineIds).size !== r.coverageLineIds.length || r.coverageLineIds.some((id) => ids.includes(id))) return null;
  return r as unknown as FilmPanelMetadataV1;
}
export interface FilmPanelLike {
  readonly id: string; readonly order: number; readonly sceneNumber: number; readonly holdSeconds?: number;
  readonly film?: FilmPanelMetadataV1; readonly plan?: { readonly timing: string; readonly artifactId?: string; readonly slot?: number };
}
export function hasFilmBoardPanels(board: { readonly panels: readonly { readonly film?: unknown; readonly plan?: { readonly timing?: unknown } }[] }): boolean {
  return board.panels.some((panel) => panel.film !== undefined || panel.plan?.timing === "frames");
}
/** Structural/frame checks only; cannot prove quotes against raw text or authenticate an artist decision. */
export function filmBoardTimingErrors(panels: readonly FilmPanelLike[], projectFps: number): readonly { readonly panelId: string; readonly reason: string }[] {
  if (!hasFilmBoardPanels({ panels })) return [];
  const errors: { panelId: string; reason: string }[] = [], owner = new Set<string>(), covers: { panelId: string; id: string }[] = [];
  const scopes = new Set<string>(), sceneBands = new Map<string, number>(), bandScenes = new Map<number, string>(); let cursor = 0;
  for (const panel of [...panels].sort((a, b) => a.order - b.order)) {
    const metadata = parseFilmPanelMetadata(panel.film), add = (reason: string) => errors.push({ panelId: panel.id, reason });
    if (!metadata) { add("The Film panel has no valid exact frame/script metadata; it cannot fall back to a hand-board hold."); continue; }
    if (metadata.fps !== projectFps) add("The Film panel was planned at another frame rate. Replan its frame timeline before approval.");
    if (panel.plan?.timing !== "frames" || panel.plan.artifactId !== metadata.artifactId || panel.plan.slot !== metadata.slot) add("The Film frame metadata and visual plan name different artifacts or slots.");
    if (panel.holdSeconds !== metadata.durationFrames / metadata.fps) add("The compatibility hold differs from the authoritative Film frames.");
    if (metadata.startFrame !== cursor) add("The Film panels have a frame gap, overlap, or reordered source timeline.");
    cursor = metadata.startFrame + metadata.durationFrames;
    scopes.add(`${metadata.sourceSha256}:${metadata.clockSha256}:${metadata.castPolicySha256}:${metadata.scenePlanSha256}`);
    const band = sceneBands.get(metadata.sceneId); if (band !== undefined && band !== panel.sceneNumber) add("One source scene was split across different board scene identities."); sceneBands.set(metadata.sceneId, panel.sceneNumber);
    const scene = bandScenes.get(panel.sceneNumber); if (scene !== undefined && scene !== metadata.sceneId) add("Different source scenes were merged into the same board scene identity."); bandScenes.set(panel.sceneNumber, metadata.sceneId);
    for (const line of metadata.dialogue) { if (owner.has(line.line.id)) add("A source dialogue line has more than one owning panel."); owner.add(line.line.id); }
    covers.push(...metadata.coverageLineIds.map((id) => ({ panelId: panel.id, id })));
  }
  if (scopes.size > 1 && panels[0]) errors.push({ panelId: panels[0].id, reason: "The Film board mixes different raw sources, clocks or accepted scene plans." });
  for (const cover of covers) if (!owner.has(cover.id)) errors.push({ panelId: cover.panelId, reason: "A coverage reference has no owning dialogue line on this board." });
  return errors;
}
