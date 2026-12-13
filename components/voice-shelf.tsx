"use client";

import { useEffect, useRef, useState } from "react";
import type { Character, Voice } from "@/lib/projects/types";
import { deleteVoice, listVoices, uploadVoice, viewUrl } from "@/lib/api-client";
import { Button, Select, Spinner } from "@/components/ui/primitives";
import { toast } from "@/components/toast";

/**
 * Voice Library shelf (epic #43) — the character's voice SAMPLES plus the
 * VOICE STUDIO: record or upload takes, then ENGINEER them with a DSP rack
 * (pitch with formants preserved, formant-only shift — the "another person"
 * knob — speed, tone tilt) and save the result as a new first-class voice.
 * Saved voices belong to the actor, and
 * the Suno pack button bounces the takes into one clean ≤60s WAV for upload.
 * All CPU (bundled ffmpeg's rubberband) — never touches the GPU guardian.
 */

interface RackParams {
  pitchSemis: number;
  formantSemis: number;
  speed: number;
  tiltDb: number;
}
const RACK_DEFAULT: RackParams = { pitchSemis: 0, formantSemis: 0, speed: 1, tiltDb: 0 };
const KNOBS: { key: keyof RackParams; label: string; min: number; max: number; step: number; hint: string }[] = [
  { key: "pitchSemis", label: "pitch", min: -12, max: 12, step: 0.5, hint: "semitones, formants preserved (same person, deeper/higher)" },
  { key: "formantSemis", label: "formant", min: -6, max: 6, step: 0.5, hint: "voice size/character at constant pitch, the 'someone else' knob" },
  { key: "speed", label: "speed", min: 0.5, max: 2, step: 0.01, hint: "tempo without pitch change" },
  { key: "tiltDb", label: "tone", min: -8, max: 8, step: 0.5, hint: "dark ↔ bright spectral tilt (dB)" },
];

interface MicrophoneCapture {
  cancelled: boolean;
  stream: MediaStream | null;
  recorder: MediaRecorder | null;
}

function releaseMicrophone(capture: MicrophoneCapture) {
  capture.cancelled = true;
  if (capture.recorder) {
    // Closing the editor cancels capture; only the explicit Stop action saves.
    capture.recorder.onstop = null;
    if (capture.recorder.state !== "inactive") capture.recorder.stop();
  }
  capture.stream?.getTracks().forEach((track) => track.stop());
  capture.stream = null;
}

