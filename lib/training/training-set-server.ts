import "server-only";

import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { getCharacter } from "@/lib/projects/character-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { readLabRun } from "@/lib/lab/lab-store";
import { probeLabImage, probeLabVideo } from "@/lib/lab/lab-media-server";
import { LabTakeFrameError, saveLabTakeFrame } from "@/lib/lab/lab-take-frame-server";
import {
  TRAINING_REASON_MAX,
  TRAINING_SET_NAME_MAX,
  isTrainingItemKind,
  isTrainingRole,
  parseTrainingBrief,
  parseTrainingTags,
  parseTrainingWhy,
  captionWithTrigger,
  trainingCaptionRefusal,
  trainingTriggerRefusal,
  type TrainingBrief,
  type TrainingCharacterViewSource,
  type TrainingItemSource,
  type TrainingItemView,
  type TrainingRole,
  type TrainingSetView,
} from "@/lib/training/training-contract";
import {
  TrainingSetError,
  copyTrainingSetWithTrigger,
  insertTrainingItem,
  retriggerTrainingSetInPlace,
  insertTrainingSet,
  readTrainingSet,
  trainingItemForWrite,
  trainingSetForWrite,
  updateTrainingItem,
  updateTrainingSetBrief,
} from "@/lib/training/training-set-store";
import { deriveTrainingItemLineage } from "@/lib/training/training-lineage-server";
import { countTrainingRunsForSet } from "@/lib/training/training-run-store";
import { LabCharacterReferenceError, storeLabCharacterReference } from "@/lib/projects/character-lab-picture-server";

/**
 * THE TRAINING SET ROUTES' LOGIC (issue #181): the only writer of a Training
 * Set. Every item is bound, when it is added, to bytes a Lab take's receipt
 * names:
 *
 *  - a FRAME of a take is decoded by the Lab's own "Use this frame" path
 *    (`saveLabTakeFrame`: the take's file re-hashed against its receipt, the
 *    frame chosen by index, a lossless PNG read back equal), so it lands in the
 *    Lab's content-addressed input store with its origin in
 *    `lab_input_origins`, and the item binds that PNG's SHA-256;
 *  - a CLIP or a PICTURE is the take's own output file, re-hashed now against
 *    the digest the Run's receipt records, and the item binds that SHA-256.
 *
 * The caption is the artist's words as typed. A train item's caption must
 * carry the set's trigger (refused otherwise, never appended). The lint is
 * returned with every item and refuses nothing.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function createTrainingSetFromRequest(body: unknown): Promise<TrainingSetView> {
  const input = record(body);
  const subjectId = typeof input.subjectId === "string" ? input.subjectId : "";
  if (!subjectId) throw new TrainingSetError("Pick the character this set teaches.");
  const character = await getCharacter(subjectId);
  if (!character) throw new TrainingSetError("No such character in the library.", 404, "training-subject-missing");
  const triggerRefusal = trainingTriggerRefusal(input.trigger);
  if (triggerRefusal) throw new TrainingSetError(triggerRefusal, 400, "training-trigger");
  const trigger = input.trigger as string;
  const typedName = typeof input.name === "string" ? input.name.trim() : "";
  if (typedName.length > TRAINING_SET_NAME_MAX) throw new TrainingSetError(`A set's name is at most ${TRAINING_SET_NAME_MAX} characters.`);
  return insertTrainingSet({ name: typedName || `${character.name} · ${trigger}`, subjectId, subjectName: character.name, trigger });
}

function roleAndReason(input: Record<string, unknown>, fallbackRole: TrainingRole = "train"): { role: TrainingRole; droppedReason: string | null } {
  const role = input.role === undefined ? fallbackRole : input.role;
  if (!isTrainingRole(role)) throw new TrainingSetError("A role is train, held-out or dropped.");
  if (role !== "dropped") return { role, droppedReason: null };
  const reason = typeof input.droppedReason === "string" ? input.droppedReason.trim() : "";
  if (!reason) throw new TrainingSetError("A dropped item says why it was dropped.");
  if (reason.length > TRAINING_REASON_MAX) throw new TrainingSetError(`A reason is at most ${TRAINING_REASON_MAX} characters.`);
  return { role, droppedReason: reason };
}

interface BoundBytes {
  readonly source: TrainingItemSource | TrainingCharacterViewSource;
  readonly bytesSha256: string;
  readonly byteLength: number;
  readonly extension: string;
}

async function bindFrame(runId: string, frame: unknown): Promise<BoundBytes> {
  try {
    const saved = await saveLabTakeFrame(runId, frame);
    const run = readLabRun(runId);
    return {
      source: {
        runId,
        takeSha256: saved.origin.takeSha256,
        frame: saved.origin.frame,
        ptsSeconds: saved.origin.ptsSeconds,
        inputSha256: saved.input.sha256,
        width: saved.origin.width,
        height: saved.origin.height,
        fps: saved.origin.fps,
        takePrompt: run?.prompt ?? "",
        ref: { filename: saved.input.ref.filename, subfolder: saved.input.ref.subfolder ?? "", type: saved.input.ref.type === "input" ? "input" : "output" },
      },
      bytesSha256: saved.input.sha256,
      byteLength: saved.input.byteLength,
      extension: saved.input.extension,
    };
  } catch (error) {
    if (error instanceof LabTakeFrameError) throw new TrainingSetError(error.message, error.status, "training-item-source");
    throw error;
  }
}

async function bindTake(runId: string, kind: "take-clip" | "take-still"): Promise<BoundBytes> {
  const run = readLabRun(runId);
  if (!run) throw new TrainingSetError("No such Lab Run.", 404, "training-item-source");
  if (run.status !== "succeeded" || !run.output) throw new TrainingSetError("That Lab Run has no finished result.", 409, "training-item-source");
  const wantVideo = kind === "take-clip";
  if ((run.output.mediaKind === "video") !== wantVideo) {
    throw new TrainingSetError(wantVideo ? "That Lab Run made a picture; add it as a picture." : "That Lab Run made a clip; add it as a clip, or add one of its frames.", 409, "training-item-source");
  }
  const identity = await identifyLocalArtifact(run.output.ref).catch(() => null);
  if (!identity) throw new TrainingSetError("That Lab Run's file is not on disk.", 409, "training-item-source");
  if (identity.sha256 !== run.output.sha256) {
    throw new TrainingSetError("That Lab Run's file no longer matches its receipt, so it is not added.", 409, "training-item-source");
  }
  const file = refToPath(run.output.ref);
  const extension = path.extname(run.output.ref.filename).slice(1).toLowerCase();
  const ref = { filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type === "input" ? "input" as const : "output" as const };
  if (wantVideo) {
    const probe = await probeLabVideo(file);
    return {
      source: { runId, takeSha256: identity.sha256, width: probe.width, height: probe.height, frames: probe.frames, fps: probe.fps, takePrompt: run.prompt, ref },
      bytesSha256: identity.sha256,
      byteLength: identity.byteLength,
      extension,
    };
  }
  const size = await probeLabImage(file).catch(() => ({ width: null, height: null }));
  return {
    source: { runId, takeSha256: identity.sha256, width: size.width, height: size.height, takePrompt: run.prompt, ref },
    bytesSha256: identity.sha256,
    byteLength: identity.byteLength,
    extension,
  };
}

/**
 * One of the set's subject's own Canvas pictures (2026-09-29), bound the way the Lab's "Put a
 * character in" binds it: the library copies the view's exact bytes into the Lab's input store after
 * re-hashing them against the digest its record holds (an upload, which records none, against the
 * digest the picker showed), and the item binds that copy. The character is the SET's subject, never
 * one named in the request, and the copy outlives the view being replaced or the character retired.
 */
