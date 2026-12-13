import { MAX_VIDEO_SECONDS } from "@/lib/projects/presets";
import { STYLE_CATALOG, styleCatalogEntry } from "@/lib/projects/style-catalog";
import { LENGTH_BOUNDS, PIECE_KINDS, pieceKind, type PieceDraft, type PieceKindId } from "./piece";

/**
 * SETUP BY CONVERSATION -- THE DIRECTOR PROPOSES, THE PRODUCER CONFIRMS.
 *
 * The owner asked for two ways in: "everything we have now for configurations
 * and panels are solid and should be considered for Advance viewing, and the
 * basic viewing is mainly the AI Director chat helping setup the project and
 * doing all the background stuff and asking for validation from the user before
 * creating or doing other things."
 *
 * That last clause decides the whole architecture, and it is what makes this
 * safe. The Director does NOT create anything. It reads a sentence and returns
 * a filled-in `PieceDraft`; the producer sees every field, changes what they
 * like, and presses the same button the Advanced form has. So this needs no
 * mutation authority, and the advisory fence documented on `DIRECTOR_AUTHORITY`
 * stays exactly as it is.
 *
 * It also means there is ONE draft, ONE validator and ONE create path. Basic
 * mode only changes how the draft gets filled in. A second create path here
 * would be a second copy of the rule, invisible to every scanner (rule 8a) --
 * and the one that drifted would be the one nobody tested.
 *
 * EVERY FIELD IS CLAMPED ON THE WAY OUT. A 4B model at temperature will invent
 * a look id, a kind, or a nine-minute runtime; none of those may reach a draft
 * the producer is about to confirm, because a value that LOOKS chosen is worse
 * than an obviously empty one. Anything unrecognised falls back to the same
 * default the Advanced form starts on, and is reported as unfilled so the UI
 * can say what the Director did not decide.
 */

/** What the Director may fill in. Deliberately the creation fields and no more. */
export interface SetupProposal {
  readonly draft: PieceDraft;
  /**
   * Fields the Director did NOT determine, named for the producer. This is the
   * "asking for validation" half: a proposal that quietly defaulted four fields
   * reads as four decisions nobody made.
   */
  readonly unfilled: readonly (keyof PieceDraft)[];
  /** One short question, when something genuinely material is still unknown. */
  readonly question: string;
  /** The Director's one-line account of what it heard. */
  readonly reading: string;
}

/**
 * ONLY THE KINDS THE PRODUCT ACTUALLY OFFERS.
 *
 * A `deferred` kind's Advanced card is DISABLED so the form cannot select it
 * (`music-video` was, from 2026-08-18 until the song lane shipped on
 * 2026-09-02; nothing is deferred today, and the derivation stays for the next
 * kind that is). This set was built
 * from every kind, so Basic could fill in a kind Advanced refuses, and nothing
 * downstream stopped it: `validatePiece` checks name and runtime only, and
 * `validateCreateProjectInput` accepts "music-video" by name. Describing a
 * music video in Basic therefore created one, at HTTP 201.
 *
 * It was not only a wrong label. `project-workspace.tsx` branches its empty
 * state on `kind === "visual"`, so the piece opened saying "break the song into
 * beats here" and seeded Intro / Verse 1 / Pre-Chorus / Chorus -- the exact song
 * lane the deferral reason says does not exist.
 *
 * Deriving the set from `deferred` rather than naming ids keeps this true when
 * a kind is deferred or un-deferred later.
 */
const KIND_IDS = new Set<string>(
  PIECE_KINDS.filter((kind) => !kind.deferred).map((kind) => kind.id),
);
const CAST_POLICIES = new Set(["none", "single", "ensemble"]);

