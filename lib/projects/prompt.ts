/**
 * Prompt composition shared by the render route + UI preview. Pure + client-safe
 * (types only) so the workspace can show exactly what will be rendered.
 */
import { LYRIC_SUFFIX } from "@/lib/projects/lyrics";

import type {
  CharacterSourceArtifact,
  ComfyRef,
  Energy,
  Project,
  Shot,
} from "./types";
import { CAMERA_MOVES } from "./presets";
import { featuringFragment, styleContract } from "./design-board";

/**
 * THE ONE OWNER OF A SHOT'S CAST, since 2026-09-01 (#58): `shot.castMemberIds`,
 * absent reading as []. The chain this replaced ran shot -> scene cast ->
 * project lead, gated by a per-shot `includeCharacter` toggle -- six writers of
 * one fact, and the one that drifted was always the one without a test. The
 * scene and project levels are deleted; the toggle is deleted; what remains is
 * the field Build and the cast strip both write through `updateShot`.
 */
export function shotCastCharacterIds(shot: Pick<Shot, "castMemberIds">): string[] {
  return (shot.castMemberIds ?? []).filter(Boolean);
}

/** True when the shot casts anyone. Derived, never a separate flag. */
export function shotFeaturesCharacter(shot: Pick<Shot, "castMemberIds">): boolean {
  return shotCastCharacterIds(shot).length > 0;
}

/**
 * The PRIMARY character id a shot uses — the identity image 1 binds. The first
 * cast member, or null.
 */
export function shotCharacterId(shot: Pick<Shot, "castMemberIds">): string | null {
  return shotCastCharacterIds(shot)[0] ?? null;
}

export interface ShotCharacterSnapshot {
  characterId: string;
  name?: string;
  description: string;
  image: ComfyRef | null;
  sourceArtifact?: CharacterSourceArtifact;
}

export interface ShotCharacterSnapshotResolution {
  characterId: string;
  /** Only "shot" survives: the scene and project origins were deleted with #58. */
  origin: "shot";
  /** Null means that explicit authority was selected but its frozen record is absent. */
  snapshot: ShotCharacterSnapshot | null;
}

/** Resolve every effective cast id without consulting or falling back to live library state. */
export function shotCharacterSnapshotResolutions(
  project: Project,
  shot: Shot,
): ShotCharacterSnapshotResolution[] {
  return shotCastCharacterIds(shot).map((characterId) => {
    const snapshot = project.castDescriptors?.[characterId];
    return {
      characterId,
      origin: "shot" as const,
      snapshot: snapshot
        ? {
            characterId,
            ...snapshot,
            image: snapshot.image ?? snapshot.sourceArtifact?.ref ?? null,
          }
        : null,
    };
  });
}

/**
 * Resolve the exact project-owned cast snapshot for this shot. Library state is
 * deliberately absent: linking/casting is the explicit refresh boundary.
 */
export function shotCharacterSnapshot(
  project: Project,
  shot: Shot,
): ShotCharacterSnapshot | null {
  return shotCharacterSnapshotResolutions(project, shot)[0]?.snapshot ?? null;
}

/** Frozen hash-bound identity source used by renders and QA. */
export function shotCharacterSourceArtifact(
  project: Project,
  shot: Shot,
): CharacterSourceArtifact | null {
  return shotCharacterSnapshot(project, shot)?.sourceArtifact ?? null;
}

