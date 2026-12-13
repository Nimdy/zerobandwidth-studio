/**
 * WHAT THE PLAN AND THE TAKES ASK OF THE CUT (spec §3 "Pick" and §4.1, P5). A plan change and a new take never edit the
 * cut by themselves: the cut plays the exact bytes it was given until the artist says otherwise. These readings say what
 * has moved since (a shot's take is not the one the cut plays; the plan holds a shot the cut does not; the cut's order is
 * not the plan's; a shot the cut plays is gone from the project) and build the reviewed command batch the artist applies
 * in one press, one history entry, one undo. Pure and client-safe: nothing here writes, imports or decides.
 *
 * Also the small readings the Edit surface draws from the plan: how long a dissolve can be at a join, and the scene
 * ribbons that ride above the picture track and split where the cut breaks a scene up.
 */
import { applyEditSequenceCommand, editActiveTrackIds, planEditSequence, type EditFit, type EditInstance, type EditPlanEntry, type EditSequence, type EditSequenceCommand, type EditSequencePlan, type EditSource, type EditTrack } from "./edit-sequence";
import { EDIT_SEQUENCE_COMMAND_LIMIT, type EditSourceCandidate, type EditSourceImport } from "./edit-sequence-state";
import { filmShotNumber } from "./film-multishot";
import { shotClipSpeaksLine } from "./voice-line";
import type { ComfyRef, Shot, ShotVoiceLine } from "./types";

const sameRef = (a: ComfyRef | null | undefined, b: ComfyRef | null | undefined) =>
  !!a && !!b && a.filename === b.filename && a.subfolder === b.subfolder && a.type === b.type;

/** The source this sequence already froze from a source-bin entry, if it did: the same take is never imported twice. */
export function importedEditSource(sequence: Pick<EditSequence, "sources">, candidate: Pick<EditSourceCandidate, "kind" | "shotId" | "takeRunId" | "ref">): EditSource | null {
  return sequence.sources.find(source => source.kind === candidate.kind && source.shotId === candidate.shotId
    && source.clipRunId === candidate.takeRunId && sameRef(source.ref, candidate.ref)) ?? null;
}

/** The track the spine runs on: the first picture track by its order. */
export function editSpineTrackId(sequence: Pick<EditSequence, "tracks">): string | null {
  return [...sequence.tracks].filter(track => track.kind === "video").sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))[0]?.id ?? null;
}

/**
 * WHERE THE TRACKS OPEN (editor acceptance U5, 2026-11-27). With the Program picture at 40% of the workspace the track
 * viewport is about 90 px tall on opening, and at the top it showed the ruler, the scenes and an EMPTY V2 overlay: no
 * clip at all. So when every lane drawn above the spine is empty, the viewport opens with the spine as its first lane
 * (the sound lanes below it as they fit); a clip on any lane above keeps the top. Lanes in drawing order; null = the top.
 */
export function editTimelineOpeningLane(lanes: readonly { id: string; empty: boolean }[], spine: string | null): string | null {
  const at = lanes.findIndex(lane => lane.id === spine);
  return at > 0 && lanes.slice(0, at).every(lane => lane.empty) ? spine : null;
}
/** The scrollTop that puts the lane at the viewport's top, or null while the viewport has nothing to scroll (it is not laid out yet, or every lane fits). */
export function editTimelineOpeningScroll(viewport: { scrollTop: number; scrollHeight: number; clientHeight: number; top: number }, laneTop: number): number | null {
  if (viewport.scrollHeight <= viewport.clientHeight + 1) return null;
  return Math.max(0, Math.min(Math.round(laneTop - viewport.top + viewport.scrollTop), viewport.scrollHeight - viewport.clientHeight));
}

/**
 * HOW LONG A DISSOLVE CAN BE AT THIS JOIN (spec §4.3): the incoming instance's real source before its In, in output frames,
 * and the outgoing instance's length. A longer one is refused, never padded; the inspector shows both numbers.
 */
export function editJoinLimits(plan: EditSequencePlan, instanceId: string): { readonly previousFrames: number | null; readonly handleFrames: number; readonly maxDissolveFrames: number } | null {
  for (const { entries } of plan.tracks) {
    const index = entries.findIndex(entry => entry.instance.id === instanceId);
    if (index < 0) continue;
    const entry = entries[index], previous = entries[index - 1];
    const meets = previous && previous.endFrame === entry.startFrame ? previous : null;
    const clock = entry.edit.source;
    const handleFrames = Number(BigInt(entry.instance.inFrame) * BigInt(plan.fps) * BigInt(clock.fpsDenominator) / BigInt(clock.fpsNumerator));
    const previousFrames = meets ? meets.endFrame - meets.startFrame : null;
    return { previousFrames, handleFrames, maxDissolveFrames: previousFrames === null ? 0 : Math.min(handleFrames, previousFrames) };
  }
  return null;
}

