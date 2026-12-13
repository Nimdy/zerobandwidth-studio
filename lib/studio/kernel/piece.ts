/**
 * WHAT ARE YOU MAKING — the shape of a piece, decided at the front door.
 *
 * ## Why the old wizard is not being ported
 *
 * It asked for four things and two of them were not choices. The resolution
 * picker offered a single option. The quality ladder was WAN-shaped and unread by
 * every live lane — its own estimator hardcodes 330 seconds regardless of tier.
 * The mode selector chose between text-to-video and image-to-video on a lane that
 * is image-to-video by construction. And of the eight creative presets, four
 * fields were recorded as planning facts nothing submits, and one — "Performance
 * / lip-sync — artist on camera, singing" — described a capability the app has no
 * path to perform.
 *
 * An artist meeting this tool for the first time was therefore asked to make four
 * decisions, two of which had one answer and one of which led somewhere broken.
 *
 * ## What replaces it
 *
 * Three things that genuinely change the work — what you are making, the frame,
 * and roughly how long — plus creative notes that are labelled for what they
 * actually are. The notes are real and worth collecting: they are frozen into the
 * project's planning snapshot and are what the director will reason from. They
 * simply do not reach the sampler, and saying so is the difference between a
 * setting and a lie.
 */

import { ASPECTS, MAX_VIDEO_SECONDS, OFFERED_ASPECT_IDS } from "@/lib/projects/presets";
import type { AspectId } from "@/lib/projects/types";

export type PieceKindId = "film" | "music-video" | "visual";

export interface PieceKind {
  id: PieceKindId;
  label: string;
  /** One line, in the language of the thing being made. */
  blurb: string;
  /** The value the stored project actually carries. */
  storedKind: "music-video" | "visual";
  /** A sensible starting runtime in seconds. */
  suggestedSeconds: number;
  /** True when this kind depends on a capability that is not ready. */
  deferred?: { reason: string };
  /** For a new user choosing on "Start a piece": what this kind is good for, in their words. */
  goodFor: string;
  /** What the kind needs from the artist before it can be finished, when it needs something; plain words. */
  needs?: string;
}

/**
 * The kinds on offer.
 *
 * `storedKind` exists because the store has carried two values since the
 * music-video era and changing that enum is a migration, not a front door. A
 * long-form film is a "visual" project underneath — silent, shot-driven — and
 * calling it that to the producer would be describing our schema at them.
 */
export const PIECE_KINDS: readonly PieceKind[] = Object.freeze([
  Object.freeze({
    id: "film" as const,
    label: "Film",
    blurb: "A story told in scenes, with characters and places that stay consistent. Built shot by shot and cut together at the end.",
    storedKind: "visual" as const,
    suggestedSeconds: 180,
    goodFor: "Short films, trailers and story pieces with characters and places.",
  }),
  Object.freeze({
    id: "visual" as const,
    label: "Visual piece",
    blurb: "Imagery first, with no story to follow. The look and the feeling lead.",
    storedKind: "visual" as const,
    suggestedSeconds: 60,
    goodFor: "Loops, moods, title sequences and art pieces.",
  }),
  /*
   * OPEN SINCE 2026-09-02. This kind was `deferred` from the day the first song
   * lane was deleted (2026-08-18) until the second one shipped: a project now
   * carries one song (radio shelf or upload, measured by ffmpeg), the board's
   * holds fit to it, and export muxes it. That IS the cut-to-sections flow in
   * the LTX 2.5-native form -- the sections are panels in bands, timed against
   * the song, not the deleted lane's analysed sections. The `deferred` field
   * and the door's handling of it stay, for the next kind that needs them.
   */
  Object.freeze({
    id: "music-video" as const,
    label: "Music video",
    blurb: "Cut to a song. The shots are timed to its beat, and the finished video carries it.",
    storedKind: "music-video" as const,
    suggestedSeconds: 120,
    goodFor: "A video cut to a song: yours, or one from the radio shelf.",
    needs: "A song. You pick or upload it on the first step; its length becomes the video's.",
  }),
]);

export function pieceKind(id: PieceKindId): PieceKind {
  const kind = PIECE_KINDS.find((k) => k.id === id);
  if (!kind) throw new Error(`Unknown piece kind: ${id}`);
  return kind;
}

export interface FrameChoice {
  id: AspectId;
  label: string;
  /** Where a piece in this shape ends up. */
  destination: string;
  width: number;
  height: number;
}

/**
 * The frames a producer may choose, which is the OFFERED list rather than every
 * shape `ASPECTS` describes. 9:16 and 1:1 are measured and unshipped; offering
 * one here while nothing downstream accepts it would be a picker that produces
 * a refusal.
 */
