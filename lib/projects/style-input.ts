/**
 * Client-safe parsing for the style library. No `server-only` import, so the
 * playground can validate before it sends and the route can validate again
 * before it writes -- the same split `location-input.ts` uses.
 */
import type { ComfyRef } from "./types";

export const STYLE_NAME_MAX = 80;
export const STYLE_TAG_MAX = 60;
export const STYLE_TAGS_MAX = 24;
export const STYLE_NOTE_MAX = 600;

export class StyleInputError extends Error {}

/**
 * A style, as the library stores it.
 *
 * ## Why two tag lists and not one
 *
 * Measured across 43 renders on 2026-08-31: the owner's own reference prompts
 * state style TWICE -- a genre taxonomy near the top and a rendering treatment
 * near the bottom -- with content quarantined between them. Collapsing them
 * into one list would be a guess that position does not matter, and the
 * measurement says otherwise: the treatment list is what produced literal HUD
 * overlays and phosphor readouts, and it produced them from the trailing slot.
 *
 * ## Why the proof matters more than the name
 *
 * `proof` is nullable only because an entry can be authored before it is
 * rendered. An entry that ships WITHOUT one is the exact trap this library
 * exists to prevent: measured alone, "In the style of Arcane by Fortiche"
 * produced a photograph indistinguishable from no style at all, while reading
 * as completely authoritative. A name is not evidence. The picture is.
 */
/**
 * THE REFERENCE SUBJECT: the DEFAULT a style preview is rendered against, and
 * no longer the only one.
 *
 * IT WAS HARDCODED, AND THAT WAS WRONG. The reasoning was sound for one purpose
 * and applied as if it were the only purpose: two styles rendered on two
 * different scenes cannot be COMPARED, because the difference you see might be
 * the scene. True -- and comparing is not the only thing a producer does here.
 * The owner, immediately on first use: "I should be able to generate all types
 * of worlds and styles and other things to find something unique or experiment
 * with."
 *
 * Forcing every style in the library through one rain-wet alley is the same
 * failure #81 exists to remove -- a shared fixture that makes everything rhyme
 * -- arriving inside the surface built to prevent it. So the subject is the
 * producer's, per render, and this is what they get when they have not said
 * otherwise.
 *
 * KEEPING IT AS THE DEFAULT still buys the comparison: every one of the 19
 * seeded proofs was rendered against exactly this, so a new style at this
 * subject and seed sits beside them honestly. A preview that used a different
 * subject records that it did, and the surface says so rather than inviting a
 * comparison that is not one.
 *
 * IT LIVES HERE, not in the playground component, because the SERVER composes
 * the prompt it renders and the browser composes the prompt it discloses. Two
 * copies of this string is two different pictures behind one "what this
 * submits" box. AGENTS.md 8a.
 */
export const STYLE_PROOF_DESIGN =
  "A woman in a heavy coat stands at the end of a rain-wet alley at night. "
  + "One bare lamp burns above a fire escape behind her. Puddles hold the light. "
  + "Brick walls, steam rising from a grate, a lit doorway further back.";
export const STYLE_PROOF_TARGET =
  "medium wide shot, figure centred and small in frame, clear spatial depth, "
  + "environmental storytelling, cinematic lighting";

/**
 * ONE REMEMBERED RENDER.
 *
 * Kept whether or not it was ever chosen as the proof, because a producer
 * rendering four variants of a style is choosing between them and may want the
 * second one an hour later. Throwing away the ones not immediately adopted
 * makes the surface cost a re-render for a decision the producer already paid
 * for -- and the GPU time is the expensive part, not the row.
 */
/**
 * WHAT SCENE A PREVIEW WAS DRAWN IN. Both halves, because a comparison is only
 * a comparison when both are equal -- framing decides as much as content.
 */
export interface StylePreviewSubject {
  readonly target: string;
  readonly design: string;
}

export const STYLE_REFERENCE_SUBJECT: StylePreviewSubject = Object.freeze({
  target: STYLE_PROOF_TARGET,
  design: STYLE_PROOF_DESIGN,
});

/**
 * THE SHOWCASE SCENES. Nine kinds of picture, because a library of one scene is
 * a library nobody can read.
 *
 * The alley above is a CONTROL and it earned that job: the object-noun
 * measurement needed the style to be the only variable, and it could not have
 * been made without one fixed scene. It is the wrong default for SHOWING a
 * style. Rendered on the alley, gouache and cyanotype and sumi-e differ in a way
 * you have to squint at; rendered on a face, a vista and a machine, they are
 * obviously three different things.
 *
 * WHICH STYLE GETS WHICH IS A HASH, not a taxonomy, and that is deliberate.
 * Matching medium to subject -- portraits for daguerreotype, landscapes for
 * gouache -- is a rule nobody here has measured, and this project has paid for
 * invented taxonomies before. What IS known is that one scene for everything
 * hides the differences. So the assignment spreads the library across the set
 * and stays stable per style, and the producer overrides it whenever they like.
 */
export interface StyleShowcaseSubject extends StylePreviewSubject {
  readonly id: string;
  /** Shown on the card, so a producer knows what they are comparing. */
  readonly name: string;
}

