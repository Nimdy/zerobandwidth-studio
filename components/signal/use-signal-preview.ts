"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WaveData } from "@/lib/signal/peaks";
import type { SignalSpec } from "@/lib/signal/types";

/**
 * Browser preview transport: renders the spec in a worker (same DSP core as
 * the server export — bit-identical audio), plays it through Web Audio, and
 * exposes an AnalyserNode for the visualizer. One authoritative transport:
 * play/pause/seek/stop, position polling, hard panic-stop on unmount.
 */

export interface PreviewState {
  status: "idle" | "rendering" | "ready" | "playing" | "paused" | "error";
  /** Render progress 0..1 while rendering. */
  progress: number;
  /** Playhead seconds. */
  position: number;
  duration: number;
  error: string | null;
  /** Banded waveform data (overview + scrolling detail). */
  wave: WaveData | null;
}

/**
 * Two transport modes: synth-only tracks render in the worker (instant,
 * bit-identical to export); tracks with AUDIO LAYERS stream the rendered
 * WAV instead (decoding six 6-minute stems in the browser would cost
 * ~700MB — the server already mixed them). File mode needs a render.
 */
export function useSignalPreview(spec: SignalSpec | null, renderUrl: string | null = null) {
  const [state, setState] = useState<PreviewState>({
    status: "idle",
    progress: 0,
    position: 0,
    duration: 0,
    error: null,
    wave: null,
  });
  const workerRef = useRef<Worker | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const startedAtRef = useRef(0); // ctx.currentTime when playback started
  const offsetRef = useRef(0); // seconds into the buffer at start
  const jobRef = useRef(0);
  const clockRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const playRef = useRef<((fromSec?: number) => void) | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const mediaSrcRef = useRef<MediaElementAudioSourceNode | null>(null);
  const fileMode = Boolean(spec?.samples?.length);

  const stopSource = useCallback(() => {
    if (sourceRef.current) {
      try {
        sourceRef.current.onended = null;
        sourceRef.current.stop();
      } catch {
        /* already stopped */
      }
      sourceRef.current = null;
    }
    if (clockRef.current) {
      clearInterval(clockRef.current);
      clockRef.current = null;
    }
  }, []);

  // Render whenever the spec MEANINGFULLY changes (stable content key — a
  // server round-trip that returns identical music must not re-render).
  const specKey = useMemo(() => (spec ? JSON.stringify(spec) : null), [spec]);

  // FILE MODE: stream the rendered WAV through an <audio> element.
  useEffect(() => {
    if (!fileMode) return;
    stopSource();
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.src = "";
      audioElRef.current = null;
      mediaSrcRef.current?.disconnect();
      mediaSrcRef.current = null;
    }
    if (!renderUrl) {
      setState((s) => ({ ...s, status: "error", progress: 0, position: 0, duration: 0, wave: null, error: "This track has audio layers. Hit 💾 Render WAV, then play." }));
      return;
    }
    const el = new Audio(renderUrl);
    el.preload = "auto";
    audioElRef.current = el;
    const onMeta = () => setState((s) => ({ ...s, status: "ready", progress: 1, duration: el.duration || 0, position: 0, error: null, wave: null }));
    const onEnd = () => setState((s) => ({ ...s, status: "ready", position: 0 }));
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("ended", onEnd);
    setState((s) => ({ ...s, status: "rendering", progress: 0.5, error: null, wave: null }));
    return () => {
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("ended", onEnd);
      el.pause();
    };
  }, [fileMode, renderUrl, stopSource]);

  useEffect(() => {
    if (!spec || !specKey || fileMode) return;
    const jobId = (jobRef.current += 1);
    // HOT-SWAP: keep playing the old buffer while the new one renders — an
    // arrangement click should never stop the music. We only note that a
    // render is in flight; the swap happens when the buffer lands.
    const wasIdle = !sourceRef.current && !bufferRef.current;
    if (wasIdle) {
      setState((s) => ({ ...s, status: "rendering", progress: 0, position: 0, error: null }));
    } else {
      setState((s) => ({ ...s, progress: 0, error: null }));
    }

    if (!workerRef.current) {
      workerRef.current = new Worker(new URL("./render-worker.ts", import.meta.url), { type: "module" });
    }
    const worker = workerRef.current;
    const onMessage = (e: MessageEvent) => {
      const msg = e.data as
        | { type: "progress"; jobId: number; done: number; total: number }
        | { type: "done"; jobId: number; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; sampleRate: number; wave?: WaveData }
        | { type: "error"; jobId: number; error: string };
      if (msg.jobId !== jobRef.current) return; // stale job
      if (msg.type === "progress") {
        setState((s) => ({ ...s, progress: msg.done / msg.total }));
      } else if (msg.type === "done") {
        const ctx = (ctxRef.current ??= new AudioContext());
        const buffer = ctx.createBuffer(2, msg.left.length, msg.sampleRate);
        buffer.copyToChannel(msg.left, 0);
        buffer.copyToChannel(msg.right, 1);
        // Seamless swap: if we're mid-playback, restart the new buffer at the
        // current position; otherwise land ready at the top.
        const playing = sourceRef.current != null;
        const pos = playing
          ? Math.min(offsetRef.current + ctx.currentTime - startedAtRef.current, buffer.duration - 0.05)
          : 0;
        bufferRef.current = buffer;
        offsetRef.current = Math.max(0, pos);
        if (playing) {
          playRef.current?.(offsetRef.current);
        }
        setState((s) => ({
          ...s,
          status: sourceRef.current ? "playing" : "ready",
          progress: 1,
          duration: buffer.duration,
          wave: msg.wave ?? null,
        }));
      } else {
        setState((s) => ({ ...s, status: "error", error: msg.error }));
      }
    };
    worker.addEventListener("message", onMessage);
    const onCrash = () => {
      if (jobRef.current !== jobId) return;
      setState((s) => ({
        ...s,
        status: "error",
        error: "Preview render crashed (long tracks are heavy in-browser). Hit 💾 Render WAV instead.",
      }));
    };
    worker.addEventListener("error", onCrash);
    // Stall watchdog: no progress within 45s = wedged worker (silent OOM).
    let lastBeat = Date.now();
    const beat = (e: MessageEvent) => {
      if ((e.data as { jobId?: number }).jobId === jobId) lastBeat = Date.now();
    };
    worker.addEventListener("message", beat);
    const watchdog = setInterval(() => {
      if (jobRef.current !== jobId) {
        clearInterval(watchdog);
        return;
      }
      if (Date.now() - lastBeat > 45_000) {
        clearInterval(watchdog);
        workerRef.current?.terminate();
        workerRef.current = null;
        onCrash();
      }
    }, 5_000);
    worker.postMessage({ spec: JSON.parse(specKey), jobId });
    return () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("message", beat);
      worker.removeEventListener("error", onCrash);
      clearInterval(watchdog);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- specKey IS the spec
  }, [specKey, stopSource]);

  const play = useCallback((fromSec?: number) => {
    if (fileMode) {
      const el = audioElRef.current;
      if (!el) return;
      const ctx = (ctxRef.current ??= new AudioContext());
      void ctx.resume();
      if (!analyserRef.current) {
        analyserRef.current = ctx.createAnalyser();
        analyserRef.current.fftSize = 8192; // fine low-end bins for the log bands
        analyserRef.current.smoothingTimeConstant = 0.82;
        analyserRef.current.connect(ctx.destination);
      }
      if (!mediaSrcRef.current) {
        mediaSrcRef.current = ctx.createMediaElementSource(el);
        mediaSrcRef.current.connect(analyserRef.current);
      }
      if (fromSec != null) el.currentTime = fromSec;
      void el.play();
      if (clockRef.current) clearInterval(clockRef.current);
      clockRef.current = setInterval(() => {
        setState((s) => ({ ...s, position: el.currentTime }));
      }, 100);
      setState((s) => ({ ...s, status: "playing" }));
      return;
    }
    const ctx = ctxRef.current;
    const buffer = bufferRef.current;
    if (!ctx || !buffer) return;
    void ctx.resume();
    stopSource();
    if (!analyserRef.current) {
      analyserRef.current = ctx.createAnalyser();
      analyserRef.current.fftSize = 8192;
      analyserRef.current.smoothingTimeConstant = 0.82;
      analyserRef.current.connect(ctx.destination);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(analyserRef.current);
    const offset = Math.max(0, Math.min(fromSec ?? offsetRef.current, buffer.duration - 0.01));
    source.start(0, offset);
    startedAtRef.current = ctx.currentTime;
    offsetRef.current = offset;
    sourceRef.current = source;
    source.onended = () => {
      // Natural end of the buffer → back to ready at the top.
      if (sourceRef.current === source) {
        stopSource();
        offsetRef.current = 0;
        setState((s) => ({ ...s, status: "ready", position: 0 }));
      }
    };
    clockRef.current = setInterval(() => {
      setState((s) => ({
        ...s,
        position: Math.min(buffer.duration, offsetRef.current + ctx.currentTime - startedAtRef.current),
      }));
    }, 100);
    setState((s) => ({ ...s, status: "playing" }));
  }, [stopSource, fileMode]);

  const pause = useCallback(() => {
    if (fileMode) {
      audioElRef.current?.pause();
      if (clockRef.current) {
        clearInterval(clockRef.current);
        clockRef.current = null;
      }
      setState((s) => ({ ...s, status: "paused", position: audioElRef.current?.currentTime ?? s.position }));
      return;
    }
    const ctx = ctxRef.current;
    if (!ctx || !sourceRef.current) return;
    offsetRef.current = offsetRef.current + ctx.currentTime - startedAtRef.current;
    stopSource();
    setState((s) => ({ ...s, status: "paused", position: offsetRef.current }));
  }, [stopSource, fileMode]);

  const seek = useCallback(
    (sec: number) => {
      if (fileMode) {
        const el = audioElRef.current;
        if (el) {
          el.currentTime = sec;
          setState((s) => ({ ...s, position: sec }));
        }
        return;
      }
      const wasPlaying = sourceRef.current != null;
      offsetRef.current = sec;
      if (wasPlaying) play(sec);
      else setState((s) => ({ ...s, position: sec }));
    },
    [play, fileMode],
  );

  useEffect(() => {
    playRef.current = play;
  });

  /** Live playhead without React state churn — for RAF-driven canvases. */
  const getPosition = useCallback((): number => {
    if (fileMode) return audioElRef.current?.currentTime ?? 0;
    const ctx = ctxRef.current;
    if (sourceRef.current && ctx) {
      return Math.min(
        offsetRef.current + ctx.currentTime - startedAtRef.current,
        bufferRef.current?.duration ?? Infinity,
      );
    }
    return offsetRef.current;
  }, [fileMode]);

  // Panic stop on unmount.
  useEffect(
    () => () => {
      stopSource();
      audioElRef.current?.pause();
      audioElRef.current = null;
      workerRef.current?.terminate();
      workerRef.current = null;
      void ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
    },
    [stopSource],
  );

  return { state, play, pause, seek, analyser: analyserRef, getPosition };
}