export const FRAME_CHOICES: readonly FrameChoice[] = Object.freeze(
  OFFERED_ASPECT_IDS.map((id) =>
    Object.freeze({
      id,
      label: id === "16:9" ? "Widescreen" : id === "9:16" ? "Vertical" : "Square",
      destination:
        id === "16:9" ? "Screens, festivals, YouTube" : id === "9:16" ? "Phones, Shorts, Reels" : "Album canvases, loops",
      width: ASPECTS[id].width,
      height: ASPECTS[id].height,
    }),
  ),
);

/** The hard ceiling on a project, and what it means in shots. */
export interface LengthBounds {
  minSeconds: number;
  maxSeconds: number;
  /** Roughly how many shots a runtime implies, at the routine take length. */
  shotsFor(seconds: number): number;
}

export const LENGTH_BOUNDS: LengthBounds = Object.freeze({
  minSeconds: 15,
  maxSeconds: MAX_VIDEO_SECONDS,
  // Ten seconds is the measured routine take on this rig. This is the number that
  // makes a runtime feel real: three minutes is not "short", it is eighteen shots
  // to write, cast, key and render.
  shotsFor: (seconds: number) => Math.max(1, Math.round(seconds / 10)),
});

/**
 * HOW LONG A FILM'S SHOTS ARE, ON AVERAGE (take 2 of the Four Seasons film, 2026-11-19: Start a piece said "a 3:00
 * film is about 18 shots" and the Director planned 36). A Film and a Visual piece are planned by the Director's film
 * stages, which write each take at 4 to 6 seconds (`filmAnglesFilmInput`, `FILM_DIRECTOR_TAKE_SECONDS`); five is the
 * middle of that band and what take 2 came out at, 36 shots of five seconds. A music video keeps the routine take.
 */
export const FILM_TYPICAL_TAKE_SECONDS = 5;

/** Roughly how many shots this kind of piece makes of a runtime: the Director's short takes for a film, else the routine take. */
export function pieceShotsFor(kindId: PieceKindId, seconds: number): number {
  return pieceKind(kindId).storedKind === "visual" ? Math.max(1, Math.round(seconds / FILM_TYPICAL_TAKE_SECONDS)) : LENGTH_BOUNDS.shotsFor(seconds);
}

export interface PieceDraft {
  name: string;
  kindId: PieceKindId;
  aspect: AspectId;
  targetSeconds: number;
  /**
   * Whether anyone appears in this piece. ASKED, because it is the one answer
   * here that refuses something.
   *
   * It is NOT derivable from `kindId`: "film" and "visual" both store
   * `kind: "visual"`, so a derivation would give every film a no-people
   * contract. See lib/projects/cast-policy.ts.
   */
  castPolicy: "none" | "single" | "ensemble";
  /**
   * THE LOOK, AND UNLIKE THE TWO NOTES BELOW IT THIS ONE REACHES A SAMPLER.
   *
   * A named entry from `STYLE_CATALOG`, resolved to a full style contract at
   * creation and seeded into the first board. That contract composes into every
   * panel prompt, so this is the one creative answer on this screen that
   * changes what gets drawn.
   *
   * Empty means "decide later in the board", which stays a valid path -- the
   * point of asking here is that the FIRST board should not be drawn before
   * anyone has said what the piece looks like, which is how one board came back
   * in five different media.
   */
  styleCatalogId: string;
  /**
   * THE FILM'S GRADE, AND THE ONLY COLOUR FIELD THAT RENDERS.
   *
   * Empty means "use the chosen look's own". Anything else overrides it.
   *
   * This replaced a box captioned "Palette and light" that wrote
   * `project.colorWorld` -- which reaches NO live lane, is hashed into
   * `planningFacts` as evidence only, and is now immutable. The result was
   * visible in the live store: a producer's real palette ("Industrial grey and
   * dark metal tones, minimal light from vents and panels") sat in the inert
   * field while `filmLook`, which grades every keyframe, held the catalog
   * default "Naturalistic and unstyled; the grade is decided later."
   *
   * So the colour box a producer sees is now the one that composes:
   * `filmLook` reaches the KEYFRAME on every board, and the SKETCH on any
   * board medium that is not graphite.
   */
  filmLook: string;
  /** A note. Recorded as planning evidence; never submitted to a sampler. */
  mood: string;
  /**
   * THE PRODUCER'S OWN SENTENCE, kept verbatim.
   *
   * The board generator's concept box is seeded from `project.brief`. Without
   * this, every piece created through the wizard arrived with an empty brief --
   * having just been described at length to the Director, whose words were
   * parsed into fields and then thrown away.
   *
   * Not hashed: `brief` is not in `planningFacts`, so this writes no digest.
   */
  brief: string;
  /** The model weights its clips render with (`Project.ltxModelWeights`); absent is INT8. Offered as BF16 only on a machine that runs it. */
  modelWeights?: "int8" | "bf16";
}