async function bindCharacterView(subjectId: string, view: unknown, expectedSha256: unknown, lookId: unknown): Promise<BoundBytes> {
  if (typeof expectedSha256 !== "string" || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
    throw new TrainingSetError("A Canvas picture is added by the SHA-256 its picker showed (expectedSha256), so a picture replaced since is never bound unseen.");
  }
  try {
    const copied = await storeLabCharacterReference(subjectId, view, { expectedSha256, ...(lookId === undefined ? {} : { lookId }) });
    const { input, offer } = copied;
    const refOf = (ref: { filename: string; subfolder?: string; type?: string }) => ({ filename: ref.filename, subfolder: ref.subfolder ?? "", type: ref.type === "input" ? "input" as const : "output" as const });
    return {
      source: {
        characterId: offer.characterId,
        view: offer.view,
        ...(offer.lookId ? { lookId: offer.lookId, lookName: offer.lookName ?? "" } : {}),
        authority: offer.authority,
        canvasRef: refOf(offer.ref),
        recordedSha256: offer.authority === "upload" ? null : offer.sha256,
        inputSha256: input.sha256,
        ref: refOf(input.ref),
        width: input.width,
        height: input.height,
      },
      bytesSha256: input.sha256,
      byteLength: input.byteLength,
      extension: input.extension,
    };
  } catch (error) {
    if (error instanceof LabCharacterReferenceError) throw new TrainingSetError(error.message, error.status, "training-item-source");
    throw error;
  }
}

