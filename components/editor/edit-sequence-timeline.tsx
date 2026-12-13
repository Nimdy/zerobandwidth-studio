"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { ACCENT_WASH, Button, CONTROL_SURFACE, PANEL_2, PanelTitle } from "@/components/ui/primitives";
import { timelineEditRetainedFrames } from "@/lib/projects/timeline-edit";
import { applyEditSequenceCommand, editTitleSpans, planEditSequence, type EditInstance, type EditSequence, type EditSequenceCommand, type EditSequencePlan, type EditPlanEntry, type EditSource, type EditTitle } from "@/lib/projects/edit-sequence";
import { editSpineTrackId, editTimelineOpeningLane, editTimelineOpeningScroll, type EditCutRibbon } from "@/lib/projects/edit-sequence-updates";
import { editMediaUrl, editSpriteCell, editSpriteLayout } from "@/lib/projects/edit-media";
import { EDIT_TITLE_STYLES } from "@/lib/projects/edit-titles";
import { shortcutFor, shortcutTyping, type ShortcutAction } from "@/lib/projects/workspace-shortcuts";
import { cn } from "@/lib/utils";
import { directorConversationRequestId as editSequenceId } from "@/components/director/use-director-conversation";
import { sourceThumbnailFrames } from "@/components/editor/use-source-thumbnails";
import { useEditPeaks, type EditSourcePeaks } from "@/components/editor/use-edit-media";
import { WaveformShape, waveformLevels } from "@/components/editor/waveform";

/**
 * A CLIP'S WAVEFORM FROM THE SERVER'S PEAKS (P6, spec §4.5), drawn over exactly the part of the source the clip plays, at
 * the clip's own gain (the drawing is `waveform.tsx`'s, shared with the Film editor's A1 · Clip sound). A clip at gain 0 is
 * drawn at full level and faint, and says Muted (owner decision A, 2026-11-23): a new cut starts each clip's generated sound
 * muted, and a flat line would read as a take with no sound.
 */
function Waveform({ entry, peaks }: { entry: EditPlanEntry; peaks?: EditSourcePeaks }) {
  if (!peaks) return <span className="text-2xs opacity-60">{entry.source.hasAudio || entry.source.kind === "audio" ? "Reading the waveform…" : "No source audio"}</span>;
  const native = entry.source.fpsDenominator / entry.source.fpsNumerator, from = entry.instance.inFrame * native, to = entry.instance.outFrame * native, columns = 96;
  const muted = entry.instance.gain === 0;
  return <div data-waveform-muted={muted ? "" : undefined} className="relative">
    <div className={cn(muted && "opacity-30")}><WaveformShape level={waveformLevels(peaks, from, to, columns, muted ? 1 : entry.instance.gain)} sha256={entry.source.sha256} /></div>
    {muted && <span className="absolute inset-0 grid place-items-center text-2xs font-semibold uppercase tracking-[0.12em]">Muted</span>}
  </div>;
}

/** A picture clip's filmstrip from its sprite (P6): one tile per ~cell width, each the native frame at that place in the clip. */
function SpriteStrip({ entry, projectId, pixels }: { entry: EditPlanEntry; projectId: string; pixels: number }) {
  const layout = editSpriteLayout(entry.source.frameCount), tiles = Math.max(1, Math.min(24, Math.round(pixels / 96)));
  const url = editMediaUrl(projectId, entry.source.sha256, "sprite");
  return <div aria-hidden data-sprite-strip={tiles} className="sequence-filmstrip pointer-events-none absolute inset-0 flex">
    {Array.from({ length: tiles }, (_, at) => {
      const local = Math.round((entry.endFrame - entry.startFrame) * (at + 0.5) / tiles), retained = Math.min(entry.retainedFrames - 1, local);
      const nativeFrame = Math.min(entry.instance.outFrame - 1, entry.instance.inFrame + Math.floor(retained * entry.edit.source.fpsNumerator / (entry.edit.outputFps * entry.edit.source.fpsDenominator)));
      const cell = editSpriteCell(layout, nativeFrame), column = cell.cell % layout.columns, row = Math.floor(cell.cell / layout.columns);
      return <span key={at} data-source-frame={cell.frame} className="h-full min-w-0 flex-1 bg-black" style={{ backgroundImage: `url(${url})`, backgroundSize: `${layout.columns * 100}% ${layout.rows * 100}%`,
        backgroundPosition: `${layout.columns > 1 ? column / (layout.columns - 1) * 100 : 0}% ${layout.rows > 1 ? row / (layout.rows - 1) * 100 : 0}%` }} />;
    })}
  </div>;
}

/** The timeline's tools (spec §4.2 and §5.1): each one is a key, and each says what a drag will do. */
export type EditTimelineTool = "select" | "blade" | "ripple" | "roll" | "slip" | "slide" | "position";
const TOOLS: readonly { readonly id: EditTimelineTool; readonly key: string; readonly glyph: string; readonly name: string; readonly aria: string; readonly does: string }[] = [
  { id: "select", key: "V", glyph: "↖", name: "Select", aria: "Select and trim tool", does: "Select · on the picture track an edge ripples, a cut rolls and a clip moves to another cut · elsewhere edges trim" },
  { id: "blade", key: "B", glyph: "✂", name: "Blade", aria: "Blade split tool", does: "Blade · click a clip to cut it there · V returns to Select" },
  { id: "ripple", key: "R", glyph: "⇥", name: "Ripple", aria: "Ripple trim tool", does: "Ripple · drag an edge; everything after it follows" },
  { id: "roll", key: "N", glyph: "⇹", name: "Roll", aria: "Roll trim tool", does: "Roll · drag a cut between two clips; the cut length stays" },
  { id: "slip", key: "Y", glyph: "⇆", name: "Slip", aria: "Slip tool", does: "Slip · drag a clip to show another stretch of its take in the same place" },
  { id: "slide", key: "U", glyph: "⇄", name: "Slide", aria: "Slide tool", does: "Slide · drag a clip; the clips either side give or take the frames" },
  { id: "position", key: "P", glyph: "✥", name: "Position", aria: "Position tool", does: "Position · free placement and plain trims; refused where clips would collide" },
];
const TOOL_KEYS: Partial<Record<ShortcutAction, EditTimelineTool>> = { "tool-select": "select", "tool-blade": "blade", "tool-ripple": "ripple", "tool-roll": "roll", "tool-slip": "slip", "tool-slide": "slide", "tool-position": "position" };