/** The cut's own transition at an instance's head, read from its overlap and fades (spec §4.3). */
export type EditJoinKind = "cut" | "dissolve" | "dip";
export function editJoinKind(plan: EditSequencePlan, instanceId: string): { readonly kind: EditJoinKind; readonly frames: number } {
  for (const { entries } of plan.tracks) {
    const index = entries.findIndex(entry => entry.instance.id === instanceId);
    if (index < 0) continue;
    const entry = entries[index], previous = entries[index - 1];
    if ((entry.instance.overlapFrames ?? 0) > 0) return { kind: "dissolve", frames: entry.instance.overlapFrames! };
    if (previous && previous.endFrame === entry.startFrame && entry.instance.fadeInFrames > 0 && previous.instance.fadeOutFrames > 0
      && !entry.instance.fadeInOffsetFrames && !previous.instance.fadeOutOffsetFrames)
      return { kind: "dip", frames: entry.instance.fadeInFrames + previous.instance.fadeOutFrames };
  }
  return { kind: "cut", frames: 0 };
}
/**
 * THE COMMANDS FOR A TRANSITION at the head of `instanceId` (spec §4.3). A cut clears the overlap and the two facing fades;
 * a dissolve uses the existing incoming pre-roll; a dip to black fades the outgoing out and the incoming in, half each.
 * Every one is an ordinary command the renderer already draws; nothing new is rendered.
 */
export function editTransitionCommands(plan: EditSequencePlan, instanceId: string, kind: EditJoinKind, frames: number, linked: boolean): EditSequenceCommand[] {
  const commands: EditSequenceCommand[] = [];
  const entries = plan.tracks.flatMap(row => row.entries), head = entries.find(entry => entry.instance.id === instanceId);
  if (!head) return commands;
  const heads = [head, ...(linked && head.instance.linkedId ? entries.filter(entry => entry.instance.id !== instanceId && entry.instance.linkedId === head.instance.linkedId) : [])];
  for (const entry of heads) {
    const group = plan.tracks.find(row => row.track.id === entry.instance.trackId)!.entries, index = group.indexOf(entry);
    const previous = group[index - 1]?.endFrame === entry.startFrame ? group[index - 1] : null;
    if (kind === "dissolve") {
      if (entry.instance.fadeInFrames) commands.push({ kind: "update", instanceId: entry.instance.id, patch: { fadeInFrames: 0 } });
      if (previous?.instance.fadeOutFrames) commands.push({ kind: "update", instanceId: previous.instance.id, patch: { fadeOutFrames: 0 } });
      commands.push({ kind: "set-overlap", instanceId: entry.instance.id, frames });
      continue;
    }
    if ((entry.instance.overlapFrames ?? 0) > 0) commands.push({ kind: "set-overlap", instanceId: entry.instance.id, frames: 0 });
    const half = kind === "dip" ? Math.max(1, Math.floor(frames / 2)) : 0;
    if (entry.instance.fadeInFrames !== half || entry.instance.fadeInOffsetFrames) commands.push({ kind: "update", instanceId: entry.instance.id, patch: { fadeInFrames: half } });
    if (previous && (previous.instance.fadeOutFrames !== (kind === "dip" ? frames - half : 0) || previous.instance.fadeOutOffsetFrames))
      commands.push({ kind: "update", instanceId: previous.instance.id, patch: { fadeOutFrames: kind === "dip" ? frames - half : 0 } });
  }
  return commands;
}

export interface EditSceneOf { readonly key: string; readonly number: number | null; readonly title: string; readonly color: number }
/** A run of the spine from one scene: the ribbon rides above the picture and splits where the cut breaks a scene up. */
export interface EditCutRibbon extends EditSceneOf { readonly startFrame: number; readonly endFrame: number; readonly shots: number }
export function editCutRibbons(sequence: EditSequence, plan: EditSequencePlan, sceneOf: (shotId: string) => EditSceneOf | null): EditCutRibbon[] {
  const spine = editSpineTrackId(sequence);
  const entries = plan.tracks.find(row => row.track.id === spine)?.entries ?? [];
  const ribbons: EditCutRibbon[] = [];
  for (const entry of entries) {
    const scene = entry.source.shotId ? sceneOf(entry.source.shotId) : null;
    if (!scene) continue;
    const last = ribbons.at(-1);
    if (last && last.key === scene.key) ribbons[ribbons.length - 1] = { ...last, endFrame: entry.endFrame, shots: last.shots + 1 };
    else ribbons.push({ ...scene, startFrame: entry.startFrame, endFrame: entry.endFrame, shots: 1 });
  }
  return ribbons;
}

type PlanShot = Pick<Shot, "id" | "index" | "label" | "clip" | "clipRunId" | "voiceLine" | "keepAmbience">;

/**
 * A5 · DIALOGUE (owner decision A.5, 2026-11-23): a shot that speaks its line carries the line as its take's sound (the
 * audio-to-video lane muxes it), and a line is not generated ambience. So the cut gives lines a track of their own: placed
 * there at full level, outside Mute all and Keep all, under no song's ambience gain, governed by this track's gain, mute
 * and solo in the Mixer and the item's own level. The track exists only in a cut that has a line (`add-track` brings it to
 * one that gains its first); a cut without lines keeps the tracks it always had.
 */