export function VoiceShelf({ character }: { character: Character }) {
  const [voices, setVoices] = useState<Voice[] | null>(null);
  /* The takes fold away by default (2026-09-29, the owner: the voice "should collapse" so the character page fits without scrolling). */
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [voicesError, setVoicesError] = useState<string | null>(null);
  const [voicesRead, setVoicesRead] = useState(0);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [studioFor, setStudioFor] = useState<string | null>(null);
  const [rack, setRack] = useState<RackParams>(RACK_DEFAULT);
  const [preview, setPreview] = useState<{ src: string; forId: string } | null>(null);
  const [auditioning, setAuditioning] = useState(false);
  const [saveLabel, setSaveLabel] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const captureRef = useRef<MicrophoneCapture | null>(null);
  // Voice DESIGNER — blend Kokoro base voices into a brand-new voice (:8095)
  const [designOpen, setDesignOpen] = useState(false);
  const [baseVoices, setBaseVoices] = useState<string[] | null>(null);
  const [designError, setDesignError] = useState<string | null>(null);
  const [blend, setBlend] = useState<{ voice: string; weight: number }[]>([
    { voice: "am_adam", weight: 0.6 },
    { voice: "bm_george", weight: 0.4 },
    { voice: "", weight: 0 },
  ]);
  const [designText, setDesignText] = useState(`I am ${character.name}. This voice was designed, not recorded.`);
  const [designSpeed, setDesignSpeed] = useState(1);
  const [designPreview, setDesignPreview] = useState<string | null>(null);
  const [designBusy, setDesignBusy] = useState(false);
  const [designLabel, setDesignLabel] = useState("");

  async function openDesigner() {
    setDesignOpen((v) => !v);
    setDesignPreview(null);
    if (designOpen) return;
    if (baseVoices === null) {
      setDesignError(null);
      try {
        const r = await fetch("/api/voices/design");
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Voice service down");
        setBaseVoices(j.voices);
      } catch (e) {
        setDesignError(e instanceof Error ? e.message : "Voice Designer unavailable.");
      }
    }
  }

  async function design(save: boolean) {
    setDesignBusy(true);
    if (!save) setDesignPreview(null);
    try {
      const r = await fetch("/api/voices/design", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: designText,
          blend: blend.filter((b) => b.voice && b.weight > 0),
          speed: designSpeed,
          ...(save ? { save: { characterId: character.id, label: designLabel.trim() || undefined } } : {}),
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Design failed");
      if (save) {
        setVoices((prev) => [j.voice, ...(prev ?? [])]);
        setDesignOpen(false);
        setDesignLabel("");
        toast(`"${j.voice.label}" designed and saved to this actor.`, "info");
      } else {
        setDesignPreview(viewUrl(j.preview));
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Design failed.", "error");
    } finally {
      setDesignBusy(false);
    }
  }

  useEffect(() => {
    let dead = false;
    setVoicesError(null);
    listVoices(character.id)
      .then((v) => !dead && setVoices(v))
      .catch((error) => !dead && setVoicesError(error instanceof Error ? error.message : "Could not load voice samples."));
    return () => {
      dead = true;
    };
  }, [character.id, voicesRead]);

  useEffect(() => {
    setRecording(false);
    return () => {
      if (captureRef.current) releaseMicrophone(captureRef.current);
      captureRef.current = null;
    };
  }, [character.id]);

  async function onPick(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const f of Array.from(files)) {
        const v = await uploadVoice(character.id, f);
        setVoices((prev) => [v, ...(prev ?? [])]);
      }
      toast(`${files.length} voice sample${files.length === 1 ? "" : "s"} added to ${character.name}.`, "info");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Voice upload failed.", "error");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  /** Mic capture — the recording lands in the library like any uploaded take. */
  async function toggleRecord() {
    if (captureRef.current) {
      captureRef.current.recorder?.stop();
      return;
    }
    const capture: MicrophoneCapture = { cancelled: false, stream: null, recorder: null };
    captureRef.current = capture;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      capture.stream = stream;
      if (capture.cancelled) {
        releaseMicrophone(capture);
        return;
      }
      const rec = new MediaRecorder(stream);
      capture.recorder = rec;
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        releaseMicrophone(capture);
        captureRef.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        const file = new File([blob], `mic-take-${Date.now()}.webm`, { type: blob.type });
        setBusy(true);
        try {
          const v = await uploadVoice(character.id, file);
          setVoices((prev) => [v, ...(prev ?? [])]);
          toast("Mic take saved. Open 🎛 Studio on it to engineer.", "info");
        } catch (e) {
          toast(e instanceof Error ? e.message : "Mic take upload failed.", "error");
        } finally {
          setBusy(false);
        }
      };
      rec.start();
      setRecording(true);
    } catch (e) {
      releaseMicrophone(capture);
      if (captureRef.current === capture) captureRef.current = null;
      toast(e instanceof Error ? e.message : "Microphone unavailable.", "error");
    }
  }

  async function audition(voiceId: string) {
    setAuditioning(true);
    setPreview(null);
    try {
      const r = await fetch("/api/voices/engineer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ voiceId, params: rack }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Engineering failed");
      setPreview({ src: viewUrl(j.preview), forId: voiceId });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Audition failed.", "error");
    } finally {
      setAuditioning(false);
    }
  }

  async function saveEngineered(voiceId: string) {
    setBusy(true);
    try {
      const r = await fetch("/api/voices/engineer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ voiceId, params: rack, save: { label: saveLabel.trim() || undefined } }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Save failed");
      setVoices((prev) => [j.voice, ...(prev ?? [])]);
      setStudioFor(null);
      setPreview(null);
      setSaveLabel("");
      toast(`"${j.voice.label}" saved to this actor.`, "info");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Save failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function exportSuno() {
    const ids = (voices ?? []).map((v) => v.id);
    if (!ids.length) return;
    setBusy(true);
    try {
      const r = await fetch("/api/voices/export-suno", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ voiceIds: ids }),
      });
      if (!r.ok) throw new Error((await r.json()).error ?? "Export failed");
      const blob = await r.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `voice-pack-${character.name.replace(/[^a-z0-9_-]/gi, "_")}.wav`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast(`Voice pack bounced (${r.headers.get("x-pack-seconds") ?? "?"}s). Upload it to Suno.`, "info");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Export failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  const fmt = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : `${Math.round(s)}s`);

  return (
    <div className="mt-3 rounded-md border border-line/60 bg-black/20 p-2.5">
      {/* Wraps: in the Canvas's narrow Actor assets column (24rem) the four buttons go under the label instead of past the edge. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="text-meta font-semibold uppercase tracking-wider text-muted">🎙 Voice</span>
          <span className="text-2xs text-muted">record / upload takes · 🎛 engineer them · export to Suno</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {busy && <Spinner />}
          <Button variant={designOpen ? "primary" : "subtle"} size="sm" title="Design a NEW voice by blending base voices (Kokoro)" onClick={() => void openDesigner()}>
            🎨 Design
          </Button>
          <Button variant={recording ? "primary" : "subtle"} size="sm" disabled={busy} onClick={() => void toggleRecord()}>
            {recording ? "⏹ Stop" : "● Record"}
          </Button>
          <Button variant="subtle" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            ⬆ Add samples
          </Button>
          <Button variant="ghost" size="sm" disabled={busy || !(voices?.length)} title="Bounce all takes into one clean ≤60s WAV for Suno" onClick={() => void exportSuno()}>
            ⇪ Export pack
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a"
            multiple
            className="hidden"
            onChange={(e) => void onPick(e.target.files)}
          />
        </div>
      </div>
      {designOpen && (
        <div className="mt-2 space-y-1.5 rounded border border-line/50 bg-black/30 p-2">
          <div className="text-2xs text-muted">
            blend base voices into someone NEW; weights are relative, add the line they should say
          </div>
          {designError && <p role="alert" className="text-meta text-danger">{designError} Close and reopen Design to retry.</p>}
          {blend.map((b, i) => (
            <div key={i} className="flex items-center gap-2">
              <Select
                value={b.voice}
                size="xs" inline className="w-32"
                onChange={(e) => setBlend((rows) => rows.map((r, ri) => (ri === i ? { ...r, voice: e.target.value } : r)))}
              >
                <option value="">—</option>
                {(baseVoices ?? []).map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </Select>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={b.weight}
                className="flex-1 accent-violet-400"
                onChange={(e) => setBlend((rows) => rows.map((r, ri) => (ri === i ? { ...r, weight: Number(e.target.value) } : r)))}
              />
              <span className="w-8 font-mono text-2xs text-fg">{Math.round(b.weight * 100)}%</span>
            </div>
          ))}
          <div className="flex items-center gap-2">
            <input
              value={designText}
              onChange={(e) => setDesignText(e.target.value)}
              className="min-w-0 flex-1 rounded border border-line/60 bg-black/40 px-2 py-1 text-meta text-fg outline-none"
              placeholder="the line to speak"
            />
            <label className="flex items-center gap-1 text-2xs text-muted" title="speaking speed">
              spd
              <input type="range" min={0.5} max={1.5} step={0.05} value={designSpeed} className="w-16 accent-violet-400" onChange={(e) => setDesignSpeed(Number(e.target.value))} />
              <span className="font-mono text-fg">{designSpeed.toFixed(2)}</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" disabled={designBusy || !baseVoices?.length} onClick={() => void design(false)}>
              {designBusy ? "…" : "▶ Audition"}
            </Button>
            {designPreview && (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <audio controls autoPlay src={designPreview} className="h-7 max-w-[240px]" />
            )}
            <input
              value={designLabel}
              onChange={(e) => setDesignLabel(e.target.value)}
              placeholder="designed-voice"
              className="w-36 rounded border border-line/60 bg-black/40 px-2 py-1 text-meta text-fg outline-none"
            />
            <Button size="sm" variant="subtle" disabled={designBusy || !baseVoices?.length} onClick={() => void design(true)}>
              💾 Save voice
            </Button>
          </div>
        </div>
      )}
      {voicesError ? (
        <div role="alert" className="mt-2 text-meta text-danger">
          <p>{voicesError}</p>
          <Button size="sm" variant="subtle" onClick={() => setVoicesRead((read) => read + 1)}>Retry voice samples</Button>
        </div>
      ) : voices === null ? (
        <div className="mt-2 text-meta text-muted">loading…</div>
      ) : voices.length === 0 ? (
        <div className="mt-2 text-meta text-muted">No samples yet. Hit ● Record or drop in WAVs of {character.name}&apos;s voice.</div>
      ) : (
        <>
        <button
          type="button"
          onClick={() => setSamplesOpen((open) => !open)}
          aria-expanded={samplesOpen}
          className="focusable mt-2 flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-meta text-muted hover:text-fg"
        >
          <span aria-hidden>{samplesOpen ? "▾" : "▸"}</span>
          {voices.length} {voices.length === 1 ? "sample" : "samples"}
          {!samplesOpen && <span className="min-w-0 flex-1 truncate text-2xs text-muted/80">· {voices.map((v) => v.label).join(", ")}</span>}
        </button>
        {samplesOpen && (
        <ul className="mt-2 space-y-1.5">
          {voices.map((v) => (
            <li key={v.id} className="rounded bg-black/25 px-2 py-1.5">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-meta text-fg" title={v.note ?? v.label}>
                  {v.label} <span className="text-muted">· {fmt(v.durationSec)}</span>
                </span>
                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                <audio controls preload="none" src={viewUrl(v.audio)} className="h-7 max-w-[240px]" />
                <button
                  type="button"
                  className={`focusable rounded px-1.5 py-0.5 text-meta ${studioFor === v.id ? "bg-accent/20 text-fg" : "text-muted hover:text-fg"}`}
                  title="Voice Studio · engineer this take"
                  onClick={() => {
                    setStudioFor((cur) => (cur === v.id ? null : v.id));
                    setPreview(null);
                    setRack(RACK_DEFAULT);
                    setSaveLabel("");
                  }}
                >
                  🎛
                </button>
                <button
                  type="button"
                  className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-danger"
                  title="Delete this sample (removes the file)"
                  onClick={async () => {
                    try {
                      await deleteVoice(v.id);
                      setVoices((prev) => (prev ?? []).filter((x) => x.id !== v.id));
                    } catch (e) {
                      toast(e instanceof Error ? e.message : "Delete failed.", "error");
                    }
                  }}
                >
                  ✕
                </button>
              </div>
              {studioFor === v.id && (
                <div className="mt-2 space-y-1.5 rounded border border-line/50 bg-black/30 p-2">
                  {KNOBS.map((k) => (
                    <label key={k.key} className="flex items-center gap-2 text-2xs text-muted" title={k.hint}>
                      <span className="w-14 text-right">{k.label}</span>
                      <input
                        type="range"
                        min={k.min}
                        max={k.max}
                        step={k.step}
                        value={rack[k.key]}
                        className="flex-1 accent-violet-400"
                        onChange={(e) => setRack((r) => ({ ...r, [k.key]: Number(e.target.value) }))}
                      />
                      <span className="w-10 font-mono text-fg">{rack[k.key]}</span>
                    </label>
                  ))}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button size="sm" variant="primary" disabled={auditioning} onClick={() => void audition(v.id)}>
                      {auditioning ? "…" : "▶ Audition"}
                    </Button>
                    {preview?.forId === v.id && (
                      // eslint-disable-next-line jsx-a11y/media-has-caption
                      <audio controls autoPlay src={preview.src} className="h-7 max-w-[240px]" />
                    )}
                    <input
                      value={saveLabel}
                      onChange={(e) => setSaveLabel(e.target.value)}
                      placeholder={`${v.label}-engineered`}
                      className="w-40 rounded border border-line/60 bg-black/40 px-2 py-1 text-meta text-fg outline-none"
                    />
                    <Button size="sm" variant="subtle" disabled={busy} onClick={() => void saveEngineered(v.id)}>
                      💾 Save as new voice
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
        )}
        </>
      )}
    </div>
  );
}
