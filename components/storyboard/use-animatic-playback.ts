"use client";

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

/**
 * THE ANIMATIC'S CLOCK, ONE OWNER (2026-11-18). Moved out of `StoryboardAnimatic` unchanged so the Board's film
 * timeline plays the same way: pictures held for their lengths against the project's audio bed, nothing rendered.
 *
 * THE AUDIO IS THE CLOCK WHEN THERE IS AUDIO. A wall-clock tick and an audio element drift apart over a few minutes,
 * and drift is exactly what an animatic exists to detect -- a cut that reads as late because the player is wrong
 * teaches the producer the wrong thing. With no audio the clock is the wall clock from the last start or seek.
 *
 * The caller renders the `<audio>` elements and hands them `audioRef` and `voiceRef`; the voiceover, when the bed is
 * the song, plays along on the second element, mirrored to the clock.
 */
export interface AnimaticPlayback {
  readonly playing: boolean;
  readonly setPlaying: (next: boolean | ((playing: boolean) => boolean)) => void;
  /** Play or pause; a press at the very end starts again from the top. */
  readonly toggle: () => void;
  readonly clock: number;
  readonly seek: (seconds: number) => void;
  readonly audioRef: MutableRefObject<HTMLAudioElement | null>;
  readonly voiceRef: MutableRefObject<HTMLAudioElement | null>;
}

/* A frame where the browser draws frames; a short timer anywhere else (a test runtime has no animation frames). */
const nextFrame = (callback: () => void): number => typeof requestAnimationFrame === "function" ? requestAnimationFrame(callback) : Number(setTimeout(callback, 16));
const cancelFrame = (handle: number) => { if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(handle); else clearTimeout(handle); };
const now = () => typeof performance !== "undefined" ? performance.now() : Date.now();

export function useAnimaticPlayback({ total, audioSrc, voiceSrc }: {
  /** The cut's length in seconds: the playhead stops here. */
  readonly total: number;
  /** The bed (the song, else the voiceover): when present its element is the clock. */
  readonly audioSrc: string | null;
  /** The voiceover played along with a song bed. */
  readonly voiceSrc: string | null;
}): AnimaticPlayback {
  const [playing, setPlaying] = useState(false);
  const [clock, setClock] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const voiceRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const startedAtRef = useRef<{ wall: number; clock: number } | null>(null);
  const clockRef = useRef(0);
  clockRef.current = clock;

  const tick = useCallback(() => {
    const audio = audioRef.current;
    let next: number;
    if (audio && audioSrc) {
      next = audio.currentTime;
    } else {
      const started = startedAtRef.current;
      next = started ? started.clock + (now() - started.wall) / 1000 : 0;
    }
    if (next >= total) {
      setClock(total);
      setPlaying(false);
      return;
    }
    setClock(next);
    rafRef.current = nextFrame(tick);
  }, [audioSrc, total]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) cancelFrame(rafRef.current);
      rafRef.current = null;
      audioRef.current?.pause();
      voiceRef.current?.pause();
      return;
    }
    startedAtRef.current = { wall: now(), clock: clockRef.current };
    if (audioRef.current && audioSrc) {
      audioRef.current.currentTime = clockRef.current;
      void audioRef.current.play().catch(() => setPlaying(false));
    }
    if (voiceRef.current && voiceSrc) {
      voiceRef.current.currentTime = clockRef.current;
      void voiceRef.current.play().catch(() => undefined);
    }
    rafRef.current = nextFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing, tick, audioSrc, voiceSrc]);

  /* A song change resets the clock: the old track's position means nothing on the new one. */
  useEffect(() => {
    setPlaying(false);
    setClock(0);
  }, [audioSrc]);

  const seek = useCallback((seconds: number) => {
    const next = Math.max(0, Math.min(total, seconds));
    setClock(next);
    clockRef.current = next;
    startedAtRef.current = { wall: now(), clock: next };
    if (audioRef.current && audioSrc) audioRef.current.currentTime = next;
    if (voiceRef.current && voiceSrc) voiceRef.current.currentTime = next;
  }, [total, audioSrc, voiceSrc]);

  const toggle = useCallback(() => {
    if (!playing && clockRef.current >= total - 0.01) seek(0);
    setPlaying(!playing);
  }, [playing, total, seek]);

  return { playing, setPlaying, toggle, clock, seek, audioRef, voiceRef };
}
