"use client";

import { useEffect, useState } from "react";
import { Button, CONTROL_SURFACE, SectionLabel, Select } from "@/components/ui/primitives";
import { EditPopover } from "@/components/editor/edit-sequence-popover";
import type { EditSequence, EditSequenceCommand, EditTrack } from "@/lib/projects/edit-sequence";
import { cn } from "@/lib/utils";

type Commands = (commands: EditSequenceCommand[], label: string) => Promise<boolean>;
export const EDIT_DUCK_DEPTHS = [-6, -12, -18, -24] as const;
const db = (gain: number) => gain <= 0 ? "−∞ dB" : `${gain >= 1 ? "+" : "−"}${Math.abs(20 * Math.log10(gain)).toFixed(1)} dB`;
const fromDb = (value: number) => Math.round(10 ** (value / 20) * 1000) / 1000;

/**
 * MIXER ▸ (P6, spec §4.5): every sound track's gain, mute, solo and lock (the existing track settings, gathered), its
 * ducking under other tracks (new: by placement, so preview and export agree to the frame), and audio scrub. A clip's own
 * fades and gain stay in the inspector. Each change is one `track-settings` command; audio scrub is a view preference.
 */
export function EditSequenceMixer({ sequence, busy, scrubAudio, onScrubAudio, onCommands }: {
  sequence: EditSequence; busy: boolean; scrubAudio: boolean; onScrubAudio: (value: boolean) => void; onCommands: Commands;
}) {
  const sound = sequence.tracks.filter(track => track.kind === "audio").sort((a, b) => a.order - b.order);
  return <EditPopover id="edit-mixer" align="right" width="w-[min(44rem,92vw)]" label={<>Mixer <span aria-hidden>▸</span></>} heading="Mixer"
    note="Track gain, mute, solo and lock, and ducking by placement. A clip's own gain and fades are in the inspector.">
    {() => <div className="space-y-3">
      <label className="flex items-center gap-2"><input aria-label="Audio scrub" type="checkbox" checked={scrubAudio} onChange={event => onScrubAudio(event.target.checked)} />
        Audio scrub <span className="text-2xs text-muted">· a moment of the mix plays each time the paused playhead moves</span></label>
      <ul className="space-y-2">{sound.map(track => <li key={track.id}><MixerStrip track={track} sound={sound} busy={busy} onCommands={onCommands} /></li>)}</ul>
    </div>}
  </EditPopover>;
}

function MixerStrip({ track, sound, busy, onCommands }: { track: EditTrack; sound: readonly EditTrack[]; busy: boolean; onCommands: Commands }) {
  const [level, setLevel] = useState(track.gain > 0 ? 20 * Math.log10(track.gain) : -60);
  const [by, setBy] = useState<readonly string[]>(track.duck?.by ?? []);
  const [depth, setDepth] = useState(track.duck ? Math.round(20 * Math.log10(Math.max(1e-6, track.duck.gain))) : -12);
  const [ramp, setRamp] = useState(track.duck?.rampFrames ?? 6);
  useEffect(() => { setLevel(track.gain > 0 ? 20 * Math.log10(track.gain) : -60); }, [track.gain]);
  useEffect(() => { setBy(track.duck?.by ?? []); setDepth(track.duck ? Math.round(20 * Math.log10(Math.max(1e-6, track.duck.gain))) : -12); setRamp(track.duck?.rampFrames ?? 6); }, [track.duck]);
  const others = sound.filter(row => row.id !== track.id), locked = track.locked;
  const ducking = by.length ? { by: [...by], gain: fromDb(depth), rampFrames: ramp } : null;
  const duckChanged = JSON.stringify(ducking) !== JSON.stringify(track.duck ?? null);
  const commitGain = () => { const gain = level <= -60 ? 0 : fromDb(level); if (gain !== track.gain) void onCommands([{ kind: "track-settings", trackId: track.id, patch: { gain } }], `${track.label} gain ${db(gain)}`); };
  return <section aria-label={`${track.label} mixer strip`} data-mixer-track={track.id} className={cn(CONTROL_SURFACE, "space-y-2 p-2")}>
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-24 truncate text-xs font-medium text-good">{track.label}</span>
      {([["muted", "M", "Mute"], ["solo", "S", "Solo"], ["locked", "L", "Lock"]] as const).map(([setting, letter, word]) => <Button key={setting} size="xs" variant="chip" selected={track[setting]} aria-label={`${word} ${track.label}`} disabled={busy}
        onClick={() => void onCommands([{ kind: "track-settings", trackId: track.id, patch: { [setting]: !track[setting] } }], `${setting} ${track.label}`)}>{letter}</Button>)}
      <label className="ml-auto flex min-w-48 flex-1 items-center gap-2 text-2xs text-muted">Gain
        <input aria-label={`${track.label} gain in decibels`} type="range" min={-60} max={6} step={0.5} value={level} disabled={busy || locked} className="min-w-0 flex-1 accent-accent"
          onChange={event => setLevel(Number(event.target.value))} onPointerUp={commitGain} onKeyUp={commitGain} />
        <output className="w-16 text-right font-mono tabular-nums text-fg">{level <= -60 ? "−∞ dB" : `${level >= 0 ? "+" : "−"}${Math.abs(level).toFixed(1)} dB`}</output></label>
    </div>
    {others.length > 0 && <div className="flex flex-wrap items-center gap-2 text-2xs text-muted" data-duck={track.duck ? "on" : "off"}>
      <SectionLabel as="span">Duck under</SectionLabel>
      {others.map(other => <label key={other.id} className="flex items-center gap-1"><input aria-label={`Duck ${track.label} under ${other.label}`} type="checkbox" checked={by.includes(other.id)} disabled={busy || locked}
        onChange={() => setBy(list => list.includes(other.id) ? list.filter(id => id !== other.id) : [...list, other.id])} />{other.label}</label>)}
      <label className="flex items-center gap-1">by<Select size="sm" inline aria-label={`${track.label} duck depth`} value={depth} disabled={busy || locked || !by.length} onChange={event => setDepth(Number(event.target.value))}>
        {EDIT_DUCK_DEPTHS.map(value => <option key={value} value={value}>{value} dB</option>)}</Select></label>
      <label className="flex items-center gap-1">ramp<input aria-label={`${track.label} duck ramp frames`} type="number" min={0} max={240} step={1} value={ramp} disabled={busy || locked || !by.length} className={cn(CONTROL_SURFACE, "w-14 p-0.5 text-fg")}
        onChange={event => setRamp(Math.max(0, Math.min(240, Math.round(Number(event.target.value) || 0))))} />f</label>
      <Button size="xs" disabled={busy || locked || !duckChanged} onClick={() => void onCommands([{ kind: "track-settings", trackId: track.id, patch: { duck: ducking } }], ducking ? `Duck ${track.label}` : `Stop ducking ${track.label}`)}>
        {ducking ? (track.duck ? "Apply duck" : "Duck it") : track.duck ? "Stop ducking" : "Duck it"}</Button>
    </div>}
  </section>;
}