export async function addTrainingItemFromRequest(setId: string, body: unknown): Promise<TrainingItemView> {
  if (!UUID.test(setId)) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
  const set = trainingSetForWrite(setId);
  if (!set) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
  const input = record(body);
  const kind = input.kind;
  if (!isTrainingItemKind(kind)) throw new TrainingSetError("An item is a take-frame, a take-clip, a take-still or a character-view.");
  if (kind === "character-view") {
    const { role, droppedReason } = roleAndReason(input);
    const caption = input.caption;
    const refusal = trainingCaptionRefusal(caption, set.trigger, role);
    if (refusal) throw new TrainingSetError(refusal, 400, "training-caption");
    const bound = await bindCharacterView(set.subjectId, input.view, input.expectedSha256, input.lookId);
    // A Canvas picture has no Lab lineage: none is invented.
    return insertTrainingItem(setId, { kind, ...bound, caption: caption as string, role, droppedReason, lineage: null });
  }
  const runId = typeof input.runId === "string" ? input.runId : "";
  if (!UUID.test(runId)) throw new TrainingSetError("An item is named by its Lab Run id.");
  const { role, droppedReason } = roleAndReason(input);
  const caption = input.caption;
  const refusal = trainingCaptionRefusal(caption, set.trigger, role);
  if (refusal) throw new TrainingSetError(refusal, 400, "training-caption");
  const bound = kind === "take-frame" ? await bindFrame(runId, input.frame) : await bindTake(runId, kind);
  // Derived once, now, from the Lab's own records; stored beside the item, in neither its digest nor its caption.
  const lineage = deriveTrainingItemLineage(runId);
  return insertTrainingItem(setId, { kind, ...bound, caption: caption as string, role, droppedReason, lineage });
}

export function patchTrainingItemFromRequest(setId: string, itemId: string, body: unknown): TrainingItemView {
  if (!UUID.test(setId) || !UUID.test(itemId)) throw new TrainingSetError("No such item.", 404, "training-item-missing");
  const current = trainingItemForWrite(setId, itemId);
  if (!current) throw new TrainingSetError("No such item in this set.", 404, "training-item-missing");
  const input = record(body);
  const caption = input.caption === undefined ? current.item.caption : input.caption;
  const merged = {
    role: input.role === undefined ? current.item.role : input.role,
    droppedReason: input.droppedReason === undefined ? current.item.droppedReason : input.droppedReason,
  };
  const { role, droppedReason } = roleAndReason(merged, current.item.role);
  const refusal = trainingCaptionRefusal(caption, current.trigger, role);
  if (refusal) throw new TrainingSetError(refusal, 400, "training-caption");
  const why = input.why === undefined ? { why: current.item.why, refusal: null } : parseTrainingWhy(input.why);
  if (why.refusal) throw new TrainingSetError(why.refusal, 400, "training-why");
  const tags = input.tags === undefined ? { tags: current.item.tags, refusal: null } : parseTrainingTags(input.tags);
  if (tags.refusal || !tags.tags) throw new TrainingSetError(tags.refusal ?? "tags are malformed.", 400, "training-tags");
  return updateTrainingItem(setId, itemId, { caption: caption as string, role, droppedReason, why: why.why, tags: tags.tags });
}

/**
 * PATCH a set { brief }: the Brief's judging words, seeds, look target and
 * before reel (Training Studio B9), replaced whole. The dataset digest does
 * not move. Every pinned take must be a Lab Run that finished, so the Brief
 * never points at nothing.
 */
export function patchTrainingSetFromRequest(setId: string, body: unknown): TrainingSetView {
  if (!UUID.test(setId) || !trainingSetForWrite(setId)) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
  const input = record(body);
  const unknown = Object.keys(input).filter((key) => key !== "brief");
  if (unknown.length) throw new TrainingSetError(`A set's PATCH changes its brief only; it has no ${unknown.join(", ")} here.`, 400, "invalid-request");
  const parsed = parseTrainingBrief(input.brief);
  if (parsed.refusal || !parsed.brief) throw new TrainingSetError(parsed.refusal ?? "brief is malformed.", 400, "training-brief");
  for (const runId of [...parsed.brief.lookTargetRunIds, ...parsed.brief.beforeReelRunIds]) {
    const run = readLabRun(runId);
    if (!run || run.status !== "succeeded" || !run.output) {
      throw new TrainingSetError(`Lab Run ${runId.slice(0, 8)} is not a finished take, so it cannot be pinned.`, 409, "training-brief-take");
    }
  }
  for (const cell of parsed.brief.judging) {
    if (cell.source.startsWith("from-take:") && !readLabRun(cell.source.slice("from-take:".length))) {
      throw new TrainingSetError(`The words' take ${cell.source.slice("from-take:".length, "from-take:".length + 8)} is not a Lab Run.`, 409, "training-brief-take");
    }
  }
  return updateTrainingSetBrief(setId, parsed.brief);
}

