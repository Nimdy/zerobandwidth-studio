import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { brainChat, type BrainChatOptions, type ChatMsg } from "@/lib/brain/client";
import { directionOptionMessages, directionStructuresMessages, extractJson } from "@/lib/brain/prompts";
import { startRoomPass } from "@/lib/brain/room-pass";
import { beginDirectionsProgress, DirectionsWritingError } from "@/lib/projects/directions-progress";
import { activeWorkflowPackageJobForResource } from "@/lib/projects/gpu-job-store";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { projectBibleBrief, projectBibleCharacters, projectBibleSource, projectBibleView, type ProjectBibleV1 } from "@/lib/projects/project-bible";
import {
  chooseStoryboardDirection,
  createStoryboardBoard,
  ensureStoryboardDirectionFrames,
  getProject,
  redrawStoryboardDirectionFrame,
  setStoryboardDirections,
} from "@/lib/projects/store";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { STORYBOARD_CONCEPT_RESOURCE_TYPE } from "@/lib/projects/storyboard-concept-workflow-package-contract";
import {
  storyboardConceptEngineDefault,
  storyboardConceptEngineHardwareRefusal,
  storyboardConceptEnginesOn,
  type StoryboardBoardV1,
  type StoryboardConceptEngine,
  type StoryboardDirectionOptionV1,
} from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  DIRECTION_NOTE_MAX_CHARS,
  parseDirectionOption,
  parseDirectionStructures,
  type DirectionDrop,
  type DirectionsProgressStepId,
} from "@/lib/projects/directions";

/** The Bible as a direction pass reads it: about 4,700 tokens, with room for the answer in half the brain's context. */
export const DIRECTION_BIBLE_MAX_CHARS = 14_000;
export const DIRECTION_STRUCTURES_ANSWER_TOKENS = 900;
export const DIRECTION_OPTION_ANSWER_TOKENS = 1_800;

export class DirectionError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface DirectionDependencies {
  readonly brain: (messages: ChatMsg[], options?: BrainChatOptions) => Promise<string>;
  /** Whether a frame concept has a Run admitted and not yet settled. */
  readonly admitted: (conceptId: string) => boolean;
}

const DEFAULTS: DirectionDependencies = {
  brain: brainChat,
  admitted: (conceptId) => activeWorkflowPackageJobForResource(STORYBOARD_CONCEPT_RESOURCE_TYPE, conceptId) !== null,
};

/** One hash over what the Bible says, so a set written from an older reading shows as stale. */
export function directionBibleSha256(bible: ProjectBibleV1 | null | undefined): string {
  const entries = [...(bible?.entries ?? [])]
    .sort((a, b) => a.sectionSha256.localeCompare(b.sectionSha256))
    .map((entry) => ({ section: entry.sectionSha256, digest: entry.digest }));
  return createHash("sha256").update(JSON.stringify(entries), "utf8").digest("hex");
}

/**
 * WRITE THE THREE DIRECTIONS (#167), on the local brain: one call for three
 * different structures, then one call per structure for its whole option.
 * Refused until the Director has read every section of the manifest. Saved
 * only as a whole set of three; a thin answer, twice, saves nothing.
 */
