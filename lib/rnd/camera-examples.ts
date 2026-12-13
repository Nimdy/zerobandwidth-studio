import type { ComfyRef } from "@/lib/projects/types";

/**
 * AN EXAMPLE PER CAMERA OPTION — what each menu entry ACTUALLY does.
 *
 * The owner asked for this directly: "we also need to provide Examples for each
 * camera shot possible." The obvious build is a gallery of the moves looking
 * good. This is the honest one instead, because rendering them turned out to be
 * the experiment: §8an put the shipped phrases through one pixel-identical
 * keyframe, one seed and one subject line, and NINE OF ELEVEN collapsed into the
 * same pull-back.
 *
 * So every row carries the phrase, what that phrase PROMISES in its own words,
 * and what the render did — with a link to the clip, because the numbers are a
 * triage aid and the picture is the evidence (AGENTS.md).
 *
 * ## Two openings, because the opening frame may be the whole story
 *
 * `house` opened at 174px of face, framed to the house rule (§8ak: frame so the
 * ground is visible). `tight` opened at 206px on a keyframe verified
 * byte-identical to the one §8v measured, where eight of ten moves executed.
 * The motion prompts across the two arms are byte-identical, so the ONLY thing
 * differing is the start image.
 *
 * That pairing is the point of the table. If a move works in one column and not
 * the other, the menu is not broken — the house framing rule and the camera
 * control are in direct tension, and that is a decision the owner makes. If it
 * fails in both, the wording is what is wrong and we can fix it.
 *
 * ## Read `verdict` as a claim about THIS rig and THESE openings
 *
 * Not about the model. §8v got eight of ten executing with scene-specific
 * wording, and those cells are real. A verdict here is about the sentence the
 * product ships, which is a different sentence.
 */

export interface CameraExampleRun {
  /** The lab cell, so the run can be re-opened rather than taken on trust. */
  readonly cell: string;
  readonly firstFace: number;
  /** null when the subject left the frame entirely before the end. */
  readonly lastFace: number | null;
  /** lastFace / firstFace. Below 1 the camera pulled back, above 1 it pushed in. */
  readonly ratio: number | null;
  readonly clip: ComfyRef;
}

export type CameraExampleVerdict =
  /** The move asked for is the move that happened. */
  | "executes"
  /** Something happened, but not the thing asked for. */
  | "collapsed"
  /** The move ran so far the subject left the frame. */
  | "lost-subject"
  /** Emits no camera sentence: the baseline the others are read against. */
  | "control";

/**
 * WHAT THE MOVE SHOULD DO TO THE FACE, in its own terms.
 *
 * Carried as DATA rather than living only in the generator, because the first
 * grading pass asked merely whether the face got bigger or smaller and scored a
 * SIDEWAYS TRACK that retreated backwards as a success — it moved outward, and
 * outward was not forbidden. It reported 9 of 11 executing on data that says 3.
 * With the expectation stored beside the runs, a test can re-derive every
 * verdict and refuse a table that disagrees with its own numbers.
 *
 *   larger     a push-in: the face must grow
 *   smaller    a pull-back: the face must shrink
 *   slightly   a SHORT move that stops: it must shrink, and NOT all the way
 *   unchanged  a tilt, a sideways track, a drift: the framing should survive
 */
export type CameraExpectation = "larger" | "smaller" | "slightly" | "unchanged";

export interface CameraExample {
  readonly moveId: string;
  readonly label: string;
  /** The exact bytes the menu submits, or null when it submits nothing. */
  readonly phrase: string | null;
  /** What that phrase claims will happen, in its own terms. */
  readonly promises: string;
  /** The band a run must land in to count as doing what the phrase says. */
  readonly expects: CameraExpectation;
  readonly verdict: CameraExampleVerdict;
  /** 174px opening, framed to the house rule. */
  readonly house: CameraExampleRun | null;
  /** 206px opening, byte-identical to §8v's. Null while the arm is still rendering. */
  readonly tight: CameraExampleRun | null;
}