type Mode = "move" | "in" | "out" | "ripple-in" | "ripple-out" | "roll" | "slip" | "slide" | "rearrange";
const MODE_WORDS: Readonly<Record<Mode, string>> = { move: "Position", in: "Trim In", out: "Trim Out", "ripple-in": "Ripple In", "ripple-out": "Ripple Out", roll: "Roll", slip: "Slip", slide: "Slide", rearrange: "Move to another cut" };

/** One side of the trim monitor: the exact native frame of a frozen source (spec §4.2, the two-up). */
export interface EditTrimFrame { readonly source: EditSource; readonly frame: number; readonly label: string }
export interface EditTrimView { readonly caption: string; readonly left: EditTrimFrame | null; readonly right: EditTrimFrame | null }

function meeting(plan: EditSequencePlan, entry: EditPlanEntry, side: -1 | 1): EditPlanEntry | null {
  const group = plan.tracks.find(row => row.track.id === entry.instance.trackId)?.entries ?? [];
  const other = group[group.indexOf(entry) + side];
  if (!other) return null;
  return side === 1 ? other.startFrame === entry.endFrame ? other : null : other.endFrame === entry.startFrame ? other : null;
}
const frameOf = (source: EditSource | undefined, frame: number, label: string): EditTrimFrame | null => source ? { source, frame, label } : null;
/** What the two-up shows for a draft: the frames either side of the edit as the draft would play them. */
function trimViewFor(sequence: EditSequence, commands: readonly EditSequenceCommand[], mode: Mode, id: string, outgoingId: string | null): EditTrimView | null {
  let draft: EditSequence;
  try { draft = commands.reduce(applyEditSequenceCommand, sequence); } catch { return null; }
  const plan = planEditSequence(draft), entries = plan.tracks.flatMap(row => row.entries);
  const find = (instanceId: string | null) => entries.find(entry => entry.instance.id === instanceId) ?? null;
  const last = (entry: EditPlanEntry | null, label: string) => entry ? frameOf(entry.source, entry.instance.outFrame - 1, label) : null;
  const first = (entry: EditPlanEntry | null, label: string) => entry ? frameOf(entry.source, entry.instance.inFrame, label) : null;
  const own = find(mode === "roll" ? outgoingId : id);
  if (!own) return null;
  const words = `${MODE_WORDS[mode]} · ${own.source.label}`;
  switch (mode) {
    case "ripple-out": case "out": case "roll": return { caption: words, left: last(own, "Out"), right: first(meeting(plan, own, 1), "Next In") };
    case "ripple-in": case "in": return { caption: words, left: last(meeting(plan, own, -1), "Previous Out"), right: first(own, "In") };
    case "slip": return { caption: words, left: first(own, "In"), right: last(own, "Out") };
    case "slide": return { caption: words, left: last(meeting(plan, own, -1), "Previous Out") ?? first(own, "In"), right: first(meeting(plan, own, 1), "Next In") ?? last(own, "Out") };
    default: return null;
  }
}

