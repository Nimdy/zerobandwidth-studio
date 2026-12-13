import type { AspectId, Energy, NegativePresetId } from "./types";

/**
 * Abstract / no-character preset — the default from the source workflow.
 * Blocks text, logos, AND people so no random AI humans appear.
 */
export const ABSTRACT_NEGATIVE =
  "text, subtitles, captions, lyric text, logo, watermark, UI, credits, title card, random typography, unreadable text, poster design, album cover layout, frame border, people, person, human, man, woman, face, portrait, eyes, hands, fingers, arms, legs, body, crowd, performer, singer, dancer, humanoid figure, bad anatomy, distorted body, duplicate objects, cheap CGI, plastic render, cartoon, anime, video game look, stock footage look, low quality, blurry, low detail, noisy image, oversaturated, underexposed, blown highlights, muddy shadows, compression artifacts, flicker, jitter, warped geometry, melting structures, broken horizon, unstable camera, chaotic motion, jump cuts inside shot, random scene change, horror, gore, jump scare, demon, monster, religious poster look";

/**
 * Performance preset — same as abstract but with the people/face/body terms
 * removed, so performers, singers and dancers are allowed (for lip-sync work).
 */
export const PERFORMANCE_NEGATIVE =
  "text, subtitles, captions, lyric text, logo, watermark, UI, credits, title card, random typography, unreadable text, poster design, album cover layout, frame border, duplicate objects, cheap CGI, plastic render, cartoon, anime, video game look, stock footage look, low quality, blurry, low detail, noisy image, oversaturated, underexposed, blown highlights, muddy shadows, compression artifacts, flicker, jitter, warped geometry, melting structures, broken horizon, unstable camera, chaotic motion, jump cuts inside shot, random scene change, horror, gore, jump scare, demon, monster, religious poster look";

export const NEGATIVE_PRESETS: Record<
  NegativePresetId,
  { label: string; description: string; text: string | null }
> = {
  abstract: {
    label: "Abstract / No-Character",
    description: "Blocks people, text & logos. Best for symbolic / canvas visuals.",
    text: ABSTRACT_NEGATIVE,
  },
  performance: {
    label: "Performance",
    description: "Allows performers & faces for lip-sync / character shots.",
    text: PERFORMANCE_NEGATIVE,
  },
  custom: {
    label: "Custom",
    description: "Write your own negative prompt.",
    text: null,
  },
};

/** Resolve the effective negative-prompt text for a preset choice. */
export function resolveNegative(
  preset: NegativePresetId,
  customNegative: string,
): string {
  if (preset === "custom") return customNegative;
  // An unset or unrecognised preset resolves to no negative rather than
  // throwing. This is called while freezing a Run snapshot, where a crash would
  // fail admission over a missing preference — and "" is the honest answer.
  return NEGATIVE_PRESETS[preset]?.text ?? "";
}

/** LTX-friendly dimensions (each divisible by 32) per aspect ratio. */
/**
 * THE CANVASES A PRODUCER MAY CHOOSE. One, deliberately.
 *
 * The owner's decision, 2026-08-29: "Lock to 16:9. Future features will be
 * other resolutions."
 *
 * `ASPECTS` below still describes all three, and every entry there is still
 * true and still measured -- each is its own latent at the default budget.
 * What this list says is narrower: which of them the PRODUCT offers today.
 *
 * WHY A LIST RATHER THAN A DELETION. The other two are not broken and not
 * scaffolding; they are unshipped. Deleting their dimensions would throw away
 * the verification behind them and make re-offering one a re-measurement rather
 * than an edit to this array. It would also strand `Project.aspect` on stored
 * records, whose values must stay parseable.
 *
 * AND THE UI NEVER OFFERED THEM ANYWAY. No surface let a producer pick an
 * aspect -- the dashboard shows it as a read-only badge -- so 9:16 and 1:1 were
 * reachable only through the API while AGENTS.md described all three as
 * offered. This makes the code say what the product does.
 *
 * EXPORT IS A DIFFERENT AXIS and is untouched. Delivering a 16:9 render to a
 * vertical cut is a framing decision at the end of the pipeline, not a canvas
 * the whole project renders at.
 */
/**
 * THE ONE SENTENCE MEASURED TO HOLD A FRAMING.
 *
 * Asking for stillness does not produce stillness: across twenty-two clips
 * (§8r) "the camera holds its framing throughout" held THREE TIMES IN TEN and
 * otherwise drifted up to ±50% in both directions, so it is not even a bias
 * that could be compensated for. Naming a small move and bounding it does work
 * — this phrasing measured 0.97x (§8v).
 *
 * It lives here as a single constant because it is now the locked-off answer in
 * three places (the Static and Handheld presets, and both of the Director's
 * subject-layer moves), and a measured string that is retyped is a measured
 * string that drifts. Do not reword it: the measurement is of THESE words.
 */