export const EDIT_DIALOGUE_TRACK_ID = "a5";
export function editDialogueTrack(order: number): EditTrack {
  return { id: EDIT_DIALOGUE_TRACK_ID, kind: "audio", label: "A5 · Dialogue", order, muted: false, solo: false, locked: false, gain: 1 };
}
/** The cut's A5 · Dialogue, when it has one. */
export function editDialogueTrackId(sequence: Pick<EditSequence, "tracks">): string | null {
  return sequence.tracks.some(track => track.id === EDIT_DIALOGUE_TRACK_ID && track.kind === "audio") ? EDIT_DIALOGUE_TRACK_ID : null;
}
/** The next free place among the cut's sound tracks, for one added after the rest. */
function nextAudioOrder(sequence: Pick<EditSequence, "tracks">): number {
  return Math.max(0, ...sequence.tracks.filter(track => track.kind === "audio").map(track => track.order + 1));
}
/** A1 · Clip sound: the track a cut from the plan puts each clip's own sound on (else the first sound track that is not A5). */
export function editClipSoundTrackId(sequence: Pick<EditSequence, "tracks">): string | null {
  const audio = [...sequence.tracks].filter(track => track.kind === "audio" && track.id !== EDIT_DIALOGUE_TRACK_ID).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return audio.find(track => track.id === "a1")?.id ?? audio[0]?.id ?? null;
}

/**
 * WHERE A SHOT'S OWN SOUND GOES WHEN THE CUT TAKES IT IN, AND HOW LOUD (owner decision A, 2026-11-23). A clip's generated
 * sound is unreviewed until the artist keeps it in that cut: it goes on A1 at gain 0, present and one press from playing
 * ("Keep"), never deleted. Two of the artist's own choices play at once: a take that speaks the shot's line (A5 · Dialogue,
 * full level), and a shot whose "keep this clip's sound under the song" is ticked (`keepAmbience`, A1 at full level). The
 * state is that item's gain in the cut's history, so nothing else stores it. Read where a cut from the plan is made
 * (`createSequence`) and where Plan moved inserts a shot; an existing cut is never changed by it.
 */
export function editNewClipSound(shot: Pick<Shot, "voiceLine" | "clip" | "clipRunId" | "keepAmbience">): { readonly dialogue: boolean; readonly gain: 0 | 1 } {
  if (shotClipSpeaksLine(shot)) return { dialogue: true, gain: 1 };
  return { dialogue: false, gain: shot.keepAmbience === true ? 1 : 0 };
}
/** Is this take (by its Run) one the shot's line was spoken in? A take rendered before the line, or for another line, is not. */
export function editTakeSpeaksLine(line: ShotVoiceLine | null | undefined, takeRunId: string | null | undefined): boolean {
  return !!line && typeof takeRunId === "string" && line.runIds.includes(takeRunId);
}

/** A shot whose own take is not the one the cut plays. The cut never follows a new take by itself (spec §3). */
export interface EditTakeUpdate {
  readonly instanceId: string;
  readonly shotId: string;
  readonly shotIndex: number;
  /** The shot named by its place in the film, counted from 1 (`filmShotNumber`), never `shot.index` (a Film's first shot is index 0). */
  readonly shotNumber: string;
  readonly shotLabel: string;
  /** What the cut plays now. */
  readonly from: EditSource;
  /** The shot's selected take, as the source bin offers it. */
  readonly to: EditSourceCandidate;
  /** The same take already frozen into this sequence, if it is. */
  readonly imported: EditSource | null;
  /** The shot's take speaks its line (`shotClipSpeaksLine`): its sound is a line, not generated sound. */
  readonly speaks: boolean;
}
export function editTakeUpdates(shots: readonly PlanShot[], sequence: EditSequence, candidates: readonly EditSourceCandidate[]): EditTakeUpdate[] {
  const video = new Set(sequence.tracks.filter(track => track.kind === "video").map(track => track.id));
  const updates: EditTakeUpdate[] = [];
  for (const instance of [...sequence.instances].filter(row => video.has(row.trackId)).sort((a, b) => a.startFrame - b.startFrame)) {
    const from = sequence.sources.find(source => source.id === instance.sourceId);
    const shot = from?.shotId ? shots.find(row => row.id === from.shotId) : undefined;
    if (!from || !shot?.clip || (from.clipRunId === (shot.clipRunId ?? null) && sameRef(from.ref, shot.clip))) continue;
    const to = candidates.find(row => row.kind === "video" && row.shotId === shot.id && row.takeRunId === (shot.clipRunId ?? null) && sameRef(row.ref, shot.clip));
    if (!to) continue;
    updates.push({ instanceId: instance.id, shotId: shot.id, shotIndex: shot.index, shotNumber: filmShotNumber(shots, shot.id), shotLabel: shot.label, from, to, imported: importedEditSource(sequence, to), speaks: shotClipSpeaksLine(shot) });
  }
  return updates;
}

