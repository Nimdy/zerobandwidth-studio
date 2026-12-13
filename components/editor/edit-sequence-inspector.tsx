"use client";

import { useEffect, useRef, useState } from "react";
import { Button, CONTROL_SURFACE, PANEL_2, PanelTitle, Segmented, Select } from "@/components/ui/primitives";
import { EDIT_RETIME_MAX_REPEAT, planEditSequence, type EditFit, type EditInstance, type EditPlanEntry, type EditSequence, type EditSequenceCommand, type EditSequencePlan } from "@/lib/projects/edit-sequence";
import { editJoinKind, editJoinLimits, editSpineTrackId, editTakeIsWhole, editTakeSpeaksLine, editTakeSwapCommands, editTakeSwapSoundWords, editTransitionCommands, importedEditSource, type EditJoinKind } from "@/lib/projects/edit-sequence-updates";
import type { EditSourceCandidate, EditSourceImport } from "@/lib/projects/edit-sequence-state";
import type { Shot } from "@/lib/projects/types";
import { EDIT_AI_UNAVAILABLE, type EditAiOperationId } from "@/lib/projects/edit-ai-operations";
import { cn } from "@/lib/utils";
import { directorConversationRequestId as editSequenceId } from "@/components/director/use-director-conversation";

/** The commands owner, with the takes the same edit imports (one request, one history entry). */
export type EditCommandsOwner = (commands: EditSequenceCommand[], label: string, imports?: readonly EditSourceImport[]) => Promise<boolean>;