export const HELD_FRAMING_PHRASE =
  "Handheld camera, small constant drift, never leaving the subject.";

export const OFFERED_ASPECT_IDS: readonly AspectId[] = Object.freeze(["16:9"]);

/** Whether a producer may choose this canvas today. */
export function isOfferedAspect(value: unknown): value is AspectId {
  return typeof value === "string" && OFFERED_ASPECT_IDS.includes(value as AspectId);
}

export const ASPECTS: Record<
  AspectId,
  { label: string; width: number; height: number }
> = {
  /*
   * EVERY canvas here is its own latent at the default render budget. Verified
   * against `ltxClipDims(w, h, LTX_RENDER_BUDGETS[default].targetPixels)`:
   * 1920x1088 -> 1920x1088, 1088x1920 -> 1088x1920, 1440x1440 -> 1440x1440.
   *
   * That identity is the whole point, and it is why all three moved on
   * 2026-08-25. The canvas is what the KEYFRAME renders at, and the clip renders
   * the canvas ASPECT scaled into the pixel budget -- so a canvas smaller than
   * the budget means the keyframe is smaller than the clip that opens on it and
   * the start frame is upscaled into the latent. 16:9 was 1536x864, 9:16 was
   * 864x1536 and 1:1 was 1024x1024; all three resampled. Now nothing does.
   *
   * 1080 is not renderable: LTX latents require both axes on the /32 grid and
   * 1080/32 = 33.75. 1088 is the nearest legal value, and its 1.7647 aspect is
   * what a 16:9 canvas has always rendered at anyway. The same rounding is why
   * 9:16 is 1088x1920 rather than 1176x2088.
   *
   * Headroom: the keyframe snapshot caps an axis at 2048 and the frame at
   * 2,097,152 px (project-keyframe-workflow-package-snapshot.ts:769). The
   * landscape and portrait entries are 2,088,960 -- 99.6% of that ceiling. There
   * is no supersampling room above these without moving a hashed bound.
   */
  "16:9": { label: "16:9 · YouTube", width: 1920, height: 1088 },
  "9:16": { label: "9:16 · Reels / Shorts", width: 1088, height: 1920 },
  "1:1": { label: "1:1 · Square / Canvas", width: 1440, height: 1440 },
};

export const ENERGY_OPTIONS: { value: Energy; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "peak", label: "Peak" },
];


/*
 * METHOD_OPTIONS WAS DELETED HERE (2026-08-30). Zero importers.
 *
 * It offered two pickable entries -- "Motion (TI2V-5B)" and
 * "Lip-sync (S2V-14B)" -- for lanes deleted in ab87ed5 with their templates and
 * weights. Nothing rendered it, so no producer ever saw it, but it read as this
 * app's method picker to anyone opening the file, and the shot method it
 * described has exactly one live value.
 *
 * `scan-module-reachability` could not catch this: it works at MODULE level and
 * presets.ts is reachable through a dozen other exports (AGENTS.md 8a).
 */

/*
 * MAX_SCENE_SECONDS is RETIRED (2026-08-26). It was 10 -- "an editorial cap on a
 * single SCENE's length", a planning preference from 2026-07-01, the WAN era.
 *
 * It had two consumers and both are gone: `store.ts`'s `splitByCap` lost its
 * caller with the project song lane on 2026-08-18, and the text storyboard
 * importer now shares the Scene Builder's planning ceiling so the same song
 * described two ways produces the same shots. Nothing reads a 10-second scene
 * any more, and a constant nothing reads is a trap for the next reader.
 *
 * The two numbers that DO govern length: `MAX_SHOT_SECONDS` below (20, the model
 * fact) bounds what a producer may ask for, and `SCENE_BUILDER_TAKE_BUDGETS.target`
 * (the measured-safe take) bounds what a planner may choose for them.
 */

/**
 * Hard ceiling on a single SHOT's take length (seconds).
 *
 * Separated from MAX_SCENE_SECONDS because the two were conflated and the
 * smaller, editorial number was silently governing renders. This one is a MODEL
 * fact: LTX 2.5's temporal RoPE normaliser is 20 seconds, and past it the
 * positional embedding aliases onto phase already used by earlier frames — the
 * model stops being able to tell frames apart. See LTX25_MAX_SECONDS in
 * lib/comfy/ltx-timing.ts for the full derivation.
 *
 * The 2.3 lane cannot reach this: its graph owns a fixed-length take and
 * `ltxFrames` clamps to it. So one shared ceiling is correct — it bounds what a
 * producer may ASK for, and each package honours it as far as it can.
 */