/*
 * `effectiveNegativePreset` WAS DELETED HERE (2026-08-30). Zero callers, repo
 * wide, since it was written.
 *
 * It silently upgraded a project's "abstract" negative to "performance" for any
 * shot carrying cast. The rule it encoded was right, and it reached nothing:
 * the durable snapshot resolves the raw project preset
 * (`ltx-reference-snapshot.ts`), and the shot panel's warning reads the raw
 * value too, so this rescued neither. A second copy of a rule with no caller is
 * worse than none, because the next reader assumes the case is handled -- and
 * for the year it existed, it was not (AGENTS.md 8a).
 *
 * The cause is fixed where it starts instead: `createProject` derives the
 * preset from whether the answered cast policy HOLDS people, so answering "Two
 * together" no longer stores a negative that forbids them.
 *
 * SILENTLY OVERRIDING IS NOT THE RIGHT BEHAVIOUR ANYWAY, which is the other
 * reason not to wire it. A producer who deliberately picks the abstract
 * negative and then casts somebody has authored a contradiction, and the shot
 * panel's banner is the correct surface for that -- it says so and names the
 * per-shot override that resolves it. Quietly rewriting their choice would hide
 * the contradiction and change what a hashed snapshot records.
 */

/*
 * `shotLocationId` was deleted with #57 (2026-08-24). It resolved a Shot's place
 * through three id-based fields -- shot.locationId, project.sceneLocations and
 * project.location -- all of which are gone. A place is prompt WORDS now, so
 * there is no id to resolve.
 */

const ENERGY_TAG: Record<Energy, string> = {
  low: "calm, restrained pacing",
  medium: "steady energy",
  high: "high energy, dynamic motion",
  peak: "explosive peak energy, intense and kinetic",
};

/**
 * On-screen-graphics stripper for the POSITIVE prompt. Distilled LTX (and
 * z-image) run at cfg≈1, where the negative prompt is INERT — so every
 * "no text, no logo, no watermark" we carry on the negative side does nothing
 * to stop the model literally drawing one. The only lever that works is keeping
 * those words off the POSITIVE side. Color-world briefs invite exactly this: a
 * grade of "chrome white logo glow, electric cyan and violet-magenta audio
 * waves" was rendered as an actual ℮-style logo + a visualizer bar burned into
 * the frame (receipts 2026-07-07, the "why is there a waveform" shot). This
 * removes the graphic-summoning phrases while preserving the surrounding
 * color/mood language: "chrome white logo glow" → "chrome white", "electric
 * cyan … audio waves" → "electric cyan …". Ocean "waves", a "color spectrum",
 * a neon "sign" and other legit imagery are NOT touched — only audio-reactive
 * graphics, logos, watermarks, on-screen text, and UI chrome. Pure + idempotent.
 */
const SCREEN_GRAPHIC_PATTERNS: RegExp[] = [
  // Audio-reactive graphics. The leading qualifier (audio/sound/frequency/…) is
  // what keeps ocean "waves" and a sunset "spectrum" safe — a bare "waves" is
  // never stripped. The trailing noun-run repeats so "audio spectrum bars"
  // clears whole (not just "audio spectrum", leaving "bars").
  /\b(?:audio|sound|sonic|acoustic|frequency|freq|music|bass|treble|beat)[-\s]*(?:reactive[-\s]+)?(?:(?:wave-?forms?|waves?|spectrums?|spectra|bars?|visuali[sz]ers?|equali[sz]ers?|meters?|levels?|pulses?)(?:[-\s]+|\b))+/gi,
  /\bwave-?forms?\b/gi,
  /\b(?:music|audio|sound)\s+visuali[sz]ers?\b/gi,
  /\bvisuali[sz]ers?\b/gi,
  /\bspectrum\s+analy[sz]ers?\b/gi,
  /\bequali[sz]ers?\b/gi,
  /\b(?:eq|vu)\s+(?:bars?|meters?|levels?)\b/gi,
  // Logos / brand marks (incl. hyphenated "band-logo", "brand-logo").
  /\b(?:brand(?:ed)?[-\s]+|company[-\s]+|band[-\s]+)?logos?(?:[-\s]+(?:glows?|marks?|types?|treatments?))?\b/gi,
  /\bwatermarks?\b/gi,
  // On-screen text.
  /\b(?:on[-\s]?screen\s+)?(?:text|caption|subtitle|title\s+card|lower\s+third)s?(?:\s+overlays?)?\b/gi,
  /\btext\s+overlays?\b/gi,
  /\blyrics?\s+on[-\s]?screen\b/gi,
  // UI chrome / HUD.
  /\b(?:hud|ui|gui)(?:\s+(?:overlays?|elements?|chrome))?\b/gi,
];

