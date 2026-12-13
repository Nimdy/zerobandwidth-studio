/**
 * WHAT TO DO NEXT, IN THE TRAINING STUDIO (owner, 2026-11-11: "look at everything and make the improvements ... focus
 * on the train"). The studio's five stops (Plan, Training set, Train, Judge, Use) had no order and no next step: an
 * empty set showed the same "No run yet" line on every stop. This reads the subject's own records and says the one
 * thing that is missing, in the order a LoRA needs it, with the stop that does it. It decides nothing and presses
 * nothing: Start, captions and the trigger stay the artist's.
 *
 * Client-safe: pure.
 */
import { captionCarriesTrigger, type TrainingSetView } from "@/lib/training/training-contract";
import { trainingTestSceneGuidance, TRAINING_PREVIEWED_SCENES } from "@/lib/training/training-test-scenes";
import type { TrainStop } from "@/lib/training/train-link";
import type { SubjectWords } from "@/lib/training/training-subject";

/** The vendor's guidance for a likeness set (not measured here); used only to say how far the set has to go. */
export const TRAINING_SET_TARGET = Object.freeze({ low: 30, high: 40 });

/** The studio's stops, numbered and named as an artist would say them. */
export const TRAIN_STOP_NAMES: Readonly<Record<TrainStop, string>> = Object.freeze({
  brief: "Plan",
  set: "Training set",
  run: "Train",
  judge: "Judge",
  use: "Use",
});
export const TRAIN_STOP_NUMBER: Readonly<Record<TrainStop, number>> = Object.freeze({ brief: 1, set: 2, run: 3, judge: 4, use: 5 });

export interface TrainingNextStep {
  readonly stop: TrainStop;
  /** One sentence: what is missing and why. */
  readonly text: string;
  /** Whether the subject is ready to start a run (every earlier step has what a run needs). */
  readonly ready: boolean;
}

/**
 * The next thing a subject without a run needs. `set` is the subject's set as read (null while it has none);
 * `hasSet` says whether one exists at all (the set may still be loading).
 */
export function trainingNextStep(input: { readonly name: string; readonly words: SubjectWords; readonly hasSet: boolean; readonly set: TrainingSetView | null }): TrainingNextStep | null {
  const { name, words, hasSet, set } = input;
  if (!hasSet) {
    return { stop: "brief", ready: false, text: `Step 1 · Plan: choose a trigger word for ${name}. It makes ${words.possessive} training set; you type it in your words later to call ${words.object} up.` };
  }
  if (!set) return null;
  const train = set.items.filter((item) => item.role === "train");
  if (train.length === 0) {
    return { stop: "set", ready: false, text: `Step 2 · Training set: add pictures of ${name} to learn from. ${TRAINING_SET_TARGET.low}–${TRAINING_SET_TARGET.high} varied pictures is the usual target; start with ${words.possessive} own Canvas pictures.` };
  }
  const missing = train.filter((item) => !captionCarriesTrigger(item.caption, set.trigger)).length;
  if (missing > 0) {
    return { stop: "set", ready: false, text: `Step 2 · Training set: ${missing} training caption${missing === 1 ? "" : "s"} still lack${missing === 1 ? "s" : ""} ${set.trigger}. Every caption names ${words.object} with it; nothing adds it for you.` };
  }
  const scenes = (set.brief?.judging ?? []).slice(0, TRAINING_PREVIEWED_SCENES);
  const scenesReady = scenes.length === TRAINING_PREVIEWED_SCENES && scenes.every((cell) => {
    const guidance = trainingTestSceneGuidance(cell.prompt, set.trigger);
    return !guidance.empty && guidance.problems.length === 0;
  });
  if (!scenesReady) {
    return { stop: "brief", ready: false, text: `Step 1 · Plan: save two test scenes with ${set.trigger} in them, so every checkpoint shows how ${name} is learning. (A run can also start with previews off.)` };
  }
  const few = train.length < TRAINING_SET_TARGET.low ? ` The set has ${train.length} training picture${train.length === 1 ? "" : "s"}; ${TRAINING_SET_TARGET.low}–${TRAINING_SET_TARGET.high} is the usual target.` : "";
  return { stop: "run", ready: true, text: `Ready for step 3 · Train: open New run…, read the cost and settings, then press Start. Nothing trains until you do.${few}` };
}