export const MAX_SHOT_SECONDS = 20;
/** Hard ceiling for a whole video. Scene Builder may analyze longer boards,
 *  but project adoption stays bounded to ten minutes in every write path. */
export const MAX_VIDEO_SECONDS = 600;

/**
 * Camera moves the director can assign per shot; the prompt text is injected.
 *
 * ## EVERY PROMPT HERE NAMES THE MOVEMENT, NEVER THE MACHINE
 *
 * The original table did the opposite and shipped the defect it caused. It read
 * "slow cinematic DOLLY push-in", "CRANE shot booming upward", "aerial DRONE
 * shot", and — worst — "LOCKED-OFF static camera, NO camera movement". Measured
 * 2026-09-20 (MEASURED_REFERENCE §8t): "Locked-off tripod shot." opened every
 * motion prompt in a twenty-two shot film and drew a literal camera tripod into
 * both empty-room shots, because with no character present the equipment noun
 * became the subject. `dolly`, `crane` and `drone` are the same class of word.
 *
 * That old "static" entry also carried a NEGATION. At cfg 1 there is no negative
 * channel — the guiders take positive and negative from the same conditioning
 * and CFG collapses to the conditional prediction — so "no camera movement" does
 * not subtract movement, it adds the word `movement` to the prompt (§8w, proven
 * by render: binding a negative changed the output by 0.0 pixels at every frame).
 *
 * ## NOTHING HERE HAS A PICKER, AND THE "PROVEN" MARKS BELOW OVERCLAIM
 *
 * Corrected 2026-09-20, hours after those marks were added in this same file.
 *
 * `CAMERA_MOVES` HAS NO USER-FACING MENU. `components/shot-card.tsx` imports it
 * on line 41 and never references it again; the picker was deliberately deleted
 * on 2026-08-21 (f3161f1c, a producer-visible legacy-surface audit). And the
 * field it wrote to is a trap in its own right: setting `Shot.cameraMove` BLOCKS
 * both keyframe lanes outright (`project-keyframe-plain-policy.ts:214`,
 * `project-keyframe-conditioned-policy.ts:242`), which is why
 * `storyboard-shot-plan.ts:39` carries the invariant that the camera move never
 * reaches it. The registry stays because `validate.ts` still checks PATCHes
 * against these ids and `shot-card` still offers "clear it" as a blocker
 * remedy — it is a validation vocabulary now, not a control.
 *
 * **The live camera vocabulary is `STORYBOARD_CAMERA_MOVES` in
 * `storyboard-board-types.ts`**, whose `clipPhrase` has two real pickers (the
 * panel editor and the guided table) and is appended last to the composed motion
 * prompt. Change camera behaviour THERE.
 *
 * And the marks: §8v measured its own cells, not these strings. Its push-in cell
 * read "The view pushes steadily in toward his face, the pillars widening past
 * the edges of frame"; the entry below says "The camera pushes slowly in toward
 * the subject." Different verb, different adverb, no ending clause, and "The
 * camera" where the measured cell said "The view" — which is not a nitpick on
 * the day §8t recorded a camera noun becoming a drawn object. A paraphrase of a
 * measured sentence is not the measured sentence. Read PROVEN below as "this
 * DIRECTION executed in §8v", never as "these words were measured".
 *
 * ## THE TWO THINGS THIS TABLE CANNOT FIX
 *
 * 1. MAGNITUDE IS NOT CONTROLLABLE IN WORDS. A move is obeyed as a DIRECTION and
 *    overshoots: in five seconds `pan` ends on a pillar and `tilt` on bare
 *    ceiling (§8v-ii). Quantifying it does not help and makes it worse — three
 *    numeric requests ("fifteen percent", "two-hundred-and-seventy degrees",
 *    "zero point four hertz") produced 1.78x, 1.74x and 1.84x, one identical
 *    default from three different asks, because notation is not parsed at all
 *    (§8af). The fix is first-and-last-frame conditioning (§8s), not wording.
 * 2. STILLNESS IS NOT AVAILABLE. See the `static` entry.
 */