/**
 * Tidy the gaps a phrase-removal leaves behind. Collapse whitespace first, then
 * trim a grade connective ("and"/"with"/"of"/"plus") only when it now dangles
 * against a separator or an edge — a between-two-colors "and" is kept. The
 * separator class is [,;.] ONLY (never ":") so structural "Featuring:" / "Grade:"
 * labels are never touched. Shared by stripScreenGraphics + stripReferenceFraming.
 */
function tidyPromptGaps(out: string): string {
  return out
    .replace(/\s+/g, " ")
    .replace(/(^\s*|[,;.]\s*)(?:and|with|of|plus)\b(?=\s*(?:[,;.]|$))/gi, "$1")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/,\s*\./g, ".")
    .replace(/\.\s*\./g, ".")
    .replace(/^[\s,;:.]+|[\s,;:]+$/g, "")
    .trim();
}

export function stripScreenGraphics(text: string): string {
  let out = text;
  for (const re of SCREEN_GRAPHIC_PATTERNS) out = out.replace(re, "");
  return tidyPromptGaps(out);
}

/**
 * A character DESCRIPTION captures how its REFERENCE photo looks — and those
 * captions carry studio-portrait framing: "standing against a white background",
 * "looking directly at the camera", "full-body reference", "neutral pose". Fine
 * for the character's own reference render (characterRefPrompt WANTS the seamless
 * studio look), but TOXIC when that identity is woven into a SCENE: z-image reads
 * "white background" literally and paints the subject on a white studio panel
 * beside the scene — the diptych / "mannequin on white" keyframe (Forest Cathedral
 * 2026-07-08: 3 of 4 variations came out split-with-white-panel; only the seed that
 * ignored the phrase integrated her into the forest). Strip ONLY the framing —
 * hair, build, wardrobe, demeanour are all preserved. Applied to the woven
 * character description in composeShotPrompt, NOT to the shot's own scene prompt
 * (a user who writes "white background" there means it). Pure + idempotent.
 */
const REFERENCE_FRAMING_PATTERNS: RegExp[] = [
  // "standing/posed against|in front of|on a plain/seamless/white/studio background/backdrop/wall".
  /\b(?:standing|posed|positioned|set|isolated|shot|photographed)?\s*(?:against|in front of|on|over|before)\s+(?:a|the)?\s*(?:plain|seamless|solid|clean|neutral|off[-\s]?white|white|grey|gray|black|studio)\s+(?:studio\s+)?(?:background|backdrop|wall|cyclorama|sweep)\b/gi,
  // Bare "plain/white/studio background|backdrop" with no leading verb — consume a
  // RUN of stacked adjectives ("plain seamless off-white studio background") whole.
  /\b(?:(?:plain|seamless|solid|clean|neutral|off[-\s]?white|white|grey|gray)\s+)+(?:studio\s+)?(?:background|backdrop|cyclorama)\b/gi,
  /\bstudio\s+(?:background|backdrop|setting|portrait|lighting)\b/gi,
  // Camera-gaze framing ("looking directly at the camera", "eye contact with the lens").
  /\b(?:looking|facing|staring|gazing)\s+(?:directly\s+|straight\s+)?(?:at|in|into|toward|towards)\s+(?:the\s+)?(?:camera|lens|viewer)\b/gi,
  /\b(?:direct\s+)?eye[-\s]?contact\s+with\s+the\s+(?:camera|lens|viewer)\b/gi,
  // Lookbook/reference-sheet pose residue.
  /\b(?:full[-\s]?body|head[-\s]?to[-\s]?toe)\s+(?:character\s+)?(?:reference|portrait|shot|view)\b/gi,
  /\bfront[-\s]?facing\b/gi,
  /\bneutral\s+(?:relaxed\s+)?(?:standing\s+)?pose\b/gi,
];