/** What the plan holds that the cut does not, where the cut's order departs from it, and what it plays that is gone. */
export interface EditPlanMoved {
  /** Built shots with a take the cut does not play, each with the spine instance it would follow (null: the start). */
  readonly missing: readonly { readonly shot: PlanShot; readonly candidate: EditSourceCandidate; readonly imported: EditSource | null; readonly afterInstanceId: string | null; readonly afterLabel: string | null;
    /** The shot named by its place in the film, counted from 1 (`filmShotNumber`): "01" for a Film's first shot at index 0. */
    readonly shotNumber: string }[];
  /** The spine's instances in the plan's order, when the cut plays its shots in another order; null when it follows the plan. */
  readonly reorder: readonly string[] | null;
  /** Spine instances whose shot is no longer in the project. Offered for lifting, never lifted unasked. */
  readonly gone: readonly { readonly instanceId: string; readonly label: string }[];
}
export function editPlanMoved(shots: readonly PlanShot[], sequence: EditSequence, plan: EditSequencePlan, candidates: readonly EditSourceCandidate[]): EditPlanMoved {
  const spine = editSpineTrackId(sequence);
  const entries = plan.tracks.find(row => row.track.id === spine)?.entries ?? [];
  const ordered = [...shots].sort((a, b) => a.index - b.index), place = new Map(ordered.map((shot, at) => [shot.id, at]));
  const inCut = new Set(entries.flatMap(entry => entry.source.shotId ? [entry.source.shotId] : []));
  const gone = entries.filter(entry => entry.source.shotId && !place.has(entry.source.shotId)).map(entry => ({ instanceId: entry.instance.id, label: entry.source.label }));
  const missing: EditPlanMoved["missing"][number][] = [];
  for (const shot of ordered) {
    if (inCut.has(shot.id) || !shot.clip) continue;
    const candidate = candidates.find(row => row.kind === "video" && row.shotId === shot.id && row.takeRunId === (shot.clipRunId ?? null) && sameRef(row.ref, shot.clip));
    if (!candidate) continue;
    /* After the last spine instance of the nearest earlier shot the cut plays. */
    let after: EditPlanEntry | null = null, nearest = -1;
    for (const entry of entries) {
      const at = entry.source.shotId ? place.get(entry.source.shotId) ?? -1 : -1;
      if (at < place.get(shot.id)! && at >= nearest && at >= 0) { after = entry; nearest = at; }
    }
    missing.push({ shot, candidate, imported: importedEditSource(sequence, candidate), afterInstanceId: after?.instance.id ?? null, afterLabel: after?.source.label ?? null, shotNumber: filmShotNumber(shots, shot.id) });
  }
  const known = entries.filter(entry => entry.source.shotId && place.has(entry.source.shotId));
  const wanted = [...known].sort((a, b) => place.get(a.source.shotId!)! - place.get(b.source.shotId!)! || a.startFrame - b.startFrame).map(entry => entry.instance.id);
  const reorder = wanted.some((id, at) => id !== known[at].instance.id) ? wanted : null;
  return { missing, reorder, gone };
}

/** Fresh identities for an update batch; the caller supplies its own generator (the editor's request-id maker). */
type NewId = () => string;

/** One take swap in a batch: the instance, the take it will play, how the cut fits it, and whether that take speaks the shot's line. */
export interface EditTakeSwap {
  readonly instanceId: string;
  readonly sourceId: string;
  readonly fit: EditFit;
  /** Its linked sound swaps with it (the cut's Link). Unlinked, the old sound stays where it is, untouched. */
  readonly linked: boolean;
  readonly speaks: boolean;
  /** A take already cut to its shot (`EditSourceCandidate.wholeTake`): it enters from its first frame (`swap-source` whole). */
  readonly whole?: boolean;
}
/** What a swap batch does to the sound, said with its press and in its history label. */
export interface EditTakeSwapSound {
  /** Sound items that come in muted: a new take's generated sound. */
  readonly muted: number;
  /** Sound items that go to A5 · Dialogue at full level: a take that speaks the shot's line. */
  readonly lines: number;
}

/**
 * A NEW TAKE'S SOUND COMES IN MUTED (owner decision A.4, 2026-11-23; MEASURED_REFERENCE §8ce: generated sound is not
 * reproducible, so another take's sound is another sound). A swap plays the new take through the same linked sound item, at
 * the level the old take's sound had; this cut has never heard the new one. So the batch that swaps a take mutes that sound
 * (gain 0) in the same edit, one undo, and the artist keeps it once heard. A take that speaks the shot's line is the line:
 * its sound goes to A5 · Dialogue at full level as a new cut places it (the track added in the same batch when the cut has
 * none), and a line already there keeps the level it had; a line swapped for a take that does not speak it goes back to A1,
 * muted. The moves come first, while every item is where it was; then the swaps; then the levels. Unlinked swaps leave the
 * sound alone. Nothing here imports, writes or decides.
 */