/** GET one set, with the lint's castform-noun underline when the subject has a cast form. A read. */
export async function readTrainingSetForView(setId: string): Promise<TrainingSetView | null> {
  const plain = readTrainingSet(setId);
  if (!plain) return null;
  const character = await getCharacter(plain.subjectId).catch(() => null);
  const castForm = (character as { castForm?: { form?: unknown } } | null)?.castForm?.form;
  return typeof castForm === "string" && castForm.trim() ? readTrainingSet(setId, { castForm }) : plain;
}

export function trainingErrorBody(error: unknown): { status: number; body: { error: string; code: string; refusals?: unknown } } {
  if (error instanceof TrainingSetError) return { status: error.status, body: { error: error.message, code: error.code } };
  if (error && typeof error === "object" && "status" in error && "code" in error && error instanceof Error) {
    const status = Number((error as { status: unknown }).status);
    const refusals = (error as { refusals?: unknown }).refusals;
    return {
      status: Number.isInteger(status) ? status : 400,
      body: { error: error.message, code: String((error as { code: unknown }).code), ...(Array.isArray(refusals) ? { refusals } : {}) },
    };
  }
  return { status: 500, body: { error: error instanceof Error ? error.message : String(error), code: "training-error" } };
}

/**
 * CHANGE A SET'S TRIGGER (2026-11-15, owner: "users are going to get confused because we set the trigger word in the
 * plan... and we can't change it... once locked don't change... but we need something"). A trigger lives in the
 * set's captions, so changing it is swapping that word, as a word of its own, in every caption and in the brief's
 * judging words; it is never added where it was not.
 *  - "rename" changes the set itself, and only while no training run has used it: a run's adapters answer to the
 *    word the set had, so renaming under them would leave them answering to a word no set carries.
 *  - "copy" makes a new set for the same subject with the same pictures, roles, reasons, whys and tags, the word
 *    swapped; the original set, its runs and their adapters stay exactly as they were.
 */
export function retriggerTrainingSetFromRequest(setId: string, body: unknown): { readonly set: TrainingSetView; readonly mode: "rename" | "copy"; readonly changedCaptions: number } {
  if (!UUID.test(setId)) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
  const input = record(body);
  const unknown = Object.keys(input).filter((key) => !["trigger", "mode", "name"].includes(key));
  if (unknown.length) throw new TrainingSetError(`Changing a trigger takes trigger, mode and name; it has no ${unknown.join(", ")}.`, 400, "invalid-request");
  const set = readTrainingSet(setId);
  if (!set) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
  const refusal = trainingTriggerRefusal(input.trigger);
  if (refusal) throw new TrainingSetError(refusal, 400, "training-trigger");
  const trigger = input.trigger as string;
  if (trigger === set.trigger) throw new TrainingSetError(`This set's trigger is already "${trigger}".`, 400, "training-trigger");
  if (input.mode !== "rename" && input.mode !== "copy") throw new TrainingSetError('mode is "rename" (this set) or "copy" (a new set).', 400, "invalid-request");
  const typedName = typeof input.name === "string" ? input.name.trim() : "";
  if (typedName.length > TRAINING_SET_NAME_MAX) throw new TrainingSetError(`A set's name is at most ${TRAINING_SET_NAME_MAX} characters.`);
  const caption = (current: string) => captionWithTrigger(current, set.trigger, trigger);
  const changedCaptions = set.items.filter((item) => caption(item.caption) !== item.caption).length;
  const brief: TrainingBrief | null = set.brief ? { ...set.brief, judging: set.brief.judging.map((cell) => ({ ...cell, prompt: captionWithTrigger(cell.prompt, set.trigger, trigger) })) } : null;
  const defaultName = `${set.subjectName} · ${trigger}`;
  if (input.mode === "rename") {
    const runs = countTrainingRunsForSet(setId);
    if (runs > 0) {
      throw new TrainingSetError(`${runs === 1 ? "A training run has" : `${runs} training runs have`} used this set, and ${runs === 1 ? "its adapters answer" : "their adapters answer"} to "${set.trigger}". Copy it to a new set with "${trigger}" instead, so they keep working.`, 409, "training-set-trained");
    }
    const name = typedName || (set.name === `${set.subjectName} · ${set.trigger}` ? defaultName : set.name);
    return { set: retriggerTrainingSetInPlace(setId, { trigger, name, caption, brief }), mode: "rename", changedCaptions };
  }
  return { set: copyTrainingSetWithTrigger(setId, { trigger, name: typedName || defaultName, caption, brief }), mode: "copy", changedCaptions };
}

