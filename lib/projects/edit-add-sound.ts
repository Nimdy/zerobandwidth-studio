import { planEditSequence, type EditInstance, type EditSequence, type EditSequenceCommand, type EditSource, type EditTrack } from "./edit-sequence";
import { editSpineTrackId } from "./edit-sequence-updates";

/**
 * ADD SOUND TO THE CUT (owner, 2026-12-08: "not every film uses music but somebody could use a speech instead or a voice
 * recording or whatever"). A Film's sound is whatever the artist brings: a ZB Radio track, a song of their own, a speech,
 * a voice recording, an effect. It goes into the CUT, on the track its role names, never onto the project's song (a
 * project song makes a visual project a song-cut piece, `filmPlanningApplies`). The sound is first imported into the
 * sequence (its exact samples are counted there), then placed by these commands as one undoable edit.
 */
export type EditSoundRole = "music" | "voice" | "effect";

export const EDIT_SOUND_ROLES: readonly { readonly id: EditSoundRole; readonly label: string; readonly trackId: string; readonly trackLabel: string; readonly words: string }[] = [
  { id: "music", label: "Music", trackId: "a2", trackLabel: "A2 · Music", words: "A score or a song under the film; it stops where the picture ends." },
  { id: "voice", label: "Voice", trackId: "a3", trackLabel: "A3 · Narration", words: "A speech, a narration or any voice recording, whole." },
  { id: "effect", label: "Effect", trackId: "a4", trackLabel: "A4 · SFX", words: "A sound effect, whole." },
];

/** A music bed that runs past the picture ends with it, fading out over this many output frames (when it is long enough). */
export const EDIT_MUSIC_TAIL_FADE_FRAMES = 48;

export class EditAddSoundRefusal extends Error {}

export interface EditAddSoundPlan {
  readonly commands: EditSequenceCommand[];
  readonly trackLabel: string;
  /** Said after the press: what was placed, where, and anything changed beside it. */
  readonly words: string;
}

/**
 * The commands that place an imported sound: on its role's track (added first when the cut has none), from `atFrame` (output
 * frames). Music stops where the picture ends, fading out over its last two seconds; a voice or an effect plays whole. A
 * muted target track is unmuted in the same edit (the artist is adding sound to it), and a locked one is refused.
 */
export function editAddSoundCommands(sequence: EditSequence, source: EditSource, input: { readonly role: EditSoundRole; readonly atFrame: number; readonly instanceId: string }): EditAddSoundPlan {
  if (source.kind !== "audio") throw new EditAddSoundRefusal("Only a sound goes on a sound track.");
  const role = EDIT_SOUND_ROLES.find(row => row.id === input.role)!;
  const atFrame = Math.max(0, Math.round(input.atFrame));
  const existing = sequence.tracks.find(row => row.id === role.trackId);
  if (existing && existing.kind !== "audio") throw new EditAddSoundRefusal(`${existing.label} is not a sound track.`);
  if (existing?.locked) throw new EditAddSoundRefusal(`${existing.label} is locked; unlock it (L) to add sound there.`);
  const commands: EditSequenceCommand[] = [];
  if (!existing) {
    const order = Math.max(0, ...sequence.tracks.filter(row => row.kind === "audio").map(row => row.order + 1));
    const track: EditTrack = { id: role.trackId, kind: "audio", label: role.trackLabel, order, muted: false, solo: false, locked: false, gain: 1 };
    commands.push({ kind: "add-track", track });
  } else if (existing.muted) commands.push({ kind: "track-settings", trackId: existing.id, patch: { muted: false } });
  const rate = source.fpsNumerator / source.fpsDenominator;
  let outFrame = source.frameCount, fadeOutFrames = 0, trimmed = false;
  if (role.id === "music") {
    const plan = planEditSequence(sequence), spine = editSpineTrackId(sequence);
    const pictureEnd = Math.max(0, ...(plan.tracks.find(row => row.track.id === spine)?.entries ?? []).map(entry => entry.endFrame));
    if (pictureEnd > atFrame) {
      const fits = Math.floor((pictureEnd - atFrame) / sequence.fps * rate);
      if (fits < outFrame) { outFrame = fits; trimmed = true; }
      const outputFrames = Math.floor(outFrame / rate * sequence.fps);
      if (trimmed && outputFrames >= EDIT_MUSIC_TAIL_FADE_FRAMES * 2) fadeOutFrames = EDIT_MUSIC_TAIL_FADE_FRAMES;
    }
  }
  if (outFrame <= 0) throw new EditAddSoundRefusal("That sound has no length to place.");
  const instance: EditInstance = { id: input.instanceId, sourceId: source.id, trackId: role.trackId, startFrame: atFrame, inFrame: 0, outFrame,
    holdFrames: 0, fadeInFrames: 0, fadeOutFrames, gain: 1, opacity: 1 };
  commands.push({ kind: "insert", instance });
  const seconds = (frames: number) => `${(frames / sequence.fps).toFixed(1)} s`;
  const words = [`${source.label.replace(/^Sound · /, "")} is on ${existing?.label ?? role.trackLabel} from ${seconds(atFrame)}`,
    trimmed ? `, stopping where the picture ends with a ${seconds(fadeOutFrames)} fade` : "", ".",
    !existing ? ` ${role.trackLabel} was added.` : existing.muted ? ` ${existing.label} was muted; it plays now.` : ""].join("");
  return { commands, trackLabel: existing?.label ?? role.trackLabel, words };
}
