import { planningReader as read, parseShotSpecV1, type PlanningParse, type ShotSpecV1 } from "./director-types";

/**
 * ONE SECTION'S SHOTS (ARTIST_DIRECTOR_DESIGN §7.2, S19; S21 writes the same
 * kind): the `plan.shots:<sectionIndex>` artifact.
 *
 * The brain writes one Shot Spec per slot of the section plan; code composes
 * each into a panel (`compose-panel.ts`) and checks it with the board's rules.
 * The composed words are kept beside the specs so the planning card can show
 * what each panel will say, but they are a READING, not the source: accepting
 * the section recomposes from the specs and the recorded design, so an
 * artist's edit of a spec is what reaches the board.
 *
 * A text revision (`revise-panel`) writes a version of the same kind, with
 * `revisions` saying which slots it rewrote, against which finding, and
 * whether the rewrite was kept (a revision is kept only when the finding is
 * gone and nothing new fires).
 *
 * Pure and client-importable: the planning card reads these shapes.
 */

/**
 * THE CAMERA MOVES A DIRECTOR SHOT MAY ASK FOR: travel toward or away from
 * something named in the place, nothing else (MEASURED_REFERENCE §8ap, §8as,
 * §8bo). Of the shipped move phrases only the push-in and pull-back families
 * executed on a house-framed opening; every move whose point was that the
 * framing should NOT change much arrived as a pull-back, and stillness
 * requests drift in both directions. The destination is a piece of the
 * place's furniture, named, so the relational phrasing §8bo saw drawn as a man
 * in the ceiling cannot be written at all.
 */
export const DIRECTOR_MOTION_MOVES = ["push-in", "pull-back"] as const;
export type DirectorMotionMove = (typeof DIRECTOR_MOTION_MOVES)[number];

export interface PlanShotsComposedV1 {
  readonly slot: number;
  /** The panel's words as composed, or "" when the spec did not compose. */
  readonly sketchPrompt: string;
  readonly holdSeconds: number;
  /** The clip words the build will write for this panel (plan-owned motion, §7.7). */
  readonly motionPrompt: string;
  /**
   * WHAT THE STILL WILL BIND, byte for byte (the set-piece design, 2026-09-26):
   * `composeDirectorStillText` for an ordinary slot, `composeLandingInstruction`
   * for a landing, the same functions `bindDirectorStills` calls, so the card
   * shows the bound text before any GPU work. Optional on read: absent on a
   * section written before it, and "" where the slot did not compose.
   */
  readonly stillPrompt?: string;
}

export interface PlanShotsRevisionV1 {
  readonly slot: number;
  /** The finding the rewrite was asked to clear. */
  readonly code: string;
  readonly message: string;
  /** Null until checked; true when the finding is gone and nothing new fired. */
  readonly kept: boolean | null;
  /** Why a rewrite was not kept, in words. */
  readonly reason?: string;
}

/**
 * THE SET PIECE THIS SECTION SHOOTS, as the card shows it (the set-piece
 * design, 2026-09-26): what the section plan named it and where, recorded
 * beside the shots only when they carry it -- an opening with its event and
 * the landing code derived from it. Its three texts are the composed rows of
 * its two slots, never a copy.
 */
export interface PlanShotsSetPieceV1 {
  readonly name: string;
  readonly kind: string;
  readonly scale: "headline" | "small";
  /** The opening's slot; the landing is the next. */
  readonly slot: number;
  readonly placeId: string;
  readonly facetId: string | null;
  /** Where the opening starts in the song, in seconds. */
  readonly startSeconds: number;
}

export interface PlanShotsV1 {
  readonly version: 1;
  readonly sectionIndex: number;
  readonly sceneNumber: number;
  /** The section plan's run seed, which chooses each wording and each panel's sketch seed. */
  readonly runSeed: number;
  readonly shots: readonly ShotSpecV1[];
  readonly composed?: readonly PlanShotsComposedV1[];
  readonly revisions?: readonly PlanShotsRevisionV1[];
  /** Optional on read: absent on a section with no set piece, or written before them. */
  readonly setPiece?: PlanShotsSetPieceV1;
}

