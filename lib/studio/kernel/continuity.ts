/**
 * DOES THIS PIECE STILL HOLD TOGETHER — continuity read across a whole film.
 *
 * ## Why long-form needs this and a clip tool does not
 *
 * Every measurement this project takes is per-take: is THIS clip the right
 * person, is THIS face large enough to judge, does THIS shot move. That is enough
 * for an eight-shot piece you can hold in your head. At forty shots rendered over
 * days it is not: the failure that ruins a film is not one bad take, it is the
 * face slowly becoming someone else across a sequence while every individual take
 * passes its own check.
 *
 * This is also the thing hosted platforms structurally cannot offer. They have no
 * durable identity to compare against and no memory of what they rendered
 * yesterday. Here the character's source image is hash-bound and every take was
 * scored against it, so the comparison is already sitting in the ledger — nobody
 * has ever read it across shots.
 *
 * ## The discipline
 *
 * The same controls that govern a single take govern a sequence, and the same
 * refusal applies: a shot whose face is too small to judge contributes NOTHING to
 * a drift reading. It is excluded rather than counted as a low score, because
 * counting it would manufacture drift out of a wide establishing shot. A sequence
 * of six shots where four are wides is reported as "two judgeable shots", not as
 * a drift measurement over six.
 *
 * Everything here is a pure function over readings the caller supplies. The
 * ledger query lives in the surface; the judgement lives here and is testable
 * without a database.
 */

import { JUDGEABLE_FACE_FRACTION, NOISE_BAND, STRANGER_FLOOR } from "./verdict";

export interface ShotReading {
  /** Stable id, so a finding can point at the shot that caused it. */
  shotId: string;
  /** What the producer calls it. */
  label: string;
  /** Position in the piece. Drift is only meaningful in order. */
  order: number;
  /** Which character this shot was measured against, when any. */
  castMemberId: string | null;
  identityAnchorLast: number | null;
  medianFaceHeightFrac: number | null;
}

export type ContinuityFindingKind =
  | "identity-drift"
  | "stranger-in-sequence"
  | "too-few-judgeable";

export interface ContinuityFinding {
  kind: ContinuityFindingKind;
  severity: "blocking" | "warning" | "note";
  /** What is wrong, in producer language. */
  what: string;
  /** What to do about it. */
  fix: string;
  /** Shots this finding points at, in order. */
  shotIds: readonly string[];
}

export interface ContinuityReport {
  /** Shots whose face was large enough for identity to mean anything. */
  judgeableCount: number;
  /** Shots excluded because the face was too small to read. */
  excludedCount: number;
  findings: readonly ContinuityFinding[];
  summary: string;
}

function judgeable(r: ShotReading): boolean {
  return (
    r.medianFaceHeightFrac != null
    && r.medianFaceHeightFrac >= JUDGEABLE_FACE_FRACTION
    && r.identityAnchorLast != null
  );
}

/**
 * Read one character's thread through a piece.
 *
 * Drift is measured between the FIRST and LAST judgeable appearance rather than
 * across neighbours, because neighbour-to-neighbour deltas on this rig are
 * dominated by pose and lighting and read as drift when nothing has moved. The
 * noise band is the same one that governs single takes.
 */
export function readContinuity(readings: readonly ShotReading[], castMemberId: string): ContinuityReport {
  const mine = readings
    .filter((r) => r.castMemberId === castMemberId)
    .sort((a, b) => a.order - b.order);

  const judged = mine.filter(judgeable);
  const excluded = mine.length - judged.length;
  const findings: ContinuityFinding[] = [];

  const strangers = judged.filter((r) => (r.identityAnchorLast as number) <= STRANGER_FLOOR);
  if (strangers.length > 0) {
    findings.push({
      kind: "stranger-in-sequence",
      severity: "blocking",
      what:
        strangers.length === 1
          ? `${strangers[0].label} is not this character; it scored at or below the two-different-people floor.`
          : `${strangers.length} shots are not this character. They scored at or below the two-different-people floor.`,
      fix: "Reshoot these with the look that holds a face, and an opening frame that shows the place with nobody in it.",
      shotIds: strangers.map((r) => r.shotId),
    });
  }

  if (judged.length >= 2) {
    const first = judged[0];
    const last = judged[judged.length - 1];
    const delta = (last.identityAnchorLast as number) - (first.identityAnchorLast as number);
    if (delta <= -NOISE_BAND) {
      findings.push({
        kind: "identity-drift",
        severity: "warning",
        what: `This character drifts across the piece, from ${(first.identityAnchorLast as number).toFixed(3)} in ${first.label} down to ${(last.identityAnchorLast as number).toFixed(3)} in ${last.label}.`,
        fix: "Re-render the later shots from the same reference, or cut a closer shot in between to re-establish the face.",
        shotIds: [first.shotId, last.shotId],
      });
    }
  }

  if (judged.length < 2 && mine.length >= 2) {
    findings.push({
      kind: "too-few-judgeable",
      severity: "note",
      what: `Only ${judged.length} of ${mine.length} shots with this character have a face big enough to judge, so continuity cannot be measured.`,
      fix: "Include at least one closer shot per sequence if you need identity proven rather than assumed.",
      shotIds: mine.map((r) => r.shotId),
    });
  }

  const summary = findings.some((f) => f.severity === "blocking")
    ? "This character is not consistent across the piece"
    : findings.length > 0
      ? "Worth a look before you cut"
      : judged.length >= 2
        ? "Holds across the piece"
        : "Not enough judgeable shots to say";

  return { judgeableCount: judged.length, excludedCount: excluded, findings, summary };
}
