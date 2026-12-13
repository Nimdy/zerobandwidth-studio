import "server-only";

import sharp from "sharp";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { getCharacter } from "@/lib/projects/character-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { labCharacterReferenceOffers } from "@/lib/projects/character-lab-picture-server";
import { readLabRun } from "@/lib/lab/lab-store";
import { LabPromptError, askVision, sampleClipFrames } from "@/lib/lab/lab-prompt-server";
import { LabTakeFrameError, labTakeFileForLooking, labTakeFramePng } from "@/lib/lab/lab-take-frame-server";
import { TrainingSetError, trainingSetForWrite } from "@/lib/training/training-set-store";
import {
  TRAINING_CAPTION_CLIP_FRAMES,
  TRAINING_CAPTION_PICTURE_PX,
  TRAINING_CAPTION_STRIP,
  TRAINING_CAPTION_WRITER_VERSION,
  captionWriterFlaws,
  tidyTrainingCaption,
  trainingCaptionInstruction,
} from "@/lib/training/training-caption-suggest";

/**
 * WRITE ME A CAPTION (owner 2026-11-12): `POST /api/training/sets/[setId]/caption-suggestion`.
 *
 * The picture the item WOULD hold is read (a take's frame by index, four frames of a clip side by
 * side in one picture, a picture take, or one of the subject's Canvas pictures), shown to the vision model with the
 * instruction in lib/training/training-caption-suggest.ts, and its sentence returned. A caption the
 * house lint would underline for appearance, a figure, a negation, the cast form or the trigger is
 * asked for once more at another seed; whichever comes back second is returned as it is, underlines
 * and all, for the artist to read.
 *
 * NOTHING IS WRITTEN: no item, no Lab input, no Run, no text record. The answer goes to the artist's
 * caption box, and only the Add they press stores it, through the same route and the same trigger
 * refusal as a caption typed by hand. CPU only; the GPU, its lock and the worker are not touched.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export interface TrainingCaptionSuggestion {
  readonly caption: string;
  readonly model: string | null;
  readonly writerVersion: number;
  /** Attempts the answer took (1, or 2 when the first carried a flaw). */
  readonly attempts: number;
  readonly durationMs: number;
}

export interface TrainingCaptionSuggestDependencies {
  readSet: typeof trainingSetForWrite;
  getCharacter: typeof getCharacter;
  readRun: typeof readLabRun;
  framePng: typeof labTakeFramePng;
  takeFile: typeof labTakeFileForLooking;
  sampleFrames: (file: string, count: number) => Promise<{ readonly images: readonly Buffer[] }>;
  picture: (bytes: Buffer | string) => Promise<Buffer>;
  identify: typeof identifyLocalArtifact;
  canvasOffers: typeof labCharacterReferenceOffers;
  vision: typeof askVision;
  now(): number;
}

const DEFAULTS: TrainingCaptionSuggestDependencies = {
  readSet: trainingSetForWrite,
  getCharacter,
  readRun: readLabRun,
  framePng: labTakeFramePng,
  takeFile: labTakeFileForLooking,
  sampleFrames: sampleClipFrames,
  picture: captionPicture,
  identify: identifyLocalArtifact,
  canvasOffers: labCharacterReferenceOffers,
  vision: askVision,
  now: () => Date.now(),
};