/** The default draft, identical to the state the Advanced form starts on. */
export function emptySetupDraft(): PieceDraft {
  return {
    name: "",
    kindId: "film",
    aspect: "16:9",
    targetSeconds: pieceKind("film").suggestedSeconds,
    castPolicy: "single",
    styleCatalogId: "",
    filmLook: "",
    mood: "",
    brief: "",
  };
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

/**
 * The instruction. Short on purpose: the local brain runs at 16.6 tok/s on CPU,
 * so a long system prompt is paid for on every turn, and the measured guidance
 * is to keep cards structured and short.
 */
export function setupProposalPrompt(): string {
  const looks = STYLE_CATALOG.map((entry) => `${entry.id} (${entry.name}: ${entry.note.split(".")[0]})`).join("; ");
  /*
   * The prompt offers exactly what the parser accepts. It listed every kind
   * including the deferred one, so the brain was actively INSTRUCTED to pick
   * `music-video` -- the parser dropping it silently would have surfaced as
   * "the Director keeps choosing a kind that vanishes".
   */
  const kinds = [...KIND_IDS].join(", ");
  return [
    "You help a producer set up a video project. Read what they describe and fill in what they actually said.",
    "Reply with ONE JSON object and nothing else:",
    '{"name":"","kindId":"","targetSeconds":0,"castPolicy":"","styleCatalogId":"","filmLook":"","mood":"","reading":"","question":""}',
    "",
    `kindId is one of: ${kinds}.`,
    "castPolicy is none (nobody appears), single (one person), or ensemble (two).",
    `styleCatalogId is one of: ${looks}.`,
    /*
     * CONVERT WHAT THEY SAID, and say nothing if they said nothing.
     *
     * Given "a ninety second night piece" the model answered 180 -- a plausible
     * number the producer never said, reported as decided because the model DID
     * produce it. The clamp cannot catch that: 180 is in range. The only
     * defence is telling it to convert exactly and to leave the field alone
     * otherwise, since an absent value IS reported.
     */
    `targetSeconds is a whole number of seconds between ${LENGTH_BOUNDS.minSeconds} and ${MAX_VIDEO_SECONDS}. `
      + "CONVERT WHAT THEY SAID, exactly: \"ninety seconds\" is 90, \"a minute and a half\" is 90, "
      + "\"three minutes\" is 180. A VAGUE WORD IS NOT A LENGTH: \"short\", \"long\", \"a few "
      + "minutes\" and \"feature length\" all mean 0 here, and so does saying nothing. Only a "
      + "number you can convert counts -- do not estimate one from how much they described.",
    /*
     * `filmLook` IS THE ONE COLOUR FIELD THAT RENDERS. It grades every keyframe
     * and, on a colour board, every sketch. The box it replaced wrote a field
     * that reaches no lane, so a producer's real palette was collected into
     * evidence and the grade kept a default saying it would be decided later.
     */
    "filmLook is the film's colour and grade, in one sentence. Leave it EMPTY to keep the "
      + "chosen look's own wording -- only fill it if they described a colour world themselves.",
    "mood is a short free note about the feeling. It is recorded, not rendered.",
    "reading is one sentence saying what you understood.",
    /*
     * ASK ABOUT WHAT IS MISSING, NOT ABOUT THE STORY.
     *
     * Given a full storyboard it asked "What is the significance of the single
     * steady indicator on the console panel?" -- a fair question about the
     * writing, and useless here, because the only thing standing between the
     * producer and a project was a name. A setup assistant's question should be
     * the one whose answer unblocks the form.
     */
    "question is ONE short question that gets you a field you could not fill in. Ask about "
      + "the piece, never about the story: do not ask what something MEANS or why it matters. "
      + "If they did not give the piece a NAME, ask for one and nothing else -- it is the only "
      + "field that stops a project being created. Otherwise ask about the most useful thing "
      + "still missing. Empty string if you filled everything in.",
    "",
    "LEAVE A FIELD EMPTY (or 0) IF THEY DID NOT SAY IT. Do not guess a name or a look.",
  ].join("\n");
}

/**
 * Does the producer's own message contain a length at all?
 *
 * THE MODEL WILL NOT SAY "I DO NOT KNOW". Told to answer 0 when no length was
 * given, a 4B model still returns 180 for "a short piece in a server room" --
 * plausible, in range, never said, and reported as DECIDED because it produced
 * a value. The clamp cannot catch it and no amount of prompt wording has.
 *
 * So the runtime is trusted only when the producer's own words contain
 * something to convert. This is the same rule the frame follows for the same
 * reason: a field the model cannot get wrong is one it never gets to answer.
 * A false negative costs one glance at a slider that is already on screen; a
 * false positive is a runtime nobody chose wearing a "decided" pill.
 */
function messageStatesALength(message: string): boolean {
  /*
   * A TIME UNIT IS REQUIRED, and the first version of this did not demand one.
   * It looked for a digit or a number word, so "one figure" -- a count of
   * PEOPLE -- read as a length and the guard passed straight through on the
   * exact sentence it was written for. A number alone is not a duration in a
   * sentence full of them.
   */
  if (!/\b(?:seconds?|secs?|minutes?|mins?|hours?)\b/i.test(message)) return false;
  return /\d/.test(message)
    || /\b(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety|hundred|half|quarter)\b/i
      .test(message);
}

/**
 * Parse and CLAMP a Director reply into a proposal.
 *
 * Never throws: an unparseable reply becomes an empty proposal that says so,
 * because the producer is looking at a form and needs it to stay usable when a
 * 4B model returns prose.
 */
export function parseSetupProposal(
  raw: string,
  previous?: PieceDraft,
  /*
   * The producer's own words this turn. Used only to decide whether a runtime
   * was really stated; see `messageStatesALength`. Omitted means "do not
   * second-guess the model", which is what the pure unit tests want.
   */
  message?: string,
): SetupProposal {
  const base = previous ?? emptySetupDraft();
  let parsed: Record<string, unknown> = {};
  try {
    const match = raw.match(/\{[\s\S]*\}/);
    const candidate: unknown = match ? JSON.parse(match[0]) : null;
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      parsed = candidate as Record<string, unknown>;
    }
  } catch {
    /* Falls through to the empty proposal below, which is the honest answer. */
  }

  const unfilled: (keyof PieceDraft)[] = [];

  const name = text(parsed.name, 120);
  if (!name && !base.name) unfilled.push("name");

  const kindRaw = typeof parsed.kindId === "string" ? parsed.kindId.trim() : "";
  const kindId: PieceKindId = KIND_IDS.has(kindRaw) ? (kindRaw as PieceKindId) : base.kindId;
  if (!KIND_IDS.has(kindRaw)) unfilled.push("kindId");

  const castRaw = typeof parsed.castPolicy === "string" ? parsed.castPolicy.trim() : "";
  const castPolicy = CAST_POLICIES.has(castRaw)
    ? (castRaw as PieceDraft["castPolicy"])
    : base.castPolicy;
  if (!CAST_POLICIES.has(castRaw)) unfilled.push("castPolicy");

  const lookRaw = typeof parsed.styleCatalogId === "string" ? parsed.styleCatalogId.trim() : "";
  const styleCatalogId = styleCatalogEntry(lookRaw) ? lookRaw : base.styleCatalogId;
  if (!styleCatalogEntry(lookRaw)) unfilled.push("styleCatalogId");

  /*
   * The runtime is clamped rather than rejected, because "about three minutes"
   * is a real answer that arrives as 180 and "make it ten minutes" is a real
   * answer this product cannot honour. Out of range becomes the nearest thing
   * it CAN do, and stays reported as a field the producer should look at.
   */
  const secondsRaw = Number(parsed.targetSeconds);
  const hasSeconds = Number.isFinite(secondsRaw) && secondsRaw > 0;
  const targetSeconds = hasSeconds
    ? Math.min(MAX_VIDEO_SECONDS, Math.max(LENGTH_BOUNDS.minSeconds, Math.round(secondsRaw)))
    : base.targetSeconds;
  /*
   * REPORTED WHEN IT MOVED, not only when it was missing.
   *
   * This flagged an absent runtime and said nothing when a value was CLAMPED,
   * so "make it ten minutes" became a draft reading 600s that the producer had
   * never said and was never told about. That is precisely the failure the
   * clamp exists to prevent -- a field that LOOKS chosen -- arriving through
   * the one axis that clamps instead of falling back.
   */
  /*
   * A RUNTIME THE PRODUCER'S OWN WORDS DO NOT CONTAIN IS NOT A DECISION, even
   * when the model confidently returns one. See `messageStatesALength`.
   */
  const statedALength = message === undefined || messageStatesALength(message);
  if (!hasSeconds || !statedALength || Math.round(secondsRaw) !== targetSeconds) {
    unfilled.push("targetSeconds");
  }

  return Object.freeze({
    draft: Object.freeze({
      name: name || base.name,
      kindId,
      /*
       * NEVER FROM THE MODEL. The product renders 16:9 and other canvases are a
       * future feature; offering the brain a field it cannot get wrong is how
       * it eventually gets it wrong.
       */
      aspect: "16:9" as const,
      targetSeconds,
      castPolicy,
      styleCatalogId,
      filmLook: text(parsed.filmLook, 400) || base.filmLook,
      mood: text(parsed.mood, 400) || base.mood,
      /* Never from the model: this is the producer's own sentence, and the
       * surface sets it from what they typed. */
      brief: base.brief,
    }),
    unfilled: Object.freeze(unfilled),
    question: text(parsed.question, 240),
    reading: text(parsed.reading, 400),
  });
}

/** Producer-facing names for the fields a proposal may leave open. */
export const SETUP_FIELD_LABELS: Readonly<Record<keyof PieceDraft, string>> = Object.freeze({
  name: "a name",
  kindId: "what kind of piece",
  aspect: "the frame",
  targetSeconds: "how long",
  castPolicy: "whether anyone appears",
  styleCatalogId: "the look",
  filmLook: "the grade",
  mood: "mood notes",
  brief: "what the piece is",
  modelWeights: "the model weights",
});