export const STYLE_SHOWCASE_SUBJECTS: readonly StyleShowcaseSubject[] = Object.freeze([
  Object.freeze({
    id: "portrait",
    name: "a face, close",
    target: "close-up portrait, head and shoulders, shallow depth of field, even key light",
    design: "An older woman with deep laugh lines and short grey hair looks just past the "
      + "camera. Plain background. Daylight from one side.",
  }),
  Object.freeze({
    id: "vista",
    name: "a wide landscape",
    target: "extreme wide shot, low horizon, deep focus, natural light",
    design: "A river valley under a break in heavy cloud, late afternoon. Bare hills on both "
      + "sides, a single track road following the water, no buildings.",
  }),
  Object.freeze({
    id: "interior",
    name: "a room with a window",
    target: "medium shot, static camera, available light",
    design: "An empty kitchen in the morning. Low sun through a window falls across a wooden "
      + "table, a chair pushed back, a cup left out. Dust in the light.",
  }),
  Object.freeze({
    id: "crowd",
    name: "many figures",
    target: "high wide shot looking down, busy frame, deep focus",
    design: "A market square full of people at midday, stalls under canvas, movement in every "
      + "direction, nobody centred.",
  }),
  Object.freeze({
    id: "machine",
    name: "a machine, close",
    target: "tight close-up, hard side light, shallow depth of field",
    design: "The gear cluster and chain of a bicycle, oiled and used, propped against a wall.",
  }),
  Object.freeze({
    id: "creature",
    name: "an animal",
    target: "medium close-up at eye level, natural light, shallow depth of field",
    design: "A large dog lying in long grass, head up, ears forward, watching something off "
      + "to the left. Late sun.",
  }),
  Object.freeze({
    id: "architecture",
    name: "a building, daylight",
    target: "wide shot, straight on, flat daylight, full structure in frame",
    design: "A concrete apartment block from the seventies seen from across an empty car park, "
      + "overcast midday, balconies in rows.",
  }),
  Object.freeze({
    id: "still-life",
    name: "objects on a table",
    target: "overhead shot, soft diffuse light, everything in focus",
    design: "Three pears, a folded cloth and a chipped enamel jug arranged on a bare wooden "
      + "table.",
  }),
  Object.freeze({
    id: "motion",
    name: "a figure in movement",
    target: "medium wide shot, low angle, motion in frame",
    design: "A cyclist stands on the pedals climbing a steep wet street, coat flying, seen "
      + "from below against a bright overcast sky.",
  }),
]);

/**
 * Which showcase scene a style is drawn in by default.
 *
 * STABLE per style, so re-rendering one compares against its own history rather
 * than jumping scenes underneath the producer, and spread across the set so the
 * library as a whole shows range. The control alley is NOT in the rotation: it
 * is opt-in, because its job is comparison and a scene that is both the control
 * and a showcase is neither.
 */
export function styleShowcaseSubject(styleKey: string): StyleShowcaseSubject {
  /*
   * KEYED ON THE NAME, NOT THE ID, and the difference is not academic.
   *
   * This hashed the style's uuid. Ids are regenerated when a library is seeded,
   * so a reset gave every entry a different scene: "Neon Street" had been drawn
   * on a market square, came back keyed to a new uuid, and re-rendered as three
   * pears on a table. The clip that followed animated the pears. Nothing about
   * the style had changed and the producer's reasonable reading was that the
   * renderer had broken.
   *
   * The stability test passed throughout, because it asserted the same ID gives
   * the same scene -- which was true, and was not the property that mattered.
   * The property is that the same STYLE gives the same scene, and a name is
   * what a producer points at and what survives a reseed.
   *
   * FNV-1a because any stable spread would do and this one is short, has no
   * dependency, and cannot differ between the server and the browser -- both
   * compose this prompt, and two answers would be two pictures.
   */
  const key = styleKey.trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return STYLE_SHOWCASE_SUBJECTS[hash % STYLE_SHOWCASE_SUBJECTS.length];
}

/** What to call the scene a preview was drawn in, for a surface that discloses it. */
export function styleSubjectName(subject: StylePreviewSubject): string {
  if (styleSubjectIsReference(subject)) return "the control scene";
  const known = STYLE_SHOWCASE_SUBJECTS.find(
    (candidate) => candidate.design.trim() === subject.design.trim(),
  );
  return known ? known.name : "a custom scene";
}

export function styleSubjectIsReference(subject: StylePreviewSubject): boolean {
  return subject.target.trim() === STYLE_REFERENCE_SUBJECT.target
    && subject.design.trim() === STYLE_REFERENCE_SUBJECT.design;
}

/**
 * Normalise a requested subject, falling back to the reference per FIELD.
 *
 * Per field rather than per object on purpose: a producer who rewrites the
 * scene but leaves the framing alone means "this scene, framed the usual way",
 * and an all-or-nothing fallback would silently discard half of what they said.
 */
export function resolveStyleSubject(
  requested: Partial<StylePreviewSubject> | null | undefined,
): StylePreviewSubject {
  const pick = (value: unknown, fallback: string): string =>
    typeof value === "string" && value.trim() ? value.trim() : fallback;
  return {
    target: pick(requested?.target, STYLE_REFERENCE_SUBJECT.target),
    design: pick(requested?.design, STYLE_REFERENCE_SUBJECT.design),
  };
}