export const CAMERA_EXAMPLES: readonly CameraExample[] = Object.freeze([
  {
    moveId: "static",
    label: "Static",
    phrase: null,
    promises: "no camera sentence is emitted at all",
    expects: "unchanged",
    verdict: "control",
    house: {
      cell: "n00-static",
      firstFace: 174,
      lastFace: 100,
      ratio: 0.57,
      clip: { filename: "n00-static_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t00-static",
      firstFace: 206,
      lastFace: 98,
      ratio: 0.48,
      clip: { filename: "t00-static_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "static-sway",
    label: "Static sway",
    phrase: "Handheld camera, small constant drift, never leaving the subject.",
    promises: "a small constant drift that never leaves the subject",
    expects: "unchanged",
    verdict: "collapsed",
    house: {
      cell: "n01-static-sway",
      firstFace: 174,
      lastFace: 219,
      ratio: 1.26,
      clip: { filename: "n01-static-sway_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t01-static-sway",
      firstFace: 206,
      lastFace: 226,
      ratio: 1.1,
      clip: { filename: "t01-static-sway_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "push-in",
    label: "Push in",
    phrase: "The camera pushes in slowly from the first frame toward the subject and holds, the subject now larger and closer, filling more of the frame.",
    promises: "the subject ends larger and closer, filling more of the frame",
    expects: "larger",
    verdict: "executes",
    house: {
      cell: "n02-push-in",
      firstFace: 174,
      lastFace: 376,
      ratio: 2.16,
      clip: { filename: "n02-push-in_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t02-push-in",
      firstFace: 206,
      lastFace: 431,
      ratio: 2.09,
      clip: { filename: "t02-push-in_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "descent-push-in",
    label: "Descent push in",
    phrase: "The camera pushes in slowly while descending, then holds, now lower and closer, the subject filling more of the frame and met nearer its own level.",
    promises: "lower and closer, the subject met nearer its own level",
    expects: "larger",
    verdict: "lost-subject",
    house: {
      cell: "n03-descent-push-in",
      firstFace: 175,
      lastFace: null,
      ratio: null,
      clip: { filename: "n03-descent-push-in_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t03-descent-push-in",
      firstFace: 206,
      lastFace: null,
      ratio: null,
      clip: { filename: "t03-descent-push-in_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "pull-back",
    label: "Pull back",
    phrase: "The camera pulls back steadily from the first frame, opening the frame, and settles with the subject now smaller and its surroundings visible around it.",
    promises: "the subject ends smaller with its surroundings visible",
    expects: "smaller",
    verdict: "executes",
    house: {
      cell: "n04-pull-back",
      firstFace: 174,
      lastFace: 37,
      ratio: 0.21,
      clip: { filename: "n04-pull-back_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t04-pull-back",
      firstFace: 206,
      lastFace: 37,
      ratio: 0.18,
      clip: { filename: "t04-pull-back_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "crane-pull-back",
    label: "Crane pull back",
    phrase: "The camera pulls back and rises steadily, opening the frame, and settles high and far back, the subject now small below and the whole place around it.",
    promises: "high and far back, the subject small below",
    expects: "smaller",
    verdict: "executes",
    house: {
      cell: "n05-crane-pull-back",
      firstFace: 174,
      lastFace: 18,
      ratio: 0.1,
      clip: { filename: "n05-crane-pull-back_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t05-crane-pull-back",
      firstFace: 206,
      lastFace: 22,
      ratio: 0.11,
      clip: { filename: "t05-crane-pull-back_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "pull-back-stops",
    label: "Pull back, stops",
    phrase: "The camera pulls back a short distance and stops, the subject now a little smaller with a little more of its surroundings in frame.",
    promises: "a SHORT pull-back that STOPS, the subject a LITTLE smaller",
    expects: "slightly",
    verdict: "collapsed",
    house: {
      cell: "n06-pull-back-stops",
      firstFace: 174,
      lastFace: 37,
      ratio: 0.21,
      clip: { filename: "n06-pull-back-stops_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t06-pull-back-stops",
      firstFace: 206,
      lastFace: 38,
      ratio: 0.18,
      clip: { filename: "t06-pull-back-stops_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "lateral-tracking",
    label: "Lateral tracking",
    phrase: "The camera tracks sideways at a constant speed for the whole shot, new ground entering at the leading edge, ending on a part of the place that was out of frame at the start.",
    promises: "sideways at constant speed, ending on a part of the place that was out of frame",
    expects: "unchanged",
    verdict: "collapsed",
    house: {
      cell: "n07-lateral-tracking",
      firstFace: 174,
      lastFace: 31,
      ratio: 0.18,
      clip: { filename: "n07-lateral-tracking_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t07-lateral-tracking",
      firstFace: 206,
      lastFace: 35,
      ratio: 0.17,
      clip: { filename: "t07-lateral-tracking_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "tilt-up",
    label: "Tilt up",
    phrase: "The camera tilts slowly upward and holds, ending on what stands above the opening frame.",
    promises: "ends on what stands above the opening frame",
    expects: "unchanged",
    verdict: "collapsed",
    house: {
      cell: "n08-tilt-up",
      firstFace: 174,
      lastFace: 38,
      ratio: 0.22,
      clip: { filename: "n08-tilt-up_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t08-tilt-up",
      firstFace: 206,
      lastFace: 38,
      ratio: 0.18,
      clip: { filename: "t08-tilt-up_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "crane-tilt-up",
    label: "Crane tilt up",
    phrase: "The camera rises and tilts upward, then holds, ending higher and looking up at what stands above the opening frame.",
    promises: "higher, looking up at what stands above",
    expects: "unchanged",
    verdict: "lost-subject",
    house: {
      cell: "n09-crane-tilt-up",
      firstFace: 174,
      lastFace: null,
      ratio: null,
      clip: { filename: "n09-crane-tilt-up_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t09-crane-tilt-up",
      firstFace: 206,
      lastFace: 25,
      ratio: 0.12,
      clip: { filename: "t09-crane-tilt-up_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "tilt-drift",
    label: "Tilt drift",
    phrase: "The camera drifts slightly upward and settles, the frame ending a little higher than it began.",
    promises: "drifts SLIGHTLY upward, ending a little higher",
    expects: "unchanged",
    verdict: "collapsed",
    house: {
      cell: "n10-tilt-drift",
      firstFace: 174,
      lastFace: 55,
      ratio: 0.32,
      clip: { filename: "n10-tilt-drift_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t10-tilt-drift",
      firstFace: 206,
      lastFace: 58,
      ratio: 0.28,
      clip: { filename: "t10-tilt-drift_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
  {
    moveId: "micro-drift",
    label: "Micro drift",
    phrase: "The camera drifts almost imperceptibly and settles, the frame ending almost where it began.",
    promises: "drifts ALMOST IMPERCEPTIBLY, ending almost where it began",
    expects: "unchanged",
    verdict: "collapsed",
    house: {
      cell: "n11-micro-drift",
      firstFace: 174,
      lastFace: 73,
      ratio: 0.42,
      clip: { filename: "n11-micro-drift_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
    tight: {
      cell: "t11-micro-drift",
      firstFace: 206,
      lastFace: 105,
      ratio: 0.51,
      clip: { filename: "t11-micro-drift_ltx_reference_00001_.mp4", subfolder: "video/ltx-lab-camera-and-grammar-matrix", type: "output" },
    },
  },
]);

/** Does one measured run land in the band its phrase promised? */
export function cameraRunMeetsExpectation(expects: CameraExpectation, ratio: number): boolean {
  if (expects === "larger") return ratio > 1.15;
  if (expects === "smaller") return ratio < 0.85;
  if (expects === "slightly") return ratio >= 0.6 && ratio < 0.95;
  return ratio >= 0.85 && ratio <= 1.15;
}

/** The verdict this example's own numbers support, independent of what it claims. */
export function derivedCameraVerdict(example: CameraExample): CameraExampleVerdict {
  if (example.moveId === "static") return "control";
  const runs = [example.house, example.tight].filter((r): r is CameraExampleRun => r !== null);
  if (runs.length === 0) return "collapsed";
  if (runs.some((r) => r.ratio === null)) return "lost-subject";
  return runs.every((r) => cameraRunMeetsExpectation(example.expects, r.ratio as number))
    ? "executes"
    : "collapsed";
}

/**
 * WHAT TO TELL A PRODUCER AT THE MOMENT THEY PICK THIS MOVE.
 *
 * Returns null for an option with nothing measured against it, and for the ones
 * that do what they say \u2014 a note on every entry is a note nobody reads.
 *
 * The precedent is `storyboardSubjectPostureIdentityCost`, which puts the cost
 * of a pose where the pose is chosen "rather than discovered in a score
 * afterwards". Same argument: these are measured facts about what the option
 * DOES, and the alternative is the producer finding out in a render.
 *
 * Never a refusal. Every one of these is a legitimate request, and the model is
 * what fails to honour it.
 */
export function cameraMoveMeasuredNote(moveId: string): string | null {
  const example = CAMERA_EXAMPLES.find((e) => e.moveId === moveId);
  if (!example || example.verdict === "control" || example.verdict === "executes") return null;
  const ratios = [example.house, example.tight]
    .filter((r): r is CameraExampleRun => r !== null && r.ratio !== null)
    .map((r) => `${(r.ratio as number).toFixed(2)}\u00d7`);
  if (example.verdict === "lost-subject") {
    return "Measured: this ran so far in five seconds that the subject was no longer in the frame at the end, from both openings tested. Shorten the shot or pick a smaller move.";
  }
  const seen = ratios.length ? ` (measured ${ratios.join(" and ")} of the opening face width)` : "";
  return (
    `Measured: this arrived as a pull-back rather than the move it names${seen}, from both openings tested. ` +
    `The cause is its destination: "what stands above the opening frame" is a relation the model does not resolve. ` +
    `Naming something actually in this shot \u2014 the ceiling, the far wall, the road \u2014 made the same move execute in testing. ` +
    `Put that in the Motion box.`
  );
}

/** How many options do what they say, on the framing the product recommends. */
export function cameraExampleTally(rows: readonly CameraExample[] = CAMERA_EXAMPLES) {
  const graded = rows.filter((r) => r.verdict !== "control");
  return {
    total: graded.length,
    executes: graded.filter((r) => r.verdict === "executes").length,
    collapsed: graded.filter((r) => r.verdict === "collapsed").length,
    lost: graded.filter((r) => r.verdict === "lost-subject").length,
    /** Whether the second opening has been rendered yet. */
    tightPending: rows.some((r) => r.tight === null),
  };
}