/** A picture as the caption writer sees it: PNG, at most TRAINING_CAPTION_PICTURE_PX on its long side. */
async function captionPicture(bytes: Buffer | string): Promise<Buffer> {
  return sharp(bytes).rotate().resize(TRAINING_CAPTION_PICTURE_PX, TRAINING_CAPTION_PICTURE_PX, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
}

/** A clip's frames as ONE picture, side by side left to right on black (see the measurement in training-caption-suggest.ts). */
export async function captionStripPicture(frames: readonly Buffer[]): Promise<Buffer> {
  const { frameHeight, gap, maxWidth } = TRAINING_CAPTION_STRIP;
  const tiles = await Promise.all(frames.map((frame) => sharp(frame).resize({ height: frameHeight }).png().toBuffer({ resolveWithObject: true })));
  const width = tiles.reduce((sum, tile) => sum + tile.info.width, 0) + gap * (tiles.length - 1);
  let left = 0;
  const placed = tiles.map((tile) => {
    const at = { input: tile.data, left, top: 0 };
    left += tile.info.width + gap;
    return at;
  });
  const strip = await sharp({ create: { width, height: frameHeight, channels: 3, background: { r: 0, g: 0, b: 0 } } }).composite(placed).png().toBuffer();
  return sharp(strip).resize(maxWidth, maxWidth, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
}

function refused(message: string, status = 400): never {
  throw new TrainingSetError(message, status, "training-caption-writer");
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** The picture the item would hold, as the vision model receives it, and how many frames it shows (a clip's strip: four). */
async function picturesOf(body: Record<string, unknown>, subjectId: string, d: TrainingCaptionSuggestDependencies): Promise<{ readonly images: readonly Buffer[]; readonly frames: number }> {
  const one = async (picture: Promise<Buffer>) => ({ images: [await picture], frames: 1 });
  const kind = body.kind;
  if (kind === "character-view") {
    const view = typeof body.view === "string" ? body.view : "";
    const lookId = typeof body.lookId === "string" ? body.lookId : undefined;
    const character = await d.getCharacter(subjectId);
    if (!character) refused("The set's subject is not in the library.", 404);
    const offer = (await d.canvasOffers(character)).find((entry) => entry.view === view && (view !== "look" || entry.lookId === lookId));
    if (!offer) refused(`${character.name} has no ${view || "such"} picture of their own to caption.`, 409);
    if (typeof body.expectedSha256 === "string" && SHA256.test(body.expectedSha256) && body.expectedSha256 !== offer.sha256) {
      refused("That Canvas picture changed since it was shown. Open the list again.", 409);
    }
    return one(d.picture(refToPath(offer.ref)));
  }
  const runId = typeof body.runId === "string" ? body.runId : "";
  if (!UUID.test(runId)) refused("A take is named by its Lab Run id.");
  if (kind === "take-frame") return one(d.framePng(runId, body.frame).then((png) => d.picture(png)));
  if (kind === "take-clip") {
    const sampled = await d.sampleFrames(await d.takeFile(runId), TRAINING_CAPTION_CLIP_FRAMES);
    return { images: [await captionStripPicture(sampled.images)], frames: sampled.images.length };
  }
  if (kind === "take-still") {
    const run = d.readRun(runId);
    if (!run || run.status !== "succeeded" || !run.output) refused("That Lab Run has no finished result.", 409);
    if (run.output.mediaKind === "video") refused("That Lab Run made a clip; caption one of its frames, or the clip.", 409);
    const identity = await d.identify(run.output.ref).catch(() => null);
    if (!identity || identity.sha256 !== run.output.sha256) refused("That Lab Run's file is not on disk as its receipt names it.", 409);
    return one(d.picture(refToPath(run.output.ref)));
  }
  refused("A caption is written for a take-frame, a take-clip, a take-still or a character-view.");
}

export async function suggestTrainingCaption(setId: string, input: unknown, overrides: Partial<TrainingCaptionSuggestDependencies> = {}): Promise<TrainingCaptionSuggestion> {
  const d = { ...DEFAULTS, ...overrides };
  if (!UUID.test(setId)) refused("No such training set.", 404);
  const set = d.readSet(setId);
  if (!set) refused("No such training set.", 404);
  const body = record(input);
  const started = d.now();
  let shown: { readonly images: readonly Buffer[]; readonly frames: number };
  try {
    shown = await picturesOf(body, set.subjectId, d);
  } catch (error) {
    if (error instanceof LabTakeFrameError || error instanceof LabPromptError) refused(error.message, error.status);
    throw error;
  }
  const character = await d.getCharacter(set.subjectId).catch(() => null);
  const castForm = character?.castForm?.form ?? null;
  const instruction = trainingCaptionInstruction({ trigger: set.trigger, castForm, frames: shown.frames });
  const images = shown.images;
  const seed = typeof body.seed === "number" && Number.isSafeInteger(body.seed) && body.seed >= 0 ? body.seed : 7;
  let caption = "";
  let model: string | null = null;
  let attempts = 0;
  for (const [temperature, at] of [[0.2, seed], [0.6, seed + 1]] as const) {
    attempts += 1;
    try {
      const answer = await d.vision({ instruction, images, temperature, maxTokens: 160, seed: at });
      model = answer.model;
      caption = tidyTrainingCaption(answer.text, set.trigger);
    } catch (error) {
      if (error instanceof LabPromptError) refused(error.message, error.status);
      throw error;
    }
    if (captionWriterFlaws(caption, set.trigger, castForm).length === 0) break;
  }
  if (!caption) refused("The caption writer returned nothing; write this one yourself.", 502);
  return Object.freeze({ caption, model, writerVersion: TRAINING_CAPTION_WRITER_VERSION, attempts, durationMs: d.now() - started });
}