export function EditSequenceTimeline({ sequence, plan, frame, selectedId, busy, beatGrid, linkedEdits, thumbnails = {}, ribbons, marks, keyboard = false, onLinkedEdits, onFrame, onSelect, onPreview, onCommands, onTrim, onBridgeCut,
  projectId, beats, onSkim, selectedTitleId = null, onSelectTitle, toolbarExtra }: {
  sequence: EditSequence; plan: EditSequencePlan; frame: number; selectedId: string | null; busy: boolean;
  beatGrid?: { bpm: number; offsetSeconds: number };
  /** P6: the project, for each frozen source's server peaks and sprite. */
  projectId?: string;
  /** P6: the song's beats (typed or measured) as output frames: snap targets, drawn on the ruler and the music track. */
  beats?: readonly number[];
  /** P6: the take's frame under the pointer, for the monitor to skim; null when the pointer leaves. */
  onSkim?: (skim: { readonly source: EditSource; readonly nativeFrame: number; readonly label: string } | null) => void;
  selectedTitleId?: string | null;
  onSelectTitle?: (id: string) => void;
  /** P6: the Titles, Mixer and Cut to the beat presses, beside the tools. */
  toolbarExtra?: ReactNode;
  linkedEdits: boolean; onLinkedEdits: (value: boolean) => void;
  thumbnails?: Record<string, readonly string[]>;
  /** The scenes the spine plays, riding above the tracks (spec §4.1); absent where no plan names them. */
  ribbons?: readonly EditCutRibbon[];
  /** The sequence's own In and Out marks, in output frames. */
  marks?: { readonly in: number | null; readonly out: number | null };
  /** Answer the timeline's own keys from the shortcut registry (the mounted Edit surface does; a bare timeline does not). */
  keyboard?: boolean;
  onFrame: (frame: number) => void; onSelect: (id: string, part?: "clip" | "transition") => void;
  onPreview: (commands: EditSequenceCommand[] | null) => void;
  onCommands: (commands: EditSequenceCommand[], label: string) => Promise<boolean>;
  /** The trim monitor's two frames while an edge, cut or clip is dragged; null when the drag ends. */
  onTrim?: (view: EditTrimView | null) => void;
  /** P7: a bridge pressed or dropped on a cut of the picture track opens its popover for the outgoing clip. */
  onBridgeCut?: (outgoingId: string) => void;
}) {
  const [pps, setPps] = useState(70);
  const [snap, setSnap] = useState(true);
  const [snapFrame, setSnapFrame] = useState<number | null>(null);
  const [tool, setTool] = useState<EditTimelineTool>("select");
  const [error, setError] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ frame: number; label: string } | null>(null);
  const [live, setLive] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const autoFit = useRef(true);
  const gesture = useRef<{ id: string; mode: Mode; x: number; y: number; grab: number; pointer: number; entry: EditPlanEntry; outgoing: EditPlanEntry | null; peers: EditPlanEntry[]; commands: EditSequenceCommand[] } | null>(null);
  const titleGesture = useRef<{ title: EditTitle; part: "body" | "in" | "out"; x: number; pointer: number; startFrame: number; commands: EditSequenceCommand[] } | null>(null);
  const peaks = useEditPeaks(projectId, sequence.sources);
  const titleSpans = editTitleSpans(sequence);
  /* The beats drawn: every one at least four pixels from the last drawn, so a zoomed-out grid stays a grid. */
  const beatMarks: number[] = [];
  for (const beat of beats ?? []) if (beat <= Math.max(sequence.fps, plan.durationFrames) && (!beatMarks.length || (beat - beatMarks[beatMarks.length - 1]) / sequence.fps * pps >= 4)) beatMarks.push(beat);
  const duration = Math.max(sequence.fps, plan.durationFrames);
  const width = Math.max(320, duration / sequence.fps * pps + 32);
  const ticks = Array.from({ length: Math.ceil(duration / sequence.fps) + 1 }, (_, i) => i).filter(i => i % Math.max(1, Math.ceil(80 / pps)) === 0);
  const spine = editSpineTrackId(sequence);
  const visibleTracks = [...plan.tracks].sort((a, b) => a.track.kind === b.track.kind
    ? a.track.kind === "video" ? b.track.order - a.track.order : a.track.order - b.track.order
    : a.track.kind === "video" ? -1 : 1);
  const toolInfo = TOOLS.find(row => row.id === tool)!;
  /* The tracks open at the spine when everything above it is empty (editTimelineOpeningLane); once, and never after the
     artist's own scroll: the first placement settles it, as does a clip above the spine at opening. */
  const lanes = useRef<HTMLDivElement | null>(null), opening = useRef(false);
  const openingLane = editTimelineOpeningLane(visibleTracks.map(({ track, entries }) => ({ id: track.id, empty: !entries.length })), spine);
  useEffect(() => {
    const viewport = lanes.current;
    if (opening.current || !viewport) return;
    if (!openingLane) { opening.current = true; return; }
    const place = () => {
      const lane = opening.current ? null : viewport.querySelector(`[data-editor-track="${CSS.escape(openingLane)}"]`);
      const top = lane ? editTimelineOpeningScroll({ scrollTop: viewport.scrollTop, scrollHeight: viewport.scrollHeight, clientHeight: viewport.clientHeight, top: viewport.getBoundingClientRect().top }, lane.getBoundingClientRect().top) : null;
      if (top === null) return;
      opening.current = true; viewport.scrollTop = top;
    };
    place();
    if (opening.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place); observer.observe(viewport);
    return () => observer.disconnect();
  }, [openingLane]);
  useEffect(() => {
    const fit = () => { if (autoFit.current && scroll.current?.clientWidth) setPps(Math.max(2, (scroll.current.clientWidth - 32) / (duration / sequence.fps))); };
    fit(); const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    if (scroll.current) observer?.observe(scroll.current);
    return () => observer?.disconnect();
  }, [duration, sequence.fps]);
  function linkedEntries(entry: EditPlanEntry) {
    return linkedEdits && entry.instance.linkedId ? plan.tracks.flatMap(row => row.entries).filter(row => row.instance.linkedId === entry.instance.linkedId) : [entry];
  }
  function snapped(value: number, exclude: string) {
    const rounded = Math.max(0, Math.round(value));
    if (!snap) { setSnapFrame(null); return rounded; }
    const group = linkedEdits ? sequence.instances.find(row => row.id === exclude)?.linkedId : undefined;
    const targets = [0, frame, ...plan.tracks.flatMap(row => row.entries.filter(entry => entry.instance.id !== exclude && (!group || entry.instance.linkedId !== group)).flatMap(entry => [entry.startFrame, entry.endFrame])),
      ...titleSpans.filter(span => span.title.id !== exclude).flatMap(span => [span.startFrame, span.endFrame])];
    /* P6: every beat the song has, typed or measured (spec §4.5); the typed grid alone when no list was given. */
    if (beats?.length) targets.push(...beats);
    else if (beatGrid && beatGrid.bpm > 0) {
      const seconds = rounded / sequence.fps, beat = Math.round((seconds - beatGrid.offsetSeconds) * beatGrid.bpm / 60);
      targets.push(Math.round((beatGrid.offsetSeconds + beat * 60 / beatGrid.bpm) * sequence.fps));
    }
    const nearest = targets.sort((a, b) => Math.abs(a - rounded) - Math.abs(b - rounded))[0];
    const matched = nearest >= 0 && Math.abs(nearest - rounded) * pps / sequence.fps <= 8;
    setSnapFrame(matched ? nearest : null);
    return matched ? nearest : rounded;
  }
  /** What a press on this part of this clip does with the current tool (spec §4.2's pointer zones). */
  function modeFor(entry: EditPlanEntry, part: "body" | "in" | "out"): Mode {
    const onSpine = entry.instance.trackId === spine;
    if (part === "body") return tool === "slip" ? "slip" : tool === "slide" ? "slide" : onSpine && tool !== "position" ? "rearrange" : "move";
    if (tool === "slip") return "slip";
    if (tool === "slide") return "slide";
    if (tool === "roll" && (part === "out" ? meeting(plan, entry, 1) : meeting(plan, entry, -1))) return "roll";
    if (tool === "ripple" || ((tool === "select" || tool === "roll") && onSpine)) return part === "in" ? "ripple-in" : "ripple-out";
    return part;
  }
  function start(event: PointerEvent<HTMLElement>, entry: EditPlanEntry, part: "body" | "in" | "out" | "cut") {
    event.stopPropagation();
    if (event.button !== 0 || busy || linkedEntries(entry).some(row => sequence.tracks.find(track => track.id === row.instance.trackId)?.locked)) return;
    if (tool === "blade" && part === "body") {
      const atFrame = entry.startFrame + Math.round((event.clientX - event.currentTarget.getBoundingClientRect().left) / pps * sequence.fps);
      onSelect(entry.instance.id); onFrame(atFrame);
      void onCommands(linkedEntries(entry).map(peer => ({ kind: "split", instanceId: peer.instance.id, atFrame, newId: editSequenceId() })), "Split at blade");
      return;
    }
    const mode: Mode = part === "cut" ? "roll" : modeFor(entry, part);
    const outgoing = mode === "roll" ? part === "in" ? meeting(plan, entry, -1) : entry : null;
    const rect = typeof event.currentTarget.getBoundingClientRect === "function" ? event.currentTarget.getBoundingClientRect() : null;
    setError(null);
    event.currentTarget.setPointerCapture(event.pointerId); onSelect(entry.instance.id);
    gesture.current = { id: entry.instance.id, mode, x: event.clientX, y: event.clientY, pointer: event.pointerId, entry, outgoing, peers: linkedEntries(entry), commands: [],
      grab: rect ? entry.startFrame + Math.round((event.clientX - rect.left) / pps * sequence.fps) : entry.startFrame };
    setLive(MODE_WORDS[mode]);
  }
  function move(event: PointerEvent<HTMLElement>) {
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 3) return;
    const { entry } = drag, instance = entry.instance;
    const delta = Math.round((event.clientX - drag.x) / pps * sequence.fps);
    const peers = drag.peers, linked = linkedEdits && peers.length > 1;
    const native = (clockEntry: EditPlanEntry, output: number) => Math.round(output * clockEntry.edit.source.fpsNumerator / (sequence.fps * clockEntry.edit.source.fpsDenominator));
    setDrop(null);
    if (drag.mode === "move") {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-editor-track]")?.dataset.editorTrack;
      const track = sequence.tracks.find(row => row.id === target);
      const shift = snapped(instance.startFrame + delta, instance.id) - instance.startFrame;
      drag.commands = peers.map(peer => ({ kind: "move", instanceId: peer.instance.id, startFrame: peer.instance.startFrame + shift,
        ...(peer.instance.id === instance.id && track && track.kind === sequence.tracks.find(row => row.id === instance.trackId)?.kind ? { trackId: track.id } : {}) }));
    } else if (drag.mode === "in" || drag.mode === "out") {
      if (peers.some(peer => peer.source.fpsNumerator * entry.source.fpsDenominator !== entry.source.fpsNumerator * peer.source.fpsDenominator)) {
        drag.commands = []; onPreview(null); setError("Linked sources have different native clocks. Turn off Link edits to trim them independently."); return;
      }
      const target = snapped((drag.mode === "in" ? entry.startFrame : entry.endFrame) + delta, instance.id);
      const outputDelta = target - (drag.mode === "in" ? entry.startFrame : entry.endFrame);
      const nativeDelta = Math.round(outputDelta * entry.source.fpsNumerator / (sequence.fps * entry.source.fpsDenominator));
      if (drag.mode === "out") drag.commands = peers.map(peer => ({ kind: "update", instanceId: peer.instance.id, patch: { outFrame: peer.instance.outFrame + nativeDelta } }));
      else {
        drag.commands = peers.flatMap(peer => {
          const inFrame = peer.instance.inFrame + nativeDelta;
          const nextRetained = inFrame >= 0 && inFrame < peer.instance.outFrame ? timelineEditRetainedFrames({ ...peer.edit, inFrame }) : peer.retainedFrames;
          const placement = { kind: "move" as const, instanceId: peer.instance.id, startFrame: peer.instance.startFrame + peer.retainedFrames - nextRetained };
          const range = { kind: "update" as const, instanceId: peer.instance.id, patch: { inFrame } };
          return nativeDelta < 0 ? [placement, range] : [range, placement];
        });
      }
    } else if (drag.mode === "ripple-out") {
      const frames = native(entry, snapped(entry.endFrame + delta, instance.id) - entry.endFrame);
      drag.commands = frames ? [{ kind: "ripple-trim", instanceId: instance.id, edge: "out", frames, linked }] : [];
    } else if (drag.mode === "ripple-in") {
      const frames = native(entry, delta);
      drag.commands = frames ? [{ kind: "ripple-trim", instanceId: instance.id, edge: "in", frames, linked }] : [];
    } else if (drag.mode === "roll") {
      const outgoing = drag.outgoing ?? entry, cut = outgoing.endFrame;
      const frames = native(outgoing, snapped(cut + delta, outgoing.instance.id) - cut);
      drag.commands = frames ? [{ kind: "roll", instanceId: outgoing.instance.id, frames, linked: linkedEdits && !!outgoing.instance.linkedId }] : [];
    } else if (drag.mode === "slip") {
      const frames = -native(entry, delta);
      drag.commands = frames ? [{ kind: "slip", instanceId: instance.id, frames, linked }] : [];
    } else if (drag.mode === "slide") {
      const frames = snapped(entry.startFrame + delta, instance.id) - entry.startFrame;
      drag.commands = frames ? [{ kind: "slide", instanceId: instance.id, frames, linked }] : [];
    } else {
      /* The magnetic spine: a clip dropped on the picture track goes to the nearest cut, never into a gap or over another. */
      const pointer = drag.grab + delta;
      const others = (plan.tracks.find(row => row.track.id === instance.trackId)?.entries ?? []).filter(row => row.instance.id !== instance.id);
      const before = others.find(row => (row.startFrame + row.endFrame) / 2 > pointer) ?? null;
      const ownNext = meeting(plan, entry, 1) ?? (plan.tracks.find(row => row.track.id === instance.trackId)?.entries ?? []).find(row => row.startFrame >= entry.endFrame) ?? null;
      const same = (before?.instance.id ?? null) === (ownNext?.instance.id ?? null);
      drag.commands = same ? [] : [{ kind: "rearrange", instanceId: instance.id, beforeId: before?.instance.id ?? null, linked }];
      setDrop(same ? null : { frame: before ? before.startFrame : others.reduce((end, row) => Math.max(end, row.endFrame), 0), label: before ? `before ${before.source.label}` : "at the end" });
    }
    onPreview(drag.commands);
    onTrim?.(drag.commands.length ? trimViewFor(sequence, drag.commands, drag.mode, instance.id, drag.outgoing?.instance.id ?? null) : null);
  }
  function finish(event: PointerEvent<HTMLElement>, cancel = false) {
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    gesture.current = null; onPreview(null); onTrim?.(null);
    setSnapFrame(null); setDrop(null); setLive(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!cancel && drag.commands.length) void onCommands(drag.commands, drag.mode === "move" ? "Move instance" : drag.mode === "in" || drag.mode === "out" ? "Trim instance" : MODE_WORDS[drag.mode]);
  }
  /*
   * A TITLE ON ITS TRACK (P6): drag its body to move it, an edge to change where it starts or ends, snapped like a clip.
   * Each drag is one `title` command; an anchored title keeps its clip and moves its offset.
   */
  function titleStart(event: PointerEvent<HTMLElement>, span: { title: EditTitle; startFrame: number }, part: "body" | "in" | "out") {
    event.stopPropagation();
    if (event.button !== 0 || busy || sequence.tracks.find(track => track.id === span.title.trackId)?.locked) return;
    onSelectTitle?.(span.title.id);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    titleGesture.current = { title: span.title, part, x: event.clientX, pointer: event.pointerId, startFrame: span.startFrame, commands: [] };
    setLive(part === "body" ? "Move title" : "Trim title");
  }
  function titleMove(event: PointerEvent<HTMLElement>) {
    const drag = titleGesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    const delta = Math.round((event.clientX - drag.x) / pps * sequence.fps), title = drag.title, end = drag.startFrame + title.durationFrames;
    let start = drag.startFrame, duration = title.durationFrames;
    if (drag.part === "body") start = snapped(drag.startFrame + delta, title.id);
    else if (drag.part === "in") { start = Math.min(end - 1, snapped(drag.startFrame + delta, title.id)); duration = end - start; }
    else duration = Math.max(1, snapped(end + delta, title.id) - drag.startFrame);
    const fade = title.fadeFrames && title.fadeFrames * 2 > duration ? { fadeFrames: Math.floor(duration / 2) } : {};
    const moved: EditTitle = { ...title, startFrame: start, durationFrames: duration, ...fade, ...(title.anchor ? { anchor: { ...title.anchor, offsetFrames: title.anchor.offsetFrames + start - drag.startFrame } } : {}) };
    drag.commands = start === drag.startFrame && duration === title.durationFrames ? [] : [{ kind: "title", title: moved }];
    onPreview(drag.commands.length ? drag.commands : null);
  }
  function titleFinish(event: PointerEvent<HTMLElement>, cancel = false) {
    const drag = titleGesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    titleGesture.current = null; onPreview(null); setSnapFrame(null); setLive(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!cancel && drag.commands.length) void onCommands(drag.commands, drag.part === "body" ? "Move title" : "Trim title");
  }
  /* SKIMMING (spec §4.7): the pointer over a picture clip names the take's native frame under it; the monitor shows it. */
  function skimAt(event: PointerEvent<HTMLElement>, entry: EditPlanEntry) {
    if (!onSkim || gesture.current || event.buttons) return;
    const rect = typeof event.currentTarget.getBoundingClientRect === "function" ? event.currentTarget.getBoundingClientRect() : null;
    if (!rect || !rect.width) return;
    const local = Math.max(0, Math.min(entry.retainedFrames - 1, Math.floor((event.clientX - rect.left) / rect.width * (entry.endFrame - entry.startFrame))));
    const nativeFrame = Math.min(entry.instance.outFrame - 1, entry.instance.inFrame + Math.floor(local * entry.edit.source.fpsNumerator / (sequence.fps * entry.edit.source.fpsDenominator)));
    onSkim({ source: entry.source, nativeFrame, label: entry.source.label });
  }
  function scrub(event: PointerEvent<HTMLElement>) {
    if ((event.button !== 0 && !event.currentTarget.hasPointerCapture(event.pointerId)) || gesture.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    onFrame(Math.max(0, Math.min(duration - 1, Math.round((event.clientX - event.currentTarget.getBoundingClientRect().left) / pps * sequence.fps))));
  }
  function fadeDrawing(entry: EditPlanEntry, side: "in" | "out") {
    const frames = side === "in" ? entry.instance.fadeInFrames : entry.instance.fadeOutFrames;
    const offset = (side === "in" ? entry.instance.fadeInOffsetFrames : entry.instance.fadeOutOffsetFrames) ?? 0;
    const span = Math.min(entry.endFrame - entry.startFrame, Math.max(0, frames - offset));
    if (!span) return null;
    // Ordinary fade curves retain their original position after a split. The
    // fragment may contain only part of a ramp, or none of that ramp at all.
    const weight = (value: number) => Math.max(0, Math.min(1, value / frames));
    const start = 100 * (1 - weight(side === "in" ? offset : span + offset));
    const end = 100 * (1 - weight(side === "in" ? span + offset : offset));
    return <svg key={side} aria-label={`${side === "in" ? "Fade in" : "Fade out"} ${span} frames`} className="pointer-events-none absolute inset-y-0 h-full"
      style={{ width: span / sequence.fps * pps, [side === "in" ? "left" : "right"]: 0 }} viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d={`M0,0 L100,0 L100,${end} L0,${start} Z`} fill="rgba(0,0,0,.65)" />
      <path d={`M0,${start} L100,${end}`} stroke="rgba(255,255,255,.85)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" fill="none" />
    </svg>;
  }
  const selected = plan.tracks.flatMap(row => row.entries).find(row => row.instance.id === selectedId);
  const selectedRef = useRef(selected); selectedRef.current = selected;
  /* THE TIMELINE'S OWN KEYS, read from the one shortcut table: tools, snap, link, zoom, split, lift and ripple delete. */
  const keyActions = useRef<Partial<Record<ShortcutAction, () => void>>>({});
  keyActions.current = {
    snap: () => setSnap(value => !value),
    link: () => onLinkedEdits(!linkedEdits),
    "zoom-in": () => { autoFit.current = false; setPps(value => Math.min(600, value * 1.4)); },
    "zoom-out": () => { autoFit.current = false; setPps(value => Math.max(2, value / 1.4)); },
    "zoom-fit": () => { autoFit.current = true; setPps(Math.max(2, ((scroll.current?.clientWidth ?? 800) - 32) / (duration / sequence.fps))); },
    split: () => { const row = selectedRef.current; if (row && !busy && frame > row.startFrame && frame < row.endFrame) void onCommands(linkedEntries(row).map(peer => ({ kind: "split", instanceId: peer.instance.id, atFrame: frame, newId: editSequenceId() })), "Split at playhead"); },
    lift: () => { const row = selectedRef.current; if (row && !busy) void onCommands(linkedEntries(row).map(peer => ({ kind: "delete", instanceId: peer.instance.id, ripple: false })), "Lift"); },
    "ripple-delete": () => { const row = selectedRef.current; if (row && !busy) void onCommands(linkedEntries(row).map(peer => ({ kind: "delete", instanceId: peer.instance.id, ripple: true })), "Ripple delete"); },
  };
  useEffect(() => {
    if (!keyboard || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || shortcutTyping(event.target)) return;
      const hit = shortcutFor(event, ["cut"]);
      if (!hit) return;
      const next = TOOL_KEYS[hit.action], run = keyActions.current[hit.action];
      if (!next && !run) return;
      event.preventDefault();
      if (next) setTool(next); else run!();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyboard]);
  const cuts = plan.tracks.flatMap(({ track, entries }) => entries.flatMap((entry, index) => {
    const next = entries[index + 1];
    return next && next.startFrame === entry.endFrame && !track.locked ? [{ track, outgoing: entry, incoming: next }] : [];
  }));
  const handles = selected ? {
    head: Math.min(selected.instance.inFrame * selected.edit.source.fpsDenominator * sequence.fps / selected.edit.source.fpsNumerator, sequence.fps * 4),
    headFrames: selected.instance.inFrame,
    tailFrames: selected.source.frameCount - selected.instance.outFrame,
    tail: Math.min((selected.source.frameCount - selected.instance.outFrame) * selected.edit.source.fpsDenominator * sequence.fps / selected.edit.source.fpsNumerator, sequence.fps * 4),
  } : null;
  return <section aria-label="Multitrack sequence timeline" data-timeline-tool={tool} className={cn(PANEL_2, "sequence-timeline zb-ed-timeline min-w-0 overflow-hidden")}>
    <div className="sequence-timeline-toolbar flex flex-wrap items-center gap-2 border-b border-line px-2 py-1"><PanelTitle>Timeline</PanelTitle>
      <div role="toolbar" aria-label="Timeline tools" className="zb-ed-tools flex items-center gap-0.5 rounded-md p-0.5">
        {TOOLS.map(row => <Button key={row.id} size="sm" variant="ghost" selected={tool === row.id} aria-pressed={tool === row.id} aria-label={row.aria} title={`${row.does} (${row.key})`}
          className="zb-ed-tool gap-1 px-1.5" onClick={() => setTool(row.id)}><span aria-hidden className="text-sm leading-none">{row.glyph}</span><kbd aria-hidden className="font-mono text-3xs text-muted">{row.key}</kbd></Button>)}
      </div>
      <Button size="sm" variant="ghost" disabled={busy || !selected || frame <= selected.startFrame || frame >= selected.endFrame} title="Split the selected clip at the playhead (⌘K)" onClick={() => {
        if (selected) void onCommands(linkedEntries(selected).map(peer => ({ kind: "split", instanceId: peer.instance.id, atFrame: frame, newId: editSequenceId() })), "Split at playhead");
      }}>Split selected</Button>
      {toolbarExtra}
      <label className="flex items-center gap-1 text-2xs" title="Link picture and sound (⌘L). Unlinked, a roll moves only the picture's cut: a J or L cut."><input aria-label="Link picture and sound edits" type="checkbox" checked={linkedEdits} onChange={event => onLinkedEdits(event.target.checked)} />Link edits</label>
      <label className="ml-auto flex items-center gap-1 text-2xs" title="Snap to cuts, the playhead and beats (S)"><input aria-label="Snap to cuts playhead and beats" type="checkbox" checked={snap} onChange={event => setSnap(event.target.checked)} />Snap</label>
      <Button size="sm" aria-label="Zoom out sequence" title="Zoom out (−)" onClick={() => { autoFit.current = false; setPps(value => Math.max(2, value / 1.4)); }}>−</Button>
      <Button size="sm" aria-label="Zoom in sequence" title="Zoom in (=)" onClick={() => { autoFit.current = false; setPps(value => Math.min(600, value * 1.4)); }}>+</Button>
      <Button size="sm" title="Fit the whole cut (⌘0)" onClick={() => { autoFit.current = true; setPps(Math.max(2, ((scroll.current?.clientWidth ?? 800) - 32) / (duration / sequence.fps))); }}>Fit sequence</Button>
    </div>
    <div ref={lanes} className="sequence-track-viewport flex min-h-0 min-w-0 flex-1 overflow-y-auto" onScroll={() => { opening.current = true; }}>
      <div className="sequence-track-labels shrink-0 border-r border-line pt-7">
        {ribbons?.length ? <div data-track-kind="scenes" className="zb-ed-scene-label flex items-center border-t border-line px-2 text-3xs font-semibold uppercase tracking-widest text-muted">Scenes</div> : null}
        {visibleTracks.map(({ track }) => <div key={track.id} data-track-kind={track.kind} className="sequence-track-label border-t border-line px-2 py-1">
        <span className={cn("block truncate text-xs font-medium", track.kind === "video" ? "text-accent" : "text-good")} title={track.id === spine ? `${track.label} · the spine: shots butt end to end, deletes and trims ripple` : track.label}>{track.label}{track.id === spine ? <span aria-hidden className="ml-1 text-3xs text-muted">▣ spine</span> : null}</span><div className="flex gap-1">
          {([['muted', 'M'], ['solo', 'S'], ['locked', 'L']] as const).map(([setting, label]) => <Button size="xs" variant="chip" key={setting} selected={track[setting]} aria-label={`${track.label} ${setting}`} disabled={busy}
            onClick={() => void onCommands([{ kind: "track-settings", trackId: track.id, patch: { [setting]: !track[setting] } }], `${setting} ${track.label}`)}>{label}</Button>)}
        </div></div>)}</div>
      <div ref={scroll} className="min-w-0 flex-1 overflow-x-auto">
        <div className="relative" style={{ width }}>
          <div aria-label="Sequence time ruler" className="sequence-time-ruler relative cursor-crosshair bg-panel" onPointerDown={scrub}
            onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event); }}>
            {marks && (marks.in !== null || marks.out !== null) && <span aria-label={`Marked ${marks.in ?? 0} to ${marks.out ?? plan.durationFrames} frames`} data-sequence-marks=""
              className="zb-ed-marks pointer-events-none absolute inset-y-0" style={{ left: (marks.in ?? 0) / sequence.fps * pps, width: Math.max(2, ((marks.out ?? plan.durationFrames) - (marks.in ?? 0)) / sequence.fps * pps) }} />}
            {ticks.map(second => <span key={second} className="pointer-events-none absolute inset-y-0 border-l border-line pl-1 text-2xs text-muted" style={{ left: second * pps }}>{Math.floor(second / 60)}:{String(second % 60).padStart(2, '0')}</span>)}
            {beatMarks.map(beat => <span key={`beat:${beat}`} aria-hidden data-beat={beat} className="zb-aud-beat pointer-events-none absolute bottom-0 h-1.5 w-px" style={{ left: beat / sequence.fps * pps }} />)}
          </div>
          {ribbons?.length ? <div aria-label="Scenes in the cut" className="zb-ed-scene-lane relative border-t border-line">
            {ribbons.map(ribbon => <span key={`${ribbon.key}:${ribbon.startFrame}`} data-cut-scene={ribbon.key} title={`${ribbon.number !== null ? `Scene ${ribbon.number} · ` : ""}${ribbon.title} · ${ribbon.shots} shot${ribbon.shots === 1 ? "" : "s"} · ${((ribbon.endFrame - ribbon.startFrame) / sequence.fps).toFixed(1)} s`}
              className="zb-ed-scene absolute inset-y-1 flex min-w-0 items-center gap-1.5 overflow-hidden rounded px-2 text-2xs"
              style={{ left: ribbon.startFrame / sequence.fps * pps, width: Math.max(4, (ribbon.endFrame - ribbon.startFrame) / sequence.fps * pps - 2), "--sc": `var(--zb-ft-scene-${(ribbon.color % 5) + 1})` } as CSSProperties}>
              {ribbon.number !== null && <span className="font-mono text-3xs font-bold opacity-80">{ribbon.number}</span>}<span className="truncate font-semibold">{ribbon.title}</span></span>)}
          </div> : null}
          {visibleTracks.map(({ track, entries }) => <div data-editor-track={track.id} data-track-kind={track.kind} data-spine={track.id === spine ? "" : undefined} data-track-muted={track.muted ? "" : undefined} key={track.id} title={track.muted ? `${track.label} is muted: it does not play or export` : undefined} className={cn("sequence-track-lane relative border-t border-line bg-panel/40", track.muted && "opacity-40")}>
            {selected && handles && selected.instance.trackId === track.id && <>
              {handles.head > 0 && <span aria-hidden data-handle-ghost="head" title={`${handles.headFrames} native frames of the take before In`} className="zb-ed-ghost pointer-events-none absolute inset-y-2 flex items-center justify-start overflow-hidden rounded-l px-1 font-mono text-3xs"
                style={{ left: (selected.startFrame - handles.head) / sequence.fps * pps, width: handles.head / sequence.fps * pps }}>+{handles.headFrames}f</span>}
              {handles.tail > 0 && <span aria-hidden data-handle-ghost="tail" title={`${handles.tailFrames} native frames of the take after Out`} className="zb-ed-ghost pointer-events-none absolute inset-y-2 flex items-center justify-end overflow-hidden rounded-r px-1 font-mono text-3xs"
                style={{ left: selected.endFrame / sequence.fps * pps, width: handles.tail / sequence.fps * pps }}>+{handles.tailFrames}f</span>}
            </>}
            {entries.map(entry => <div key={entry.instance.id} role="button" tabIndex={0} data-editor-instance={entry.instance.id} aria-label={`${entry.source.label} instance on ${track.label}`} aria-pressed={selectedId === entry.instance.id}
              className={cn(CONTROL_SURFACE, "sequence-clip focusable absolute inset-y-1 overflow-hidden text-xs select-none", track.kind === "video" ? ACCENT_WASH : "bg-good/15 text-good", selectedId === entry.instance.id && "sequence-clip-selected", track.locked ? "cursor-not-allowed" : tool === "blade" ? "cursor-crosshair" : tool === "slip" || tool === "slide" ? "cursor-ew-resize" : "cursor-grab")}
              style={{ left: entry.startFrame / sequence.fps * pps, width: Math.max(5, (entry.endFrame - entry.startFrame) / sequence.fps * pps) }}
              onPointerDown={event => start(event, entry, "body")} onPointerMove={event => { move(event); if (track.kind === "video") skimAt(event, entry); }} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)}
              onPointerLeave={() => onSkim?.(null)}
              onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(entry.instance.id); } }}>
              {track.kind === "video" && projectId ? <SpriteStrip entry={entry} projectId={projectId} pixels={(entry.endFrame - entry.startFrame) / sequence.fps * pps} />
                : track.kind === "video" ? <div aria-hidden className="sequence-filmstrip pointer-events-none absolute inset-0 flex">{thumbnails[entry.source.sha256]?.map((picture, i) => {
                const nativeFrame = sourceThumbnailFrames(entry.source.frameCount)[i];
                return nativeFrame >= entry.instance.inFrame && nativeFrame < entry.instance.outFrame
                  ? <img key={i} src={picture} data-source-frame={nativeFrame} alt="" className="h-full min-w-0 flex-1 object-cover" draggable={false} /> : null;
              })}</div>
                : <div className="pointer-events-none absolute inset-x-2 bottom-0 opacity-70"><Waveform entry={entry} peaks={peaks[entry.source.sha256]} /></div>}
              <span className="sequence-clip-caption pointer-events-none absolute inset-x-0 top-0 truncate px-2 py-0.5 font-medium">{entry.source.label}</span>
              {fadeDrawing(entry, "in")}{fadeDrawing(entry, "out")}
              {(entry.instance.holdFrames > 0 || (entry.instance.overlapFrames ?? 0) > 0 || entry.instance.retimeRepeat) && <span className="pointer-events-none absolute bottom-0 right-1 text-2xs">{entry.instance.retimeRepeat ? `${Math.round(100 / entry.instance.retimeRepeat)} % ` : ""}{entry.instance.holdFrames ? `hold ${entry.instance.holdFrames}f` : ''}{entry.instance.overlapFrames ? ` join ${entry.instance.overlapFrames}f` : ''}</span>}
              <span role="slider" tabIndex={-1} aria-label={`Trim In ${entry.source.label}`} className="sequence-trim-handle absolute inset-y-0 left-0 w-2.5 cursor-ew-resize" onPointerDown={event => start(event, entry, "in")} onPointerMove={move} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} />
              <span role="slider" tabIndex={-1} aria-label={`Trim Out ${entry.source.label}`} className="sequence-trim-handle absolute inset-y-0 right-0 w-2.5 cursor-ew-resize" onPointerDown={event => start(event, entry, "out")} onPointerMove={move} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} />
            </div>)}
            {(tool === "select" || tool === "roll") && cuts.filter(cut => cut.track.id === track.id).map(({ outgoing, incoming }) => <span key={`roll:${outgoing.instance.id}`} role="slider" tabIndex={-1} data-editor-cut={outgoing.instance.id}
              aria-label={`Roll the cut between ${outgoing.source.label} and ${incoming.source.label}`} title="Drag to roll this cut: the outgoing Out and incoming In move together"
              className="zb-ed-roll absolute inset-y-0 z-20 w-2 -translate-x-1/2 cursor-col-resize" style={{ left: outgoing.endFrame / sequence.fps * pps }}
              onPointerDown={event => start(event, outgoing, "cut")} onPointerMove={move} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} />)}
            {onBridgeCut && track.id === spine && cuts.filter(cut => cut.track.id === track.id && cut.outgoing.source.shotId && cut.incoming.source.shotId).map(({ outgoing, incoming }) => <button type="button" key={`bridge:${outgoing.instance.id}`} data-bridge-cut={outgoing.instance.id}
              aria-label={`Bridge the cut between ${outgoing.source.label} and ${incoming.source.label}`} title="Bridge: a new take that ends on the next shot's still. Press, or drop the Bridge chip here; the popover says first whether it is continuous."
              className="zb-aiop-knob focusable absolute top-0.5 z-30 grid size-4 -translate-x-1/2 place-items-center rounded-full text-3xs leading-none" style={{ left: outgoing.endFrame / sequence.fps * pps }}
              onPointerDown={event => event.stopPropagation()} onClick={() => onBridgeCut(outgoing.instance.id)}
              onDragOver={event => { if (event.dataTransfer.types.includes("application/x-zb-aiop")) event.preventDefault(); }}
              onDrop={event => { if (event.dataTransfer.getData("application/x-zb-aiop") === "bridge") { event.preventDefault(); onBridgeCut(outgoing.instance.id); } }}><span aria-hidden>⟿</span></button>)}
            {entries.filter(entry => entry.prerollStartFrame < entry.startFrame).map(entry => <button type="button" key={`join:${entry.instance.id}`} data-editor-transition={entry.instance.id} aria-label={`Dissolve into ${entry.source.label}`} title={`Dissolve · ${entry.startFrame - entry.prerollStartFrame} frames`}
              className="sequence-transition focusable absolute inset-y-1 z-20 overflow-hidden border border-warm/70 text-warm" style={{ left: entry.prerollStartFrame / sequence.fps * pps, width: Math.max(8, (entry.startFrame - entry.prerollStartFrame) / sequence.fps * pps) }}
              onClick={() => { onSelect(entry.instance.id, "transition"); onFrame(entry.prerollStartFrame); }}><svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full"><path d="M0,0 L100,100 M0,100 L100,0" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg></button>)}
            {drop && track.id === spine && <span aria-hidden data-drop-frame={drop.frame} className="zb-ed-drop pointer-events-none absolute -top-1 -bottom-1 z-30 w-0.5" style={{ left: drop.frame / sequence.fps * pps }}>
              <span className="zb-ed-drop-tag absolute left-1 top-0 whitespace-nowrap rounded px-1.5 py-0.5 text-3xs font-semibold">Insert {drop.label}</span></span>}
            {track.id === "a2" && beatMarks.map(beat => <span key={`lane-beat:${beat}`} aria-hidden className="zb-aud-beat-line pointer-events-none absolute inset-y-0 w-px" style={{ left: beat / sequence.fps * pps }} />)}
            {track.kind === "video" && titleSpans.filter(span => span.title.trackId === track.id).map(span => <TitleBlock key={span.title.id} span={span} pps={pps} fps={sequence.fps} selected={selectedTitleId === span.title.id} locked={track.locked}
              onStart={titleStart} onMove={titleMove} onFinish={titleFinish} onSelect={() => onSelectTitle?.(span.title.id)} />)}
          </div>)}
          <div aria-hidden data-editor-playhead={frame} className="sequence-playhead pointer-events-none absolute inset-y-0 z-30" style={{ left: frame / sequence.fps * pps }}><span className="absolute -left-1.5 top-0 size-3 rotate-45 bg-accent" /></div>
          {snapFrame !== null && <div aria-hidden data-snap-frame={snapFrame} className="pointer-events-none absolute inset-y-0 z-20 border-l border-dashed border-warm" style={{ left: snapFrame / sequence.fps * pps }} />}
        </div>
      </div>
    </div>
    <div className="sequence-timeline-help flex items-center justify-between gap-3 border-t border-line px-2 text-muted"><p className="truncate">{toolInfo.does}</p><p role="status" className="shrink-0 text-warm">{live ? `${live}…` : snapFrame !== null ? `Snapped to ${snapFrame}f` : selected ? `${selected.source.label} selected` : "Select a clip"}</p></div>
    {error && <p role="alert" className="p-2 text-xs text-danger">{error}</p>}
  </section>;
}

