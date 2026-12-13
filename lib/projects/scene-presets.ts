import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";
import type { CastPolicy } from "./cast-policy";

/**
 * Scene presets — a starting pair of prompts for a panel, and nothing else.
 *
 * ## What a preset IS
 *
 * A frozen declaration that produces TWO prompt drafts and one take length,
 * under a stated cast policy. It stamps and disappears: no stored pointer, no
 * lane selection, no state on the Shot. The producer edits what it wrote, and
 * from that moment the text is theirs.
 *
 * That is deliberate, and it is the precedent #57 set. A preset that stayed
 * attached would be a second owner of the prompt, and the prompt already has one.
 *
 * ## Why the slots are named after the vendor's own headings
 *
 * https://docs.ltx.io/open-source-model/usage-guides/prompting-guide lists six
 * "Key Elements to Include". Those are the slot names here, and they are the same
 * grouping `compileLtxI2vGuideV1` splits on:
 *
 *   keyframe  1. Establish the Shot      cinematography terms, shot scale
 *             2. Set the Scene           lighting, colour, texture, atmosphere
 *             4. Define the Character(s) age, hair, clothing, distinguishing features
 *   motion    3. Describe the Action     a natural sequence, beginning to end
 *             5. Camera Movement         how AND when the camera moves
 *             6. Describe the Audio      ambient, music, speech, singing
 *
 * Binding the vendor's headings rather than inventing a scheme is what makes a
 * version bump cheap: re-read one doc section, add v2 entries beside v1.
 *
 * ## Why the split is exactly right for OUR lane
 *
 * Our only clip lane is image-to-video, and the vendor's i2v guide
 * (docs.ltx.io/open-source-model/usage-guides/image-to-video) is explicit about
 * what its prompt should contain:
 *
 *   "In Image-to-Video, the prompt describes what should HAPPEN, as the model
 *    already knows what the scene looks like from your image. Focus on: Motion
 *    and action - how subjects move or change over time; Camera movement -
 *    tracking, panning, zooming, or a static shot; Audio - dialogue (in
 *    quotation marks), music, ambient sound."
 *
 * Motion, camera, audio — the three slots in `motion` below, and nothing else.
 * The scene description belongs to the KEYFRAME stage, which is a different
 * model on a different graph, and re-describing it in the clip text is the
 * mistake the guide is warning about.
 *
 * The same page names i2v as the right choice "when you want to maintain a
 * character's appearance, control the composition, or animate an existing
 * image" — which is the whole architecture of this cockpit stated by the vendor.
 *
 * ## The vendor rules this text must satisfy
 *
 * Quoted from that page, and each one shaped the presets below:
 *  - "Aim for roughly 4-8 descriptive sentences" for a simple single shot.
 *  - "Use present tense verbs for action and movement."
 *  - "Write your prompt as a single flowing paragraph."
 *  - "Match the level of detail to the shot scale (close-ups need more detail
 *    than wide shots)."
 *  - Element 4: "Express emotion through physical cues, not abstract labels."
 *  - Element 5: "Describing how subjects appear AFTER the movement helps the
 *    model complete the motion accurately."
 *  - Element 6: "Place spoken dialogue in quotation marks."
 *
 * ## The three traps this repo has already paid for
 *
 * 1. NO LABEL-LIKE TOKENS. The vendor's own caveat: on-screen text "exact
 *    spelling and consistency across frames are not guaranteed... add critical
 *    titles, labels, or logos in post". Measured here: a cast NAME reaching a
 *    prompt as a bare word rendered a "zbw" LOGOTYPE with no people in frame.
 *    Negatives cannot save it — both clip templates run CFGGuider at cfg 1, where
 *    the guidance delta is zero and a negative prompt is not evaluated at all.
 *
 * 2. NO PERSON NAMED IN THE KEYFRAME on a cast lane. Measured 2026-08-19: a
 *    person-naming keyframe prompt on the sheet lane scored identity_anchor
 *    0.218 — BELOW the 0.343 stranger floor — against 0.512 for a place-only
 *    prompt. The sheet supplies the person; the keyframe supplies the
 *    composition. So `keyframe.subject` describes GEOMETRY — where a figure
 *    stands, how large in frame — and never who.
 *
 * 3. FRAMING IS NOT ASSIGNED BY ARITHMETIC. `withFraming` used to append a
 *    phrase chosen by `MOTION_FRAMING[index % 6]`, so a shot's framing came from
 *    its position in a list. It was deleted on the grounds that framing is the
 *    highest-consequence decision on a panel — close-up and medium lock identity,
 *    wide is approximate regardless of engine — and "cannot be assigned by
 *    arithmetic". A preset is a producer CHOOSING, which is the opposite, and
 *    every preset states whether its framing holds a face.
 */