function readShots(value: unknown): PlanShotsV1 {
  const raw = read.object(value, "shots");
  if (raw.version !== 1) read.fail("shots.version", "must be 1");
  const sectionIndex = read.number(raw.sectionIndex, "shots.sectionIndex", { integer: true, min: 0 });
  const shots = read.list(raw.shots, "shots.shots", (entry, at) => {
    const parsed = parseShotSpecV1(entry);
    if (!parsed.ok) {
      /* "The Shot Spec: shot.words cannot be empty." -> "shots.shots[2].words cannot be empty." */
      const said = /^The Shot Spec: shot(\S*) (.*?)\.?$/.exec(parsed.error);
      return read.fail(said ? `${at}${said[1]}` : at, said ? said[2] : "is not a Shot Spec");
    }
    return parsed.value;
  }, { nonEmpty: true, max: 64 });
  shots.forEach((shot, index) => {
    if (shot.sectionIndex !== sectionIndex) read.fail(`shots.shots[${index}].sectionIndex`, `must be ${sectionIndex}, the section`);
    if (shot.slot !== index) read.fail(`shots.shots[${index}].slot`, `must be ${index}, its position`);
    if (!(DIRECTOR_MOTION_MOVES as readonly string[]).includes(shot.motion.move)) {
      read.fail(`shots.shots[${index}].motion.move`, `must be one of ${DIRECTOR_MOTION_MOVES.map((move) => `"${move}"`).join(", ")}`);
    }
  });
  const composed = raw.composed === undefined ? undefined : read.list(raw.composed, "shots.composed", (entry, at) => {
    const row = read.object(entry, at);
    return {
      slot: read.number(row.slot, `${at}.slot`, { integer: true, min: 0 }),
      sketchPrompt: read.text(row.sketchPrompt, `${at}.sketchPrompt`, { allowEmpty: true, max: 8_000 }),
      holdSeconds: read.number(row.holdSeconds, `${at}.holdSeconds`, { min: 0 }),
      motionPrompt: read.text(row.motionPrompt, `${at}.motionPrompt`, { allowEmpty: true, max: 8_000 }),
      ...(row.stillPrompt !== undefined ? { stillPrompt: read.text(row.stillPrompt, `${at}.stillPrompt`, { allowEmpty: true, max: 8_000 }) } : {}),
    };
  }, { max: 64 });
  const revisions = raw.revisions === undefined ? undefined : read.list(raw.revisions, "shots.revisions", (entry, at) => {
    const row = read.object(entry, at);
    return {
      slot: read.number(row.slot, `${at}.slot`, { integer: true, min: 0 }),
      code: read.text(row.code, `${at}.code`, { max: 40 }),
      message: read.text(row.message, `${at}.message`, { allowEmpty: true, max: 2_000 }),
      kept: row.kept === null ? null : typeof row.kept === "boolean" ? row.kept : read.fail(`${at}.kept`, "must be true, false or null"),
      ...(row.reason !== undefined ? { reason: read.text(row.reason, `${at}.reason`, { allowEmpty: true, max: 2_000 }) } : {}),
    };
  }, { max: 64 });
  const setPiece = raw.setPiece === undefined || raw.setPiece === null ? undefined : (() => {
    const row = read.object(raw.setPiece, "shots.setPiece");
    const slot = read.number(row.slot, "shots.setPiece.slot", { integer: true, min: 0 });
    if (slot + 1 >= shots.length) read.fail("shots.setPiece.slot", "leaves no slot for its landing");
    return {
      name: read.text(row.name, "shots.setPiece.name", { max: 80 }),
      kind: read.text(row.kind, "shots.setPiece.kind", { max: 40 }),
      scale: read.oneOf(row.scale, "shots.setPiece.scale", ["headline", "small"] as const),
      slot,
      placeId: read.text(row.placeId, "shots.setPiece.placeId", { max: 80 }),
      facetId: row.facetId === null || row.facetId === undefined ? null : read.text(row.facetId, "shots.setPiece.facetId", { max: 80 }),
      startSeconds: read.number(row.startSeconds, "shots.setPiece.startSeconds", { min: 0 }),
    };
  })();
  return {
    version: 1,
    sectionIndex,
    sceneNumber: read.number(raw.sceneNumber, "shots.sceneNumber", { integer: true, min: 1 }),
    runSeed: read.number(raw.runSeed, "shots.runSeed", { integer: true, min: 0 }),
    shots,
    ...(composed ? { composed } : {}),
    ...(revisions ? { revisions } : {}),
    ...(setPiece ? { setPiece } : {}),
  };
}

export function parsePlanShotsV1(value: unknown): PlanningParse<PlanShotsV1> {
  return read.guarded("The section's shots", () => readShots(value));
}