export function stripReferenceFraming(text: string): string {
  let out = text;
  for (const re of REFERENCE_FRAMING_PATTERNS) out = out.replace(re, "");
  return tidyPromptGaps(out);
}

/**
 * The prompt used to render a shot. When the project has a locked character and
 * this shot features them, the character description leads the prompt so the
 * model anchors identity — giving the same artist across every scene, and the
 * keyframe carries that identity into the clip the lane animates from it.
 *
 * REACHABILITY, and it is not what the call graph suggests. This is called from
 * `render-stage-server.ts` and `render-job-server.ts`, both live files, and it
 * genuinely weaves `mood` and `colorWorld` -- but every one of those call sites
 * is a fenced keyframe branch, a validation-only guard, telemetry or a UI
 * preview. The LIVE clip lane composes from `resolvedLtxMotionPrompt(shot)`
 * instead. Traced 2026-08-27; the trace table is in AGENTS.md section 9. Do not
 * conclude from a grep that editing this changes what a clip renders.
 */
export function composeShotPrompt(project: Project, shot: Shot): string {
  const parts: string[] = [];
  // 1. Locked character (when this shot features them). If this scene has an
  //    assigned look (wardrobe variant), its description JOINS the base
  //    character's — identity first, wardrobe second. Replacing the character
  //    with the look rendered wardrobe-with-no-face: every look-scene shot
  //    invented a new person per seed (receipts 2026-07-06: compiled prompts
  //    began "wearing a black shirt…", 39/41 keyframes under 0.30 identity —
  //    the same replace-vs-compose bug fixed in the library look renderer).
  //    A look only applies while its character is still the linked one; after
  //    an unlink/relink the snapshot is inert, so it never affects prompts
  //    invisibly.
  // The shot's own cast is the one owner (#58). Weave the DESCRIPTOR of the
  // primary cast member, frozen on the project by `updateShot` -- without that
  // snapshot a cast-only shot had NO description at all and the characters'
  // NAMES leaked as words into the image ("Bandwidth and Zero" rendered a
  // 'zbw' logotype, zero people).
  const castId = shotCharacterId(shot);
  const libSnap = (id: string | null) =>
    id && project.castDescriptors?.[id]
      ? { characterId: id, ...project.castDescriptors[id] }
      : undefined;
  const baseChar = libSnap(castId);
  const sceneLook =
    shot.sceneNumber != null ? project.sceneLooks?.[String(shot.sceneNumber)] : undefined;
  const activeLook =
    sceneLook && sceneLook.characterId === baseChar?.characterId ? sceneLook : undefined;
  // Strip the reference-photo framing ("white background", "looking at the camera",
  // …) so the identity weaves INTO the scene instead of painting a studio panel
  // beside it (the diptych keyframe). Identity attributes are preserved.
  const desc = stripReferenceFraming(
    [baseChar?.description, activeLook?.description]
      .map((t) => t?.trim())
      .filter(Boolean)
      .join(", "),
  );
  if (desc) parts.push(desc);
  // 1a. Supporting cast — every ADDITIONAL cast member's descriptor joins the
  //     prompt too (the primary stays first: it's the identity image 1 binds).
  //     Weaving only the first member left co-star shots one-person prompts.
  const supporting = shotCastCharacterIds(shot)
    .slice(1)
    .map((id) => project.castDescriptors?.[id]?.description)
    .filter((t): t is string => Boolean(t?.trim()))
    .map((t) => stripReferenceFraming(t.trim()));
  if (supporting.length) parts.push(`Also in frame: ${supporting.join("; and ")}`);
  /*
   * THE LIP-SYNC FRAMING BRANCH WAS DELETED HERE (2026-08-30).
   *
   * It composed "singing mid-lyric, mouth open with lips and teeth clearly
   * visible" for a shot whose `method` is "lipsync", sized for WAN 2.2 S2V's
   * ~448x256 render. That lane is DELETED, not paused (AGENTS.md section 10):
   * `validateShotPatch` refuses the method, so nothing can write one, and its
   * `lipsyncBehavior` option had no caller anywhere in the tree -- the quiet
   * and vibe arms were structurally unreachable.
   *
   * The REFUSALS stay, and they are what section 10 actually asks for: the
   * method still parses so a stored Shot fails closed instead of rendering as
   * something else. What is gone is a composer arm that could only ever have
   * put a deleted lane's framing into a preview.
   */
  // 2. The shot's own prompt — or, if blank, fall back to the project's style
  //    locks so a shot is NEVER rendered with an empty/blank prompt.
  // Models never see the ♪ lyric annotation — quoted words become captions.
  const base = shot.prompt.replace(LYRIC_SUFFIX, "").trim();
  if (base) parts.push(base);
  else {
    const style = [project.mood, project.colorWorld].map((s) => s?.trim()).filter(Boolean).join(", ");
    parts.push(style ? `cinematic ${shot.label || "scene"}, ${style}` : "cinematic music-video shot");
  }
  /*
   * SECTIONS 2b-2d WERE DELETED WITH #57 (2026-08-24): the location descriptor,
   * its per-scene lighting look, the board's style contract and the shot's
   * "Featuring:" assets.
   *
   * Each read an id-attachment field that no longer exists. The producer writes
   * the place and the props in the Shot's own prompt text, which reaches the
   * model unchanged -- so a setting is no longer something the app splices in
   * behind a producer who cannot see it.
   *
   * The stripping logic that lived here is worth remembering rather than
   * mourning: library locations are authored for EMPTY establishing renders
   * ("strictly no people, far distance"), and woven verbatim into a shot that
   * CASTS a character that scaffold fought the cast in the positive prompt. The
   * fix was a regex that deleted "no people" from the producer's setting. That
   * whole class of problem is gone with the attachment model -- a producer
   * describing a place for THIS shot does not write "strictly no people" in it.
   */
  // 3. Camera move (director picker).
  const cam = shot.cameraMove
    ? CAMERA_MOVES.find((c) => c.id === shot.cameraMove)?.prompt
    : "";
  if (cam) parts.push(cam);
  // 4. Energy intensity so the shot's energy actually shapes the render.
  if (shot.energy && ENERGY_TAG[shot.energy]) parts.push(ENERGY_TAG[shot.energy]);
  // 5. Palette lock — the project's color world + mood are a HARD grade
  //    contract on EVERY shot, not just blank ones. (Receipts: a wet-neon
  //    night brief rendered as grey daytime haze because these fields only
  //    reached blank prompts.)
  if (base) {
    const grade = [project.colorWorld, project.mood]
      .map((s) => s?.trim())
      .filter(Boolean)
      .join("; ");
    if (grade) parts.push(`Grade: ${grade}`);
  }
  // Positive-side screen-graphics guard: at cfg≈1 the negative prompt is inert,
  // so a color world like "chrome white logo glow, … audio waves" would burn a
  // literal logo/waveform into the frame. Strip those graphic-summoning terms
  // here — the ONE chokepoint shared by the z-image keyframe and the LTX prose
  // source — while keeping the surrounding color/mood language intact.
  return stripScreenGraphics(parts.join(". "));
}