export function editTakeSwapCommands(sequence: EditSequence, swaps: readonly EditTakeSwap[]): { readonly commands: EditSequenceCommand[]; readonly sound: EditTakeSwapSound } {
  const audio = new Set(sequence.tracks.filter(track => track.kind === "audio").map(track => track.id));
  const dialogue = editDialogueTrackId(sequence) ?? EDIT_DIALOGUE_TRACK_ID, clip = editClipSoundTrackId(sequence);
  const moves: EditSequenceCommand[] = [], levels: EditSequenceCommand[] = [], plan = planEditSequence(sequence), cuts = new Set<string>();
  const cut = (id: string) => { if (!cuts.has(id)) { cuts.add(id); moves.push({ kind: "set-overlap", instanceId: id, frames: 0 }); } };
  /*
   * A join does not travel to another track. The moving sound's own join into the sound before it becomes a cut: nothing on
   * the new track meets it. So does the next sound's join into it on the track it leaves (a dissolve made with Link on joins
   * the sound too): nothing there meets that one any more, and the cut refuses a join with nothing to meet (as `delete` does).
   */
  const move = (item: EditInstance, trackId: string) => {
    if ((item.overlapFrames ?? 0) > 0) cut(item.id);
    const group = plan.tracks.find(row => row.track.id === item.trackId)?.entries ?? [], at = group.findIndex(entry => entry.instance.id === item.id), next = group[at + 1];
    if (at >= 0 && next && next.startFrame === group[at].endFrame && (next.instance.overlapFrames ?? 0) > 0) cut(next.instance.id);
    moves.push({ kind: "move", instanceId: item.id, startFrame: item.startFrame, trackId });
  };
  let lines = 0, muted = 0;
  for (const swap of swaps) {
    const target = swap.linked ? sequence.instances.find(row => row.id === swap.instanceId) : undefined;
    const sound = target?.linkedId ? sequence.instances.filter(row => row.id !== target.id && row.linkedId === target.linkedId && audio.has(row.trackId)) : [];
    for (const item of sound) {
      if (swap.speaks) {
        if (item.trackId === dialogue) continue;
        move(item, dialogue);
        if (item.gain !== 1) levels.push({ kind: "update", instanceId: item.id, patch: { gain: 1 } });
        lines++;
        continue;
      }
      if (item.trackId === dialogue && clip) move(item, clip);
      if (item.gain !== 0) { levels.push({ kind: "update", instanceId: item.id, patch: { gain: 0 } }); muted++; }
    }
  }
  const add: EditSequenceCommand[] = lines && !editDialogueTrackId(sequence) ? [{ kind: "add-track", track: editDialogueTrack(nextAudioOrder(sequence)) }] : [];
  const swapped = swaps.map((swap): EditSequenceCommand => ({ kind: "swap-source", instanceId: swap.instanceId, sourceId: swap.sourceId, fit: swap.fit, linked: swap.linked, ...(swap.whole ? { whole: true as const } : {}) }));
  return { commands: [...add, ...moves, ...swapped, ...levels], sound: { muted, lines } };
}
/** The swap batch's words about its sound, after its own: empty when it changes no sound. */
export function editTakeSwapSoundWords(sound: EditTakeSwapSound): string {
  return [sound.muted ? "its new sound muted until you keep it" : null, sound.lines ? "the line on A5 · Dialogue" : null].filter(Boolean).join("; ");
}

/**
 * Is this take of the shot (its file and Run) one the source bin marks as already cut to its shot (a multi-shot piece)?
 * Read from the bin whether or not the sequence froze it already, since a frozen source keeps no such mark.
 */
export function editTakeIsWhole(candidates: readonly EditSourceCandidate[], shotId: string | null | undefined, ref: ComfyRef | null | undefined, takeRunId: string | null | undefined): boolean {
  if (!shotId || !ref) return false;
  return candidates.some((row) => row.wholeTake === true && row.kind === "video" && row.shotId === shotId && (row.takeRunId ?? null) === (takeRunId ?? null)
    && row.ref.filename === ref.filename && (row.ref.subfolder ?? "") === (ref.subfolder ?? "") && (row.ref.type ?? "output") === (ref.type ?? "output"));
}

/**
 * THE "USE THE SHOT'S TAKE" BATCH: each chosen update swaps the instance (and its linked sound) to the shot's take, its new
 * sound muted until the artist keeps it (`editTakeSwapCommands`). A take not yet in the sequence is imported by the same
 * request, so the batch is one history entry and one undo.
 */