/**
 * The subject for a preview of THIS style, per field, falling back to its own
 * showcase scene rather than to the control.
 *
 * Admission calls this ONCE and stores both halves in the intent, so by the time
 * the payload validator re-derives the prompt there is nothing left to fall back
 * to. That matters: the validator and the composer must agree exactly, and a
 * default applied in two places is a default that can drift into two prompts.
 */
/**
 * THE SCENE A STYLE ALREADY LIVES IN, if it has one.
 *
 * "Re-render" must redraw THE SAME PICTURE. It did not: the subject fell back to
 * a showcase scene keyed on the entry's id, so re-rendering a seeded style drew
 * a different scene entirely -- "Neon Street" came back as three pears on a
 * table, and the clip that followed animated the pears. The style had not
 * changed and nothing had broken; the subject had moved underneath the producer.
 *
 * So an entry's own history wins over any default. A stored preview carries its
 * subject directly. A shipped example carries only its composed `proofPrompt`,
 * which is why that prompt is stored at all -- the sections are parsed back out
 * of it rather than a second field being invented to hold what is already there.
 */
export function styleOwnSubject(
  style: {
    readonly previews?: readonly { readonly prompt?: string; readonly subject?: Partial<StylePreviewSubject> }[];
    readonly proofPrompt?: string | null;
  },
): StylePreviewSubject | null {
  /*
   * THE PROOF IS THE ANCHOR, and the newest preview is not.
   *
   * A first version preferred `previews[0]`, and it made the bug it was written
   * to fix permanent: the rotated scene had already been RENDERED, so "the
   * scene this entry was last drawn in" was the wrong one, and every re-render
   * faithfully reproduced it. Neon Street redrew three pears three times while
   * its proof still said rain-wet alley.
   *
   * A proof is the picture somebody CHOSE -- there is a button that says so.
   * Previews are experiments, and the newest experiment is not a decision. So
   * re-render redraws the chosen picture, and adopting a new proof is what moves
   * the anchor. The tradeoff is real and deliberate: a producer who renders a
   * fresh scene and re-renders without adopting goes back to the proof's scene.
   * That is recoverable in one click, and the alternative was unrecoverable
   * without hand-editing the store.
   */
  // A generated proof's own intent separates the subject from camera words
  // appended into [Target]. Parsing that composed section would append them twice.
  const proofSubject = style.proofPrompt
    ? style.previews?.find(preview => preview.prompt === style.proofPrompt)?.subject : null;
  if (proofSubject?.design?.trim() && proofSubject?.target?.trim()) {
    return { target: proofSubject.target.trim(), design: proofSubject.design.trim() };
  }
  const parsed = style.proofPrompt ? parseStylePromptSections(style.proofPrompt) : null;
  if (parsed?.design?.trim() && parsed?.target?.trim()) {
    return { target: parsed.target.trim(), design: parsed.design.trim() };
  }
  const remembered = style.previews?.[0]?.subject;
  if (remembered?.design?.trim() && remembered?.target?.trim()) {
    return { target: remembered.target.trim(), design: remembered.design.trim() };
  }
  return null;
}

export function resolveStyleSubjectFor(
  styleKey: string,
  requested: Partial<StylePreviewSubject> | null | undefined,
): StylePreviewSubject {
  const showcase = styleShowcaseSubject(styleKey);
  const pick = (value: unknown, fallback: string): string =>
    typeof value === "string" && value.trim() ? value.trim() : fallback;
  return {
    target: pick(requested?.target, showcase.target),
    design: pick(requested?.design, showcase.design),
  };
}

export interface StylePreview {
  readonly runId: string;
  /** The scene this one was drawn in, so the surface can say what is comparable. */
  readonly subject: StylePreviewSubject;
  readonly ref: ComfyRef;
  /** The exact bytes submitted, so a remembered picture can be re-judged. */
  readonly prompt: string;
  readonly seed: number;
  readonly createdAt: string;
}

/**
 * AN ASSET A STYLE POINTS AT — either a render this machine made, or a picture
 * that SHIPPED with the app.
 *
 * The library's images have always been `ComfyRef`s, which resolve through
 * `/api/comfy/view` into ComfyUI's output directory. That is right for a render
 * somebody made here and useless for an example: a fresh install has no ComfyUI
 * output, so a shipped entry pointing at one renders a broken image.
 *
 * `public/style-proofs/*.jpg` already ships pictures for the eight builtin
 * catalog looks and is referenced as a plain path. This makes that a first-class
 * shape rather than a parallel mechanism, so one entry can hold either kind and
 * one resolver decides which.
 */
export interface ShippedAsset {
  /** Path under `public/`, e.g. `style-examples/gouache.jpg`. No leading slash. */
  readonly shipped: string;
}

export type StyleAsset = ComfyRef | ShippedAsset;

export function isShippedAsset(asset: StyleAsset): asset is ShippedAsset {
  return typeof (asset as ShippedAsset).shipped === "string";
}

