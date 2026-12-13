import { createHash } from "node:crypto";
import type { SceneBuilderTakeBudget } from "./scene-builder-take-budget";
import type { Energy } from "./types";
import { validatePromptText } from "./prompt-text";
import type {
  SceneBuilderArtDirectionV1,
  SceneBuilderReferenceArtifactV1,
  SceneBuilderReferenceRole,
  SceneBuilderShotPlanItemV1,
  SceneBuilderShotTransitionIntentV1,
  SceneBuilderStudioSceneV1,
  SceneBuilderStyleConceptV1,
} from "./scene-builder-studio-types";

/**
 * A Scene Builder Studio decision refused because its session, plan or evidence is missing or changed. The message is
 * written for the producer and the routes answer it as it is; any other failure is answered in a fixed sentence.
 */
export class SceneBuilderStudioRefusalError extends Error {
  constructor(message: string) { super(message); this.name = "SceneBuilderStudioRefusalError"; }
}

const MAX_SCENES = 100;
const MAX_CONCEPTS = 6;
const MIN_CONCEPTS = 3;
const MIN_TAKE_SECONDS = 1.5;

export {
  SCENE_BUILDER_TAKE_BUDGETS,
  sceneBuilderTakeBudget,
  type SceneBuilderTakeBudget,
} from "./scene-builder-take-budget";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fieldShape(value: unknown): string {
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value === null) return "null";
  return typeof value;
}

function clean(value: unknown, max = 800): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

function list(value: unknown, maxItems: number, maxChars = 120): string[] {
  return Array.isArray(value)
    ? value.map((item) => clean(item, maxChars)).filter(Boolean).slice(0, maxItems)
    : [];
}