export function editTakeUpdateBatch(sequence: EditSequence, updates: readonly EditTakeUpdate[], fit: EditFit, newId: NewId): { readonly imports: EditSourceImport[]; readonly commands: EditSequenceCommand[]; readonly sound: EditTakeSwapSound } {
  const imports: EditSourceImport[] = [], ids = new Map<string, string>();
  const swaps = updates.map((update): EditTakeSwap => {
    let sourceId = update.imported?.id ?? ids.get(update.to.key);
    if (!sourceId) { sourceId = newId(); ids.set(update.to.key, sourceId); imports.push({ sourceKey: update.to.key, sourceId }); }
    return { instanceId: update.instanceId, sourceId, fit, linked: true, speaks: update.speaks, whole: update.to.wholeTake === true };
  });
  return { imports, ...editTakeSwapCommands(sequence, swaps) };
}

/**
 * THE "PLAN MOVED" BATCH: reorder the spine to the plan (one rearrange per instance that is out of place, checked by
 * applying each in turn), insert each chosen missing shot after its plan neighbour (its take must already be in the
 * sequence: its length is read from the frozen source), and lift each chosen gone shot with its linked sound. An inserted
 * shot's sound comes in as a new cut's does (`editNewClipSound`): on A1 muted until kept, or its line on A5 at full level.
 */
export function editPlanMovedBatch(sequence: EditSequence, moved: EditPlanMoved, choice: { readonly reorder: boolean; readonly insert: readonly string[]; readonly lift: readonly string[] }, newId: NewId): EditSequenceCommand[] {
  const commands: EditSequenceCommand[] = [];
  let current = sequence;
  const apply = (command: EditSequenceCommand) => { current = applyEditSequenceCommand(current, command); commands.push(command); };
  const spine = editSpineTrackId(sequence);
  const spineOrder = () => planEditSequence(current).tracks.find(row => row.track.id === spine)?.entries.map(entry => entry.instance.id) ?? [];
  if (choice.reorder && moved.reorder) {
    for (let at = 0; at < moved.reorder.length; at++) {
      const order = spineOrder().filter(id => moved.reorder!.includes(id));
      if (order[at] !== moved.reorder[at]) apply({ kind: "rearrange", instanceId: moved.reorder[at], beforeId: order[at] ?? null, linked: true });
    }
  }
  for (const row of moved.missing) {
    if (!choice.insert.includes(row.shot.id) || !row.imported || !spine) continue;
    const entries = planEditSequence(current).tracks.find(group => group.track.id === spine)?.entries ?? [];
    const after = row.afterInstanceId ? entries.find(entry => entry.instance.id === row.afterInstanceId) : null;
    const startFrame = after ? after.endFrame : 0;
    const picture: EditInstance = { id: newId(), sourceId: row.imported.id, trackId: spine, startFrame, inFrame: 0, outFrame: row.imported.frameCount,
      holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 };
    const placement = row.imported.hasAudio ? editNewClipSound(row.shot) : null;
    if (placement?.dialogue && !editDialogueTrackId(current)) apply({ kind: "add-track", track: editDialogueTrack(nextAudioOrder(current)) });
    const sound = !placement ? null : placement.dialogue ? EDIT_DIALOGUE_TRACK_ID : editClipSoundTrackId(current);
    /*
     * A line goes to A5, so A1 gets nothing here while what follows moves on with its picture. A clip sound there that
     * dissolved in from the one before it (a dissolve made with Link on) would meet nothing, so it becomes a cut in the same
     * edit; the cut refuses a join with nothing to meet.
     */
    const clipTrack = editClipSoundTrackId(current);
    if (placement?.dialogue && clipTrack) {
      const joined = planEditSequence(current).tracks.find(group => group.track.id === clipTrack)?.entries.find(entry => entry.startFrame === startFrame
        && (entry.instance.overlapFrames ?? 0) > 0 && !!entry.instance.linkedId
        && current.instances.some(other => other.linkedId === entry.instance.linkedId && other.trackId === spine && other.startFrame >= startFrame));
      if (joined) apply({ kind: "set-overlap", instanceId: joined.instance.id, frames: 0 });
    }
    const linkedId = sound ? newId() : null;
    apply({ kind: "place", mode: "insert", instances: linkedId && sound && placement ? [{ ...picture, linkedId }, { ...picture, id: newId(), trackId: sound, linkedId, gain: placement.gain }] : [picture],
      splitIds: [newId(), newId(), newId(), newId()] });
  }
  for (const row of moved.gone) {
    if (!choice.lift.includes(row.instanceId)) continue;
    const target = current.instances.find(instance => instance.id === row.instanceId);
    if (!target) continue;
    const group = target.linkedId ? current.instances.filter(instance => instance.linkedId === target.linkedId) : [target];
    for (const instance of group) apply({ kind: "delete", instanceId: instance.id, ripple: true });
  }
  return commands;
}