export const CAMERA_MOVES: { id: string; label: string; prompt: string }[] = [
  { id: "", label: "Auto (from prompt)", prompt: "" },
  /*
   * MEASURED: asking for stillness does not work. "The framing holds steady"
   * held 5 of 12 in one film and 2 of 5 under a full control, drifting 0.43x to
   * 1.62x in BOTH directions (§8r, §8r-ii). "Handheld, small constant drift"
   * measured 0.97x with the framing preserved — the honest instruction
   * outperforms the one that asks for something the model does not do (§8af).
   * The label says so, because a producer choosing this is entitled to know.
   */
  { id: "static", label: "Static / locked-off", prompt: HELD_FRAMING_PHRASE },
  { id: "push-in", label: "Slow push-in", prompt: "The camera pushes slowly in toward the subject." }, // direction proven §8v; THESE WORDS unmeasured
  { id: "pull-out", label: "Slow pull-out", prompt: "The camera pulls slowly back away from the subject." }, // direction proven §8v; THESE WORDS unmeasured
  { id: "orbit", label: "Orbit", prompt: "The camera arcs slowly around the subject from left to right." }, // direction proven §8v; THESE WORDS unmeasured
  { id: "crane-up", label: "Crane up", prompt: "The camera rises slowly above the subject." }, // direction proven §8v; THESE WORDS unmeasured
  { id: "crane-down", label: "Crane down", prompt: "The camera lowers slowly toward the ground." }, // unmeasured, and a mirror of the rise rather than a measured cell
  { id: "tracking", label: "Tracking", prompt: "The camera tracks past the subject from left to right." }, // direction proven §8v; THESE WORDS unmeasured
  { id: "handheld", label: "Handheld", prompt: HELD_FRAMING_PHRASE }, // MEASURED as written: 0.97x, §8v
  { id: "whip-pan", label: "Whip pan", prompt: "The view whips quickly to the side, the scene smearing past." }, // unmeasured
  { id: "drift", label: "Slow drift", prompt: "The camera drifts slowly sideways across the scene." }, // unmeasured
  { id: "aerial", label: "Aerial", prompt: "The view looks down from high overhead, moving slowly across the scene." }, // unmeasured
];


/*
 * VIDEO_PRESETS WAS DELETED HERE (2026-08-30). No production importer; one test
 * imported it to assert a property of presets nothing ships.
 *
 * Eight entries -- cinematic, performance, vertical, visualizer,
 * narrative-short, visual-poem, ambient-scenery, product-spot -- each carrying
 * `genre`, `defaultMode: "t2v"`, `promptEnhance` and a duration. It was a
 * SECOND, richer copy of the piece-kind idea that `PIECE_KINDS` in
 * `lib/studio/kernel/piece.ts` actually implements, and the copy the wizard uses
 * is the other one. AGENTS.md 8a: a second copy of a rule is invisible to every
 * scanner, and the tests pass because they test the good copy -- here the test
 * was on the DEAD one.
 *
 * It also described a product that no longer exists: "vertical" against a
 * 16:9-only render path, `defaultMode: "t2v"` and `promptEnhance` against lanes
 * that bind their own snapshots, `genre` against a field AGENTS.md section 9
 * traced to no live render, and a "Performance / lip-sync" preset for a lane
 * deleted in ab87ed5. Re-offering piece presets is an edit to PIECE_KINDS, not
 * a revival of this array.
 *
 * Its test's invariant survives and now runs against the LIVE default instead;
 * see tests/motion-engine-default.test.mjs.
 */

/**
 * Does this resolved negative prompt try to negate PEOPLE?
 *
 * The `abstract` preset lists "people, person, human, man, woman, face, portrait,
 * eyes, hands, fingers, arms, legs, body, crowd, performer, singer, dancer,
 * humanoid figure" — correct for an abstract visualiser, and a direct
 * contradiction on a shot that casts a character.
 *
 * Harmless TODAY only because the guarded LTX lane runs `CFGGuider` at cfg 1,
 * where classifier-free guidance is a no-op and the negative is recorded but not
 * applied. That is a property of the sampler, not of the prompt, and it changes
 * the moment anyone drives `LTXVDualCFGGuider`'s video/audio scales apart to make
 * negatives live. This exists so the contradiction is visible BEFORE that happens
 * rather than discovered as "the character stopped appearing".
 *
 * Word-boundary matched: "person" must not fire on "personality", and a negative
 * that merely says "crowd" is not negating the cast.
 */
const PEOPLE_NEGATION_TERMS = [
  "people", "person", "human", "man", "woman", "face", "portrait",
  "body", "performer", "singer", "dancer", "humanoid figure",
];

export function negativeNegatesPeople(resolvedNegative: string | null | undefined): boolean {
  if (!resolvedNegative) return false;
  const text = resolvedNegative.toLowerCase();
  return PEOPLE_NEGATION_TERMS.some((term) =>
    new RegExp(`(^|[^a-z])${term.replace(/ /g, "\\s+")}([^a-z]|$)`).test(text));
}