function confidence(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

/**
 * A timecode from a board, as a number of seconds.
 *
 * ACCEPTS HH:MM:SS AS WELL AS MM:SS, and that second form is the fix rather
 * than the feature. The prompt tells the model to "preserve visible clock text
 * exactly", and visible clock text on a real board is very often written
 * HH:MM:SS -- so the instruction and the parser disagreed about the most common
 * way a timecode is printed.
 *
 * Measured, on the first Scene Builder analysis this rig has ever run
 * (2026-08-28): both vision phases succeeded and the timing phase returned nine
 * perfectly-formed scenes reading `"start": "00:00:00", "end": "00:00:05"`.
 * Every one was dropped for an unreadable time, and 537 seconds of VLM work was
 * discarded with the message "The timing analysis produced no usable timed
 * Scenes" -- which reads as "the model failed" and meant "the parser could not
 * read two colons".
 */
function clock(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const match = /^(?:(\d{1,3}):)?(\d{1,3}):(\d{2})(?:\.(\d+))?$/.exec(raw);
  if (!match) return null;
  const hours = match[1] === undefined ? 0 : Number(match[1]);
  return hours * 3600
    + Number(match[2]) * 60
    + Number(match[3])
    + Number(`0.${match[4] ?? 0}`);
}

function jsonObject(raw: string): Record<string, unknown> {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = fenced ?? raw.match(/\{[\s\S]*\}/)?.[0] ?? "";
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (record(parsed)) return parsed;
  } catch {
    // The caller receives one stable boundary error below.
  }
  throw new Error("The vision model returned malformed art-direction JSON.");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (record(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sceneBuilderStudioSha256(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

const REFERENCE_ROLES = new Set<SceneBuilderReferenceRole>([
  "series-style-bible",
  "project-storyboard",
  "scene-board",
  "visual-style-reference",
  "other-planning-evidence",
]);

function referenceRole(value: unknown): SceneBuilderReferenceRole {
  return typeof value === "string" && REFERENCE_ROLES.has(value as SceneBuilderReferenceRole)
    ? value as SceneBuilderReferenceRole
    : "other-planning-evidence";
}

export interface SceneBuilderStudioVisionInput {
  sources: Array<{
    artifact: Omit<SceneBuilderReferenceArtifactV1, "suggestedRole" | "summary" | "confidence">;
  }>;
  scope:
    | { kind: "project" }
    | { kind: "scene"; sceneNumber: number; start: number; end: number };
}

export interface SceneBuilderStudioExtraction {
  concept: string;
  sources: SceneBuilderReferenceArtifactV1[];
  artDirection: SceneBuilderArtDirectionV1;
  artDirectionSha256: string;
  styleConcepts: SceneBuilderStyleConceptV1[];
  conceptSetSha256: string;
  scenes: SceneBuilderStudioSceneV1[];
  warnings: string[];
}

export interface SceneBuilderSourceArtAnalysis {
  sourceIndex: number;
  source: SceneBuilderReferenceArtifactV1;
  artDirection: SceneBuilderArtDirectionV1;
}

export interface SceneBuilderTimingAnalysis {
  scenes: SceneBuilderStudioSceneV1[];
  warnings: string[];
}

/** Bind one image's observations to its immutable artifact before any synthesis occurs. */
export function parseSceneBuilderSourceArtJson(
  raw: string,
  input: {
    sourceIndex: number;
    artifact: Omit<SceneBuilderReferenceArtifactV1, "suggestedRole" | "summary" | "confidence">;
  },
): SceneBuilderSourceArtAnalysis {
  const parsed = jsonObject(raw);
  const art = record(parsed.artDirection) ? parsed.artDirection : {};
  const evidence = Array.isArray(art.evidence)
    ? art.evidence.flatMap((value) => {
        if (!record(value)) return [];
        const observation = clean(value.observation, 500);
        if (!observation) return [];
        return [{
          sourceArtifactId: input.artifact.artifactId,
          region: clean(value.region, 80) || "whole image",
          observation,
          confidence: confidence(value.confidence),
        }];
      }).slice(0, 20)
    : [];
  const artDirection: SceneBuilderArtDirectionV1 = {
    renderingMedium: clean(art.renderingMedium, 400),
    palette: list(art.palette, 16, 80),
    lighting: clean(art.lighting, 500),
    composition: clean(art.composition, 500),
    scale: clean(art.scale, 300),
    materials: list(art.materials, 16, 100),
    characterLanguage: clean(art.characterLanguage, 500),
    environmentLanguage: clean(art.environmentLanguage, 500),
    motionLanguage: clean(art.motionLanguage, 500),
    motifs: list(art.motifs, 20, 100),
    temporalEvolution: clean(art.temporalEvolution, 600),
    exclusions: list(art.exclusions, 20, 120),
    evidence,
  };
  if (!artDirection.renderingMedium || !artDirection.palette.length || !artDirection.composition) {
    throw new Error(`Source ${input.sourceIndex} art analysis is incomplete; medium, palette, and composition are required.`);
  }
  if (!artDirection.evidence.length) {
    throw new Error(`Source ${input.sourceIndex} art analysis contains no source-bound visual evidence.`);
  }
  return {
    sourceIndex: input.sourceIndex,
    source: {
      ...input.artifact,
      suggestedRole: referenceRole(parsed.suggestedRole),
      summary: clean(parsed.summary, 500),
      confidence: confidence(parsed.confidence),
    },
    artDirection,
  };
}

/** Parse only producer-declared storyboard timing. Art/style fields are not accepted here. */
export function parseSceneBuilderTimingJson(
  raw: string,
  scope: SceneBuilderStudioVisionInput["scope"],
): SceneBuilderTimingAnalysis {
  const parsed = jsonObject(raw);
  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, MAX_SCENES) : [];
  const warnings: string[] = [];
  const scenes: SceneBuilderStudioSceneV1[] = [];
  for (const [index, value] of rawScenes.entries()) {
    if (!record(value)) continue;
    const sceneNumber = scope.kind === "scene"
      ? scope.sceneNumber
      : Math.max(1, Math.round(Number(value.sceneNumber ?? index + 1)) || index + 1);
    const start = scope.kind === "scene" ? scope.start : clock(value.start);
    const end = scope.kind === "scene" ? scope.end : clock(value.end);
    const description = clean(value.description, 900);
    /*
     * NAME THE FIELD THAT FAILED, NOT THE CATEGORY.
     *
     * This said "its timing or description was unreadable" and the throw below
     * discarded even that. A board answering in HH:MM:SS then failed with
     * "no usable timed Scenes" -- true, unactionable, and it cost 537s of VLM
     * time before anyone read the raw response and saw the timecodes were
     * fine and the PARSER was narrow. Contract rule 1: an absence is not
     * evidence until you know which field carries the answer.
     */
    const unreadable: string[] = [];
    if (start === null) unreadable.push(`start ${JSON.stringify(value.start ?? null)}`);
    if (end === null) unreadable.push(`end ${JSON.stringify(value.end ?? null)}`);
    if (start !== null && end !== null && end <= start) unreadable.push(`end ${end}s does not follow start ${start}s`);
    if (!description) unreadable.push("no description");
    if (start === null || end === null || unreadable.length > 0) {
      warnings.push(`Scene ${sceneNumber} was omitted: ${unreadable.join(", ")}.`);
      continue;
    }
    scenes.push({
      id: `scene-${sceneNumber}-${Math.round(start * 1000)}-${Math.round(end * 1000)}`,
      sceneNumber,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      title: clean(value.title, 120) || `Scene ${sceneNumber}`,
      description,
      camera: clean(value.camera, 240),
      mood: clean(value.mood, 180),
      color: clean(value.color, 240),
      confidence: confidence(value.confidence),
    });
    if (scope.kind === "scene") break;
  }
  if (!scenes.length) {
    /*
     * Carry the per-scene reasons into the failure. They are the whole
     * diagnosis and throwing them away is what made the last one expensive.
     */
    const why = warnings.length > 0
      ? ` ${warnings.slice(0, 4).join(" ")}${warnings.length > 4 ? ` (${warnings.length - 4} more)` : ""}`
      : ` The response carried ${rawScenes.length} scene ${rawScenes.length === 1 ? "entry" : "entries"}.`;
    throw new Error(`The timing analysis produced no usable timed Scenes.${why}`);
  }
  scenes.sort((a, b) => a.start - b.start || a.sceneNumber - b.sceneNumber);
  const sceneNumbers = new Set<number>();
  for (let index = 0; index < scenes.length; index += 1) {
    const scene = scenes[index];
    if (sceneNumbers.has(scene.sceneNumber)) {
      throw new Error(`Scene ${scene.sceneNumber} appears more than once in the timing analysis.`);
    }
    sceneNumbers.add(scene.sceneNumber);
    if (index === 0) continue;
    if (scene.start < scenes[index - 1].end - 0.001) {
      throw new Error(`Scene ${scene.sceneNumber} overlaps Scene ${scenes[index - 1].sceneNumber}.`);
    }
    if (scene.start > scenes[index - 1].end + 0.01) {
      warnings.push(`Timeline gap before Scene ${scene.sceneNumber}.`);
    }
  }
  return { scenes, warnings };
}

/** Assemble trusted phase outputs. The text-only synthesizer cannot rewrite source evidence or timing. */
export function assembleSceneBuilderStudioExtraction(
  synthesisRaw: string,
  input: {
    sourceAnalyses: SceneBuilderSourceArtAnalysis[];
    timing: SceneBuilderTimingAnalysis;
    scope: SceneBuilderStudioVisionInput["scope"];
  },
): SceneBuilderStudioExtraction {
  if (!input.sourceAnalyses.length) throw new Error("Style synthesis requires at least one source analysis.");
  const synthesis = jsonObject(synthesisRaw);
  if (!record(synthesis.artDirection) || !Array.isArray(synthesis.styleConcepts)) {
    throw new Error("The style synthesis is incomplete; consolidated art direction and style concepts are required.");
  }
  const evidence = input.sourceAnalyses.flatMap((analysis, analysisIndex) =>
    analysis.artDirection.evidence.map((item) => ({
      sourceIndex: analysisIndex + 1,
      region: item.region,
      observation: item.observation,
      confidence: item.confidence,
    })),
  );
  const sourceExclusions = input.sourceAnalyses.flatMap((analysis) => analysis.artDirection.exclusions);
  const artDirection = synthesis.artDirection as Record<string, unknown>;
  const assembled = {
    ...synthesis,
    references: input.sourceAnalyses.map((analysis, index) => ({
      sourceIndex: index + 1,
      suggestedRole: analysis.source.suggestedRole,
      summary: analysis.source.summary,
      confidence: analysis.source.confidence,
    })),
    artDirection: {
      ...artDirection,
      exclusions: [...new Set([...list(artDirection.exclusions, 20, 120), ...sourceExclusions])].slice(0, 20),
      evidence,
    },
    scenes: input.timing.scenes.map((scene) => ({
      sceneNumber: scene.sceneNumber,
      start: scene.start,
      end: scene.end,
      title: scene.title,
      description: scene.description,
      camera: scene.camera,
      mood: scene.mood,
      color: scene.color,
      confidence: scene.confidence,
    })),
  };
  try {
    const extraction = parseSceneBuilderStudioVisionJson(JSON.stringify(assembled), {
      sources: input.sourceAnalyses.map(({ source }) => {
        const { suggestedRole: _suggestedRole, summary: _summary, confidence: _confidence, ...artifact } = source;
        return { artifact };
      }),
      scope: input.scope,
    });
    return { ...extraction, warnings: [...input.timing.warnings, ...extraction.warnings] };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown synthesis error";
    throw new Error(`Style synthesis failed: ${message}`);
  }
}

/** Normalize one multi-reference art-direction response without trusting model identity fields. */
export function parseSceneBuilderStudioVisionJson(
  raw: string,
  input: SceneBuilderStudioVisionInput,
): SceneBuilderStudioExtraction {
  const parsed = jsonObject(raw);
  const modelReferences = Array.isArray(parsed.references) ? parsed.references : [];
  const sources = input.sources.map(({ artifact }, index) => {
    const model = modelReferences.find((value) => record(value) && Number(value.sourceIndex) === index + 1);
    return {
      ...artifact,
      suggestedRole: record(model) ? referenceRole(model.suggestedRole) : artifact.declaredRole,
      summary: record(model) ? clean(model.summary, 500) : "",
      confidence: record(model) ? confidence(model.confidence) : 0,
    } satisfies SceneBuilderReferenceArtifactV1;
  });

  const art = record(parsed.artDirection) ? parsed.artDirection : {};
  const evidence = Array.isArray(art.evidence)
    ? art.evidence.flatMap((value) => {
        if (!record(value)) return [];
        const sourceIndex = Math.round(Number(value.sourceIndex));
        const source = sources[sourceIndex - 1];
        const observation = clean(value.observation, 500);
        if (!source || !observation) return [];
        return [{
          sourceArtifactId: source.artifactId,
          region: clean(value.region, 80) || "whole image",
          observation,
          confidence: confidence(value.confidence),
        }];
      }).slice(0, 40)
    : [];
  const artDirection: SceneBuilderArtDirectionV1 = {
    renderingMedium: clean(art.renderingMedium, 400),
    palette: list(art.palette, 16, 80),
    lighting: clean(art.lighting, 500),
    composition: clean(art.composition, 500),
    scale: clean(art.scale, 300),
    materials: list(art.materials, 16, 100),
    characterLanguage: clean(art.characterLanguage, 500),
    environmentLanguage: clean(art.environmentLanguage, 500),
    motionLanguage: clean(art.motionLanguage, 500),
    motifs: list(art.motifs, 20, 100),
    temporalEvolution: clean(art.temporalEvolution, 600),
    exclusions: list(art.exclusions, 20, 120),
    evidence,
  };
  if (!artDirection.renderingMedium || !artDirection.palette.length || !artDirection.composition) {
    throw new Error("The art-direction analysis is incomplete; medium, palette, and composition are required.");
  }
  if (!evidence.length) {
    throw new Error("The art-direction analysis contains no source-bound visual evidence.");
  }

  const rawConcepts = Array.isArray(parsed.styleConcepts) ? parsed.styleConcepts : [];
  if (rawConcepts.length < MIN_CONCEPTS || rawConcepts.length > MAX_CONCEPTS) {
    throw new Error("The art-direction analysis must provide between three and six style concepts.");
  }
  const conceptIds = new Set<string>();
  const warnings: string[] = [];
  const styleConcepts = rawConcepts.map((value, index) => {
    if (!record(value)) throw new Error(`Style concept ${index + 1} is malformed.`);
    const title = clean(value.title, 100) || `Style Concept ${index + 1}`;
    let id = clean(value.id, 60).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!id || conceptIds.has(id)) id = `concept-${index + 1}`;
    conceptIds.add(id);
    const concept = {
      id,
      title,
      description: clean(value.description, 600),
      palette: list(value.palette, 12, 80),
      lighting: clean(value.lighting, 400),
      composition: clean(value.composition, 400),
      materials: list(value.materials, 12, 100),
      motifs: list(value.motifs, 12, 100),
      characterTreatment: clean(value.characterTreatment, 400),
      environmentTreatment: clean(value.environmentTreatment, 400),
      variationFromFaithful: clean(value.variationFromFaithful, 300),
      styleContract: clean(value.styleContract, 700),
    };
    if (!concept.description || !concept.styleContract || !concept.palette.length) {
      throw new Error(`Style concept ${index + 1} is incomplete.`);
    }
    const executableStyleContract = sanitizeStyleContract(concept, index, warnings);
    const executableConcept = {
      ...concept,
      styleContract: executableStyleContract,
    };
    return {
      ...executableConcept,
      sha256: sceneBuilderStudioSha256(executableConcept),
    } satisfies SceneBuilderStyleConceptV1;
  });

  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, MAX_SCENES) : [];
  const scenes: SceneBuilderStudioSceneV1[] = [];
  for (const [index, value] of rawScenes.entries()) {
    if (!record(value)) continue;
    const sceneNumber = input.scope.kind === "scene"
      ? input.scope.sceneNumber
      : Math.max(1, Math.round(Number(value.sceneNumber ?? index + 1)) || index + 1);
    const start = input.scope.kind === "scene" ? input.scope.start : clock(value.start);
    const end = input.scope.kind === "scene" ? input.scope.end : clock(value.end);
    const description = clean(value.description, 900);
    if (start === null || end === null || end <= start || !description) {
      warnings.push(`Scene ${sceneNumber} was omitted because its timing or description was unreadable.`);
      continue;
    }
    scenes.push({
      id: `scene-${sceneNumber}-${Math.round(start * 1000)}-${Math.round(end * 1000)}`,
      sceneNumber,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      title: clean(value.title, 120) || `Scene ${sceneNumber}`,
      description,
      camera: clean(value.camera, 240),
      mood: clean(value.mood, 180),
      color: clean(value.color, 240),
      confidence: confidence(value.confidence),
    });
    if (input.scope.kind === "scene") break;
  }
  if (!scenes.length) throw new Error("The selected storyboard references produced no usable timed Scenes.");
  scenes.sort((a, b) => a.start - b.start || a.sceneNumber - b.sceneNumber);
  for (let index = 1; index < scenes.length; index += 1) {
    if (scenes[index].start < scenes[index - 1].end - 0.001) {
      throw new Error(`Scene ${scenes[index].sceneNumber} overlaps Scene ${scenes[index - 1].sceneNumber}.`);
    }
    if (scenes[index].start > scenes[index - 1].end + 0.01) {
      warnings.push(`Timeline gap before Scene ${scenes[index].sceneNumber}.`);
    }
  }

  const artDirectionSha256 = sceneBuilderStudioSha256(artDirection);
  const conceptSetSha256 = sceneBuilderStudioSha256(styleConcepts.map(({ sha256 }) => sha256));
  return {
    concept: clean(parsed.concept, 700),
    sources,
    artDirection,
    artDirectionSha256,
    styleConcepts,
    conceptSetSha256,
    scenes,
    warnings,
  };
}

export function sceneBuilderSourceSetSha256(sources: SceneBuilderReferenceArtifactV1[]): string {
  return sceneBuilderStudioSha256(
    sources
      .map((source) => ({ artifactId: source.artifactId, declaredRole: source.declaredRole }))
      .sort((a, b) => a.artifactId.localeCompare(b.artifactId) || a.declaredRole.localeCompare(b.declaredRole)),
  );
}

export interface SceneBuilderShotSlot {
  id: string;
  sceneId: string;
  sceneNumber: number;
  order: number;
  start: number;
  end: number;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/*
 * THE CANDIDATE GRID IS BACK, and the note that said it could not be was a
 * measurement of one configuration rather than a standing constraint.
 *
 * It built the set of times a cut could land on — the analysed track's cut
 * points and downbeats — so a planned slot could snap onto a musical boundary.
 * That analysis went with the first song lane on 2026-08-18 (`5ef86bd` deleted
 * librosa, the stems and the sections), and this returned `[]` from then until
 * now. What the note missed is that the SECOND song lane brought a grid back by
 * a different road: `Project.song.beatGrid` is a tempo and a first-beat offset
 * the ARTIST types, which needs no analysis at all and is the one thing the
 * owner's "LTX 2.5 natively, plus ffmpeg" rule always permitted.
 *
 * So the grid is now whatever times the caller hands down, and
 * `beatTimes(project.song.beatGrid, …)` is what produces them.
 *
 * The PARAMETER stays in its own position with its own arity, because its
 * comment records a past bug caused by editing that signature: arguments
 * shifted and the planner silently cut short takes for a 2.5 project. A caller
 * that still passes null gets the old behaviour exactly.
 */
function candidateGrid(beats: readonly number[] | null | undefined): number[] {
  if (!beats?.length) return [];
  return [...beats].filter((point) => Number.isFinite(point) && point >= 0).sort((a, b) => a - b);
}

/**
 * Build exact editorial slots that never ask the active LTX Recipe for a take
 * longer than that package allows.
 *
 * The budget is a parameter rather than a constant because it is a property of
 * the package, not of editing: a 2.5 project may hold a 10s take, and cutting it
 * at that dead length would be inventing a limit.
 */
export function planSceneBuilderShotSlots(
  scenes: SceneBuilderStudioSceneV1[],
  // REQUIRED, and ahead of `analysis` so it cannot be forgotten. It used to
  // default to the 2.3 budget while sceneBuilderTakeBudget(null) resolves to 2.5
  // — two opposite defaults for the same absent value, so a caller that omitted
  // it silently planned short takes for a 2.5 project.
  budget: SceneBuilderTakeBudget,
  /*
   * The musical grid a cut may land on, in seconds — the artist's beat grid
   * through `beatTimes`. Optional and null-tolerant on purpose: this is the
   * slot the deleted track analysis used to fill, in the same position with the
   * same arity, so a caller that has no tempo is byte-identical to before.
   */
  beats?: readonly number[] | null,
): SceneBuilderShotSlot[] {
  const grid = candidateGrid(beats);
  const slots: SceneBuilderShotSlot[] = [];
  for (const scene of scenes) {
    const duration = scene.end - scene.start;
    const count = Math.max(1, Math.ceil(duration / budget.target));
    const nominal = duration / count;
    const boundaries = [scene.start];
    for (let index = 1; index < count; index += 1) {
      const target = scene.start + nominal * index;
      const low = boundaries[index - 1] + MIN_TAKE_SECONDS;
      const high = Math.min(boundaries[index - 1] + budget.max, scene.end - MIN_TAKE_SECONDS * (count - index));
      const candidates = grid.filter((point) => point >= low && point <= high);
      const chosen = candidates.length
        ? candidates.reduce((best, point) => Math.abs(point - target) < Math.abs(best - target) ? point : best)
        : Math.max(low, Math.min(high, target));
      boundaries.push(chosen);
    }
    boundaries.push(scene.end);
    for (let index = 0; index < count; index += 1) {
      const start = round3(boundaries[index]);
      const end = round3(boundaries[index + 1]);
      if (end <= start || end - start > budget.max + 0.001) {
        throw new SceneBuilderStudioRefusalError(`Scene ${scene.sceneNumber} could not be divided into sovereign LTX take slots.`);
      }
      slots.push({
        id: `${scene.id}-shot-${index + 1}`,
        sceneId: scene.id,
        sceneNumber: scene.sceneNumber,
        order: index + 1,
        start,
        end,
      });
    }
  }
  return slots;
}

/*
 * Every slot is "medium" energy now. This read the analysed track's SECTIONS to
 * give each planned slot the energy of the music under it; the project song lane
 * was deleted on 2026-08-18, so there are no sections and the function always
 * fell to its own default.
 *
 * Kept as a named function rather than inlined, because energy is a real planning
 * concept the Scene Builder still carries per scene — this is the TRACK-derived
 * source of it that is gone, not the concept.
 */
function energyAt(_analysis: unknown, _time: number): Energy {
  return "medium";
}

function sentence(value: string): string {
  const normalized = clean(value, 800).replace(/\s+([,.!?;:])/g, "$1");
  return normalized && !/[.!?]$/.test(normalized) ? `${normalized}.` : normalized;
}

function truncateAtBoundary(value: string, max: number): string {
  if (value.length <= max) return value;
  const slice = value.slice(0, max);
  const boundary = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("; "),
    slice.lastIndexOf(", "),
    slice.lastIndexOf(" "),
  );
  const chosen = boundary > max * 0.75 ? boundary : max;
  return slice.slice(0, chosen).replace(/[,\s]+$/, "");
}

const UNSAFE_STYLE_CONTRACT_PATTERN =
  /\b(?:no|without|avoid|exclude|excluding)\b|\b(?:caption|captions|typography|logo|logos|watermark|watermarks|label|labels)\b/i;

function safeStyleClauses(...values: string[]): string[] {
  return values
    .flatMap((value) => clean(value, 700).split(/[.;,]\s*/))
    .map((value) => clean(value, 180))
    .filter((value) => value && !UNSAFE_STYLE_CONTRACT_PATTERN.test(value));
}

function sanitizeStyleContract(
  concept: {
    title: string;
    description: string;
    palette: string[];
    lighting: string;
    composition: string;
    materials: string[];
    motifs: string[];
    characterTreatment: string;
    environmentTreatment: string;
    styleContract: string;
  },
  index: number,
  warnings: string[],
): string {
  if (!UNSAFE_STYLE_CONTRACT_PATTERN.test(concept.styleContract)) return concept.styleContract;
  const direct = safeStyleClauses(concept.styleContract);
  const fallback = safeStyleClauses(
    concept.description,
    concept.lighting,
    concept.composition,
    concept.characterTreatment,
    concept.environmentTreatment,
    ...concept.palette,
    ...concept.materials,
    ...concept.motifs,
  );
  const rebuilt = direct.length === 0;
  const sanitized = (rebuilt ? fallback : direct).join(", ").slice(0, 700);
  if (!sanitized || UNSAFE_STYLE_CONTRACT_PATTERN.test(sanitized)) {
    throw new Error(`Style concept ${index + 1} contains no safe executable style contract after document-language sanitization.`);
  }
  /*
   * ONLY THE NOTABLE CASE, and the routine one is genuinely routine.
   *
   * This warned on EVERY sanitization, and measured against a real board on
   * 2026-08-29 that was 6 concepts out of 6 -- six identical lines saying the
   * same thing, which is what teaches a producer to stop reading warnings. It
   * is also unsurprising: describing a look naturally produces "no visible
   * text" and "no facial features", so a negative clause in a VLM's style
   * contract is the NORM, not an anomaly. Stripping it is still right (at cfg 1
   * a negative is not weak, it is not evaluated) -- it just is not news.
   *
   * What IS news is `direct` coming back empty: the concept's own style
   * contract was ENTIRELY document or negative wording, so nothing of it
   * survived and the executable text was rebuilt from the concept's other
   * fields. That one changes what renders and deserves a line.
   */
  if (rebuilt) {
    warnings.push(
      `Style concept ${index + 1}'s style contract was entirely document or negative wording, `
      + "so it was rebuilt from that concept's own description, lighting and materials.",
    );
  }
  return sanitized;
}

/** Exact opening-frame text. Motion, camera changes, end state, and audio stay out. */
export function compileSceneBuilderKeyframePrompt(input: {
  openingState?: string;
  visual: string;
  framing: string;
  styleContract: string;
  projectKind?: "music-video" | "visual";
}): string {
  const prompt = [
    input.framing,
    input.openingState,
    input.visual,
    input.styleContract,
    input.projectKind === "visual" ? "cinematic short film frame" : "cinematic music video frame",
  ]
    .map((part) => clean(part, 800).replace(/[.\s]+$/, ""))
    .filter(Boolean)
    .join(". ")
    .replace(/\s+/g, " ");
  const bounded = truncateAtBoundary(prompt, 1_400);
  const error = validatePromptText(bounded, "executable");
  if (error) throw new Error(`Compiled keyframe prompt: ${error}`);
  return bounded;
}

export function compileSceneBuilderContinuationKeyframePrompt(input: {
  previousEndState: string;
  previousContinuityOut?: string;
  currentOpeningState?: string;
  currentPrompt: string;
}): string {
  const prior = clean(input.previousEndState, 420);
  const carry = clean(input.previousContinuityOut, 420);
  const opening = clean(input.currentOpeningState, 420);
  const bridge = [
    prior ? `Direct visual continuation from the preceding image: ${prior}` : "",
    carry && carry !== prior ? carry : "",
    opening ? `The opening frame begins from that inherited state: ${opening}` : "",
  ]
    .map((part) => part.replace(/[.\s]+$/, ""))
    .filter(Boolean)
    .join(". ");
  const prompt = [bridge, clean(input.currentPrompt, 1_400)]
    .filter(Boolean)
    .join(". ")
    .replace(/\s+/g, " ");
  const bounded = truncateAtBoundary(prompt, 1_400);
  const error = validatePromptText(bounded, "executable");
  if (error) throw new Error(`Compiled continuity keyframe prompt: ${error}`);
  return bounded;
}

/** Exact sovereign LTX text. The source keyframe owns appearance and composition. */
export function compileSceneBuilderMotionPrompt(input: {
  motionBeats: string[];
  camera: string;
  endState: string;
  audio: string;
  atmosphere: string;
}): string {
  const camera = clean(input.camera, 300);
  const audio = clean(input.audio, 300);
  const atmosphere = clean(input.atmosphere, 300);
  const prompt = [
    ...input.motionBeats.map(sentence),
    sentence(camera),
    sentence(`The shot resolves with ${clean(input.endState, 500)}`),
    audio.toLowerCase() === "silence"
      ? "The shot remains silent."
      : sentence(`The audible sound is ${audio}`),
    atmosphere && atmosphere.toLowerCase() !== "source-owned"
      ? sentence(atmosphere)
      : "",
  ].filter(Boolean).join(" ");
  const error = validatePromptText(prompt, "executable");
  if (error) throw new Error(`Compiled LTX motion prompt: ${error}`);
  return prompt;
}

/** Bind model-proposed semantics to server-owned timing slots and compile visible exact prompts. */
export function parseSceneBuilderShotSemantics(input: {
  raw: string;
  slots: SceneBuilderShotSlot[];
  scenes: SceneBuilderStudioSceneV1[];
  style: SceneBuilderStyleConceptV1;
  analysis?: null;
  projectKind?: "music-video" | "visual";
}): SceneBuilderShotPlanItemV1[] {
  const parsed = jsonObject(input.raw);
  const proposed = Array.isArray(parsed.shots) ? parsed.shots : [];
  if (proposed.length !== input.slots.length) {
    throw new Error(`Shot semantics must match the exact server-owned slot count: received ${proposed.length}, expected ${input.slots.length}.`);
  }
  const byId = new Map<string, Record<string, unknown>>();
  const slotIds = new Set(input.slots.map((slot) => slot.id));
  const keys = new Set([
    "slotId",
    "label",
    "purpose",
    "transitionIntent",
    "continuityIn",
    "openingState",
    "visual",
    "action",
    "motionBeats",
    "framing",
    "camera",
    "mood",
    "endState",
    "continuityOut",
    "audio",
    "atmosphere",
    "featuresCharacter",
  ]);
  for (const value of proposed) {
    if (!record(value) || typeof value.slotId !== "string" || !slotIds.has(value.slotId)) {
      throw new Error("Shot semantics contain an unknown server-owned slot.");
    }
    if (Object.keys(value).some((key) => !keys.has(key))) {
      throw new Error(`Shot semantics for ${value.slotId} contain undeclared controls.`);
    }
    if (byId.has(value.slotId)) throw new Error(`Shot semantics duplicate exact slot ${value.slotId}.`);
    byId.set(value.slotId, value);
  }
  return input.slots.map((slot) => {
    const value = byId.get(slot.id);
    const scene = input.scenes.find((candidate) => candidate.id === slot.sceneId);
    if (!value || !scene) throw new Error(`Shot semantics are missing exact slot ${slot.id}.`);
    const continuityIn = clean(value.continuityIn, 500);
    const openingState = clean(value.openingState, 700);
    const action = clean(value.action, 700);
    const visual = clean(value.visual, 900);
    const framing = clean(value.framing, 220);
    const camera = clean(value.camera, 240);
    const endState = clean(value.endState, 300);
    const continuityOut = clean(value.continuityOut, 500);
    const audio = clean(value.audio, 180);
    const atmosphere = clean(value.atmosphere, 220);
    const rawMotionBeats = Array.isArray(value.motionBeats)
      ? value.motionBeats
      : typeof value.motionBeats === "string"
        ? [value.motionBeats]
        : [];
    const motionBeats = rawMotionBeats.map((beat) => clean(beat, 280));
    if (!continuityIn || !openingState || !action || !visual || !framing || !camera || !endState || !continuityOut || !audio) {
      throw new Error(`Shot semantics for ${slot.id} require continuity in, opening state, visual, action, framing, camera, end state, continuity out, and audio.`);
    }
    if (
      (!Array.isArray(value.motionBeats) && typeof value.motionBeats !== "string")
      || motionBeats.length < 1
      || motionBeats.length > 3
      || motionBeats.some((beat) => !beat)
    ) {
      throw new Error(`Shot semantics for ${slot.id} require one to three ordered motion beats; received ${fieldShape(value.motionBeats)}.`);
    }
    const purpose = clean(value.purpose, 220);
    if (!new Set(["establish", "develop", "reveal", "reaction", "transition", "payoff"]).has(purpose)) {
      throw new Error(`Shot semantics for ${slot.id} contain an unsupported editorial purpose.`);
    }
    const transitionIntent = clean(value.transitionIntent, 80) as SceneBuilderShotTransitionIntentV1;
    if (!new Set(["scene-start", "direct-continuation", "match-cut", "hard-cut"]).has(transitionIntent)) {
      throw new Error(`Shot semantics for ${slot.id} must declare transitionIntent as scene-start, direct-continuation, match-cut, or hard-cut.`);
    }
    if (typeof value.featuresCharacter !== "boolean") {
      throw new Error(`Shot semantics for ${slot.id} must declare character presence.`);
    }
    const keyframePrompt = compileSceneBuilderKeyframePrompt({
      openingState,
      visual,
      framing,
      styleContract: input.style.styleContract,
      projectKind: input.projectKind,
    });
    const motionPrompt = compileSceneBuilderMotionPrompt({
      motionBeats,
      camera,
      endState,
      audio,
      atmosphere,
    });
    return {
      ...slot,
      label: clean(value.label, 100) || `${scene.title} ${slot.order}`,
      purpose,
      transitionIntent,
      continuityIn,
      openingState,
      visual,
      action,
      motionBeats,
      framing,
      camera,
      mood: clean(value.mood, 180),
      endState,
      continuityOut,
      audio,
      atmosphere,
      energy: energyAt(input.analysis, slot.start),
      featuresCharacter: value.featuresCharacter === true,
      prompt: keyframePrompt,
      keyframePrompt,
      motionPrompt,
    };
  });
}