/**
 * EACH CLIP'S OWN SOUND IN THE CUT, KEPT OR MUTED (owner, 2026-11-19: step 3 of the clip-audio plan). A shot's sound in the
 * cut is every item on a sound track that plays one of that shot's takes; a cut started from the plan made one per clip,
 * on A1, linked to its picture. Keeping or muting it is that item's own gain through the cut's `update` command, 1 or 0,
 * so the cut's history is the one owner of the choice: one request, one entry, one undo, and the preview's sampler and
 * the master's mix read the same number. A level the artist set in the inspector (0.6, say) is kept: Keep leaves it
 * alone, Mute sets it to 0, and the cut's undo brings it back.
 *
 * Since owner decision A (2026-11-23) a new cut starts that sound muted (`editNewClipSound`): unreviewed until the artist
 * keeps it there. A line on A5 · Dialogue is not clip sound: it is read apart (`editClipLines`) and no Keep or Mute,
 * one shot's or every clip's, ever touches it.
 */
export type EditClipSoundState = "kept" | "muted" | "part-muted";
export interface EditClipSound {
  readonly shotId: string;
  /** Its items in the cut, in timeline order. */
  readonly instanceIds: readonly string[];
  readonly state: EditClipSoundState;
  /** One of its items is on a locked track: the cut refuses to change that item until the track is unlocked. */
  readonly locked: boolean;
  /** None of its items is on a track the mix plays (muted in the Mixer, or soloed out): the cut is silent there either way. */
  readonly silenced: boolean;
}

/** Each shot's sound items in the cut that play one of its takes, by shot id, in timeline order: on A5 (`lines`) or not. */
function shotSoundItems(sequence: EditSequence, lines: boolean): Map<string, EditInstance[]> {
  const dialogue = editDialogueTrackId(sequence);
  const audio = new Set(sequence.tracks.filter(track => track.kind === "audio" && (track.id === dialogue) === lines).map(track => track.id));
  const takes = new Map(sequence.sources.filter(source => source.kind === "video" && source.shotId).map(source => [source.id, source.shotId!]));
  const byShot = new Map<string, EditInstance[]>();
  for (const instance of [...sequence.instances].sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))) {
    const shotId = takes.get(instance.sourceId);
    if (!shotId || !audio.has(instance.trackId)) continue;
    byShot.set(shotId, [...byShot.get(shotId) ?? [], instance]);
  }
  return byShot;
}
/** Each shot's own clip sound in the cut: every such item off A5 · Dialogue. */
const clipSoundItems = (sequence: EditSequence) => shotSoundItems(sequence, false);

/** Every shot whose sound the cut plays, kept, muted or partly muted. A shot the cut plays without its sound is absent. */
export function editClipSounds(sequence: EditSequence): ReadonlyMap<string, EditClipSound> {
  const tracks = new Map(sequence.tracks.map(track => [track.id, track])), active = editActiveTrackIds(sequence.tracks);
  return new Map([...clipSoundItems(sequence)].map(([shotId, items]) => {
    const muted = items.filter(item => item.gain === 0).length;
    return [shotId, { shotId, instanceIds: items.map(item => item.id), state: muted === 0 ? "kept" : muted === items.length ? "muted" : "part-muted",
      locked: items.some(item => tracks.get(item.trackId)?.locked === true), silenced: !items.some(item => active.has(item.trackId)) }];
  }));
}

/** A shot's line in the cut: its items on A5 · Dialogue. */
export interface EditClipLine {
  readonly shotId: string;
  readonly instanceIds: readonly string[];
  /** A5 is muted in the Mixer, or soloed out: the cut is silent there. */
  readonly silenced: boolean;
}
/** Every shot whose line the cut plays on A5 · Dialogue, governed by that track and the items' own levels, never by Keep or Mute. */
export function editClipLines(sequence: EditSequence): ReadonlyMap<string, EditClipLine> {
  const active = editActiveTrackIds(sequence.tracks);
  return new Map([...shotSoundItems(sequence, true)].map(([shotId, items]) => [shotId, { shotId, instanceIds: items.map(item => item.id), silenced: !items.some(item => active.has(item.trackId)) }]));
}

/**
 * HOW LOUD THE CUT PLAYS A SHOT'S OWN SOUND (owner decision A.3, 2026-11-23): an item's gain times its track's, 0 where the
 * Mixer mutes or solos its track out, as the preview's sampler and the master's mix read it (fades, joins and ducking
 * aside). `sourceSeconds` is a time in the take: the item that plays that moment decides (a split shot can be half kept);
 * before its In or after its Out, the loudest of the shot's items. Its line on A5 counts as its sound. Null when the cut
 * plays the shot without its sound, or not at all.
 */
export function editShotSoundLevel(sequence: EditSequence, shotId: string, sourceSeconds?: number): number | null {
  const tracks = new Map(sequence.tracks.map(track => [track.id, track])), active = editActiveTrackIds(sequence.tracks);
  const sources = new Map(sequence.sources.map(source => [source.id, source]));
  const items = [...shotSoundItems(sequence, false).get(shotId) ?? [], ...shotSoundItems(sequence, true).get(shotId) ?? []];
  if (!items.length) return null;
  const level = (item: EditInstance) => active.has(item.trackId) ? item.gain * (tracks.get(item.trackId)?.gain ?? 0) : 0;
  const playing = sourceSeconds === undefined ? undefined : items.find(item => {
    const source = sources.get(item.sourceId);
    return !!source && sourceSeconds >= item.inFrame * source.fpsDenominator / source.fpsNumerator && sourceSeconds < item.outFrame * source.fpsDenominator / source.fpsNumerator;
  });
  return playing ? level(playing) : Math.max(...items.map(level));
}