export async function writeStoryboardDirections(
  projectId: string,
  request: { readonly note?: string },
  overrides: Partial<DirectionDependencies> = {},
): Promise<{ readonly board: StoryboardBoardV1; readonly dropped: readonly DirectionDrop[] }> {
  const deps = { ...DEFAULTS, ...overrides };
  const project = await getProject(projectId);
  if (!project) throw new DirectionError("Project not found.", 404);
  const note = (request.note ?? "").trim();
  if (note.length > DIRECTION_NOTE_MAX_CHARS) throw new DirectionError(`The note is ${note.length} characters; the limit is ${DIRECTION_NOTE_MAX_CHARS}.`, 400);
  const source = projectBibleSource(project);
  const view = projectBibleView(source, project.bible);
  if (view.total === 0) throw new DirectionError("There is nothing to design from yet: write the brief or paste the treatment first.", 400);
  if (!view.complete) {
    throw new DirectionError(`Read the manifest first: ${view.read} of ${view.total} sections are read, and a direction written from part of it would miss the rest.`, 409);
  }
  const bible = projectBibleBrief(source, project.bible, DIRECTION_BIBLE_MAX_CHARS);
  const piece = {
    name: project.name,
    songTitle: project.songTitle,
    genre: project.genre,
    targetSeconds: projectTargetDurationSeconds(project),
    castPolicy: project.castPolicy,
  };
  /* The status window's checkpoint, and the single flight: a second write while this one runs is refused. */
  let progress: ReturnType<typeof beginDirectionsProgress>;
  try {
    progress = beginDirectionsProgress(projectId);
  } catch (error) {
    if (error instanceof DirectionsWritingError) throw new DirectionError(error.message, 409);
    throw error;
  }
  try {
    const pass = startRoomPass({ pass: "directions", projectId }, { brain: deps.brain });
    const dropped: DirectionDrop[] = [];
    const ask = async <T>(step: DirectionsProgressStepId, label: string, messages: ChatMsg[], maxTokens: number, parse: (raw: unknown) => T | null): Promise<T> => {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        pass.attempt(attempt);
        progress.step(step, attempt);
        try {
          const answer = await pass.chat(messages, { json: true, temperature: 0.8, maxTokens, timeoutMs: 600_000, onProgress: ({ pieces }) => progress.pieces(step, pieces) });
          const parsed = parse(extractJson<Record<string, unknown>>(answer));
          if (parsed) {
            progress.finishStep(step);
            return parsed;
          }
          dropped.push({ what: `${label}, attempt ${attempt}`, reason: "missing or malformed required parts" });
        } catch (error) {
          dropped.push({ what: `${label}, attempt ${attempt}`, reason: error instanceof Error ? error.message : String(error) });
        }
      }
      pass.finish({ status: "thin", summary: `no directions: ${label} was thin twice`, dropped });
      throw new DirectionError(`The Director could not write ${label} just now. Nothing was saved; try again.`, 502);
    };

    const { structures, thinking } = await ask("structures", "the three structures", directionStructuresMessages({ piece, bible, note }), DIRECTION_STRUCTURES_ANSWER_TOKENS, parseDirectionStructures);
    const characters = projectBibleCharacters(project.bible);
    /* One option at a time: on a CPU brain, calls in parallel only slow each other down, and the record reads in order. */
    const options: StoryboardDirectionOptionV1[] = [];
    for (const structure of structures) {
      const base = { ...structure, id: randomUUID() };
      options.push(await ask(
        structure.letter,
        `direction ${structure.letter}`,
        directionOptionMessages({ piece, bible, note, direction: structure, others: structures.filter((other) => other.letter !== structure.letter) }),
        DIRECTION_OPTION_ANSWER_TOKENS,
        (raw) => {
          const parsed = parseDirectionOption(raw, base, { targetSeconds: piece.targetSeconds, characters });
          if (parsed) dropped.push(...parsed.dropped.map((drop) => ({ what: `${structure.letter}: ${drop.what}`, reason: drop.reason })));
          return parsed?.option ?? null;
        },
      ));
    }
    pass.finish({
      status: "ok",
      summary: `three directions: ${options.map((option) => `${option.letter} ${option.title} (${option.structure.name})`).join("; ")}`,
      result: { options: options.map((option) => ({ letter: option.letter, title: option.title, structure: option.structure.name })), thinking, note },
      dropped,
    });
    const board = project.storyboardBoard ?? await createStoryboardBoard(projectId, project.name);
    if (!board) throw new DirectionError("Project not found.", 404);
    const saved = await setStoryboardDirections(projectId, { options, note, bibleSha256: directionBibleSha256(project.bible) }, deps.admitted);
    if (!saved) throw new DirectionError("Project not found.", 404);
    progress.finish({ status: "done" });
    return { board: saved, dropped };
  } catch (error) {
    progress.finish({ status: "failed", error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

/**
 * One key frame drawn again (2026-09-15): a fresh seed, the engine named or the
 * machine's default, and new words when both subject and picture are given.
 * Returns the frame's concept, ready for the concept lane's own admission.
 */
export async function redrawDirectionFrame(
  projectId: string,
  optionId: string,
  frameIndex: number,
  request: { readonly engine?: StoryboardConceptEngine; readonly subject?: string; readonly picture?: string },
  overrides: Partial<DirectionDependencies> & { readonly hardwareProfileId?: string } = {},
): Promise<{ readonly board: StoryboardBoardV1; readonly conceptId: string; readonly engine: StoryboardConceptEngine }> {
  const deps = { ...DEFAULTS, ...overrides };
  const profile = overrides.hardwareProfileId ?? currentRuntimePolicy().id;
  const engine = request.engine ?? storyboardConceptEngineDefault(profile);
  const refusal = storyboardConceptEngineHardwareRefusal(engine, profile);
  if (refusal) throw new DirectionError(refusal, 409);
  let words: { subject: string; picture: string } | undefined;
  if (request.subject !== undefined || request.picture !== undefined) {
    const subject = (request.subject ?? "").trim();
    const picture = (request.picture ?? "").trim();
    if (!subject || !picture) throw new DirectionError("Give the frame both its subject and its picture, or neither to draw the same words again.", 400);
    if (subject.length > 160) throw new DirectionError(`The subject is ${subject.length} characters; the limit is 160.`, 400);
    if (picture.length > 900) throw new DirectionError(`The picture is ${picture.length} characters; the limit is 900.`, 400);
    const invalid = validatePromptText(subject) ?? validatePromptText(picture);
    if (invalid) throw new DirectionError(invalid, 400);
    words = { subject, picture };
  }
  const result = await redrawStoryboardDirectionFrame(projectId, optionId, frameIndex, { engine, words, admitted: deps.admitted });
  if (result.outcome === "drawing") throw new DirectionError("This frame is being drawn; draw it again once it lands.", 409);
  if (result.outcome !== "ready") throw new DirectionError("That frame is not on the board.", 404);
  return { board: result.board, conceptId: result.conceptId, engine };
}

/** The artist chooses one option: it becomes the treatment card and the look. */
export async function chooseDirection(projectId: string, optionId: string, expectedCreatedAt: string): Promise<StoryboardBoardV1> {
  const result = await chooseStoryboardDirection(projectId, optionId, expectedCreatedAt);
  if (result.outcome === "chosen") return result.board;
  if (result.outcome === "busy") throw new DirectionError("A panel is sketching; choose the direction once it lands.", 409);
  if (result.outcome === "stale") throw new DirectionError("These directions were replaced after you read them. Read the new set and choose again.", 409);
  throw new DirectionError("That direction is not on the board.", 404);
}

/** The engines a direction's frames can be drawn with on this machine, and the one used when none is named. */
export function directionFrameEngines(hardwareProfileId: string = currentRuntimePolicy().id): { readonly engines: readonly StoryboardConceptEngine[]; readonly defaultEngine: StoryboardConceptEngine } {
  return { engines: storyboardConceptEnginesOn(hardwareProfileId), defaultEngine: storyboardConceptEngineDefault(hardwareProfileId) };
}

/**
 * An option's four key frames as concepts, ready for the concept lane; their
 * ids come back in frame order. The engine is the one named, else this
 * machine's default; one whose weights are not here is refused by name.
 */
export async function directionFrameConcepts(
  projectId: string,
  optionId: string,
  request: { readonly engine?: StoryboardConceptEngine; readonly redraw?: boolean } = {},
  overrides: Partial<DirectionDependencies> & { readonly hardwareProfileId?: string } = {},
): Promise<{ readonly board: StoryboardBoardV1; readonly conceptIds: readonly string[]; readonly engine: StoryboardConceptEngine }> {
  const deps = { ...DEFAULTS, ...overrides };
  const profile = overrides.hardwareProfileId ?? currentRuntimePolicy().id;
  const engine = request.engine ?? storyboardConceptEngineDefault(profile);
  const refusal = storyboardConceptEngineHardwareRefusal(engine, profile);
  if (refusal) throw new DirectionError(refusal, 409);
  const ensured = await ensureStoryboardDirectionFrames(projectId, optionId, { engine, redraw: request.redraw === true, admitted: deps.admitted });
  if (!ensured) throw new DirectionError("That direction is not on the board.", 404);
  return { ...ensured, engine };
}
