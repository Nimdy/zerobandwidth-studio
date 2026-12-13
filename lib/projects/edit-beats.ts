/**
 * CUT TO THE BEAT, ON THE CUT (P6, spec §4.5). The song's beats (typed or measured, `projectBeatTimes`) as the timeline's
 * snap targets, and as one reviewed command batch: every join on the picture spine within half a beat of a beat ROLLS onto
 * it, so the cut's length and the song's place under it do not change. A roll needs real frames either side of the cut;
 * a join the takes cannot roll that far is listed with the reason and left where it is, never padded or retimed.
 *
 * This edits the cut (the sequence's own history, one undo). The beat-cut on the shots (`/beat-cut`, GET then POST) re-times
 * the plan for the takes still to make; both are offered beside each other and neither changes the other by itself.
 * Pure and client-safe.
 */
import { applyEditSequenceCommand, planEditSequence, type EditPlanEntry, type EditSequence, type EditSequenceCommand } from "./edit-sequence";
import { editSpineTrackId } from "./edit-sequence-updates";

/** Beat times in seconds to distinct output frames, in order. */
export function editBeatFrames(beats: readonly number[], fps: number): number[] {
  return [...new Set(beats.filter(Number.isFinite).map(beat => Math.round(beat * fps)).filter(frame => frame >= 0))].sort((a, b) => a - b);
}

export interface EditBeatJoin {
  readonly outgoingId: string;
  readonly label: string;
  readonly fromFrame: number;
  readonly beatFrame: number | null;
  readonly status: "on the beat" | "rolls" | "refused" | "no beat near";
  /** The frame the join lands on after the batch. */
  readonly toFrame: number;
  readonly pictureOnly?: boolean;
  readonly reason?: string;
}

export function editBeatJoins(sequence: EditSequence, beats: readonly number[]): { readonly joins: readonly EditBeatJoin[]; readonly commands: EditSequenceCommand[] } {
  const fps = sequence.fps, frames = editBeatFrames(beats, fps), spine = editSpineTrackId(sequence);
  const gaps = frames.slice(1).map((frame, at) => frame - frames[at]).sort((a, b) => a - b);
  const reach = Math.max(1, Math.min(12, Math.floor((gaps[Math.floor(gaps.length / 2)] ?? 24) / 2)));
  const entries = (value: EditSequence): readonly EditPlanEntry[] => planEditSequence(value).tracks.find(row => row.track.id === spine)?.entries ?? [];
  const joins: EditBeatJoin[] = [], commands: EditSequenceCommand[] = [];
  let working = sequence;
  const initial = entries(sequence);
  initial.forEach((outgoing, at) => {
    const incoming = initial[at + 1];
    if (!incoming || incoming.startFrame !== outgoing.endFrame) return;
    const cut = outgoing.endFrame, label = `${outgoing.source.label} → ${incoming.source.label}`;
    const beat = frames.reduce<number | null>((best, frame) => best === null || Math.abs(frame - cut) < Math.abs(best - cut) ? frame : best, null);
    if (beat === null || Math.abs(beat - cut) > reach) { joins.push({ outgoingId: outgoing.instance.id, label, fromFrame: cut, beatFrame: beat, status: "no beat near", toFrame: cut }); return; }
    if (beat === cut) { joins.push({ outgoingId: outgoing.instance.id, label, fromFrame: cut, beatFrame: beat, status: "on the beat", toFrame: cut }); return; }
    const clock = outgoing.edit.source, native = Math.round((beat - cut) * clock.fpsNumerator / (fps * clock.fpsDenominator));
    let refusal = "The takes have no frames to roll into.";
    for (const linked of outgoing.instance.linkedId ? [true, false] : [false]) {
      const command: EditSequenceCommand = { kind: "roll", instanceId: outgoing.instance.id, frames: native, linked };
      try {
        if (!native) throw new Error("The beat is less than one native frame away.");
        const next = applyEditSequenceCommand(working, command), landed = entries(next).find(row => row.instance.id === outgoing.instance.id)!.endFrame;
        working = next; commands.push(command);
        joins.push({ outgoingId: outgoing.instance.id, label, fromFrame: cut, beatFrame: beat, status: "rolls", toFrame: landed, ...(outgoing.instance.linkedId && !linked ? { pictureOnly: true } : {}) });
        return;
      } catch (error) { refusal = error instanceof Error ? error.message : refusal; }
    }
    joins.push({ outgoingId: outgoing.instance.id, label, fromFrame: cut, beatFrame: beat, status: "refused", toFrame: cut, reason: refusal });
  });
  return { joins, commands };
}
