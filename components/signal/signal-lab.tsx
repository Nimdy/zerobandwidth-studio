"use client";
import { useEffect, useMemo, useState } from "react";
import { confirmDialog } from "@/components/confirm";
import {
  composeSignalTrack,
  deleteSignalTrack,
  directSignalTrack,
  exportSignalStems,
  listPublicAudioFiles,
  listSignalTracks,
  patchSignalTrack,
  renderSignalTrack,
  signalVariations,
  viewUrl,
} from "@/lib/api-client";
import { Badge, Button, Card, Field, Select, Spinner, Textarea, TextInput } from "@/components/ui/primitives";
import { toast } from "@/components/toast";
import { GENRES } from "@/lib/signal/presets";
import { MODES, NOTE_NAMES } from "@/lib/signal/theory";
import { SpectrumCanvas } from "@/components/signal/spectrum-canvas";
import { WaveformCanvas } from "@/components/signal/waveform-canvas";
import { DetailWaveCanvas } from "@/components/signal/detail-wave-canvas";
import { PatternEditor } from "@/components/signal/pattern-editor";
import { ArrangementMatrix } from "@/components/signal/arrangement-matrix";
import { useSignalPreview } from "@/components/signal/use-signal-preview";
import { LANE_VOICES } from "@/lib/signal/types";
import type { LaneSpec, SignalControls, SignalGenre, SignalTrack } from "@/lib/signal/types";
import { formatClock } from "@/lib/utils";

/**
 * Signal Lab — the instrument IS the first screen. Same cockpit palette,
 * one notch more neon: energy-coded section blocks, glow-ringed transport,
 * analyser-lit spectrum. Preview audio comes from the identical DSP core the
 * export uses, rendered in a worker — what you hear is what ships.
 */



const DURATIONS = [30, 60, 90, 180, 300, 348, 360] as const;

/** Collapsible workspace panel — open state remembered per panel. */
function Panel({
  id,
  title,
  children,
  defaultOpen = true,
}: {
  id: string;
  title: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    const stored = localStorage.getItem(`zb-panel-${id}`);
    if (stored === "closed") setOpen(false);
    if (stored === "open") setOpen(true);
  }, [id]);
  return (
    <Card className="p-4">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          localStorage.setItem(`zb-panel-${id}`, next ? "open" : "closed");
        }}
        className="focusable flex w-full items-center gap-2 text-left"
      >
        <span className={`text-2xs text-muted transition-transform ${open ? "rotate-90" : ""}`}>▶</span>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">{title}</h3>
      </button>
      {open && <div className="mt-2">{children}</div>}
    </Card>
  );
}

