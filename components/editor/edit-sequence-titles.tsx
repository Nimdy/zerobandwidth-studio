"use client";

import { useEffect, useState } from "react";
import { Button, CONTROL_SURFACE, PANEL_2, PanelTitle, SectionLabel, Select, Textarea } from "@/components/ui/primitives";
import { EditPopover } from "@/components/editor/edit-sequence-popover";
import { directorConversationRequestId as editSequenceId } from "@/components/director/use-director-conversation";
import { listVoices } from "@/lib/api-client";
import { EDIT_TITLE_KINDS, editTitleSpans, type EditSequence, type EditSequenceCommand, type EditSequencePlan, type EditTitle, type EditTitleKind } from "@/lib/projects/edit-sequence";
import { editSpineTrackId } from "@/lib/projects/edit-sequence-updates";
import { EDIT_TITLE_PLAIN, EDIT_TITLE_STYLES, editCaptionBatch, editTitleLuminance, editTitleTrackId, type EditCaptionRow, type EditTitleSwatch } from "@/lib/projects/edit-titles";
import type { Shot, Voice } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

type Commands = (commands: EditSequenceCommand[], label: string) => Promise<boolean>;

/** A box that reads against a colour: black under a light colour, the darkest palette colour (or black) under a dark one. */
function boxFor(color: string, palette: readonly EditTitleSwatch[]): string {
  const dark = [...palette].sort((a, b) => editTitleLuminance(a.hex) - editTitleLuminance(b.hex))[0]?.hex ?? "#000000";
  return editTitleLuminance(color) > 0.4 ? (editTitleLuminance(dark) < 0.2 ? dark : "#000000") : "#FFFFFF";
}

/**
 * TITLES ▸ (P6, spec §4.6): a title, a lower third or an end card in the look palette's colours, at the playhead (an end card
 * after the last clip), and captions from the voiced lines. Each press is one command batch in the cut's history.
 */
export function EditTitlesMenu({ sequence, plan, frame, busy, palette, paletteSource, shots, onCommands, onSelectTitle }: {
  sequence: EditSequence; plan: EditSequencePlan; frame: number; busy: boolean; palette: readonly EditTitleSwatch[]; paletteSource: "look" | "plain";
  shots: readonly Pick<Shot, "id" | "index" | "label" | "voiceLine">[]; onCommands: Commands; onSelectTitle: (id: string) => void;
}) {
  const trackId = editTitleTrackId(sequence), spine = editSpineTrackId(sequence), first = palette[0]?.hex ?? "#FFFFFF";
  const under = plan.tracks.find(row => row.track.id === spine)?.entries.find(entry => frame >= entry.startFrame && frame < entry.endFrame);
  async function add(kind: EditTitleKind) {
    if (!trackId) return;
    const id = editSequenceId(), seconds = EDIT_TITLE_STYLES[kind].seconds, duration = Math.max(1, Math.round(seconds * sequence.fps));
    const startFrame = kind === "end-card" ? plan.durationFrames : frame;
    const text = kind === "title" ? sequence.name : kind === "lower-third" ? "Name\nRole" : kind === "end-card" ? "The end" : "Caption";
    /* A lower third belongs to the shot under the playhead and travels with it; a title and an end card stay where they are put. */
    const anchor = kind === "lower-third" && under ? { anchor: { instanceId: under.instance.id, offsetFrames: startFrame - under.startFrame } } : {};
    const title: EditTitle = { id, kind, trackId, text, startFrame, durationFrames: duration, color: first, fadeFrames: Math.min(6, Math.floor(duration / 2)),
      ...(kind === "lower-third" ? { background: boxFor(first, palette) } : {}), ...anchor };
    if (await onCommands([{ kind: "title", title }], `Add ${EDIT_TITLE_STYLES[kind].label.toLowerCase()}`)) onSelectTitle(id);
  }
  return <EditPopover id="edit-titles" label={<>Titles <span aria-hidden>▸</span></>} heading="Titles and captions"
    note={<>Drawn over the picture in the preview and burnt in at export. The words go nowhere else: never into a prompt. {paletteSource === "look" ? "Colours from the accepted look's palette." : "No accepted look palette yet: plain white and black."}</>}>
    {close => <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2" data-title-add="">
        {(["title", "lower-third", "end-card"] as const).map(kind => <Button key={kind} size="sm" disabled={busy || !trackId} title={kind === "end-card" ? "After the last clip, over black" : kind === "lower-third" ? "At the playhead, travelling with the shot under it" : "At the playhead"}
          onClick={() => void add(kind).then(close)}>{EDIT_TITLE_STYLES[kind].label}</Button>)}
      </div>
      <p className="text-2xs text-muted">{trackId ? `On ${sequence.tracks.find(track => track.id === trackId)?.label}.` : "This cut has no picture track for titles."} Select a title on the timeline to write its words and pick its colours.</p>
      <EditCaptionsFromLines sequence={sequence} plan={plan} busy={busy} trackId={trackId} color={palette.find(row => editTitleLuminance(row.hex) > 0.6)?.hex ?? "#FFFFFF"} shots={shots} onCommands={onCommands} />
    </div>}
  </EditPopover>;
}

