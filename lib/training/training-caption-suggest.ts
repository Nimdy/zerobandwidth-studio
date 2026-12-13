import { captionCarriesTrigger, lintTrainingCaption, type CaptionLintKind } from "@/lib/training/training-contract";

/**
 * THE CAPTION WRITER'S WORDS (owner 2026-11-12, on the Add sheet: "this will be way to hard for
 * users... AI suggest auto populate or the user can do it manually").
 *
 * The vision model (Qwen3-VL-8B on :8091, CPU) LOOKS at the picture a set item will hold (or four
 * frames of a clip) and writes its caption. Since version 2 the caption names what the subject wears
 * (training-contract.ts, CAPTION_APPEARANCE_WORDS): read on four of Bandwidth's frames, it said "a green
 * jacket, brown pants, and boots", "a dark denim jacket, olive pants, and boots", "a white eyelet dress"
 * and "a white top with eyelet details", each right, the cap of the first left out. The caption it returns lands in the artist's box, where
 * it is read and changed before Add; nothing is stored until Add, exactly as before.
 *
 * What a caption should say is the house's caption lint, not a new policy: the subject named by the
 * trigger, never a description of what the subject looks like (the pixels carry that, and a word that
 * disagrees wins, AGENTS.md), never the cast form or "a figure", no negation. So the instruction asks
 * for what CHANGES from picture to picture: the action, which way the subject faces, how much of the
 * subject is in frame, the expression, and the place and light.
 *
 * Measured 2026-11-12 on the Spark, every frame opened beside its caption:
 *  - an instruction that LISTED the categories was echoed back as a list ("framing shifts from full
 *    body to waist up, faces toward viewer, pose changes…");
 *  - two example captions fixed the form but were COPIED: three of eleven middle frames of Bandwidth's
 *    starter pack, all three in profile, came back word for word as the first example, "stands turned
 *    away from the viewer, full body, arms at the sides, on a plain grey backdrop in soft even light";
 *  - naming the facing choices (toward the viewer, three-quarters, in profile left or right, the back
 *    to the viewer) with ONE example from another kind of picture (a rainy street at night) read all
 *    eleven correctly: the three profiles "in profile to the right", the back "with the back to the
 *    viewer", the fronts and the close-ups as they are.
 * Pictures go at 512 px on the long side: about 11 s a frame on the CPU (with the test suite running
 * beside it), where 1024 px took about 45 s for the same answers.
 *
 * A CLIP is shown as ONE picture, its four frames side by side. Given as four separate pictures the
 * model did not follow the motion: a turnaround from her front to her back came back "stands still,
 * full body, facing the viewer", and a glance-then-laugh as "turns her head slightly". The same frames
 * as one left-to-right strip: "turns from facing the viewer to facing away, full body" and "turns her
 * head from facing the viewer to profile to the right, then to facing the viewer again while smiling"
 * (about 20 s a clip).
 */

/** 2 (2026-11-12): the outfit is named. 1: it was not. */
export const TRAINING_CAPTION_WRITER_VERSION = 2;

/** Frames a clip is read at: four evenly spaced, first to last. */
export const TRAINING_CAPTION_CLIP_FRAMES = 4;

/** Lint findings that make a written caption worth one more try. Advisory kinds the artist may want (light, labels) are left to the underline. */
export const CAPTION_WRITER_RETRY_KINDS: readonly CaptionLintKind[] = Object.freeze(["appearance", "figure", "negation", "castform-noun", "trigger-missing", "trigger-twice"]);

const NAMES_NOT_TO_USE = ["woman", "man", "person", "figure", "girl", "boy", "lady", "guy"];

/** The head noun of the cast form ("a woman" → "woman"), when it is a word worth naming. */
function castNoun(castForm: string | null | undefined): string | null {
  const head = (castForm ?? "").trim().split(/\s+/).pop() ?? "";
  return head.length >= 3 ? head.toLowerCase() : null;
}

/** The instruction for one picture (frames = 1) or a clip read as `frames` pictures in order. */
export function trainingCaptionInstruction({ trigger, castForm, frames }: { trigger: string; castForm?: string | null; frames: number }): string {
  const noun = castNoun(castForm);
  const names = [...new Set([...NAMES_NOT_TO_USE, ...(noun ? [noun] : [])])];
  const faces = `which way ${trigger} faces (toward the viewer, three-quarters to one side, in profile to the left or right, or with the back to the viewer)`;
  const amount = `how much of ${trigger} is in the picture (head and shoulders, waist up, or full body)`;
  const wears = `what ${trigger} is wearing, in a few plain words`;
  const never = `Never describe ${trigger}'s face, hair, eyes, skin or body, and never call ${trigger} ${names.map((name, index) => `${index === names.length - 1 ? "or " : ""}${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`).join(", ")}.`;
  const lines = frames > 1
    ? [
      `This picture is ${frames} frames of one short clip of a character called ${trigger}, side by side, in order from left to right. It is for a training caption of the clip.`,
      `Write one plain sentence that starts with ${trigger} and says what ${trigger} does from the first frame to the last; ${faces}, and how that changes; ${amount}; ${wears}; and the place and light around ${trigger}.`,
    ]
    : [
      `This is a picture of a character called ${trigger}, for a training caption.`,
      `Write one plain sentence that starts with ${trigger} and says what ${trigger} is doing; ${faces}; ${amount}; ${wears}; the expression when the face is seen; and the place and light around ${trigger}.`,
    ];
  return [
    ...lines,
    never,
    "Say only what is there, never what is not.",
    `An example of the form, from another ${frames > 1 ? "clip" : "picture"}: ${trigger} walks toward the viewer${frames > 1 ? " and stops" : ""} in a long grey coat, waist up, smiling, on a rainy street at night lit by neon signs.`,
    "Answer with the caption only.",
  ].join("\n");
}

/** The longest side a picture is shown to the caption writer at (see the measurement above). */
export const TRAINING_CAPTION_PICTURE_PX = 512;
/** A clip's strip: each frame this tall, this far apart, the whole at most this wide. */
export const TRAINING_CAPTION_STRIP = Object.freeze({ frameHeight: 384, gap: 12, maxWidth: 1024 });

/**
 * The model's answer as a caption: its first line, without a "Caption:" lead or wrapping quotes, on
 * one line. When the answer does not name the trigger, it is put in front ("hband, …"), in plain
 * sight in the box: the writer was asked to start with it, and a caption without it cannot be added.
 */
export function tidyTrainingCaption(answer: string, trigger: string): string {
  const line = answer.split(/\r?\n/).map((entry) => entry.trim()).find(Boolean) ?? "";
  let caption = line.replace(/^(?:training\s+)?caption\s*[:：-]\s*/i, "").trim();
  caption = caption.replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "").replace(/\s+/g, " ").trim();
  if (!caption) return "";
  if (!captionCarriesTrigger(caption, trigger)) caption = `${trigger}, ${caption.charAt(0).toLowerCase()}${caption.slice(1)}`;
  return caption;
}

/** The kinds in a written caption worth one more try (empty: keep it). */
export function captionWriterFlaws(caption: string, trigger: string, castForm: string | null): CaptionLintKind[] {
  if (!caption) return ["trigger-missing"];
  return [...new Set(lintTrainingCaption(caption, trigger, { castForm }).map((finding) => finding.kind).filter((kind) => CAPTION_WRITER_RETRY_KINDS.includes(kind)))];
}