export function EditSequenceInspector({ sequence, selectedId, selectionPart = "clip", frame, busy, linkedEdits, candidates = [], shots = [], onCommands, onAiOperation }: {
  sequence: EditSequence; selectedId: string | null; frame: number; busy: boolean; linkedEdits: boolean;
  selectionPart?: "clip" | "transition";
  /** The project's source bin: other takes of the selected clip's shot can be used in its place. */
  candidates?: readonly EditSourceCandidate[];
  /** The shots, to say which take is each shot's own. */
  shots?: readonly Pick<Shot, "id" | "index" | "label" | "clip" | "clipRunId" | "voiceLine">[];
  onCommands: EditCommandsOwner;
  /** Open an AI operation's popover on a spine clip (P7): each one shows its cost and words before its one press. */
  onAiOperation?: (op: EditAiOperationId, instanceId: string) => void;
}) {
  const instance = sequence.instances.find(row => row.id === selectedId);
  const source = sequence.sources.find(row => row.id === instance?.sourceId);
  const track = sequence.tracks.find(row => row.id === instance?.trackId);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [secondsDraft, setSecondsDraft] = useState<Record<string, { value: string; clock: number }>>({});
  const [ripple, setRipple] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const priorId = useRef<string | undefined>(undefined);
  const draftSource = useRef<{ instance: EditInstance; trackGain: number } | null>(null);
  useEffect(() => {
    if (priorId.current === instance?.id && dirty) return;
    priorId.current = instance?.id; setDirty(false);
    draftSource.current = instance && track ? { instance, trackGain: track.gain } : null;
    setError(null); setRipple(false); setSecondsDraft({});
    setDraft(instance ? Object.fromEntries(Object.entries({ startFrame: instance.startFrame, trackId: instance.trackId,
      inFrame: instance.inFrame, outFrame: instance.outFrame, holdFrames: instance.holdFrames,
      fadeInFrames: instance.fadeInFrames, fadeOutFrames: instance.fadeOutFrames, gain: instance.gain, opacity: instance.opacity,
      x: instance.transform?.x ?? 0, y: instance.transform?.y ?? 0,
      width: instance.transform?.width ?? sequence.width, height: instance.transform?.height ?? sequence.height,
      overlapFrames: instance.overlapFrames ?? 0, trackGain: track?.gain ?? 1, trackLabel: track?.label ?? "" }).map(([key, value]) => [key, String(value)])) : {});
  }, [instance, sequence.width, sequence.height, track, dirty]);
  if (!instance || !source || !track) return <aside aria-label="Sequence instance inspector" className={cn(PANEL_2, "sequence-inspector p-4 text-xs")}>
    <PanelTitle>Your cut</PanelTitle><p className="mt-3 text-sm font-medium">{sequence.name}</p><p className="mt-1 text-muted">{sequence.width} × {sequence.height} · {sequence.fps} fps</p>
    <div className="mt-6 space-y-3 text-muted"><p>Select a picture or sound clip to shape its range, position and fades.</p><p>Drag an edge to trim. Drag a clip to move it between matching tracks.</p><p>Select a dissolve on the timeline to change its overlap.</p></div>
  </aside>;
  const video = track.kind === "video";
  const plan = planEditSequence(sequence);
  const entry = plan.tracks.flatMap(row => row.entries).find(row => row.instance.id === instance.id)!;
  const peers = linkedEdits && instance.linkedId ? sequence.instances.filter(row => row.linkedId === instance.linkedId) : [instance];
  const hasLinked = !!instance.linkedId && sequence.instances.some(row => row.id !== instance.id && row.linkedId === instance.linkedId);
  const disabled = busy || peers.some(row => sequence.tracks.find(candidate => candidate.id === row.trackId)?.locked);
  const staleDraft = dirty && !!draftSource.current && (JSON.stringify(draftSource.current.instance) !== JSON.stringify(instance) || draftSource.current.trackGain !== track.gain);
  function secondsFrames(key: string, value: string, clock: number) {
    const frames = Math.round(Number(value) * clock);
    if (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0 || !Number.isSafeInteger(frames)) throw new Error(`Enter a valid ${key} in seconds.`);
    return frames;
  }
  const number = (key: string) => {
    const pending = secondsDraft[key];
    if (pending) return secondsFrames(key, pending.value, pending.clock);
    if (!draft[key]?.trim() || !Number.isFinite(Number(draft[key]))) throw new Error(`Enter a valid ${key}.`);
    return Number(draft[key]);
  };
  const input = (key: string, label: string, step = 1) => <label className="space-y-1 text-2xs text-muted" key={key}>{label}
    <input aria-label={label} className={cn(CONTROL_SURFACE, "block w-full p-1.5 text-xs text-fg")} type="number" step={step} value={draft[key] ?? ""} disabled={disabled}
      onChange={event => changeDraft(key, event.target.value)} />
  </label>;
  function clearSecondsDraft(key: string) {
    setSecondsDraft(current => { const next = { ...current }; delete next[key]; return next; });
  }
  function changeDraft(key: string, value: string) {
    setDirty(true); setDraft(current => ({ ...current, [key]: value })); clearSecondsDraft(key);
  }
  function commitSeconds(key: string) {
    const pending = secondsDraft[key];
    if (!pending) return;
    try {
      const frames = secondsFrames(key, pending.value, pending.clock);
      setDraft(current => ({ ...current, [key]: String(frames) })); clearSecondsDraft(key); setError(null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Enter valid seconds."); }
  }
  const seconds = (key: string, label: string, clock: number, max?: number) => <label className="block space-y-1 text-xs text-muted">{label}
    <div className="flex items-center gap-2"><input aria-label={label} className={cn(CONTROL_SURFACE, "min-w-0 flex-1 p-2 text-sm text-fg")} type="text" inputMode="decimal" max={max}
      value={secondsDraft[key]?.value ?? (draft[key] === "" ? "" : Number((Number(draft[key] ?? 0) / clock).toFixed(6)))} disabled={disabled}
      onChange={event => { setDirty(true); setError(null); setSecondsDraft(current => ({ ...current, [key]: { value: event.target.value, clock } })); }}
      onBlur={() => commitSeconds(key)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); commitSeconds(key); } }} /><span className="text-2xs">sec</span></div>
  </label>;
  const slider = (key: string, label: string, max: number, step: number, display: string) => <label className="block space-y-1.5 text-xs"><span className="flex justify-between gap-2"><span className="text-muted">{label}</span><span className="tabular-nums">{display}</span></span>
    <input aria-label={label} className="w-full accent-accent" type="range" min={0} max={max} step={step} disabled={disabled} value={draft[key] ?? "0"} onChange={event => changeDraft(key, event.target.value)} />
  </label>;
  async function apply() {
    if (!instance || !track || !source) return;
    try {
      setError(null);
      if (staleDraft) throw new Error("This clip changed while you were editing. Your draft is still here; reload clip settings before applying a new change.");
      const commands: EditSequenceCommand[] = [];
      if ((number("inFrame") !== instance.inFrame || number("outFrame") !== instance.outFrame) && peers.some(peer => { const other = sequence.sources.find(row => row.id === peer.sourceId)!; return other.fpsNumerator * source.fpsDenominator !== source.fpsNumerator * other.fpsDenominator; })) throw new Error("These linked instances have different source clocks. Unlink edits to change their ranges separately.");
      const changed: Partial<EditInstance> = {};
      for (const key of ["inFrame", "outFrame", "holdFrames", "fadeInFrames", "fadeOutFrames", "gain", "opacity"] as const) {
        if ((!video && (key === "holdFrames" || key === "opacity")) || number(key) === instance[key]) continue;
        Object.assign(changed, { [key]: number(key) });
      }
      const transform = { x: number("x"), y: number("y"), width: number("width"), height: number("height") };
      if (video && (transform.x !== (instance.transform?.x ?? 0) || transform.y !== (instance.transform?.y ?? 0)
        || transform.width !== (instance.transform?.width ?? sequence.width) || transform.height !== (instance.transform?.height ?? sequence.height))) Object.assign(changed, { transform });
      for (const peer of peers) {
        const peerVideo = sequence.tracks.find(row => row.id === peer.trackId)?.kind === "video";
        const { holdFrames, opacity, transform: placement, ...soundPatch } = changed;
        const patch = { ...(peerVideo ? changed : soundPatch),
          ...(changed.inFrame === undefined ? {} : { inFrame: peer.inFrame + changed.inFrame - instance.inFrame }),
          ...(changed.outFrame === undefined ? {} : { outFrame: peer.outFrame + changed.outFrame - instance.outFrame }) };
        if (Object.keys(patch).length) commands.push({ kind: "update", instanceId: peer.id, patch });
        if (number("startFrame") !== instance.startFrame || peer.id === instance.id && draft.trackId !== instance.trackId) commands.push({ kind: "move", instanceId: peer.id, startFrame: peer.startFrame + number("startFrame") - instance.startFrame,
          ...(peer.id === instance.id ? { trackId: draft.trackId } : {}) });
        if (number("overlapFrames") !== (instance.overlapFrames ?? 0)) commands.push({ kind: "set-overlap", instanceId: peer.id, frames: number("overlapFrames") });
      }
      if (!commands.length || await onCommands(commands, peers.length > 1 ? "Edit linked instances" : "Edit instance")) setDirty(false);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The instance edit could not be applied."); }
  }
  async function applyTrackGain() {
    const basis = draftSource.current;
    if (!track || !basis) return;
    try {
      setError(null);
      if (staleDraft) throw new Error("This clip changed while you were editing. Your draft is still here; reload clip settings before applying a new change.");
      const gain = number("trackGain");
      const saved = await onCommands([{ kind: "track-settings", trackId: track.id, patch: { gain } }], "Change track gain");
      if (saved && draftSource.current === basis) {
        // Acknowledge only this track field. Other clip and seconds drafts are
        // still unsaved, and a later selection has its own independent basis.
        draftSource.current = { ...basis, trackGain: gain };
        setDraft(current => ({ ...current }));
      }
    } catch (failure) {
      if (draftSource.current === basis) setError(failure instanceof Error ? failure.message : "The track gain could not be applied.");
    }
  }
  async function split() {
    await onCommands(peers.map(peer => ({ kind: "split", instanceId: peer.id, atFrame: frame, newId: editSequenceId() })), peers.length > 1 ? "Split linked instances" : "Split instance");
  }
  async function duplicate() {
    if (!instance) return;
    const startFrame = instance.startFrame;
    const linkedId = peers.length > 1 ? editSequenceId() : undefined;
    const values = peers.map(peer => {
      const { linkedId: originalLink, ...copy } = peer;
      return { kind: "insert" as const, instance: { ...copy, id: editSequenceId(), startFrame: plan.durationFrames + peer.startFrame - startFrame,
        overlapFrames: 0, ...(linkedId ? { linkedId } : {}) } };
    });
    await onCommands(values, peers.length > 1 ? "Duplicate linked clips at end" : "Duplicate clip at end");
  }
  const nativeClock = source.fpsNumerator / source.fpsDenominator;
  return <aside aria-label="Sequence instance inspector" data-inspector-kind={selectionPart === "transition" ? "transition" : video ? "video" : "audio"} className={cn(PANEL_2, "sequence-inspector min-w-0 text-xs")}>
    <div className="sequence-inspector-heading"><span className={cn("text-2xs font-medium", video ? "text-accent" : "text-good")}>{selectionPart === "transition" ? "Dissolve" : video ? "Picture" : "Sound"} · {track.label}</span>
      <PanelTitle className="mt-1 line-clamp-2" title={source.label}>{source.label}</PanelTitle></div>
    <div className="sequence-inspector-body space-y-4 p-3">
    {staleDraft && <div className="space-y-2 rounded border border-warm/40 p-2 text-warm"><p>This clip has a newer saved edit. Review its settings before applying your draft.</p>
      <Button size="sm" onClick={() => setDirty(false)}>Reload clip settings</Button></div>}
    {selectionPart === "transition" ? <div className="space-y-3"><p className="text-muted">Blend into this clip using its earlier source footage. The dissolve ends at the cut.</p>
      {seconds("overlapFrames", "Dissolve duration", sequence.fps)}<p className="text-2xs text-muted">The outgoing clip must meet this cut, and the source must have enough earlier footage.</p>
      <JoinTools key={`join:${instance.id}`} plan={plan} entry={entry} fps={sequence.fps} busy={disabled} linkedEdits={linkedEdits} onCommands={onCommands} onBridge={instance.trackId === editSpineTrackId(sequence) ? onAiOperation : undefined} />
    </div> : <>
    <ClipTools key={`tools:${instance.id}`} sequence={sequence} plan={plan} entry={entry} busy={disabled} linkedEdits={linkedEdits} candidates={candidates} shots={shots} onCommands={onCommands} onAiOperation={onAiOperation} />
    <fieldset className="space-y-3"><legend className="mb-2 text-xs font-semibold">Trim</legend>
      {slider("inFrame", "Trim start", Math.max(0, Number(draft.outFrame) - 1), 1, `${(Number(draft.inFrame ?? 0) / nativeClock).toFixed(3)}s`)}
      {slider("outFrame", "Trim end", source.frameCount, 1, `${(Number(draft.outFrame ?? 0) / nativeClock).toFixed(3)}s`)}
    </fieldset>
    <fieldset className="space-y-2"><legend className="mb-2 text-xs font-semibold">Position</legend>
      {seconds("startFrame", "Start in movie", sequence.fps)}
    <label className="block space-y-1 text-xs text-muted">Track<Select aria-label="Instance track" value={draft.trackId ?? instance.trackId} disabled={disabled}
      onChange={event => { setDirty(true); setDraft(current => ({ ...current, trackId: event.target.value })); }}>
      {sequence.tracks.filter(row => row.kind === track.kind).map(row => <option key={row.id} value={row.id}>{row.label}{row.locked ? " · locked" : ""}</option>)}
    </Select></label></fieldset>
    <fieldset className="space-y-3"><legend className="mb-2 text-xs font-semibold">Fade</legend>
      {slider("fadeInFrames", "Fade in", Math.max(120, entry.endFrame - entry.startFrame), 1, `${(Number(draft.fadeInFrames ?? 0) / sequence.fps).toFixed(3)}s`)}
      {slider("fadeOutFrames", "Fade out", Math.max(120, entry.endFrame - entry.startFrame), 1, `${(Number(draft.fadeOutFrames ?? 0) / sequence.fps).toFixed(3)}s`)}
    </fieldset>
    {!video && <fieldset className="space-y-3"><legend className="mb-2 text-xs font-semibold">Volume</legend>
      {slider("gain", "Clip volume", Math.max(2, Number(draft.gain)), 0.01, `${Math.round(Number(draft.gain ?? 1) * 100)}%`)}
      <details><summary className="focusable cursor-pointer text-muted">Track mix</summary><div className="mt-3 space-y-3">
        {slider("trackGain", "Track volume", Math.max(2, Number(draft.trackGain)), 0.01, `${Math.round(Number(draft.trackGain ?? 1) * 100)}%`)}
        <Button size="sm" disabled={busy || staleDraft} onClick={() => void applyTrackGain()}>Apply track gain</Button>
      </div></details>
    </fieldset>}
    {video && <details><summary className="focusable cursor-pointer text-xs font-semibold">Picture placement and hold</summary><div className="mt-3 space-y-3">
      {slider("opacity", "Opacity", 1, 0.01, `${Math.round(Number(draft.opacity ?? 1) * 100)}%`)}
      {seconds("holdFrames", "Hold last picture", sequence.fps)}
      <div className="grid grid-cols-2 gap-2">{input("x", "Picture X")}{input("y", "Picture Y")}{input("width", "Picture width")}{input("height", "Picture height")}</div>
    </div></details>}
    <details><summary className="focusable cursor-pointer text-xs font-semibold">Dissolve into this clip</summary><div className="mt-3">{seconds("overlapFrames", "Dissolve duration", sequence.fps)}</div></details>
    </>}
    {hasLinked && <p className="text-2xs text-muted">{linkedEdits ? "Linked picture and sound edit together." : "Link edits is off; this clip edits independently."}</p>}
    <details><summary className="focusable cursor-pointer text-muted">Advanced · exact frames and source</summary>
      <div className="mt-3 grid grid-cols-2 gap-2">{input("inFrame", source.kind === "audio" ? "Source In sample" : "Source In frame")}{input("outFrame", source.kind === "audio" ? "Source Out sample" : "Source Out frame")}
        {input("startFrame", "Start on sequence frame")}{video && input("holdFrames", "Hold output frames")}{input("fadeInFrames", "Fade in output frames")}{input("fadeOutFrames", "Fade out output frames")}
        {input("overlapFrames", "Incoming overlap frames")}{input("gain", "Instance audio gain", 0.05)}{video && input("opacity", "Picture opacity", 0.05)}{input("trackGain", "Track audio gain", 0.05)}
      </div><p className="mt-3 text-2xs text-muted">Source clock {source.fpsNumerator}/{source.fpsDenominator} · {source.frameCount} {source.kind === "audio" ? "samples" : "frames"}. Out is exclusive. Holds repeat the final retained picture; sound stops at Out.</p>
      <p className="mt-3 break-all text-2xs text-muted">Instance {instance.id}<br />Source Run {source.clipRunId ?? "legacy / uploaded"}<br />SHA-256 {source.sha256}</p>
    </details>
    <label className="flex items-center gap-2"><input aria-label="Ripple this track" type="checkbox" checked={ripple} disabled={disabled} onChange={event => setRipple(event.target.checked)} />Ripple this track when deleting</label>
    {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
    <div className="sequence-inspector-actions space-y-2 p-3">
      <Button size="sm" className="w-full" variant="primary" disabled={disabled || !dirty} onClick={() => void apply()}>Apply instance edit</Button>
      <div className="grid grid-cols-2 gap-2"><Button size="sm" disabled={disabled || frame <= entry.startFrame || frame >= entry.endFrame} onClick={() => void split()}>Split at playhead</Button>
        <Button size="sm" title="Place an independent copy at the end of the movie" disabled={disabled} onClick={() => void duplicate()}>Duplicate</Button></div>
      <Button size="sm" className="w-full" variant="danger" disabled={disabled} onClick={() => void onCommands(peers.map(peer => ({ kind: "delete", instanceId: peer.id, ripple })), peers.length > 1 ? "Delete linked instances" : "Delete instance")}>Remove {peers.length > 1 ? "linked clips" : "clip"}</Button>
    </div>
  </aside>;
}

const SPEEDS = [1, 2, 3, 4, 5, EDIT_RETIME_MAX_REPEAT] as const;
const speedWords = (repeat: number) => repeat === 1 ? "100 %" : `${Number((100 / repeat).toFixed(1))} %`;
const FIT_OPTIONS = [{ id: "ripple" as const, label: "Ripple the cut" }, { id: "keep-length" as const, label: "Keep its length" }];

/**
 * THE CLIP'S OWN EDITS (spec §3 "Pick", §4.4 "Retime in the cut", P5): another take of its shot in its place, its speed
 * by repeating frames, and the transition into it. Each is one labelled press that sends one exact command batch; the
 * choice of ripple or keeping the cut's length is the artist's, defaulting to ripple on the spine.
 */
function ClipTools({ sequence, plan, entry, busy, linkedEdits, candidates, shots, onCommands, onAiOperation }: {
  sequence: EditSequence; plan: EditSequencePlan; entry: EditPlanEntry; busy: boolean; linkedEdits: boolean;
  candidates: readonly EditSourceCandidate[]; shots: readonly Pick<Shot, "id" | "index" | "label" | "clip" | "clipRunId" | "voiceLine">[];
  onCommands: EditCommandsOwner;
  onAiOperation?: (op: EditAiOperationId, instanceId: string) => void;
}) {
  const instance = entry.instance, source = entry.source, onSpine = instance.trackId === editSpineTrackId(sequence);
  const video = sequence.tracks.find(row => row.id === instance.trackId)?.kind === "video";
  const [repeat, setRepeat] = useState(String(instance.retimeRepeat ?? 1));
  const [fit, setFit] = useState<EditFit>(onSpine ? "ripple" : "keep-length");
  const [take, setTake] = useState("");
  const shot = source.shotId ? shots.find(row => row.id === source.shotId) ?? null : null;
  /* The shot's takes: those this sequence already froze, then the source bin's others. */
  const frozen = sequence.sources.filter(row => row.kind === "video" && row.shotId && row.shotId === source.shotId);
  const binned = candidates.filter(row => row.kind === "video" && row.shotId && row.shotId === source.shotId && !importedEditSource(sequence, row));
  const own = (ref: { filename: string; subfolder: string; type: string }, run: string | null) => !!shot?.clip && shot.clip.filename === ref.filename && shot.clip.subfolder === ref.subfolder && run === (shot.clipRunId ?? null);
  const options = [
    ...frozen.map(row => ({ value: `source:${row.id}`, label: `${row.label}${row.id === source.id ? " · plays here now" : ""}${own(row.ref, row.clipRunId) ? " · the shot's take" : ""}` })),
    ...binned.map(row => ({ value: `bin:${row.key}`, label: `${row.label}${own(row.ref, row.takeRunId) ? " · the shot's take" : ""}` })),
  ];
  const chosen = take || options.find(option => option.value !== `source:${source.id}` && option.label.includes("the shot's take"))?.value || "";
  async function useTake() {
    if (!chosen || chosen === `source:${source.id}`) return;
    const imports: EditSourceImport[] = [];
    let sourceId = chosen.slice("source:".length), runId = frozen.find(row => row.id === sourceId)?.clipRunId ?? null;
    let ref = frozen.find(row => row.id === sourceId)?.ref ?? null;
    if (chosen.startsWith("bin:")) {
      const row = binned.find(entry => entry.key === chosen.slice("bin:".length));
      sourceId = editSequenceId(); imports.push({ sourceKey: chosen.slice("bin:".length), sourceId });
      runId = row?.takeRunId ?? null; ref = row?.ref ?? null;
    }
    /* Its new sound comes in muted until kept, or plays on A5 when the take speaks the shot's line (owner decision A). A
       multi-shot piece is already cut to its shot, so it enters whole. */
    const swap = editTakeSwapCommands(sequence, [{ instanceId: instance.id, sourceId, fit, linked: linkedEdits && !!instance.linkedId, speaks: editTakeSpeaksLine(shot?.voiceLine, runId),
      whole: editTakeIsWhole(candidates, source.shotId, ref, runId) }]);
    const sound = editTakeSwapSoundWords(swap.sound);
    await onCommands(swap.commands, `Use another take in the cut${sound ? `; ${sound}` : ""}`, imports);
  }
  return <div className="space-y-4" data-clip-tools="">
    {video && options.length > 1 && <fieldset className="space-y-2" data-clip-take="">
      <legend className="mb-2 text-xs font-semibold">Take</legend>
      <Select aria-label="Take to use in the cut" value={chosen} disabled={busy} onChange={event => setTake(event.target.value)}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </Select>
      <Segmented label="When the takes differ in length" size="xs" value={fit} onChange={setFit} options={FIT_OPTIONS} />
      <Button size="sm" className="w-full" disabled={busy || !chosen || chosen === `source:${source.id}`} onClick={() => void useTake()}>Use in the cut</Button>
      <p className="text-2xs text-muted">{fit === "ripple" ? "Same In; what follows moves by the difference." : "The cut keeps this length: a shorter take holds its last frame, a longer one is trimmed."} Its earlier take stays in Sources.{linkedEdits && instance.linkedId ? " Its new sound comes in muted until you keep it; a take that speaks the shot's line plays on A5 · Dialogue." : ""}</p>
    </fieldset>}
    {video && <fieldset className="space-y-2" data-clip-speed="">
      <legend className="mb-2 text-xs font-semibold">Speed <span className="font-normal text-muted">· retime by repeating frames, no GPU</span></legend>
      <Select aria-label="Clip speed" value={repeat} disabled={busy} onChange={event => setRepeat(event.target.value)}>
        {SPEEDS.map(value => <option key={value} value={value}>{speedWords(value)}{value > 1 ? ` · each frame ${value}×` : ""}</option>)}
      </Select>
      <Segmented label="Retime fit" size="xs" value={fit} onChange={setFit} options={FIT_OPTIONS} />
      <Button size="sm" className="w-full" disabled={busy || Number(repeat) === (instance.retimeRepeat ?? 1)} onClick={() => void onCommands([{ kind: "retime", instanceId: instance.id, repeat: Number(repeat), fit }], `Retime to ${speedWords(Number(repeat))}`)}>Retime to {speedWords(Number(repeat))}</Button>
      <p className="text-2xs text-muted">Picture only: its sound keeps its own speed.{shot && onSpine && onAiOperation ? " Smooth slow motion is a new take:" : ""}</p>
      {shot && onSpine && onAiOperation && <Button size="xs" variant="ghost" className="w-full justify-start" title="A new take on the slow-motion lane (DGX Spark): its cost and words are shown before the press"
        onClick={() => onAiOperation("slow-motion", instance.id)}>Smooth slow motion… <span className="ml-auto text-3xs text-muted">a new take · GPU</span></Button>}
    </fieldset>}
    <JoinTools plan={plan} entry={entry} fps={sequence.fps} busy={busy} linkedEdits={linkedEdits} onCommands={onCommands} onBridge={onSpine ? onAiOperation : undefined} />
    {video && onSpine && shot && onAiOperation && <AiTakeTools instanceId={instance.id} onAiOperation={onAiOperation} />}
  </div>;
}

/**
 * THE AI OPERATIONS ON A SHOT'S CLIP (spec §4.4, P7): each opens its popover, which shows its words, lane and cost before
 * its one press; every result is a new take that reaches the cut through "Newer take". Range Retake and Extend are listed
 * as not in the product, with the working alternative, and have no press.
 */
function AiTakeTools({ instanceId, onAiOperation }: { instanceId: string; onAiOperation: (op: EditAiOperationId, instanceId: string) => void }) {
  const ops: readonly { readonly op: EditAiOperationId; readonly label: string; readonly title: string }[] = [
    { op: "land", label: "Land on…", title: "Set how far the view travels by a picture: the take ends on the next shot's still (DGX Spark)" },
    { op: "effects", label: "Effects…", title: "The seven clip effects on this shot's take, each a candidate you choose to use (DGX Spark)" },
    { op: "new-take", label: "New take…", title: "The whole shot again with a new seed, a longer take, this take carried on past its end (DGX Spark), or the last frame held" },
  ];
  return <fieldset className="space-y-2" data-ai-take-tools="">
    <legend className="mb-2 text-xs font-semibold">New takes <span className="font-normal text-muted">· each opens with its cost first</span></legend>
    <div className="flex flex-wrap gap-1">{ops.map(row => <Button key={row.op} size="xs" title={row.title} onClick={() => onAiOperation(row.op, instanceId)}>{row.label}</Button>)}</div>
    <ul className="space-y-0.5 text-2xs text-muted" aria-label="Not in the product">{EDIT_AI_UNAVAILABLE.map(row => <li key={row.id} data-ai-unavailable={row.id}>
      <span className="text-fg/70 line-through decoration-muted/60">{row.label}</span> · not in the product · instead: {row.instead}</li>)}</ul>
  </fieldset>;
}

/** The transition INTO a clip (spec §4.3): a cut, a dissolve over the take's real handle, or a dip to black; on the spine, a bridge. */
function JoinTools({ plan, entry, fps, busy, linkedEdits, onCommands, onBridge }: {
  plan: EditSequencePlan; entry: EditPlanEntry; fps: number; busy: boolean; linkedEdits: boolean; onCommands: EditCommandsOwner;
  /** Open the bridge popover on the clip that meets this one's head (P7). */
  onBridge?: (op: EditAiOperationId, instanceId: string) => void;
}) {
  const current = editJoinKind(plan, entry.instance.id), limits = editJoinLimits(plan, entry.instance.id);
  const group = plan.tracks.find(row => row.track.id === entry.instance.trackId)?.entries ?? [];
  const outgoing = group[group.indexOf(entry) - 1];
  const [kind, setKind] = useState<EditJoinKind>(current.kind);
  const [frames, setFrames] = useState(String(current.frames || Math.min(12, limits?.maxDissolveFrames || 12)));
  if (!limits || limits.previousFrames === null) return <p className="text-2xs text-muted" data-join-tools="none">Nothing meets this clip's head, so it opens on a cut.</p>;
  const count = Number(frames), length = entry.endFrame - entry.startFrame;
  const valid = Number.isSafeInteger(count) && count > 0;
  const reason = kind === "dissolve" && count > limits.maxDissolveFrames ? `Up to ${limits.maxDissolveFrames} f: the take has ${limits.handleFrames} f before its In and the clip before runs ${limits.previousFrames} f.`
    : kind === "dip" && (Math.floor(count / 2) > length || count - Math.floor(count / 2) > limits.previousFrames) ? "A dip fades out the clip before and in this one, half each; both must be that long."
    : null;
  const same = kind === current.kind && (kind === "cut" || count === current.frames);
  return <fieldset className="space-y-2" data-join-tools={current.kind}>
    <legend className="mb-2 text-xs font-semibold">Into this clip <span className="font-normal text-muted">· now {current.kind === "cut" ? "a cut" : `${current.kind === "dip" ? "a dip to black" : "a dissolve"} of ${current.frames} f`}</span></legend>
    <Segmented label="Transition into this clip" size="xs" value={kind} onChange={setKind} options={[{ id: "cut", label: "Cut" }, { id: "dissolve", label: "Dissolve" }, { id: "dip", label: "Dip to black" }]} />
    {kind !== "cut" && <label className="flex items-center gap-2 text-2xs text-muted">Frames<input aria-label="Transition frames" type="number" min={1} step={1} value={frames} disabled={busy} className={cn(CONTROL_SURFACE, "w-20 p-1 text-xs text-fg")} onChange={event => setFrames(event.target.value)} />
      <span>{(count / fps || 0).toFixed(2)} s{kind === "dissolve" ? ` · up to ${limits.maxDissolveFrames} f` : ""}</span></label>}
    {reason && <p className="text-2xs text-warm">{reason}</p>}
    <Button size="sm" className="w-full" disabled={busy || same || (kind !== "cut" && (!valid || !!reason))}
      onClick={() => void onCommands(editTransitionCommands(plan, entry.instance.id, kind, kind === "cut" ? 0 : count, linkedEdits), kind === "cut" ? "Make a cut" : kind === "dissolve" ? `Dissolve ${count} f` : `Dip to black ${count} f`)}>
      {kind === "cut" ? "Make it a cut" : kind === "dissolve" ? `Dissolve over ${valid ? count : "…"} f` : `Dip to black over ${valid ? count : "…"} f`}</Button>
    {onBridge && outgoing && outgoing.endFrame === entry.startFrame && outgoing.source.shotId && <Button size="xs" variant="ghost" className="w-full justify-start" data-bridge-from={outgoing.instance.id}
      title="A new take of the clip before this one that ends exactly on this shot's still (DGX Spark, same scene only): said before the press whether it is continuous"
      onClick={() => onBridge("bridge", outgoing.instance.id)}>Bridge into this clip… <span className="ml-auto text-3xs text-muted">a new take · GPU</span></Button>}
  </fieldset>;
}
