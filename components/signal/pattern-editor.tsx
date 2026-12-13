"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/primitives";
import { patchSignalTrack } from "@/lib/api-client";
import { toast } from "@/components/toast";
import { NOTE_NAMES, degreeToMidi } from "@/lib/signal/theory";
import type { DrumHit, SignalTrack, StepEvent } from "@/lib/signal/types";

/**
 * The producer tier: a step sequencer over the same SignalSpec the generator
 * writes. Drums are a 5×16 velocity grid; tonal lanes are a scale-degree
 * roll (rows snap to the track's key — wrong notes are unrepresentable).
 * Edits save debounced and auto-lock the lane, so rerolls and control
 * changes can never eat hand-made patterns. Preview re-renders latest-wins.
 */

const DRUM_ROWS: { hit: DrumHit; label: string }[] = [
  { hit: "kick", label: "Kick" },
  { hit: "snare", label: "Snare" },
  { hit: "clap", label: "Clap" },
  { hit: "hatC", label: "Hat" },
  { hit: "hatO", label: "Open" },
];
const VEL_CYCLE = [0.5, 0.8, 1];
const EDITABLE_LANES = ["drums", "bass", "chords", "lead"] as const;
/** Octave offset of each tonal lane's degree-roll base vs the track root. */
const LANE_BASE: Record<string, number> = { bass: -12, chords: 12, lead: 24 };
const ROWS = 15; // two diatonic octaves + root