export function SignalLab() {
  const [tracks, setTracks] = useState<SignalTrack[] | null>(null);
  const [track, setTrack] = useState<SignalTrack | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [codeLane, setCodeLane] = useState<string | null>(null);

  // Composer controls (drafted locally; the server re-validates everything).
  const [prompt, setPrompt] = useState("");
  const [genre, setGenre] = useState<SignalGenre>("cyber-techno");
  const [bpm, setBpm] = useState(GENRES["cyber-techno"].bpmDefault);
  const [root, setRoot] = useState("A");
  const [mode, setMode] = useState<string>("minor");
  const [duration, setDuration] = useState<number>(60);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1_000_000));
  const [density, setDensity] = useState(0.6);
  const [brightness, setBrightness] = useState(0.5);
  const [swing, setSwing] = useState(0.1);
  const [audition, setAudition] = useState(true);
  const [useBrain, setUseBrain] = useState(false);
  const [brainUp, setBrainUp] = useState(false);
  const [variations, setVariations] = useState<
    { seed: number; filename: string; score: number; seconds: number }[] | null
  >(null);
  const [stems, setStems] = useState<
    { laneId: string; name: string; filename: string; seconds: number }[] | null
  >(null);
  const [direction, setDirection] = useState("");
  const [loudness, setLoudness] = useState<"streaming" | "club">("streaming");
  const [selectedSectionId, setSelectedSectionId] = useState("");

  const renderUrl =
    track?.spec.samples?.length && track.render
      ? viewUrl({ filename: track.render.filename, subfolder: "", type: "input" })
      : null;
  const { state, play, pause, seek, analyser, getPosition } = useSignalPreview(track?.spec ?? null, renderUrl);
  const [follow, setFollow] = useState(true);
  const [audioFiles, setAudioFiles] = useState<{ path: string; name: string; sizeMB: number }[] | null>(null);
  const [pickPath, setPickPath] = useState("");

  // Follow playhead: as playback crosses section boundaries, the selection
  // (toolbar + sequencer focus) moves with it — no clicking required.
  useEffect(() => {
    if (!follow || !track || state.status !== "playing") return;
    const barSec = (60 / track.spec.bpm) * 4;
    const active = track.spec.sections.find(
      (s) => state.position >= s.startBar * barSec && state.position < (s.startBar + s.bars) * barSec,
    );
    if (active && active.id !== selectedSectionId) setSelectedSectionId(active.id);
  }, [follow, track, state.position, state.status, selectedSectionId]);

  // Keep the shared section selection valid across track switches/edits.
  useEffect(() => {
    if (!track) return;
    if (!track.spec.sections.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId(track.spec.sections[0]?.id ?? "");
    }
  }, [track, selectedSectionId]);

  useEffect(() => {
    listSignalTracks().then(setTracks).catch(() => setTracks([]));
    fetch("/api/brain/status")
      .then((r) => r.json())
      .then((d: { ok?: boolean; online?: boolean }) => setBrainUp(Boolean(d.ok ?? d.online)))
      .catch(() => setBrainUp(false));
  }, []);

  const totalBars = useMemo(
    () => track?.spec.sections.reduce((a, s) => a + s.bars, 0) ?? 0,
    [track],
  );

  function applyTrack(next: SignalTrack) {
    setTrack(next);
    setTracks((list) => (list ?? []).map((t) => (t.id === next.id ? next : t)));
  }

  async function compose(blank = false) {
    setBusy("compose");
    try {
      const { track: created, auditionNote } = await composeSignalTrack(
        blank ? "untitled loop" : prompt.slice(0, 60) || `${genre} ${bpm}`,
        {
          prompt, genre, bpm, root, mode: mode as SignalControls["mode"],
          durationSeconds: duration, seed, density, brightness, swing,
        },
        !blank && audition,
        !blank && useBrain && brainUp,
        blank,
      );
      if (created.composedBy === "brain") {
        toast(`🧠 brain composed: ${created.controls.genre} @ ${created.controls.bpm}bpm`, "info");
      }
      if (auditionNote) toast(auditionNote, "info");
      setSeed(created.controls.seed);
      setTrack(created);
      setTracks((list) => [created, ...(list ?? [])]);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Compose failed.");
    } finally {
      setBusy(null);
    }
  }

  async function patch(patchBody: Parameters<typeof patchSignalTrack>[1], busyKey: string) {
    if (!track) return;
    setBusy(busyKey);
    try {
      applyTrack(await patchSignalTrack(track.id, patchBody));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Update failed.");
    } finally {
      setBusy(null);
    }
  }

  async function renderWav() {
    if (!track) return;
    setBusy("render");
    try {
      const res = await renderSignalTrack(track.id, loudness);
      applyTrack(res.track);
      for (const w of res.warnings) toast(w, "warn");
      toast(`Rendered ${res.track.render?.durationSeconds}s WAV, ready to attach.`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Render failed.");
    } finally {
      setBusy(null);
    }
  }

  async function removeTrack(id: string) {
    if (!(await confirmDialog({ title: "Delete this track?", danger: true }))) return;
    try {
      await deleteSignalTrack(id);
      setTracks((list) => (list ?? []).filter((t) => t.id !== id));
      if (track?.id === id) setTrack(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Delete failed.");
    }
  }

  const playing = state.status === "playing";

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,360px)_1fr]">
      {/* ── Composer + library ─────────────────────────────────────────── */}
      <div className="space-y-4">
        <Card className="p-4 shadow-[0_0_24px_rgba(34,204,255,0.07)]">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold tracking-wide">
            <span className="text-accent drop-shadow-[0_0_6px_rgba(34,204,255,0.8)]">⚡</span>
            Compose a signal
          </h2>
          <Field label="Vibe brief">
            <Textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="neon tropical cyberpunk, emotional intro, nasty bass drop at the peak, shimmering pads…"
            />
          </Field>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="Genre">
              <Select
                value={genre}
                onChange={(e) => {
                  const g = e.target.value as SignalGenre;
                  setGenre(g);
                  setBpm(GENRES[g].bpmDefault);
                  setMode(GENRES[g].modes[0]);
                  if (GENRES[g].rootDefault) setRoot(GENRES[g].rootDefault);
                }}
              >
                {Object.entries(GENRES).map(([id, g]) => (
                  <option key={id} value={id}>{g.label}</option>
                ))}
              </Select>
            </Field>
            <Field label={`BPM (${GENRES[genre].bpmRange[0]}–${GENRES[genre].bpmRange[1]})`}>
              <TextInput
                type="number"
                value={bpm}
                min={GENRES[genre].bpmRange[0]}
                max={GENRES[genre].bpmRange[1]}
                onChange={(e) => setBpm(Number(e.target.value) || GENRES[genre].bpmDefault)}
              />
            </Field>
            <Field label="Root">
              <Select value={root} onChange={(e) => setRoot(e.target.value)}>
                {NOTE_NAMES.map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
            <Field label="Mode">
              <Select value={mode} onChange={(e) => setMode(e.target.value)}>
                {Object.keys(MODES).map((m) => <option key={m} value={m}>{m}</option>)}
              </Select>
            </Field>
            <Field label="Length">
              <Select value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))}>
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>{d < 60 ? `${d}s` : `${Math.floor(d / 60)}:${String(d % 60).padStart(2, "0")}`}</option>
                ))}
              </Select>
            </Field>
            <Field label="Seed">
              <div className="flex gap-2">
                <TextInput
                  type="number"
                  value={seed}
                  onChange={(e) => setSeed(Math.abs(Math.floor(Number(e.target.value) || 0)))}
                />
                <Button variant="subtle" type="button" title="Reroll seed" onClick={() => setSeed(Math.floor(Math.random() * 1_000_000))}>
                  🎲
                </Button>
              </div>
            </Field>
          </div>
          <div className="mt-3 space-y-2">
            {([["density", density, setDensity], ["brightness", brightness, setBrightness], ["swing", swing, setSwing]] as const).map(
              ([label, value, set]) => (
                <label key={label} className="flex items-center gap-2 text-meta text-muted">
                  <span className="w-20 capitalize">{label}</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={value}
                    onChange={(e) => set(Number(e.target.value))}
                    className="focusable h-1.5 flex-1 accent-accent"
                  />
                  <span className="w-8 text-right font-mono">{value.toFixed(2)}</span>
                </label>
              ),
            )}
          </div>
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-meta text-muted">
            <input
              type="checkbox"
              checked={audition}
              onChange={(e) => setAudition(e.target.checked)}
              className="focusable accent-accent"
            />
            🎯 audition 8 seeds, keep the best (uncheck to use the exact seed)
          </label>
          <label
            className={`mt-1.5 flex items-center gap-2 text-meta ${brainUp ? "cursor-pointer text-muted" : "cursor-not-allowed text-muted/40"}`}
            title={brainUp ? "The local brain reads the vibe brief and picks genre/BPM/mode/feel" : "Brain offline. Start it with brain/brain-server.sh --start"}
          >
            <input
              type="checkbox"
              checked={useBrain && brainUp}
              disabled={!brainUp}
              onChange={(e) => setUseBrain(e.target.checked)}
              className="focusable accent-accent"
            />
            🧠 let the brain read the brief (genre, tempo, feel, section hints)
          </label>
          <Button variant="primary" className="mt-4 w-full shadow-[0_0_16px_rgba(34,204,255,0.25)]" onClick={() => compose()} disabled={busy !== null}>
            {busy === "compose" ? <Spinner /> : "⚡"} Compose
          </Button>
          <Button
            variant="subtle"
            className="mt-2 w-full"
            onClick={() => compose(true)}
            disabled={busy !== null}
            title="Blank 8-bar loop at your BPM/key. Program every lane yourself in the sequencer"
          >
            🎛 Start from scratch
          </Button>
        </Card>

        <Card className="p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Track library</h3>
          {tracks === null ? (
            <Spinner />
          ) : tracks.length === 0 ? (
            <p className="text-xs text-muted">Nothing yet. Compose your first signal.</p>
          ) : (
            <ul className="space-y-1">
              {tracks.map((t) => (
                <li key={t.id} className="group flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTrack(t)}
                    className={`focusable min-w-0 flex-1 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                      track?.id === t.id ? "bg-accent/10 text-fg ring-1 ring-accent/40" : "text-muted hover:bg-panel-2 hover:text-fg"
                    }`}
                  >
                    <span className="block truncate">{t.name}</span>
                    <span className="block truncate text-2xs text-muted">
                      {GENRES[t.controls.genre].label} · {t.controls.bpm} bpm · seed {t.controls.seed}
                      {t.render ? " · rendered" : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeTrack(t.id)}
                    className="hidden text-meta text-danger/70 hover:text-danger group-hover:block"
                    title="Delete track"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* ── The instrument ─────────────────────────────────────────────── */}
      <div className="space-y-4">
        {!track ? (
          <Card className="grid min-h-[420px] place-items-center p-8 text-center">
            <div>
              <p className="text-2xl">🎛</p>
              <p className="mt-2 text-sm text-muted">
                Compose a signal. Everything you hear is synthesized from math, locally, from one seed.
              </p>
            </div>
          </Card>
        ) : (
          <>
            {/* Transport */}
            <Card className={`p-4 ${playing ? "shadow-[0_0_28px_rgba(34,204,255,0.12)]" : ""}`}>
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  size="sm"
                  className={playing ? "shadow-[0_0_14px_rgba(34,204,255,0.5)]" : ""}
                  disabled={state.status === "rendering" || state.status === "error"}
                  onClick={() => (playing ? pause() : play())}
                >
                  {state.status === "rendering" ? <Spinner /> : playing ? "⏸" : "▶"}
                </Button>
                <span className="font-mono text-xs text-muted">
                  {formatClock(state.position)} / {formatClock(state.duration)}
                </span>
                {state.status === "rendering" && (
                  <span className="text-meta text-accent">
                    synthesizing… {Math.round(state.progress * 100)}%
                  </span>
                )}
                {state.status === "error" && <Badge tone="danger">{state.error}</Badge>}
                <span className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFollow((f) => !f)}
                    title="Follow playhead: the selected section (toolbar + sequencer) tracks playback automatically"
                    className={`focusable rounded-md border px-2 py-1 text-meta ${follow ? "border-accent/50 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg"}`}
                  >
                    ⇥ follow
                  </button>
                  <label className="flex items-center gap-1 text-meta text-muted" title="Change tempo in place. No notes regenerate; patterns are grid-based">
                    bpm
                    <input
                      type="number"
                      min={60}
                      max={200}
                      key={`bpm-${track.id}-${track.controls.bpm}`}
                      defaultValue={track.controls.bpm}
                      onBlur={(e) => {
                        const bpm = Math.round(Number(e.target.value) || track.controls.bpm);
                        if (bpm === track.controls.bpm) return;
                        patch({ controls: { bpm } }, "tempo");
                      }}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                      className="focusable h-8 w-16 rounded-md border border-line bg-panel-2 px-2 text-xs text-fg"
                    />
                  </label>
                  <Button
                    variant="subtle"
                    size="sm"
                    disabled={busy !== null}
                    title="Render every lane solo as a 24-bit WAV. Drop them onto DAW tracks next to your vocals"
                    onClick={async () => {
                      setBusy("stems");
                      try {
                        setStems(await exportSignalStems(track.id));
                        toast("stems rendered. download below", "success");
                      } catch (e) {
                        toast(e instanceof Error ? e.message : "Stem export failed.");
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    {busy === "stems" ? <Spinner /> : "🎚"} Stems
                  </Button>
                  <a
                    href={`/api/signal/${track.id}/midi`}
                    download
                    title="Export the composition as a Standard MIDI File. Open it in any DAW"
                    className="focusable flex h-8 items-center rounded-md border border-line bg-panel-2 px-2 text-xs text-muted hover:border-line-strong hover:text-fg"
                  >
                    ⬇ MIDI
                  </a>
                  <select
                    value={loudness}
                    onChange={(e) => setLoudness(e.target.value as "streaming" | "club")}
                    title="Loudness target: streaming ≈ -14 LUFS (normalization-proof) · club ≈ -10 LUFS (denser)"
                    className="focusable h-8 rounded-md border border-line bg-panel-2 px-2 text-xs text-fg hover:border-line-strong"
                  >
                    <option value="streaming">-14 LUFS</option>
                    <option value="club">club -10</option>
                  </select>
                  <Button variant="subtle" size="sm" onClick={renderWav} disabled={busy !== null}>
                    {busy === "render" ? <Spinner /> : "💾"} Render WAV
                  </Button>
                  <Button
                    variant="subtle"
                    size="sm"
                    onClick={async () => {
                      setBusy("variations");
                      try {
                        setVariations(await signalVariations(track.id, 4));
                      } catch (e) {
                        toast(e instanceof Error ? e.message : "Variations failed.");
                      } finally {
                        setBusy(null);
                      }
                    }}
                    disabled={busy !== null}
                    title="Render 4 candidate-seed excerpts of the hook section. Pick by ear"
                  >
                    {busy === "variations" ? <Spinner /> : "🎲"} Variations
                  </Button>
                </span>
              </div>
              <WaveformCanvas
                peaks={state.wave?.peaks ?? track.render?.peaks ?? null}
                bands={state.wave?.bands ?? track.render?.bands ?? null}
                bandsLow={state.wave?.bandsLow ?? track.render?.bandsLow ?? null}
                sectionStarts={track.spec.sections.map((s) => s.startBar * ((60 / track.spec.bpm) * 4))}
                position={state.position}
                duration={state.duration}
                onSeek={seek}
              />
              <DetailWaveCanvas
                detail={state.wave?.detail ?? track.render?.detail ?? null}
                bpm={track.controls.bpm}
                duration={state.duration}
                sections={track.spec.sections.map((s) => ({
                  startSec: s.startBar * ((60 / track.spec.bpm) * 4),
                  label: s.label,
                }))}
                getPosition={getPosition}
                onSeek={seek}
                active={playing}
              />
              <div className="mt-2">
                <SpectrumCanvas analyser={analyser} active={playing} />
              </div>
              {stems && (
                <div className="mt-3 space-y-1 rounded-lg border border-warm/30 bg-warm/5 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-meta font-medium text-warm">
                      🎚 stems · one 24-bit WAV per lane, natural in-mix balance (vocals space left open)
                    </span>
                    <button className="text-meta text-muted hover:text-fg" onClick={() => setStems(null)}>✕</button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {stems.map((st) => (
                      <a
                        key={st.laneId}
                        href={viewUrl({ filename: st.filename, subfolder: "", type: "input" })}
                        download={`${track.name} · ${st.name}.wav`}
                        className="focusable rounded-md border border-line bg-panel-2 px-2 py-1 text-meta text-muted hover:border-line-strong hover:text-fg"
                      >
                        ⬇ {st.name}
                      </a>
                    ))}
                    {track.render && (
                      <a
                        href={viewUrl({ filename: track.render.filename, subfolder: "", type: "input" })}
                        download={`${track.name} · Master.wav`}
                        className="focusable rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-meta text-accent"
                      >
                        ⬇ Master
                      </a>
                    )}
                  </div>
                </div>
              )}
              {variations && (
                <div className="mt-3 space-y-1.5 rounded-lg border border-accent/25 bg-accent/5 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-meta font-medium text-accent">
                      🎲 hook excerpts · pick by ear
                    </span>
                    <button className="text-meta text-muted hover:text-fg" onClick={() => setVariations(null)}>
                      ✕
                    </button>
                  </div>
                  {variations.map((v) => (
                    <div key={v.seed} className="flex items-center gap-2">
                      <audio
                        src={viewUrl({ filename: v.filename, subfolder: "", type: "input" })}
                        controls
                        preload="none"
                        className="h-8 min-w-0 flex-1"
                      />
                      <span className="shrink-0 font-mono text-2xs text-muted">seed {v.seed}</span>
                      <Button
                        variant="subtle"
                        size="sm"
                        disabled={busy !== null}
                        onClick={async () => {
                          setBusy("pick");
                          try {
                            applyTrack(await patchSignalTrack(track.id, { controls: { seed: v.seed } }));
                            setVariations(null);
                            toast(`re-seeded to ${v.seed}`, "success");
                          } catch (e) {
                            toast(e instanceof Error ? e.message : "Re-seed failed.");
                          } finally {
                            setBusy(null);
                          }
                        }}
                      >
                        use this
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {brainUp && (
                <form
                  className="mt-3 flex gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const instruction = direction.trim();
                    if (!instruction) return;
                    setBusy("direct");
                    try {
                      const res = await directSignalTrack(track.id, instruction);
                      applyTrack(res.track);
                      setDirection("");
                      toast(`🧠 ${res.note}`, "info");
                    } catch (err) {
                      toast(err instanceof Error ? err.message : "Direction failed.");
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  <input
                    value={direction}
                    onChange={(e) => setDirection(e.target.value)}
                    placeholder='tell the composer… "make the drop harder" · "less melody, more pulse"'
                    className="focusable min-w-0 flex-1 rounded-md border border-line bg-panel-2 px-3 py-1.5 text-xs text-fg placeholder:text-muted/50"
                  />
                  <Button variant="subtle" size="sm" type="submit" disabled={busy !== null || !direction.trim()}>
                    {busy === "direct" ? <Spinner /> : "🎙"}
                  </Button>
                </form>
              )}
            </Card>

            {/* Audio layers: the artist's recorded stems inside the track */}
            <Panel id="layers" title={`Audio layers · ${track.spec.samples?.length ?? 0} recorded stems mixed with the synth lanes`}>
              <div className="mb-2 flex flex-wrap items-center gap-2 text-meta">
                <select
                  value={pickPath}
                  onFocus={() => {
                    if (!audioFiles) listPublicAudioFiles().then(setAudioFiles).catch(() => setAudioFiles([]));
                  }}
                  onChange={(e) => setPickPath(e.target.value)}
                  className="focusable min-w-0 max-w-md flex-1 rounded-md border border-line bg-panel-2 px-2 py-1 text-xs text-fg"
                >
                  <option value="">choose an audio file from public/…</option>
                  {(audioFiles ?? []).map((f) => (
                    <option key={f.path} value={f.path}>{f.path} · {f.sizeMB}MB</option>
                  ))}
                </select>
                <Button
                  variant="subtle"
                  size="sm"
                  disabled={!pickPath || busy !== null || (track.spec.samples?.length ?? 0) >= 8}
                  onClick={() =>
                    patch({ sample: { op: "add", source: { kind: "public", path: pickPath } } }, "sample").then(() => setPickPath(""))
                  }
                >
                  ＋ add layer
                </Button>
                <span className="text-muted">vocals? leave duck OFF · engine layers? duck ON</span>
              </div>
              {(track.spec.samples ?? []).length === 0 ? (
                <p className="text-meta text-muted">
                  No layers yet. Drop your stems in public/ and add them here. Preview for
                  layered tracks streams the rendered WAV (💾 Render first).
                </p>
              ) : (
                <div className="space-y-1.5">
                  {(track.spec.samples ?? []).map((clip) => (
                    <div key={clip.id} className={`flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-meta ${clip.muted ? "opacity-50" : ""}`}>
                      <span className="min-w-0 flex-1 truncate font-medium">{clip.name}</span>
                      <button
                        type="button"
                        onClick={() => patch({ sample: { op: "update", id: clip.id, muted: !clip.muted } }, "sample")}
                        className={`focusable rounded-md border px-2 py-0.5 text-2xs ${clip.muted ? "border-danger/50 text-danger" : "border-line text-muted hover:text-fg"}`}
                      >
                        {clip.muted ? "muted" : "mute"}
                      </button>
                      <button
                        type="button"
                        onClick={() => patch({ sample: { op: "update", id: clip.id, duck: !clip.duck } }, "sample")}
                        title="Duck under the kick like the synth lanes (leave off for vocals)"
                        className={`focusable rounded-md border px-2 py-0.5 text-2xs ${clip.duck ? "border-accent/50 text-accent" : "border-line text-muted hover:text-fg"}`}
                      >
                        {clip.duck ? "ducking" : "duck"}
                      </button>
                      <label className="flex items-center gap-1.5 text-muted">
                        gain
                        <input
                          type="range" min={0} max={1.5} step={0.05}
                          key={`g-${clip.id}-${clip.gain}`}
                          defaultValue={clip.gain}
                          onPointerUp={(e) => patch({ sample: { op: "update", id: clip.id, gain: Number((e.target as HTMLInputElement).value) } }, "sample")}
                          className="focusable h-1 w-24 accent-accent"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-muted">
                        pan
                        <input
                          type="range" min={-1} max={1} step={0.1}
                          key={`p-${clip.id}-${clip.pan}`}
                          defaultValue={clip.pan}
                          onPointerUp={(e) => patch({ sample: { op: "update", id: clip.id, pan: Number((e.target as HTMLInputElement).value) } }, "sample")}
                          className="focusable h-1 w-16 accent-accent"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => patch({ sample: { op: "remove", id: clip.id } }, "sample")}
                        className="focusable text-meta text-danger/70 hover:text-danger"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            {/* Producer tier: hand-edit any pattern on the same spec */}
            <Panel id="sequencer" title="Sequencer · hand-edit any lane">
              <PatternEditor
                track={track}
                onUpdated={applyTrack}
                sectionId={selectedSectionId}
                onSectionChange={setSelectedSectionId}
              />
            </Panel>

            {/* Arrangement matrix — the multi-track view */}
            <Panel
              id="arrangement"
              title={`Arrangement · ${track.spec.sections.length} sections · ${totalBars} bars · ${track.spec.lanes.length} tracks`}
            >
              <ArrangementMatrix
                track={track}
                selectedSectionId={selectedSectionId}
                onSelectSection={setSelectedSectionId}
                onUpdated={applyTrack}
                position={state.position}
                duration={state.duration}
                onSeek={seek}
              />
            </Panel>

            {/* Lane mixer */}
            <Panel id="lanes" title="Lanes · mixer">
              <div className="space-y-2">
                {track.spec.lanes.map((lane) => (
                  <LaneRow
                    key={lane.id}
                    lane={lane}
                    busy={busy}
                    onMix={(mix) => patch({ lane: { id: lane.id, ...mix } }, `lane-${lane.id}`)}
                    onReroll={() => patch({ regenerateLaneId: lane.id }, `reroll-${lane.id}`)}
                    codeOpen={codeLane === lane.id}
                    onToggleCode={() => setCodeLane(codeLane === lane.id ? null : lane.id)}
                    code={track.code[lane.id] ?? ""}
                  />
                ))}
              </div>
              <p className="mt-3 text-2xs text-muted">
                🔒 locked lanes survive rerolls and control changes · pattern code is a read-only
                artifact; the spec is the source of truth
              </p>
            </Panel>
          </>
        )}
      </div>

    </div>
  );
}

function LaneRow({
  lane,
  busy,
  onMix,
  onReroll,
  codeOpen,
  onToggleCode,
  code,
}: {
  lane: LaneSpec;
  busy: string | null;
  onMix: (mix: { muted?: boolean; locked?: boolean; gain?: number; pan?: number; voice?: string }) => void;
  onReroll: () => void;
  codeOpen: boolean;
  onToggleCode: () => void;
  code: string;
}) {
  const [gain, setGain] = useState(lane.gain);
  const [pan, setPan] = useState(lane.pan);
  useEffect(() => {
    setGain(lane.gain);
    setPan(lane.pan);
  }, [lane.gain, lane.pan]);
  const rerolling = busy === `reroll-${lane.id}`;
  return (
    <div className={`rounded-lg border border-line px-3 py-2 ${lane.muted ? "opacity-50" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-16 text-xs font-medium">{lane.name}</span>
        {LANE_VOICES[lane.kind].length > 1 ? (
          <select
            value={lane.voice}
            onChange={(e) => onMix({ voice: e.target.value })}
            title="Swap this lane's instrument. Same notes, different synth"
            className="focusable rounded-full border border-line bg-panel-2 px-1.5 py-0.5 font-mono text-3xs text-muted hover:border-line-strong hover:text-fg"
          >
            {LANE_VOICES[lane.kind].map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        ) : (
          <span className="rounded-full border border-line px-1.5 py-0.5 font-mono text-3xs text-muted">
            {lane.voice}
          </span>
        )}
        <button
          type="button"
          onClick={() => onMix({ muted: !lane.muted })}
          className={`focusable rounded-md border px-2 py-0.5 text-2xs ${lane.muted ? "border-danger/50 text-danger" : "border-line text-muted hover:text-fg"}`}
        >
          {lane.muted ? "muted" : "mute"}
        </button>
        <button
          type="button"
          onClick={() => onMix({ locked: !lane.locked })}
          title="Locked lanes survive rerolls and full regenerations"
          className={`focusable rounded-md border px-2 py-0.5 text-2xs ${lane.locked ? "border-warm/60 text-warm shadow-[0_0_8px_rgba(232,196,127,0.25)]" : "border-line text-muted hover:text-fg"}`}
        >
          {lane.locked ? "🔒 locked" : "🔓 lock"}
        </button>
        <Button
          variant="subtle"
          size="sm"
          onClick={onReroll}
          disabled={busy !== null || lane.locked}
          title={lane.locked ? "Unlock to reroll" : "Regenerate just this lane (same everything else)"}
        >
          {rerolling ? <Spinner /> : "🎲"} reroll
        </Button>
        <label className="ml-auto flex items-center gap-1.5 text-2xs text-muted">
          gain
          <input
            type="range" min={0} max={1.5} step={0.05} value={gain}
            onChange={(e) => setGain(Number(e.target.value))}
            onPointerUp={() => onMix({ gain })}
            className="focusable h-1 w-20 accent-accent"
          />
        </label>
        <label className="flex items-center gap-1.5 text-2xs text-muted">
          pan
          <input
            type="range" min={-1} max={1} step={0.1} value={pan}
            onChange={(e) => setPan(Number(e.target.value))}
            onPointerUp={() => onMix({ pan })}
            className="focusable h-1 w-16 accent-accent"
          />
        </label>
        <button
          type="button"
          onClick={onToggleCode}
          className="focusable rounded-md border border-line px-2 py-0.5 font-mono text-2xs text-muted hover:text-fg"
        >
          {codeOpen ? "hide code" : "code"}
        </button>
      </div>
      {codeOpen && (
        <pre className="mt-2 max-h-48 overflow-auto rounded-md border border-line bg-black/50 p-2 font-mono text-2xs leading-relaxed text-cyan-200/90">
          {code}
        </pre>
      )}
    </div>
  );
}
