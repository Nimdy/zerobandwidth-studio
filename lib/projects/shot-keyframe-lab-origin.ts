/**
 * A SHOT'S STILL FROM THE R&D LAB (2026-09-27, "Send to shot"). Client-safe.
 *
 * `Shot.keyframeLabOrigin` names the keyframe FILE it describes and is read
 * only while that file is still the shot's keyframe. Every other still lane
 * (a render's adoption, an upload, a pick) replaces `keyframe` without
 * knowing this record exists, so liveness is decided by the file, not by
 * asking each lane to clear it: a still from anywhere else is never
 * described as a Lab still, and its "previous" is never offered.
 *
 * THE PREVIOUS STILL. The project keeps no history of stills: adopting a
 * keyframe (upload, pick, Lab) replaces the reference and clears the clip,
 * leaving both files on disk. So the record keeps what the shot held before
 * its FIRST Lab still (the still, its Run, the clip and its Run, the
 * editorial trim, the stage and status), and a second Lab send while the
 * first is still the shot's keeps that same "previous", as `originalClip`
 * keeps the clip before the first Retake. "Put the previous still back"
 * restores exactly it.
 *
 * A CLIP MADE SINCE THE SEND IS A TAKE, NOT A CASUALTY. The send cleared the
 * shot's clip, so a clip the shot holds at put-back time was made (or chosen)
 * on the Lab still. Putting the previous still back is then a take swap, and
 * it goes through the take history as `restoreShotTake` does: that clip, its
 * Run and its trim move into `takes`, where the shot can restore it
 * (`clipDisplacedByLabRevert`).
 */
import type { ComfyRef, Shot, ShotKeyframeLabOrigin, ShotKeyframeLabPrevious, ShotKeyframeLabSource } from "./types";

export function sameKeyframeRef(left: ComfyRef | null | undefined, right: ComfyRef | null | undefined): boolean {
  return !!left && !!right
    && left.filename === right.filename
    && (left.subfolder ?? "") === (right.subfolder ?? "")
    && (left.type ?? "output") === (right.type ?? "output");
}

/** True while the record describes the shot's current keyframe file. */
export function shotKeyframeLabRecordIsLive(shot: Pick<Shot, "keyframe" | "keyframeLabOrigin">): boolean {
  const record = shot.keyframeLabOrigin;
  return !!record && record.version === 1 && sameKeyframeRef(record.keyframe, shot.keyframe);
}

/**
 * The clip "Put the previous still back" would move into the shot's past
 * takes: its current clip, unless that is the very clip being put back. Null
 * when the shot has no clip, or while no Lab still is live (nothing is put back).
 */
export function clipDisplacedByLabRevert(
  shot: Pick<Shot, "keyframe" | "keyframeLabOrigin" | "clip" | "clipRunId">,
): { readonly clip: ComfyRef; readonly clipRunId: string | null } | null {
  if (!shot.clip || !shotKeyframeLabRecordIsLive(shot)) return null;
  const previous = shot.keyframeLabOrigin!.previous;
  if (previous && sameKeyframeRef(previous.clip, shot.clip) && (previous.clipRunId ?? null) === (shot.clipRunId ?? null)) return null;
  return { clip: { ...shot.clip }, clipRunId: shot.clipRunId ?? null };
}

/** The shot's still-and-clip state as it is now: what a first Lab send keeps. */
export function shotKeyframeLabPreviousOf(
  shot: Pick<Shot, "keyframe" | "keyframeRunId" | "clip" | "clipRunId" | "clipEdit" | "output" | "stage" | "status">,
): ShotKeyframeLabPrevious {
  return {
    keyframe: shot.keyframe ? { ...shot.keyframe } : null,
    keyframeRunId: shot.keyframeRunId ?? null,
    clip: shot.clip ? { ...shot.clip } : null,
    clipRunId: shot.clipRunId ?? null,
    clipEdit: shot.clipEdit ?? null,
    output: shot.output ? { ...shot.output } : null,
    stage: shot.stage,
    status: shot.status,
  };
}

/** What the Lab knows about the picture it sends; the store adds the file and the previous state. */
export interface ShotKeyframeLabOriginInput {
  readonly sha256: string;
  readonly byteLength: number;
  readonly labRunId: string | null;
  readonly from: ShotKeyframeLabSource;
  readonly sentAt: string;
}

/**
 * The record a Lab send writes, from the shot as it was BEFORE the send: its
 * "previous" is the pre-Lab state carried forward while a Lab still is live,
 * or the shot's current state otherwise.
 */
export function nextShotKeyframeLabOrigin(
  before: Pick<Shot, "keyframe" | "keyframeRunId" | "keyframeLabOrigin" | "clip" | "clipRunId" | "clipEdit" | "output" | "stage" | "status">,
  keyframe: ComfyRef,
  input: ShotKeyframeLabOriginInput,
): ShotKeyframeLabOrigin {
  const previous = shotKeyframeLabRecordIsLive(before)
    ? before.keyframeLabOrigin!.previous
    : shotKeyframeLabPreviousOf(before);
  return {
    version: 1,
    keyframe: { filename: keyframe.filename, subfolder: keyframe.subfolder ?? "", type: keyframe.type ?? "output" },
    sha256: input.sha256,
    byteLength: input.byteLength,
    labRunId: input.labRunId,
    from: input.from,
    sentAt: input.sentAt,
    previous,
  };
}

/** A short line for a caption: "Lab Run 960ba536 · frame 0 (0.000 s)". */
export function shotKeyframeLabOriginLabel(record: ShotKeyframeLabOrigin): string {
  const run = record.labRunId ? `Lab Run ${record.labRunId.slice(0, 8)}` : "a Lab upload";
  if (record.from.kind === "take-frame") {
    const time = record.from.ptsSeconds === null ? "" : ` (${record.from.ptsSeconds.toFixed(3)} s)`;
    return `${run} · frame ${record.from.frame}${time}`;
  }
  return record.from.kind === "lab-run-output" ? `${run} · its picture` : run;
}