export function PatternEditor({
  track,
  onUpdated,
  sectionId,
  onSectionChange,
}: {
  track: SignalTrack;
  onUpdated: (t: SignalTrack) => void;
  /** Selected section (shared with the arrangement matrix). */
  sectionId: string;
  onSectionChange: (id: string) => void;
}) {
  const spec = track.spec;
  const [laneId, setLaneId] = useState<string>("drums");
  const [bar, setBar] = useState(0);
  const [noteLen, setNoteLen] = useState(2);
  const [events, setEvents] = useState<StepEvent[]>([]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trackId = track.id;

  const section = spec.sections.find((s) => s.id === sectionId) ?? spec.sections[0];
  const lane = spec.lanes.find((l) => l.id === laneId);
  const steps = spec.stepsPerBar;

  // Local copy of the lane+section pattern (the grid's source of truth).
  useEffect(() => {
    if (!section || !lane) return;
    setEvents((lane.patterns[section.id] ?? []).map((e) => ({ ...e })));
    setBar(0);
  }, [trackId, sectionId, laneId, section?.id, lane?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function commit(next: StepEvent[]) {
    setEvents(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        onUpdated(
          await patchSignalTrack(trackId, {
            pattern: { laneId, sectionId: section.id, events: next },
          }),
        );
      } catch (e) {
        toast(e instanceof Error ? e.message : "Pattern save failed.");
      }
    }, 450);
  }

  const barBase = bar * steps;

  // ── drums grid ────────────────────────────────────────────────────────────
  function cycleDrum(hit: DrumHit, step: number) {
    const abs = barBase + step;
    const at = events.findIndex((e) => e.hit === hit && e.step === abs);
    if (at === -1) {
      commit([...events, { step: abs, vel: VEL_CYCLE[1], hit }]);
      return;
    }
    const vel = events[at].vel;
    const idx = VEL_CYCLE.findIndex((v) => vel <= v + 0.01);
    if (idx === -1 || idx === VEL_CYCLE.length - 1) {
      commit(events.filter((_, i) => i !== at)); // hardest → off
    } else {
      commit(events.map((e, i) => (i === at ? { ...e, vel: VEL_CYCLE[idx + 1] } : e)));
    }
  }

  // ── tonal roll ────────────────────────────────────────────────────────────
  const rowMidis = useMemo(() => {
    const base = spec.root + (LANE_BASE[laneId] ?? 0);
    return Array.from({ length: ROWS }, (_, r) => {
      const degree = ROWS - 1 - r;
      return degreeToMidi(base, spec.mode, degree);
    });
  }, [spec.root, spec.mode, laneId]);

  function toggleNote(midi: number, step: number) {
    const abs = barBase + step;
    const at = events.findIndex((e) => e.note === midi && e.step === abs);
    if (at !== -1) {
      commit(events.filter((_, i) => i !== at));
    } else {
      commit([...events, { step: abs, vel: 0.8, note: midi, len: noteLen }]);
    }
  }

  function copyBarToAll() {
    const barEvents = events.filter((e) => e.step >= barBase && e.step < barBase + steps);
    const next: StepEvent[] = [];
    for (let b = 0; b < section.bars; b += 1) {
      for (const e of barEvents) next.push({ ...e, step: e.step - barBase + b * steps });
    }
    commit(next);
    toast(`bar ${bar + 1} copied to all ${section.bars} bars`, "info");
  }

  async function sectionOp(op: Record<string, unknown>, busyMsg?: string) {
    try {
      const updated = await patchSignalTrack(trackId, { section: op } as Parameters<typeof patchSignalTrack>[1]);
      onUpdated(updated);
      if (!updated.spec.sections.some((s) => s.id === sectionId)) {
        onSectionChange(updated.spec.sections[0]?.id ?? "");
      }
      if (busyMsg) toast(busyMsg, "info");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Section change failed.");
    }
  }

  if (!section || !lane) return null;
  const noteName = (m: number) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

  return (
    <div className="space-y-3">
      {/* toolbar: selected-section shape + fades */}
      <div className="flex flex-wrap items-center gap-2 text-meta">
        <span className="rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-xs text-accent">
          {section.label}
        </span>
        <label className="flex items-center gap-1 text-muted">
          bars
          <input
            type="number" min={1} max={32} value={section.bars}
            onChange={(e) => sectionOp({ op: "update", sectionId: section.id, bars: Number(e.target.value) || section.bars })}
            className="focusable w-14 rounded-md border border-line bg-panel-2 px-1.5 py-1 text-xs text-fg"
          />
        </label>
        <select
          value={section.energy}
          onChange={(e) => sectionOp({ op: "update", sectionId: section.id, energy: e.target.value })}
          className="focusable rounded-md border border-line bg-panel-2 px-2 py-1 text-xs text-fg"
          title="Section energy (drives video sync + arrangement feel)"
        >
          {(["low", "medium", "high", "peak"] as const).map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <span className="ml-auto flex items-center gap-2 text-muted">
          fade in
          <input
            type="number" min={0} max={15} step={0.5} defaultValue={spec.fadeInSec ?? 0}
            onBlur={(e) => patchSignalTrack(trackId, { fades: { inSec: Number(e.target.value) || 0 } }).then(onUpdated).catch(() => toast("fade save failed"))}
            className="focusable w-14 rounded-md border border-line bg-panel-2 px-1.5 py-1 text-xs text-fg"
          />
          out
          <input
            type="number" min={0} max={15} step={0.5} defaultValue={spec.fadeOutSec ?? 0}
            onBlur={(e) => patchSignalTrack(trackId, { fades: { outSec: Number(e.target.value) || 0 } }).then(onUpdated).catch(() => toast("fade save failed"))}
            className="focusable w-14 rounded-md border border-line bg-panel-2 px-1.5 py-1 text-xs text-fg"
          />
          s
        </span>
      </div>

      {/* automation: per-section sweep on the current lane */}
      <div className="flex flex-wrap items-center gap-2 text-meta text-muted">
        <span className="font-medium">sweep</span>
        <select
          value={lane.automation?.[section.id]?.param ?? "none"}
          onChange={(e) => {
            const v = e.target.value;
            const op =
              v === "none"
                ? { laneId, sectionId: section.id, clear: true }
                : {
                    laneId,
                    sectionId: section.id,
                    param: v as "lowpass" | "highpass",
                    fromHz: lane.automation?.[section.id]?.fromHz ?? (v === "highpass" ? 60 : 400),
                    toHz: lane.automation?.[section.id]?.toHz ?? (v === "highpass" ? 800 : 4000),
                  };
            patchSignalTrack(trackId, { sweep: op }).then(onUpdated).catch(() => toast("sweep save failed"));
          }}
          className="focusable rounded-md border border-line bg-panel-2 px-2 py-1 text-xs text-fg"
          title="Filter sweep across this whole section (the build-up move)"
        >
          <option value="none">none</option>
          <option value="highpass">highpass ↑ (strip lows into a drop)</option>
          <option value="lowpass">lowpass ↑ (open the filter)</option>
        </select>
        {lane.automation?.[section.id] && (
          <>
            <input
              type="number" min={20} max={16000} defaultValue={lane.automation[section.id].fromHz}
              key={`from-${laneId}-${section.id}`}
              onBlur={(e) =>
                patchSignalTrack(trackId, {
                  sweep: { laneId, sectionId: section.id, param: lane.automation![section.id].param, fromHz: Number(e.target.value) || 200, toHz: lane.automation![section.id].toHz },
                }).then(onUpdated).catch(() => toast("sweep save failed"))
              }
              className="focusable w-20 rounded-md border border-line bg-panel-2 px-1.5 py-1 text-xs text-fg"
            />
            →
            <input
              type="number" min={20} max={16000} defaultValue={lane.automation[section.id].toHz}
              key={`to-${laneId}-${section.id}`}
              onBlur={(e) =>
                patchSignalTrack(trackId, {
                  sweep: { laneId, sectionId: section.id, param: lane.automation![section.id].param, fromHz: lane.automation![section.id].fromHz, toHz: Number(e.target.value) || 2000 },
                }).then(onUpdated).catch(() => toast("sweep save failed"))
              }
              className="focusable w-20 rounded-md border border-line bg-panel-2 px-1.5 py-1 text-xs text-fg"
            />
            Hz over the section
          </>
        )}
      </div>

      {/* lane tabs + bar nav */}
      <div className="flex flex-wrap items-center gap-2">
        {EDITABLE_LANES.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setLaneId(id)}
            className={`focusable rounded-md border px-2.5 py-1 text-xs capitalize ${laneId === id ? "border-accent bg-accent/10 text-accent shadow-[0_0_8px_rgba(34,204,255,0.25)]" : "border-line text-muted hover:text-fg"}`}
          >
            {id === "chords" ? "pads" : id}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1.5 text-meta text-muted">
          <Button variant="ghost" size="sm" disabled={bar === 0} onClick={() => setBar((b) => b - 1)}>‹</Button>
          bar {bar + 1}/{section.bars}
          <Button variant="ghost" size="sm" disabled={bar >= section.bars - 1} onClick={() => setBar((b) => b + 1)}>›</Button>
          <Button variant="subtle" size="sm" onClick={copyBarToAll} title="Repeat this bar across the whole section">⇉ all bars</Button>
          <label className="focusable cursor-pointer rounded-md border border-line px-2 py-1 text-2xs text-muted hover:text-fg" title="Import a .mid into this lane (quantized to the 16th grid, auto-locks)">
            ⬆ MIDI
            <input
              type="file"
              accept=".mid,.midi,audio/midi"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                const form = new FormData();
                form.append("midi", file);
                form.append("laneId", laneId);
                try {
                  const res = await fetch(`/api/signal/${trackId}/import-midi`, { method: "POST", body: form });
                  const body = await res.json();
                  if (!res.ok) throw new Error(body.error ?? "Import failed.");
                  onUpdated(body.track);
                  toast(`imported ${body.imported} notes into ${laneId}${body.dropped ? ` (${body.dropped} beyond track end dropped)` : ""}`, "success");
                } catch (err) {
                  toast(err instanceof Error ? err.message : "MIDI import failed.");
                }
              }}
            />
          </label>
          {laneId !== "drums" && (
            <span className="flex items-center gap-1">
              len
              {[1, 2, 4, 8].map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setNoteLen(l)}
                  className={`focusable rounded border px-1.5 py-0.5 text-2xs ${noteLen === l ? "border-accent text-accent" : "border-line text-muted"}`}
                >
                  {l === 1 ? "1/16" : l === 2 ? "1/8" : l === 4 ? "1/4" : "1/2"}
                </button>
              ))}
            </span>
          )}
        </span>
      </div>

      {/* grid */}
      {laneId === "drums" ? (
        <div className="space-y-1">
          {DRUM_ROWS.map(({ hit, label }) => (
            <div key={hit} className="flex items-center gap-1">
              <span className="w-12 shrink-0 text-right font-mono text-2xs text-muted">{label}</span>
              {Array.from({ length: steps }, (_, s) => {
                const ev = events.find((e) => e.hit === hit && e.step === barBase + s);
                const strength = ev ? (ev.vel >= 0.95 ? 1 : ev.vel >= 0.7 ? 0.66 : 0.38) : 0;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => cycleDrum(hit, s)}
                    title={ev ? `vel ${ev.vel.toFixed(2)}. Click to cycle` : "click: add (soft→med→hard→off)"}
                    className={`focusable h-7 flex-1 rounded-sm border transition-colors ${s % 4 === 0 ? "border-line-strong" : "border-line/60"}`}
                    style={{
                      background: strength
                        ? `rgba(34,204,255,${0.2 + 0.6 * strength})`
                        : s % 4 === 0
                          ? "rgba(139,92,246,0.06)"
                          : "transparent",
                      boxShadow: strength === 1 ? "0 0 8px rgba(34,204,255,0.5)" : undefined,
                    }}
                  />
                );
              })}
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-[2px]">
          {rowMidis.map((midi) => {
            const isRoot = (midi - spec.root) % 12 === 0;
            return (
              <div key={midi} className="flex items-center gap-1">
                <span className={`w-12 shrink-0 text-right font-mono text-3xs ${isRoot ? "text-accent" : "text-muted"}`}>
                  {noteName(midi)}
                </span>
                {Array.from({ length: steps }, (_, s) => {
                  const ev = events.find((e) => e.note === midi && e.step === barBase + s);
                  // A sustained note covers later cells — dim them.
                  const covered = !ev && events.some(
                    (e) => e.note === midi && e.step < barBase + s && e.step + (e.len ?? 1) > barBase + s,
                  );
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => toggleNote(midi, s)}
                      className={`focusable h-5 flex-1 rounded-sm border transition-colors ${s % 4 === 0 ? "border-line-strong" : "border-line/50"}`}
                      style={{
                        background: ev
                          ? "rgba(192,92,255,0.75)"
                          : covered
                            ? "rgba(192,92,255,0.28)"
                            : isRoot
                              ? "rgba(34,204,255,0.05)"
                              : "transparent",
                        boxShadow: ev ? "0 0 8px rgba(192,92,255,0.4)" : undefined,
                      }}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
      <p className="text-2xs text-muted">
        edits auto-lock the lane 🔒 (rerolls can&apos;t touch it) · drums: click cycles soft→med→hard→off ·
        rows snap to {NOTE_NAMES[((spec.root % 12) + 12) % 12]} {spec.mode}, so wrong notes aren&apos;t possible
      </p>
    </div>
  );
}