export interface ScenePreset {
  readonly id: string;
  readonly version: 1;
  readonly label: string;
  /** One line the producer reads before picking. */
  readonly summary: string;
  /**
   * Which cast policy this preset is offerable under.
   *
   * "none" presets carry no person and are offered everywhere. "one" presets
   * describe a figure and are offered only on a piece that may hold people —
   * offering one on a silent visual would be advertising a shot that
   * `assertProjectAllowsCast` refuses.
   */
  readonly requiresCast: CastPolicy;
  /** Vendor elements 1, 2, 4 — the START FRAME. Never names a person. */
  readonly keyframe: {
    readonly shot: string;
    readonly scene: string;
    readonly subject: string | null;
  };
  /** Vendor elements 3, 5, 6 — the CLIP. */
  readonly motion: {
    readonly action: string;
    readonly camera: string;
    readonly audio: string;
  };
  /** Seconds. Must not exceed the model horizon. */
  readonly takeSeconds: number;
  /**
   * Does this framing hold a face?
   *
   * Displayed, never inferred. Measured on this rig: tight and medium framings
   * lock identity; wide is approximate regardless of engine, and an identity
   * score is uninterpretable once `medianFaceHeightFrac` drops below 0.15.
   */
  readonly locksIdentity: boolean;
}

const preset = (value: ScenePreset): ScenePreset => Object.freeze(value);

/**
 * ESTABLISHING EXTERIOR — no people, wide, the place is the subject.
 *
 * The keyframe carries elements 1 and 2 and no subject at all: a wide shot with
 * nobody in it has no character to define. `locksIdentity: false` is not a
 * caveat here, it is the point.
 */
const ESTABLISHING_EXTERIOR = preset({
  id: "establishing-exterior",
  version: 1,
  label: "Establishing exterior",
  summary: "A place, held wide, with nobody in it. Opens a scene.",
  requiresCast: "none",
  keyframe: {
    shot: "A wide establishing shot of the location, horizon low in the frame.",
    scene:
      "Late overcast afternoon, flat even light with no hard shadows, a muted grey-blue palette, wet asphalt and weathered concrete holding a dull sheen.",
    subject: null,
  },
  motion: {
    action:
      "Nothing in the scene moves except the air: loose grit drifts across the ground and settles, and a slack cable sways once and comes to rest.",
    camera:
      "The camera drifts steadily sideways at a constant speed and settles, leaving the horizon level and the space open on the right.",
    audio: "Low wind across open ground, distant traffic, no music.",
  },
  takeSeconds: 6,
  locksIdentity: false,
});

/**
 * CHARACTER CLOSE — one person, tight, identity is the job.
 *
 * `keyframe.subject` states GEOMETRY only. On a sheet lane the sheet supplies who
 * this is; naming them here measured 0.218 against a 0.343 stranger floor.
 *
 * Element 4's rule does the work in the motion half instead: emotion is written
 * as physical cues — a jaw setting, a breath — never as an abstract label.
 */
const CHARACTER_CLOSE = preset({
  id: "character-close",
  version: 1,
  label: "Character close",
  summary: "One person, held close. The framing that keeps a face.",
  requiresCast: "single",
  keyframe: {
    shot: "A close-up, the head and shoulders filling most of the frame, sharp focus on the eyes.",
    scene:
      "Soft directional light from one side, deep shadow on the opposite cheek, a dark uncluttered background falling away behind.",
    subject: "The figure is centred and faces the camera, shoulders square, filling the frame from the collarbone up.",
  },
  motion: {
    action:
      "The figure holds still, blinks once slowly, and draws a single breath that lifts the shoulders and lowers them.",
    camera: "The camera pushes in almost imperceptibly and holds, ending slightly tighter on the face.",
    audio: "Close room tone, a faint breath, no music.",
  },
  takeSeconds: 6,
  locksIdentity: true,
});

/**
 * OBJECT DETAIL — no people, macro, texture is the subject.
 *
 * The vendor's "match the level of detail to the shot scale" cuts both ways: a
 * close-up needs MORE detail than a wide, and this preset is the densest of the
 * three because at macro scale there is nothing else for the model to hold onto.
 */