/**
 * WHAT KIND OF THING AN ENTRY IS — the second axis, and NOT the same question
 * as `StyleBehaviour`.
 *
 * #81: *"users might want cartoon level if this was a 3d animated cartoon but
 * with an artist style as influence… same with movie cinema styling."* Format
 * and influence are separate choices and a flat list cannot express them. This
 * is that separation.
 *
 *   style   HOW THE PICTURE IS RENDERED. Gouache, linocut, cel. The library as
 *           it has existed until now, and the only kind whose `behaviour` means
 *           anything — a shot or an influence does not "arrive as an object".
 *   shot    HOW THE CAMERA SEES IT. Framing, lens, height, movement. Composes
 *           into `[Target]` rather than `[Style]`, which matters: the measured
 *           law of this library is that the trailing slot carries the medium
 *           and the leading slots carry everything else.
 *   artist  WHAT IT IS INFLUENCED BY. A movement, a school, a period.
 *
 * ARTIST ENTRIES CARRY A WARNING THE OTHER TWO DO NOT, and it is the founding
 * measurement of this whole library: "In the style of Makoto Shinkai" returned a
 * genuine anime frame and "In the style of Arcane by Fortiche" returned a
 * photograph indistinguishable from no style at all. Same sentence shape, same
 * position, opposite outcomes. A named influence is UNRELIABLE until somebody
 * has rendered it and looked, which is exactly why every entry here stores the
 * render that earned it.
 *
 * And per #81's own "Not doing": shipped baseline entries name movements and
 * schools, never living artists, where a tag bundle does the same work. A
 * producer may of course type whatever they like into their own library.
 */
export type StyleKind = "style" | "shot" | "artist";

export const STYLE_KINDS: readonly StyleKind[] = Object.freeze(["style", "shot", "artist"]);

export function parseStyleKind(value: unknown): StyleKind {
  if (value === undefined || value === null || value === "") return "style";
  if (value === "style" || value === "shot" || value === "artist") return value;
  throw new StyleInputError(
    `A library entry is a style, a shot or an artist — not ${JSON.stringify(value)}.`,
  );
}

/** Camera/framing entries are offered on their own axis, never as a project look. */
export function styleEntryIsLook(entry: Pick<StyleEntry, "kind">): boolean {
  return entry.kind === "style" || entry.kind === "artist";
}

/**
 * WHAT A STYLE ACTUALLY DOES TO A PICTURE, measured rather than claimed.
 *
 * Four behaviours came out of 60-odd renders on one subject, and calling them
 * all "styles" is what let a producer expect a treatment and get an overlay:
 *
 *   treatment  changes the medium of the whole picture -- gouache, cel, clay.
 *              This is what most people mean by a style.
 *   overlay    keeps the photograph and draws conventions ON it -- interface
 *              panels, glitch bars, a burned-in timecode. Useful, and not a
 *              treatment; a producer choosing one should know the frame stays
 *              photographic underneath.
 *   device     the style ARRIVES AS AN OBJECT. It changes the COMPOSITION
 *              rather than the surface, in two shapes measured so far: the
 *              scene shown on an apparatus (a CRT set, a thermal camera in
 *              someone's hand), and -- 2026-09-01 -- the named thing simply
 *              built into the scene, where "bent glass tubing" grew two glass
 *              fixtures standing in an alley that had asked for none. The
 *              second was found by `styleBehaviourForecast`, below.
 *   null       not yet judged. Deliberately not a fifth value called "unknown":
 *              an absent judgement should read as absent.
 */
export type StyleBehaviour = "treatment" | "overlay" | "device";

/**
 * WHAT TO DO ABOUT THE SHIPPED EXAMPLES, as a decision rather than a branch.
 *
 * A pure function because the alternative is untestable: the store captures its
 * data directory at module load, so exercising this through `listStyles` would
 * need a fresh module per case. The rule is worth more than the plumbing, so
 * the rule is what gets tested.
 *
 *   seed       an empty, never-seeded library. Plant the examples.
 *   mark-only  a library that already has entries. Mark it seeded and TOUCH
 *              NOTHING -- planting two dozen styles into a library somebody
 *              already built is not a helpful default, and every machine that
 *              has been used is this case.
 *   skip       already seeded. A producer who deleted an example keeps it
 *              deleted; a library that re-plants what somebody threw away is
 *              one that fights them.
 */
export type StyleSeedPlan = "seed" | "mark-only" | "skip";

export function styleSeedPlan(state: {
  readonly styleCount: number;
  readonly seededAt?: string | null;
}): StyleSeedPlan {
  if (state.seededAt) return "skip";
  return state.styleCount === 0 ? "seed" : "mark-only";
}

/**
 * THE DEMO CLIP: what this style looks like MOVING.
 *
 * A still tells a producer what a style renders. It cannot tell them what it
 * does over sixteen seconds -- whether the grain crawls, whether the linework
 * boils, whether a flat graphic holds together once the camera moves. Those are
 * the questions that decide whether a style survives a music video, and they
 * are invisible in a single frame.
 *
 * Kept beside the proof rather than instead of it. The still is the cheap
 * evidence every entry can afford; the clip is the expensive evidence a few
 * earn, and a producer choosing between styles wants the still to browse and
 * the clip to commit.
 */