export interface PieceProblem {
  field: keyof PieceDraft;
  message: string;
}

/**
 * THE DECISIONS A PIECE CANNOT SENSIBLY START WITHOUT.
 *
 * `validatePiece` refuses only what the STORE refuses, which is the name and the
 * runtime range. That is correct for the store and wrong for a setup screen: a
 * producer typed a name into Basic, pressed Create, and got a project whose
 * kind, cast policy and look were all silent defaults nobody had looked at.
 * The owner: "basic should have not allowed that... it should have then asked
 * for all the inputs."
 *
 * SETTLED IS NOT THE SAME AS NON-EMPTY. Each of these has a default that is
 * indistinguishable from a choice by looking at the value: `film`, `single`,
 * and a look of "" meaning decide-in-the-board are all legitimate answers AND
 * all the untouched initial state. So the surface tracks which fields somebody
 * actually decided, and this function reads that rather than the draft.
 *
 * Runtime is deliberately NOT here. It has a real default per kind, it is
 * visible on the slider, and it is the one field a producer changes freely
 * later without consequence.
 */
export const SETUP_DECISIONS = Object.freeze([
  { field: "name" as const, label: "a name" },
  { field: "kindId" as const, label: "what kind of piece" },
  { field: "castPolicy" as const, label: "who is in it" },
  { field: "styleCatalogId" as const, label: "the look" },
]);

export type SetupDecisionField = (typeof SETUP_DECISIONS)[number]["field"];

/**
 * The decisions still outstanding, in the order they block.
 *
 * `settled` is the set of fields somebody has actually chosen. A name is the
 * exception that needs no membership: typing one IS the decision, and there is
 * no default it could be confused with.
 */
export function outstandingSetupDecisions(
  draft: PieceDraft,
  settled: ReadonlySet<string>,
): readonly { field: SetupDecisionField; label: string }[] {
  return SETUP_DECISIONS.filter(({ field }) =>
    field === "name" ? !draft.name.trim() : !settled.has(field));
}

/** Refuse only what the store would refuse, and say it in the producer's words. */
export function validatePiece(draft: PieceDraft): readonly PieceProblem[] {
  const problems: PieceProblem[] = [];
  if (!draft.name.trim()) {
    problems.push({ field: "name", message: "Give the piece a name. It becomes its address." });
  }
  if (draft.targetSeconds < LENGTH_BOUNDS.minSeconds) {
    problems.push({
      field: "targetSeconds",
      message: `Shorter than ${LENGTH_BOUNDS.minSeconds} seconds is a single shot, not a piece.`,
    });
  }
  if (draft.targetSeconds > LENGTH_BOUNDS.maxSeconds) {
    problems.push({
      field: "targetSeconds",
      message: `Projects are capped at ${LENGTH_BOUNDS.maxSeconds / 60} minutes today.`,
    });
  }
  return problems;
}

/** Shape a draft into exactly what `POST /api/projects` accepts. */
export function toCreateProjectInput(draft: PieceDraft): Record<string, unknown> {
  const kind = pieceKind(draft.kindId);
  return {
    name: draft.name.trim(),
    kind: kind.storedKind,
    aspect: draft.aspect,
    targetDurationSeconds: Math.round(draft.targetSeconds),
    // A note, and labelled as one. Recorded on the project's snapshot and read
    // by the director; nothing conditions a sampler on it.
    mood: draft.mood.trim() || undefined,
    /* What they actually said, so the rail and the board generator start from
     * it instead of from nothing. */
    brief: draft.brief.trim() || undefined,
    /*
     * THE GRADE, which does reach a sampler. `createProject` merges it into the
     * chosen look's contract, and `createStoryboardBoard` seeds that into the
     * board, where it composes into every keyframe prompt. Omitted when the
     * producer kept the look's own wording, so a piece that changed nothing
     * stores exactly the catalog entry.
     */
    filmLook: draft.filmLook.trim() || undefined,
    // The only answer on this screen that refuses anything: it gates the ＋Cast
    // control, three store writers and a keyframe blocker.
    castPolicy: draft.castPolicy,
    // The look. Unlike `colorWorld`/`mood` above, this one composes into every
    // panel the board draws, so an unknown id is refused by the store rather
    // than dropped.
    styleCatalogId: draft.styleCatalogId || undefined,
    // The weights, when the form asked (owner, 2026-12-09); absent is INT8, and the route refuses BF16 off the Spark.
    ltxModelWeights: draft.modelWeights,
  };
}