/*
 * `inpaintRemovalPrompt` WAS DELETED HERE (2026-08-30).
 *
 * It composed a removal prompt for the LTX in-outpainting IC-LoRA, and that
 * lane is DELETED, not paused (AGENTS.md section 10). Its only importer was
 * tests/prompt.test.mjs -- five tests asserting a deleted lane's prompt
 * behaviour, which is the exact pattern `ltx-timing.ts` already records:
 * "EVERY caller of that machinery was a TEST ... how a subsystem can look
 * maintained while reaching nothing."
 *
 * `scan-module-reachability` could not see it: it works at MODULE level, and
 * `prompt.ts` is reachable through a dozen other exports (AGENTS.md 8a).
 */

/**
 * The explicit camera-move directive for a shot, appended LAST + verbatim to the
 * LTX prose so the picker is AUTHORITATIVE. The picker is otherwise just one of
 * several camera mentions (free-text prompt, style board, storyboard) that the
 * prose brain averages/overrides — a "static" pick came back as a dolly-in
 * (receipts 2026-07-07, First Pulse). Appending post-translation puts the user's
 * explicit choice beyond the brain's reach. Empty when Auto (id "").
 */
export function ltxCameraDirective(shot: Shot): string {
  if (!shot.cameraMove) return "";
  const cam = CAMERA_MOVES.find((c) => c.id === shot.cameraMove)?.prompt?.trim();
  return cam ? ` The camera behavior for the entire shot is exactly this: ${cam}.` : "";
}