/** A title on its picture track (P6): its kind, its words in its own colour, its edges to trim. Enter selects it. */
function TitleBlock({ span, pps, fps, selected, locked, onStart, onMove, onFinish, onSelect }: {
  span: { readonly title: EditTitle; readonly startFrame: number; readonly endFrame: number }; pps: number; fps: number; selected: boolean; locked: boolean;
  onStart: (event: PointerEvent<HTMLElement>, span: { title: EditTitle; startFrame: number }, part: "body" | "in" | "out") => void;
  onMove: (event: PointerEvent<HTMLElement>) => void; onFinish: (event: PointerEvent<HTMLElement>, cancel?: boolean) => void; onSelect: () => void;
}) {
  const title = span.title;
  return <div role="button" tabIndex={0} data-editor-title={title.id} aria-pressed={selected} aria-label={`${EDIT_TITLE_STYLES[title.kind].label} “${title.text.split("\n")[0]}”`}
    title={`${EDIT_TITLE_STYLES[title.kind].label} · ${((span.endFrame - span.startFrame) / fps).toFixed(2)} s${title.anchor ? " · travels with its clip" : ""}`}
    className={cn("zb-aud-title focusable absolute inset-y-1.5 z-10 flex min-w-0 items-center gap-1 overflow-hidden rounded px-1.5 text-2xs select-none", selected && "zb-aud-title-selected", locked ? "cursor-not-allowed" : "cursor-grab")}
    style={{ left: span.startFrame / fps * pps, width: Math.max(6, (span.endFrame - span.startFrame) / fps * pps), "--title-ink": title.color } as CSSProperties}
    onPointerDown={event => onStart(event, span, "body")} onPointerMove={onMove} onPointerUp={event => onFinish(event)} onPointerCancel={event => onFinish(event, true)}
    onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(); } }}>
    <span aria-hidden className="zb-aud-title-swatch size-2 shrink-0 rounded-sm" />
    <span aria-hidden className="shrink-0 font-mono text-3xs font-bold opacity-70">{title.kind === "caption" ? "CC" : title.kind === "lower-third" ? "L3" : title.kind === "end-card" ? "END" : "Tt"}</span>
    <span className="truncate font-medium">{title.text.split("\n")[0]}</span>
    {title.anchor && <span aria-hidden className="shrink-0 text-3xs opacity-60">⚓</span>}
    <span role="slider" tabIndex={-1} aria-label={`Trim the start of ${title.text.split("\n")[0]}`} className="absolute inset-y-0 left-0 w-2 cursor-ew-resize" onPointerDown={event => onStart(event, span, "in")} onPointerMove={onMove} onPointerUp={event => onFinish(event)} onPointerCancel={event => onFinish(event, true)} />
    <span role="slider" tabIndex={-1} aria-label={`Trim the end of ${title.text.split("\n")[0]}`} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize" onPointerDown={event => onStart(event, span, "out")} onPointerMove={onMove} onPointerUp={event => onFinish(event)} onPointerCancel={event => onFinish(event, true)} />
  </div>;
}

/** The new instance a source makes at a frame: the editor's insert, overwrite and source-bin press share it. */
export function sourceInstance(id: string, sourceId: string, trackId: string, startFrame: number, inFrame: number, outFrame: number, linkedId?: string): EditInstance {
  return { id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...(linkedId ? { linkedId } : {}) };
}