/** CAPTIONS FROM VOICED LINES: read the Voice Library's words for each line a clip speaks; one press adds them all. */
function EditCaptionsFromLines({ sequence, plan, busy, trackId, color, shots, onCommands }: {
  sequence: EditSequence; plan: EditSequencePlan; busy: boolean; trackId: string | null; color: string;
  shots: readonly Pick<Shot, "id" | "index" | "label" | "voiceLine">[]; onCommands: Commands;
}) {
  const [voices, setVoices] = useState<readonly Voice[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const speaking = shots.filter(shot => shot.voiceLine);
  useEffect(() => {
    if (!speaking.length || voices) return;
    let alive = true;
    listVoices().then(rows => { if (alive) setVoices(rows); }, () => { if (alive) setFailure("The Voice Library could not be read."); });
    return () => { alive = false; };
  }, [speaking.length, voices]);
  if (!speaking.length) return <div className="space-y-1 border-t border-line pt-3"><SectionLabel as="h4">Captions</SectionLabel>
    <p className="text-2xs text-muted">No shot speaks a line yet. Captions come from voiced lines: give a shot a line on Motion, render its take, then add its caption here.</p></div>;
  const batch = voices && trackId ? editCaptionBatch(sequence, plan, editSpineTrackId(sequence), shots, voices, { trackId, color, newId: editSequenceId }) : null;
  const words: Record<EditCaptionRow["status"], string> = { add: "adds a caption", captioned: "already captioned", "no words": "its voice sample has no recorded words", "not this take": "the cut plays a take rendered before the line", "outside the cut": "the line falls outside the part the cut plays" };
  return <div className="space-y-2 border-t border-line pt-3" data-captions="">
    <SectionLabel as="h4">Captions from voiced lines</SectionLabel>
    {failure && <p role="alert" className="text-2xs text-danger">{failure}</p>}
    {!batch ? <p className="text-2xs text-muted">Reading the voiced lines…</p> : <>
      <ul className="space-y-1">{batch.rows.map(row => <li key={row.instanceId} className="flex gap-2 text-2xs"><span className="shrink-0 font-medium text-fg">{row.label}</span>
        <span className={cn("truncate", row.status === "add" ? "text-good" : "text-muted")} title={row.text}>{words[row.status]}{row.text ? ` · “${row.text}”` : ""}</span></li>)}</ul>
      <Button size="sm" variant="primary" disabled={busy || !batch.commands.length} onClick={() => void onCommands(batch.commands, `Add ${batch.commands.length} caption${batch.commands.length === 1 ? "" : "s"}`)}>
        {batch.commands.length ? `Add ${batch.commands.length} caption${batch.commands.length === 1 ? "" : "s"}` : "No new captions"}</Button>
    </>}
  </div>;
}

/**
 * A SELECTED TITLE (P6): its words, kind, colours from the palette, where it plays and its fade, applied as one `title`
 * command; Remove is one `title-delete`. Nothing changes until Apply.
 */
export function EditTitleInspector({ sequence, plan, title, busy, palette, onCommands, onClose }: {
  sequence: EditSequence; plan: EditSequencePlan; title: EditTitle; busy: boolean; palette: readonly EditTitleSwatch[];
  onCommands: Commands; onClose: () => void;
}) {
  const span = editTitleSpans(sequence).find(row => row.title.id === title.id);
  const [draft, setDraft] = useState(title);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDraft(title); setError(null); }, [title]);
  const swatches = palette.length ? palette : EDIT_TITLE_PLAIN, spine = editSpineTrackId(sequence);
  const pictureTracks = sequence.tracks.filter(track => track.kind === "video");
  const changed = JSON.stringify(draft) !== JSON.stringify(title);
  const set = (patch: Partial<EditTitle>) => setDraft(current => ({ ...current, ...patch }));
  const startFrame = span?.startFrame ?? title.startFrame;
  const under = plan.tracks.find(row => row.track.id === spine)?.entries.find(entry => startFrame >= entry.startFrame && startFrame < entry.endFrame);
  /* Where the draft plays: an anchored title from its clip's start plus its offset, else its own frame. */
  const anchorStart = draft.anchor ? sequence.instances.find(row => row.id === draft.anchor!.instanceId)?.startFrame ?? null : null;
  const draftStart = draft.anchor && anchorStart !== null ? anchorStart + draft.anchor.offsetFrames : draft.startFrame;
  async function apply() {
    setError(null);
    if (!draft.text.trim()) { setError("A title needs words."); return; }
    const fade = draft.fadeFrames && draft.fadeFrames * 2 > draft.durationFrames ? Math.floor(draft.durationFrames / 2) : draft.fadeFrames;
    await onCommands([{ kind: "title", title: { ...draft, ...(fade !== undefined ? { fadeFrames: fade } : {}) } }], `Edit ${EDIT_TITLE_STYLES[draft.kind].label.toLowerCase()}`);
  }
  const swatch = (hex: string, chosen: boolean, label: string, onPick: () => void) => <button key={`${label}:${hex}`} type="button" aria-pressed={chosen} aria-label={label} title={label}
    className={cn("zb-aud-swatch focusable size-6 rounded-md", chosen && "zb-aud-swatch-on")} style={{ background: hex }} onClick={onPick} />;
  return <aside aria-label="Title inspector" data-inspector-kind="title" className={cn(PANEL_2, "sequence-inspector min-w-0 text-xs")}>
    <div className="sequence-inspector-heading flex items-start justify-between gap-2"><div className="min-w-0"><span className="text-2xs font-medium text-warm">{EDIT_TITLE_STYLES[title.kind].label} · {sequence.tracks.find(track => track.id === title.trackId)?.label}</span>
      <PanelTitle className="mt-1 line-clamp-2" title={title.text}>{title.text.split("\n")[0]}</PanelTitle></div>
      <Button size="xs" variant="ghost" aria-label="Close the title inspector" onClick={onClose}>✕</Button></div>
    <div className="sequence-inspector-body space-y-4 p-3">
      <label className="block space-y-1 text-muted">Words<Textarea aria-label="Title words" rows={2} value={draft.text} disabled={busy} className="text-sm text-fg" onChange={event => set({ text: event.target.value })} /></label>
      <label className="block space-y-1 text-muted">Kind<Select aria-label="Title kind" value={draft.kind} disabled={busy} onChange={event => set({ kind: event.target.value as EditTitleKind })}>
        {EDIT_TITLE_KINDS.map(kind => <option key={kind} value={kind}>{EDIT_TITLE_STYLES[kind].label}</option>)}</Select></label>
      <fieldset className="space-y-1.5"><legend className="mb-1 text-muted">Text colour</legend><div className="flex flex-wrap gap-1.5">{swatches.map(row => swatch(row.hex, draft.color.toUpperCase() === row.hex.toUpperCase(), `Text ${row.name}${row.role ? ` (${row.role})` : ""}`, () => set({ color: row.hex })))}</div></fieldset>
      <fieldset className="space-y-1.5"><legend className="mb-1 text-muted">Box behind it</legend><div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" selected={!draft.background} onClick={() => setDraft(({ background: _gone, ...rest }) => rest)}>None</Button>
        {swatches.map(row => swatch(row.hex, draft.background?.toUpperCase() === row.hex.toUpperCase(), `Box ${row.name}`, () => set({ background: row.hex })))}</div></fieldset>
      <div className="grid grid-cols-3 gap-2">
        {([["startFrame", "Start frame"], ["durationFrames", "Frames"], ["fadeFrames", "Fade frames"]] as const).map(([key, label]) => <label key={key} className="space-y-1 text-2xs text-muted">{label}
          <input aria-label={`Title ${label.toLowerCase()}`} type="number" min={key === "durationFrames" ? 1 : 0} step={1} disabled={busy} className={cn(CONTROL_SURFACE, "block w-full p-1.5 text-xs text-fg")}
            value={key === "startFrame" ? draftStart : draft[key] ?? 0}
            onChange={event => { const value = Math.max(key === "durationFrames" ? 1 : 0, Math.round(Number(event.target.value) || 0));
              if (key !== "startFrame") set({ [key]: value });
              else set({ startFrame: value, ...(draft.anchor && anchorStart !== null ? { anchor: { ...draft.anchor, offsetFrames: value - anchorStart } } : {}) }); }} /></label>)}
      </div>
      <p className="text-2xs text-muted">{(draft.durationFrames / sequence.fps).toFixed(2)} s at {sequence.fps} fps · on from frame {draftStart} to {draftStart + draft.durationFrames}.</p>
      <label className="flex items-center gap-2"><input aria-label="Travel with the clip under it" type="checkbox" checked={!!draft.anchor} disabled={busy || (!draft.anchor && !under)}
        onChange={event => setDraft(current => { if (!event.target.checked) { const { anchor: _gone, ...rest } = current; return rest; } return under ? { ...current, anchor: { instanceId: under.instance.id, offsetFrames: startFrame - under.startFrame } } : current; })} />
        Travel with the clip under it{under ? ` (${under.source.label})` : ""}</label>
      <label className="block space-y-1 text-muted">Track<Select aria-label="Title track" value={draft.trackId} disabled={busy} onChange={event => set({ trackId: event.target.value })}>
        {pictureTracks.map(track => <option key={track.id} value={track.id}>{track.label}{track.locked ? " · locked" : ""}</option>)}</Select></label>
      {title.line && <p className="text-2xs text-muted">From the voiced line of shot {title.line.shotId.slice(0, 8)}, Voice Library sample {title.line.voiceId.slice(0, 8)}.</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
    <div className="sequence-inspector-actions space-y-2 p-3">
      <Button size="sm" className="w-full" variant="primary" disabled={busy || !changed} onClick={() => void apply()}>Apply title</Button>
      <div className="grid grid-cols-2 gap-2"><Button size="sm" disabled={busy || !changed} onClick={() => setDraft(title)}>Revert</Button>
        <Button size="sm" variant="danger" disabled={busy} onClick={() => void onCommands([{ kind: "title-delete", titleId: title.id }], "Remove title").then(done => { if (done) onClose(); })}>Remove</Button></div>
    </div>
  </aside>;
}