/** Prompt for a reusable location reference — a wide, people-free establishing shot. */
export function locationRefPrompt(description: string): string {
  return [
    description.trim(),
    "wide cinematic establishing shot of the completely empty location, unpopulated, no people, no person, no figures, deserted, atmospheric depth, photorealistic, high detail, premium color grade",
    "no text, no watermark, no logo",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Prompt for a reusable character reference — full-body, front-facing, neutral
 * studio background (a lookbook-style sheet, like the public/sample-images).
 */
export function characterRefPrompt(description: string): string {
  return [
    description.trim(),
    "full-body character reference, single person standing front-facing, whole figure from head to feet in frame",
    "plain seamless off-white studio background, soft even lighting, sharp focus, photorealistic, high detail",
    "neutral relaxed pose, looking at camera",
    "no text, no watermark, no logo",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Does this prompt describe a PERSON in frame?
 *
 * On a sheet-conditioned Shot the same prompt field is used twice with opposite
 * requirements: the CLIP wants the character described, and the KEYFRAME must
 * contain no competing face — the plain keyframe Recipe binds `rawPrompt` verbatim
 * and declares no character, so "her head and shoulders filling the frame" renders
 * a STRANGER at that framing, and the sheet then has to overpower a full-frame face
 * for the whole take.
 *
 * Measured 2026-08-18 on a three-shot sequence, one variable being the prompt:
 *
 *   "a wide shot of the empty rehearsal hall … no people"  -> identity_anchor 0.512
 *   "a close-up portrait of her head and shoulders …"      -> identity_anchor 0.218
 *
 * 0.218 is BELOW the 0.343 stranger floor, with `identity_self` 0.650 — a take that
 * settled on the wrong person and stayed there for ten seconds. At five seconds the
 * sheet had recovered by the end (0.089 -> 0.692); at ten it never did.
 *
 * Word-boundary matched so "the" cannot match "he" and "another" cannot match "her".
 */
const PERSON_TERMS = [
  "she", "he", "her", "hers", "him", "his", "they", "them", "their",
  "woman", "man", "girl", "boy", "person", "people", "character",
  "portrait", "face", "singer", "dancer", "performer", "figure",
];

export function promptDescribesPerson(prompt: string | null | undefined): boolean {
  if (!prompt) return false;
  // NEGATED mentions are the OPPOSITE signal and must not fire. "no people" and
  // "without a person" are exactly the phrasing a keyframe prompt SHOULD use on a
  // sheet lane, so stripping them first is not a nicety — matching them would warn
  // hardest at the people writing the correct prompt.
  // Strip from a negator to the end of its clause: a negation scopes to the phrase
  // it introduces, so "…, no people" and "…, without any performer" drop entirely
  // rather than leaving the bare noun behind for the matcher to find.
  const text = prompt
    .toLowerCase()
    .replace(/\b(?:no|without|zero|nobody|none)\b[^,.;]*/g, " ");
  return PERSON_TERMS.some((term) =>
    new RegExp(`(^|[^a-z])${term}([^a-z]|$)`).test(text));
}