/** The take the cut plays for a shot (its first instance there), to say when it is not the shot's own take. */
export function editShotCutTake(sequence: EditSequence, shotId: string): EditSource | null {
  const takes = new Map(sequence.sources.filter(source => source.kind === "video" && source.shotId === shotId).map(source => [source.id, source]));
  const first = [...sequence.instances].filter(instance => takes.has(instance.sourceId)).sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id))[0];
  return first ? takes.get(first.sourceId)! : null;
}

/** What a Listen press plays: the take the cut froze for the shot's sound, from its first item's In to the last one's Out. */
export interface EditShotAudition {
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly clipRunId: string | null;
  readonly fromSeconds: number;
  readonly toSeconds: number;
  /** It is the shot's line, on A5 · Dialogue. */
  readonly line: boolean;
}
/**
 * LISTEN (owner decision A.3, 2026-11-23): a muted sound is still the clip's, so the artist can hear it before keeping it.
 * The press plays the exact take the cut froze, over the stretch its sound items play, at full level whatever its level in
 * the cut is, and writes nothing. Its clip sound when it has any, else its line. Null when the cut plays the shot silent.
 */
export function editShotSoundAudition(sequence: EditSequence, shotId: string): EditShotAudition | null {
  const clip = shotSoundItems(sequence, false).get(shotId) ?? [], line = shotSoundItems(sequence, true).get(shotId) ?? [];
  const items = clip.length ? clip : line, first = items[0], source = first ? sequence.sources.find(row => row.id === first.sourceId) : undefined;
  if (!first || !source) return null;
  const same = items.filter(item => item.sourceId === source.id), seconds = (frame: number) => frame * source.fpsDenominator / source.fpsNumerator;
  return { ref: source.ref, sha256: source.sha256, clipRunId: source.clipRunId, fromSeconds: seconds(Math.min(...same.map(item => item.inFrame))),
    toSeconds: seconds(Math.max(...same.map(item => item.outFrame))), line: !clip.length };
}

/**
 * THE KEEP OR MUTE BATCH for these shots' sound (`null`: every clip's): one `update` of `gain` per item that changes, 0 to
 * mute and 1 to keep a muted one. Said in words instead of sent: a shot the cut plays without its sound, an item on a
 * locked track, nothing to change, and more items than one edit carries. A line on A5 · Dialogue is never in the batch:
 * neither Mute all nor Keep all reaches it, and a shot whose only sound is its line is told where its level is.
 */
export function editClipSoundBatch(sequence: EditSequence, shotIds: readonly string[] | null, keep: boolean): { readonly commands: EditSequenceCommand[] } | { readonly refusal: string } {
  const byShot = clipSoundItems(sequence), every = shotIds === null;
  const items = every ? [...byShot.values()].flat() : [...new Set(shotIds)].flatMap(id => byShot.get(id) ?? []);
  const lines = shotIds !== null && shotIds.some(id => editClipLines(sequence).has(id));
  if (!items.length) return { refusal: every ? "The cut plays no clip's own sound." : lines ? "This shot's sound in the cut is its line, on A5 · Dialogue: its level is that track's and its own, set on the Edit lens, never Keep or Mute."
    : "The cut plays this shot without its own sound, so there is none to keep or mute. Its sound goes back in on the Edit lens." };
  const changing = items.filter(item => keep ? item.gain === 0 : item.gain !== 0);
  if (!changing.length) return { refusal: keep ? `${every ? "Every clip's" : "Its"} sound is already kept in the cut.` : `${every ? "Every clip's" : "Its"} sound is already muted in the cut.` };
  const locked = new Set(sequence.tracks.filter(track => track.locked).map(track => track.id));
  const held = changing.find(item => locked.has(item.trackId));
  if (held) return { refusal: `${sequence.tracks.find(track => track.id === held.trackId)!.label} is locked in the cut. Unlock it in the cut's Mixer (Lens, then Edit) first.` };
  if (changing.length > EDIT_SEQUENCE_COMMAND_LIMIT) return { refusal: `That changes ${changing.length} sound items, and one edit carries at most ${EDIT_SEQUENCE_COMMAND_LIMIT}. ${keep ? "Keep" : "Mute"} them a shot at a time${keep ? "" : ", or mute the A1 track in the cut's Mixer"}.` };
  return { commands: changing.map((item): EditSequenceCommand => ({ kind: "update", instanceId: item.id, patch: { gain: keep ? 1 : 0 } })) };
}