const OBJECT_DETAIL = preset({
  id: "object-detail",
  version: 1,
  label: "Object detail",
  summary: "A macro insert. Texture and light, no people.",
  requiresCast: "none",
  keyframe: {
    shot: "An extreme close-up detail insert, the object filling the frame, shallow depth of field falling off sharply behind.",
    scene:
      "A single warm practical light raking across the surface from the left, catching grain and micro-scratches, the background dropping to near black.",
    subject: null,
  },
  motion: {
    action:
      "The object stays still while the raking light travels slowly across its surface from left to right, lifting the texture into relief and passing off the edge.",
    camera: "The camera holds a locked macro frame and does not move.",
    audio: "Quiet room tone, a faint low hum, no music.",
  },
  takeSeconds: 5,
  locksIdentity: false,
});

/**
 * CHARACTER MEDIUM — one person, waist up, something actually happens.
 *
 * The workhorse, and the gap the first three left. "Character close" holds a
 * face but nothing can move in it; the establishing and detail presets have
 * nobody. A medium shot is the one framing that holds identity AND has room for
 * an action — `FRAMING_PRESETS` marks medium as identity-locking, and the
 * measured rule behind that is face size, not framing name.
 *
 * The action is deliberately simple. The vendor's own caveat: "highly chaotic
 * motion can still introduce artifacts; simpler, more plausible motion is more
 * reliable" (prompting guide, "Keep in Mind"). A turn and a step is plausible
 * motion; a fight is not, at least not as a starting draft.
 */
const CHARACTER_MEDIUM = preset({
  id: "character-medium",
  version: 1,
  label: "Character medium",
  summary: "One person, waist up, moving. Holds the face and has room to act.",
  requiresCast: "single",
  keyframe: {
    shot: "A medium shot framed from roughly the waist up, the subject slightly off-centre with space ahead of them.",
    scene:
      "Even directional light from a high window, cool neutral palette, a plain wall falling out of focus a few feet behind.",
    subject: "The figure stands squared to the camera, head and torso filling the upper two thirds of the frame.",
  },
  motion: {
    action:
      "The figure turns their head to look off-frame, holds there for a moment, then takes one unhurried step forward and stops.",
    camera: "The camera holds a steady frame and lets the figure move within it, ending with them nearer and still centred.",
    audio: "Quiet interior room tone, one soft footfall, no music.",
  },
  takeSeconds: 6,
  locksIdentity: true,
});

/**
 * Offerable today.
 *
 * The registry/history split is proven twice in this tree already —
 * `CHARACTER_MANAGED_REFERENCE_RECIPES` beside `..._HISTORY`, and
 * `LTX_RENDER_BUDGET_IDS` beside `LTX_OFFERED_RENDER_BUDGET_IDS`, whose comment
 * reads "declining to offer them costs nothing". A retired preset stays
 * RESOLVABLE so a Shot stamped by it can still explain where its words came from.
 */
export const SCENE_PRESETS: readonly ScenePreset[] = Object.freeze([
  ESTABLISHING_EXTERIOR,
  CHARACTER_CLOSE,
  CHARACTER_MEDIUM,
  OBJECT_DETAIL,
]);

/** Offerable plus retired. Nothing is retired yet; the seam exists from day one. */
export const SCENE_PRESET_HISTORY: readonly ScenePreset[] = Object.freeze([...SCENE_PRESETS]);

/** Exact `{id, version}` lookup. Retired presets resolve; unknown ones do not. */
export function scenePresetForIdentity(input: {
  readonly id: unknown;
  readonly version: unknown;
}): ScenePreset | null {
  if (typeof input.id !== "string" || input.version !== 1) return null;
  return SCENE_PRESET_HISTORY.find((entry) => entry.id === input.id) ?? null;
}

/** The presets a piece may offer, given what it is allowed to hold. */
export function offerableScenePresets(policy: CastPolicy): readonly ScenePreset[] {
  return SCENE_PRESETS.filter(
    (entry) => entry.requiresCast === "none" || policy !== "none",
  );
}

export interface ScenePresetDraft {
  readonly keyframePrompt: string;
  readonly motionPrompt: string;
  readonly takeSeconds: number;
}

/**
 * The two drafts a preset produces.
 *
 * Joined with a space into single flowing paragraphs, per the vendor's "write
 * your prompt as a single flowing paragraph". The keyframe half omits `subject`
 * when the preset carries nobody rather than emitting an empty sentence.
 */
export function scenePresetDraft(entry: ScenePreset): ScenePresetDraft {
  const keyframePrompt = [entry.keyframe.shot, entry.keyframe.scene, entry.keyframe.subject]
    .filter((part): part is string => !!part)
    .join(" ");
  const motionPrompt = [entry.motion.action, entry.motion.camera, entry.motion.audio].join(" ");
  return { keyframePrompt, motionPrompt, takeSeconds: entry.takeSeconds };
}

/** Every preset's take length must sit inside the model horizon. */
export const SCENE_PRESET_MAX_SECONDS = LTX25_MAX_SECONDS;