export interface StyleDemo {
  readonly ref: StyleAsset;
  /** The motion text, because a clip's behaviour is half the prompt's doing. */
  readonly motionPrompt: string;
  readonly seconds: number;
  /** Where it was rendered, so the demo can be re-made or corrected. */
  readonly projectId: string;
  readonly shotId: string;
  readonly createdAt: string;
  /** Absent on historical/shipped demos; never guessed from the current Shot. */
  readonly runId?: string;
  readonly review?: import("./style-demo-contract").StyleDemoReview;
}

export interface StyleEntry {
  readonly id: string;
  readonly name: string;
  /** Genre taxonomy, the leading slot. "Cyberpunk, Neon Noir, Tech Noir". */
  readonly tags: readonly string[];
  /** Rendering treatment, the trailing slot. "heavy film grain, lens flare". */
  readonly styleTags: readonly string[];
  /** The producer's own words about when to reach for this. */
  readonly note: string;
  /** The render that earned it, and the exact prompt that produced that render. */
  readonly proof: StyleAsset | null;
  readonly proofPrompt: string | null;
  readonly proofSeed: number | null;
  /**
   * Every render this style has produced, newest first, proof or not.
   * See `StylePreview`.
   */
  readonly previews: readonly StylePreview[];
  /** The Run that currently owns this style's preview slot, or null. */
  readonly previewRunId: string | null;
  /** Why the last preview Run failed, preserved until the next claim. */
  readonly previewError: string | null;
  /** What this style looks like moving, when somebody has paid for that. */
  readonly demo: StyleDemo | null;
  /** Durable association for a reviewed demo, independent of the browser tab. */
  readonly demoRun?: import("./style-demo-contract").StyleDemoRunRecord | null;
  /** What this style DOES to a picture, when somebody has looked. See `StyleBehaviour`. */
  readonly behaviour: StyleBehaviour | null;
  /**
   * Which axis this entry belongs to. See `StyleKind`. Defaults to "style", so
   * every entry written before the split reads as what it always was.
   */
  readonly kind: StyleKind;
  /**
   * WHAT THIS STYLE DOES OVER TIME, in the producer's words. Empty for most.
   *
   * A demo clip's motion is deliberately dull so that two styles compared
   * through it are being compared on the style -- `defaultStyleDemoMotion` says
   * why. That principle is right for the CAMERA and wrong for a treatment whose
   * identity is temporal. Measured 2026-09-01: Signal Fade is Datamosh, which is
   * inter-frame melting by definition, and it went into a 16-second render on
   * boilerplate that asserted the treatment "stays consistent from first frame
   * to last". The dog in it drifts toward a cat. The prompt asked for stability,
   * the style asked for melting, and the style won.
   *
   * So this replaces that one assertion and nothing else. The drift, the scene's
   * own movement and the absence of camera vocabulary all stay fixed, because
   * those are what make two demos comparable.
   */
  readonly motionBias: string;
  /** True for entries shipped with the app rather than authored by a producer. */
  readonly builtin: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** NUL, written as an escape so no source file or shell command carries one. */
const NUL = "\u0000";

function text(value: unknown, field: string, max: number, required: boolean): string {
  if (value == null) {
    if (required) throw new StyleInputError(`${field} is required.`);
    return "";
  }
  if (typeof value !== "string") throw new StyleInputError(`${field} must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new StyleInputError(`${field} is required.`);
  if (trimmed.length > max) {
    /*
     * NAMES THE OFFENDING TEXT, and says which rule it broke.
     *
     * This read "${field} is N characters; the limit is 60", which is what a
     * producer sees after pasting a whole prompt into a tag box -- and it is
     * misleading twice over: the 60 is PER TAG rather than per field, and the
     * message never said which tag was too long. The owner hit it, could not
     * see why, and reported the field looked within the limit. It was; one
     * clause inside it was not.
     */
    const shown = trimmed.length > 64 ? `${trimmed.slice(0, 61)}...` : trimmed;
    throw new StyleInputError(
      `${field}: one tag is ${trimmed.length} characters and the limit is ${max} PER TAG `
      + `(not for the whole box). The long one starts "${shown}". Split it on commas, or `
      + "shorten it.",
    );
  }
  /*
   * NUL is refused at the writer rather than at the lane. `prompt-text-boundary`
   * records a pasted document carrying one into a composed prompt, and the
   * writer is the single place every caller passes through.
   */
  if (trimmed.includes(NUL)) throw new StyleInputError(`${field} cannot contain NUL.`);
  return trimmed;
}

/**
 * Tags, split on commas the way a producer actually types them.
 *
 * Accepts a list OR a comma-separated string, because the playground's input is
 * one text field and an API caller will send an array. Both normalise to the
 * same stored shape, so there is one form on disk and no second parser.
 */
export function parseStyleTags(value: unknown, field: string): readonly string[] {
  const raw = typeof value === "string"
    ? value.split(",")
    : Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const tag = text(entry, field, STYLE_TAG_MAX, false);
    if (!tag) continue;
    /* Case-insensitive dedupe: "Tech Noir" and "tech noir" are one tag. */
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  if (out.length > STYLE_TAGS_MAX) {
    throw new StyleInputError(`${field} has ${out.length} tags; the limit is ${STYLE_TAGS_MAX}.`);
  }
  return out;
}

/**
 * A WHOLE PROMPT, PASTED, SPLIT BACK INTO THE TWO FIELDS IT BELONGS IN.
 *
 * A producer who has a prompt already -- from this playground's own Copy
 * prompt, from a notes file, from anywhere -- pastes the whole thing. Before
 * this, that landed in one tag box as a single 234-character "tag" and was
 * refused, which is a refusal for having the right information in the wrong
 * shape. The owner hit exactly that.
 *
 * `[Target]` and `[Design]` are RECOGNISED AND DISCARDED, and reported rather
 * than silently dropped. They are the fixed test subject, and holding it
 * constant is the only reason two styles can be compared at all -- so a paste
 * cannot move them, and a producer who pasted them deserves to be told why
 * their words vanished instead of wondering.
 *
 * Returns null when the text carries no section labels at all, so an ordinary
 * comma list stays an ordinary comma list and this never fires on typing.
 */
export interface ParsedStylePrompt {
  readonly tags: string;
  readonly styleTags: string;
  /**
   * The subject halves. USED rather than discarded: they were dropped with an
   * explanation while the subject was fixed, and that stopped being true the
   * moment the scene became the producer's. A paste that silently threw away
   * two of its four sections would be the worse bug.
   */
  readonly target: string;
  readonly design: string;
}

const SECTION = /\[(Tags|Target|Design|Style)\]\s*:/gi;

export function parseStylePromptSections(raw: string): ParsedStylePrompt | null {
  if (typeof raw !== "string") return null;
  const marks = [...raw.matchAll(SECTION)];
  if (marks.length === 0) return null;

  const found = new Map<string, string>();
  marks.forEach((mark, index) => {
    const label = mark[1].toLowerCase();
    const start = (mark.index ?? 0) + mark[0].length;
    const end = index + 1 < marks.length ? marks[index + 1].index ?? raw.length : raw.length;
    /*
     * LAST ONE WINS for a repeated label. A prompt pasted twice, or one built by
     * concatenating two, carries the section twice -- and the later copy is the
     * one the producer was looking at when they copied.
     */
    found.set(label, raw.slice(start, end).trim());
  });

  return {
    tags: found.get("tags") ?? "",
    styleTags: found.get("style") ?? "",
    target: found.get("target") ?? "",
    design: found.get("design") ?? "",
  };
}

/**
 * THE SAME STYLE ON DIFFERENT SUBJECTS — newest render per distinct scene.
 *
 * ## Why this exists
 *
 * A card shows one picture, so a style LOOKS like that picture. Nobody can tell
 * the treatment from the subject by looking at a single frame, which makes a
 * reusable style read as one nice image somebody made once.
 *
 * The product's whole claim is the opposite: a style is two tag lists, so it
 * composes into ANY scene, and adopting one copies the WORDS rather than
 * binding a picture (#57). Put the same lists on a character close-up, a city
 * street or a hand holding a cable and you get that language applied to that
 * thing -- recognisable, and not the same picture. Showing two or three
 * subjects side by side is what makes that self-evident instead of asserted.
 *
 * ## Why it returns nothing below two subjects
 *
 * A range strip of three renders of the SAME scene is worse than no strip: it
 * claims range the style has not been shown to have, using the producer's own
 * GPU time as the evidence. So the caller gets an empty list until there is
 * something real to show, and shows nothing.
 */
export function styleRangeRenders(
  entry: Pick<StyleEntry, "previews">,
  limit = 3,
): readonly StylePreview[] {
  const bySubject = new Map<string, StylePreview>();
  for (const preview of entry.previews) {
    /*
     * Keyed on BOTH halves. Framing decides as much as content -- the same
     * scene shot wide and shot close is two tests of a style, and treating them
     * as one would hide exactly the range this is trying to show.
     */
    const key = `${preview.subject.target.trim()}\u0000${preview.subject.design.trim()}`;
    /* Newest wins: `previews` is stored newest-first, so the first is kept. */
    if (!bySubject.has(key)) bySubject.set(key, preview);
  }
  const distinct = [...bySubject.values()];
  return distinct.length >= 2 ? distinct.slice(0, limit) : [];
}

export interface StyleCreateInput {
  readonly name: string;
  readonly tags: readonly string[];
  readonly styleTags: readonly string[];
  readonly note: string;
  readonly motionBias: string;
  readonly kind: StyleKind;
}

export function parseStyleCreateInput(body: unknown): StyleCreateInput {
  const o = (body ?? {}) as Record<string, unknown>;
  const input = {
    name: text(o.name, "Name", STYLE_NAME_MAX, true),
    tags: parseStyleTags(o.tags, "Tags"),
    styleTags: parseStyleTags(o.styleTags, "Style tags"),
    motionBias: text(o.motionBias, "Motion", STYLE_NOTE_MAX, false),
    kind: parseStyleKind(o.kind),
    note: text(o.note, "Note", STYLE_NOTE_MAX, false),
  };
  /*
   * A style with no tags composes to nothing and silently returns the model's
   * default -- which the control arm showed is a photograph. Silently getting
   * the default is the failure this library exists to make impossible, so it is
   * refused at the door rather than discovered later in a render.
   */
  if (input.tags.length === 0 && input.styleTags.length === 0) {
    throw new StyleInputError(
      "A style needs at least one tag. An entry with none renders as no style at all.",
    );
  }
  return input;
}

/**
 * WILL THIS TREATMENT PUT AN OBJECT IN THE FRAME?
 *
 * Measured on 2026-09-01, seven renders of one alley at seed 77001, treatment
 * field the only variable:
 *
 *   "Neon Sign, Bent Glass Tubing"                     -> two glass fixtures on plinths
 *   "light exists only as glowing gas inside bent
 *    glass tubes, dark transformer housings"           -> the SAME two fixtures
 *   ...the same, on a scene stripped to one bare bulb  -> the same two, beside the bulb
 *   "bloom haloing every light source, colour fringing,
 *    magenta and cyan spill across wet brick"          -> neon noir, no hardware
 *   "gouache, opaque watercolour, paper tooth"         -> a painting, no hardware
 *   "compression artefacts, timecode burned in"        -> the frame AS footage
 *   "scanlines and CRT bloom, readout text overlaid"   -> the frame graded green
 *
 * So it is not the label and it is not the grammar -- rewriting "Neon Sign" as a
 * sentence about glowing gas changed nothing (SSIM 0.65 against the noun arm,
 * where a real medium change scored 0.28). It is the NOUN: a treatment naming a
 * thing that could stand in the scene gets that thing built, and one naming what
 * light or pigment DOES to the picture restyles the whole frame instead.
 *
 * This forecasts `device` ONLY. Overlay has two measured samples against seven
 * here, and a forecast that guesses is worse than one that stays quiet -- the
 * producer sets `behaviour` by hand for the other two values.
 *
 * IT IS AN ADVISORY, NOT A GUARD. Building fixtures into a scene is a real look
 * that nobody asked for and z-image invented twice, consistently. The point is
 * that a producer reaching for one and getting the other should be told which
 * road they are on, not stopped from taking either.
 *
 * An "is it drawn ON the picture" test was written here and DELETED: break-testing
 * showed it could not fire. Every measured overlay phrase is already exempt for a
 * different reason -- "timecode and camera ID burned into the corner" because
 * `id` modifies `camera`, "monospace readout text overlaid" because it names no
 * placeable thing at all. A second rule that never decides anything is invisible
 * to every scanner and reads as coverage. If a phrase ever needs it, it will show
 * up as a false alarm, which is the cheap failure.
 */
const PLACEABLE_NOUNS = [
  "sign", "signage", "tube", "tubing", "bulb", "lamp", "lantern", "fixture",
  "housing", "housings", "transformer", "monitor", "screen", "display",
  "billboard", "marquee", "panel", "panels", "terminal", "console", "kiosk",
  "antenna", "projector", "camera",
] as const;

/*
 * A placeable noun used as a MODIFIER names a process, not a thing: "screen
 * print" and "screen mesh" are printing, "camera ID" is a caption, "CRT bloom"
 * is a grade. Every word here was taken from a phrase already in the library
 * that must not trip the forecast.
 */
const MODIFIED_BY = /^(print|printing|mesh|tone|bloom|glow|burn|burnt|artefact|artifact|artefacts|artifacts|distortion|noise|id|palette|grade|wash|texture|flare|halation|blur)\b/i;

export interface StyleBehaviourForecast {
  /** Only ever "device". See the comment above for why the others stay quiet. */
  readonly behaviour: "device";
  /** The exact phrase that will build, so the advisory can quote it back. */
  readonly phrase: string;
  /** The noun inside it doing the work. */
  readonly noun: string;
}

export function styleBehaviourForecast(
  styleTags: readonly string[],
): StyleBehaviourForecast | null {
  for (const phrase of styleTags) {
    const words = phrase.toLowerCase().split(/[^a-z]+/).filter(Boolean);
    for (let i = 0; i < words.length; i += 1) {
      if (!PLACEABLE_NOUNS.includes(words[i] as (typeof PLACEABLE_NOUNS)[number])) continue;
      const rest = words.slice(i + 1).join(" ");
      if (MODIFIED_BY.test(rest)) continue;
      return { behaviour: "device", phrase, noun: words[i] };
    }
  }
  return null;
}

/**
 * What to tell a producer whose treatment names a thing. Prose, not a refusal:
 * it says what WILL happen and what to write for the other outcome.
 */
export function styleBehaviourAdvisory(
  styleTags: readonly string[],
  kind: StyleKind = "style",
): string | null {
  /*
   * THE SHOT EXEMPTION IS GONE, and it is worth recording why it existed for
   * one afternoon.
   *
   * Authoring the first shot entries tripped this forecast five times on the
   * word "camera", and it was switched off for shots on the reasoning that the
   * object-noun rule was measured on `[Style]` while a shot composes into
   * `[Target]`, where camera language is normal. That reasoning was stated
   * honestly as unmeasured. It was then measured, and it was wrong:
   *
   *   "camera close behind the figure at shoulder height"  ->  a man holding a
   *                                                            DSLR, in frame
   *   tags "Whip Pan, Swish Pan"                           ->  a frying pan,
   *                                                            with smoke
   *
   * So the slot is not what decides. What decides is whether the noun's
   * dominant caption meaning is a physical object: "pan" is overwhelmingly
   * cookware and only rarely a camera move, so the object won even from the
   * leading slot -- which also refines the earlier tag result. "Medieval
   * Hanging" and "Security Camera" placed nothing from `[Tags]`; "Pan" did.
   * Frequency, not position.
   *
   * The advisory therefore fires for every kind. A shot author who means the
   * apparatus can still write it and ignore the warning; what they can no
   * longer do is not be told.
   */
  const forecast = styleBehaviourForecast(styleTags);
  if (!forecast) return null;
  return `"${forecast.phrase}" names a ${forecast.noun} \u2014 something that can stand in the `
    + `scene \u2014 so expect one built into the frame as an object, not the whole picture `
    + `restyled. That is a real look. If you wanted the LOOK instead, write what the `
    + `light or the pigment does to the picture: bloom, spill, fringing, reflection.`;
}

export function parseStyleBehaviour(value: unknown): StyleBehaviour | null {
  if (value === null || value === undefined || value === "") return null;
  if (value === "treatment" || value === "overlay" || value === "device") return value;
  throw new StyleInputError(
    `A style's behaviour is treatment, overlay or device \u2014 not ${JSON.stringify(value)}.`,
  );
}

/**
 * A patch is NOT a partial create: `behaviour` is settable only here, so typing
 * this as `Partial<StyleCreateInput>` would have let the field through the cast
 * and out of the type, where `updateStyle`'s spread would drop it silently.
 */
export type StylePatchInput = Partial<StyleCreateInput> & {
  readonly behaviour?: StyleBehaviour | null;
};

export function parseStylePatchInput(body: unknown): StylePatchInput {
  const o = (body ?? {}) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (Object.hasOwn(o, "name")) patch.name = text(o.name, "Name", STYLE_NAME_MAX, true);
  if (Object.hasOwn(o, "tags")) patch.tags = parseStyleTags(o.tags, "Tags");
  if (Object.hasOwn(o, "styleTags")) patch.styleTags = parseStyleTags(o.styleTags, "Style tags");
  if (Object.hasOwn(o, "note")) patch.note = text(o.note, "Note", STYLE_NOTE_MAX, false);
  if (Object.hasOwn(o, "motionBias")) {
    patch.motionBias = text(o.motionBias, "Motion", STYLE_NOTE_MAX, false);
  }
  /*
   * The judgement is a PATCH-only field. It is what somebody saw after looking
   * at a render, so an entry cannot be born carrying one -- `createStyle` takes
   * it as an option for the shipped examples, whose renders already exist.
   */
  if (Object.hasOwn(o, "behaviour")) patch.behaviour = parseStyleBehaviour(o.behaviour);
  if (Object.hasOwn(o, "kind")) patch.kind = parseStyleKind(o.kind);
  return patch as StylePatchInput;
}

/**
 * The four-section prompt a style composes into, given a shot's own content.
 *
 * ONE COMPOSER, and it lives here rather than in the playground, because the
 * playground's preview and a real panel render must produce byte-identical
 * prompts -- otherwise the proof stored beside a style is a picture of
 * something else. The storyboard comparison learned that exact lesson: an arm's
 * only identity is its composed prompt, so two composers is two identities.
 */
export function composeStylePrompt(
  style: Pick<StyleEntry, "tags" | "styleTags"> & Partial<Pick<StyleEntry, "kind">>,
  target: string,
  design: string,
): string {
  /*
   * A SHOT ENTRY COMPOSES INTO `[Target]`, and that is the whole mechanical
   * content of the axis split.
   *
   * `[Target]` is what the reference prompt shape uses for framing -- "wide
   * angle shot, far distance, empty scene, strictly no people" -- while
   * `[Style]` carries the medium. Measured 2026-09-01: the same word in the two
   * slots gives opposite results, "Gouache Painting" leading gives a vague
   * illustration and trailing gives an actual gouache. So putting a lens or a
   * camera height in the medium slot would spend the authoritative slot on
   * something that is not a medium, and leave the medium with nothing.
   *
   * The scene's own framing goes FIRST and the entry refines it, because the
   * subject decides what is being looked at and the shot decides how.
   *
   * An ARTIST entry composes exactly like a style. That is deliberate and it is
   * not laziness: influence needs the authoritative slot to land at all, and
   * inventing a mechanical difference nobody has measured is how this project
   * has previously shipped a taxonomy that did nothing. The difference between
   * the two kinds is what a producer is CHOOSING, plus the reliability warning
   * that only influences carry.
   */
  const shot = style.kind === "shot";
  const shotWords = [...style.tags, ...style.styleTags].join(", ");
  const lines = [
    `[Tags]: ${shot ? "" : style.tags.join(", ")}`,
    `[Target]: ${[target.trim(), shot ? shotWords : ""].filter(Boolean).join(", ")}`,
    `[Design]: ${design.trim()}`,
    `[Style]: ${shot ? "" : style.styleTags.join(", ")}`,
  ];
  /*
   * An empty section is omitted rather than left dangling. A bare "[Style]:" is
   * a label with nothing after it, and the model reads the label -- measured on
   * the sketch lane, where a colour clause pointing at "the palette above" with
   * no palette above it produced grey.
   */
  return lines.filter((line) => !/^\[[A-Za-z]+\]:\s*$/.test(line)).join("\n");
}
