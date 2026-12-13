"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { optionTone, PANEL_2, WELL } from "@/components/ui/primitives";
import { rectGlow, strokeGlow } from "@/lib/radio/visualizer-glow";

interface Track {
  title: string;
  url: string;
}

interface RadioParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  mass: number;
  hue: number;
  alpha: number;
  flash: number;
  band: number;
  angle: number;
  spin: number;
  age: number;
  idle: number;
}

interface TempoState {
  bpm: number;
  confidence: number;
  energyAvg: number;
  prevEnergy: number;
  lastBeat: number;
  pulse: number;
}

interface VisualPerfState {
  avgDt: number;
  quality: number;
}

interface SpaceStar {
  angle: number;
  spread: number;
  drift: number;
  depth: number;
  speed: number;
  tint: number;
}

const hashUnit = (seed: number) => {
  const s = Math.sin(seed * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

const MAX_PARTICLES = 240;
const SPACE_STAR_COUNT = 132;
const CANVAS_MAX_DPR = 1.55;
const DEFAULT_VISUAL_BPM = 120;
const COLLISION_RESTITUTION = 0.86;
const PARTICLE_IDLE_TTL = 1.45;
const PARTICLE_MAX_AGE = 7.5;
const SPACE_STARS: SpaceStar[] = Array.from({ length: SPACE_STAR_COUNT }, (_, i) => ({
  angle: hashUnit(i + 1) * Math.PI * 2,
  spread: 0.18 + hashUnit(i + 41) * 0.82,
  drift: hashUnit(i + 131) * Math.PI * 2,
  depth: hashUnit(i + 91),
  speed: 0.72 + hashUnit(i + 17) * 0.9,
  tint: hashUnit(i + 700),
}));
const BRAND = {
  chrome: "#f7f9ff",
  cyan: "#00d5ff",
  cyanSoft: "rgba(0,213,255,0.24)",
  blue: "#2e7bff",
  magenta: "#d85cff",
  magentaSoft: "rgba(216,92,255,0.24)",
  violet: "#7b5cff",
  gold: "#f7c778",
  muted: "rgba(139,164,201,0.66)",
};

/**
 * ZB RADIO — the cockpit's house station (the user's own AI-generated catalog,
 * public/ZeroBandwidth_Radio). A fixed footer bar: collapsed it's a slim
 * now-playing ticker; expanded it's a Web-Audio spectrum visualizer (mirrored
 * frequency bars with falling peak caps + waveform ghost, drawn in the
 * official cyan/magenta/chrome ZeroBandwidth palette) over the transport
 * controls and track list.
 *
 * Dressed as the header is (2026-11-16, the owner: "can we give the same love the header got to the footer"): glass,
 * the signal line along its top edge (lit while the station plays), a transport whose play button is the lit centre
 * ringed by the track's progress, a now-playing card with a cover drawn from the track's title (TrackArt), the
 * studio's sliders, and a track list that marks the current track. The bar is exactly --transport-h tall, so every
 * layout that clears it reads its real height. Under prefers-reduced-motion nothing moves but the spectrum itself.
 *
 * Web Audio wiring is lazy (first play) because AudioContext needs a user
 * gesture, and createMediaElementSource may only ever bind once per element.
 */
export function RadioPlayer() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [playlistLoading, setPlaylistLoading] = useState(true);
  const [playlistRefresh, setPlaylistRefresh] = useState(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const playbackAttempt = useRef(0);
  const mounted = useRef(true);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rafRef = useRef<number>(0);
  const peaksRef = useRef<number[]>([]);
  const prevBarsRef = useRef<number[]>([]);
  const particlesRef = useRef<RadioParticle[]>([]);
  const tempoRef = useRef<TempoState>({
    bpm: DEFAULT_VISUAL_BPM,
    confidence: 0,
    energyAvg: 0.08,
    prevEnergy: 0,
    lastBeat: 0,
    pulse: 0,
  });
  const visualPerfRef = useRef<VisualPerfState>({
    avgDt: 1 / 60,
    quality: 1,
  });
  const lastFrameRef = useRef(0);
  const lastSpawnRef = useRef(0);
  const freqBufferRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const waveBufferRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const localTrackRef = useRef<Track | null>(null);
  const localUrlRef = useRef<string | null>(null);
  const indexRef = useRef(index);
  indexRef.current = index;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const shuffleRef = useRef(shuffle);
  shuffleRef.current = shuffle;
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;

  const resetTempo = useCallback(() => {
    tempoRef.current = {
      bpm: DEFAULT_VISUAL_BPM,
      confidence: 0,
      energyAvg: 0.08,
      prevEnergy: 0,
      lastBeat: 0,
      pulse: 0,
    };
  }, []);

  // Station playlist.
  useEffect(() => {
    let alive = true;
    setPlaylistLoading(true);
    fetch("/api/radio", { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error("Radio tracks could not be read.");
        return r.json();
      })
      .then((d: { tracks?: Track[] }) => {
        if (!alive) return;
        if (!Array.isArray(d.tracks)) throw new Error("Radio tracks could not be read.");
        setPlaylistError(null);
        const localTrack = localTrackRef.current;
        setTracks(localTrack ? [localTrack, ...d.tracks] : d.tracks);
      })
      .catch(() => { if (alive) setPlaylistError("Radio tracks could not be read. Retry the library or load local audio."); })
      .finally(() => { if (alive) setPlaylistLoading(false); });
    return () => {
      alive = false;
    };
  }, [playlistRefresh]);

  // Restore listener prefs.
  useEffect(() => {
    try {
      const v = localStorage.getItem("zb-radio-volume");
      if (v != null && Number.isFinite(Number(v))) setVolume(Math.min(1, Math.max(0, Number(v))));
      setShuffle(localStorage.getItem("zb-radio-shuffle") === "1");
    } catch {
      /* private mode etc. */
    }
  }, []);

  const startPlayback = useCallback(async (el: HTMLAudioElement) => {
    const attempt = ++playbackAttempt.current;
    const source = el.src;
    setPlaybackError(null);
    // The visualizer is optional; a suspended graph must not reject the audio action.
    void audioCtxRef.current?.resume().catch(() => {});
    try {
      await el.play();
    } catch {
      if (mounted.current && playbackAttempt.current === attempt && el.src === source) {
        setPlaybackError("Could not play this audio. Try again or choose another track.");
      }
    }
  }, []);

  const nextIndex = useCallback((dir: 1 | -1) => {
    const n = tracksRef.current.length;
    if (!n) return 0;
    if (shuffleRef.current && n > 1) {
      let pick = indexRef.current;
      while (pick === indexRef.current) pick = Math.floor(Math.random() * n);
      return pick;
    }
    return (indexRef.current + dir + n) % n;
  }, []);

  /** Lazy audio element + Web Audio graph (user-gesture territory). */
  const ensureAudio = useCallback(() => {
    if (audioRef.current) return audioRef.current;
    const el = new Audio();
    el.preload = "none";
    el.volume = volume;
    el.addEventListener("timeupdate", () => {
      setProgress(el.currentTime);
      setDuration(el.duration || 0);
    });
    el.addEventListener("ended", () => {
      const next = nextIndex(1);
      setIndex(next);
      const t = tracksRef.current[next];
      if (t) {
        el.src = t.url;
        void startPlayback(el);
      }
    });
    el.addEventListener("play", () => setPlaying(true));
    el.addEventListener("pause", () => setPlaying(false));
    audioRef.current = el;
    return el;
  }, [nextIndex, volume, startPlayback]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      playbackAttempt.current++;
      if (localUrlRef.current) URL.revokeObjectURL(localUrlRef.current);
      audioRef.current?.pause();
      void audioCtxRef.current?.close();
    };
  }, []);

  const ensureAnalyser = useCallback(() => {
    if (analyserRef.current || !audioRef.current) return;
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      const src = ctx.createMediaElementSource(audioRef.current);
      const analyser = ctx.createAnalyser();
      // 4096 bins (~6Hz each @48k) — the log-mapped bass bands are only a few
      // Hz wide, and coarser FFTs make whole blocks of bars read the same bin.
      analyser.fftSize = 8192;
      analyser.smoothingTimeConstant = 0.75;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
    } catch {
      /* visualizer is a bonus — audio still plays without it */
    }
  }, []);

  const playTrack = useCallback(
    (i: number) => {
      const t = tracksRef.current[i];
      if (!t) return;
      const el = ensureAudio();
      ensureAnalyser();
      setIndex(i);
      resetTempo();
      el.src = t.url;
      void startPlayback(el);
    },
    [ensureAudio, ensureAnalyser, resetTempo, startPlayback],
  );

  const loadLocalTrack = useCallback(
    (file: File) => {
      const oldUrl = localUrlRef.current;
      if (oldUrl) URL.revokeObjectURL(oldUrl);

      const url = URL.createObjectURL(file);
      const title = file.name.replace(/\.[^.]+$/, "") || "Local MP3";
      const localTrack = { title: `${title} · local`, url };
      localUrlRef.current = url;
      localTrackRef.current = localTrack;
      setTracks((prev) => [localTrack, ...prev.filter((t) => t.url !== oldUrl && t.url !== url)]);
      setIndex(0);
      resetTempo();

      const el = ensureAudio();
      ensureAnalyser();
      el.src = url;
      void startPlayback(el);
    },
    [ensureAudio, ensureAnalyser, resetTempo, startPlayback],
  );

  const toggle = useCallback(() => {
    const el = ensureAudio();
    if (!el.src) {
      playTrack(indexRef.current);
      return;
    }
    ensureAnalyser();
    if (el.paused) void startPlayback(el);
    else {
      playbackAttempt.current++;
      el.pause();
    }
  }, [ensureAudio, ensureAnalyser, playTrack, startPlayback]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    try {
      localStorage.setItem("zb-radio-volume", String(volume));
    } catch {}
  }, [volume]);
  useEffect(() => {
    try {
      localStorage.setItem("zb-radio-shuffle", shuffle ? "1" : "0");
    } catch {}
  }, [shuffle]);

  // ── The visualizer ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!expanded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const el = canvas; // narrowed for the RAF closure
    const ctx = el.getContext("2d")!;
    let alive = true;
    /* Under prefers-reduced-motion the deck keeps the spectrum (it is what the music is doing) and drops the flight,
       the particles and the idle breathing, which are decoration. Followed live, so a change applies at once. */
    const motionQuery = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    let reduceMotion = motionQuery?.matches ?? false;
    const onMotionChange = (event: MediaQueryListEvent) => { reduceMotion = event.matches; };
    motionQuery?.addEventListener?.("change", onMotionChange);

    function emitParticle(
      band: number,
      x: number,
      y: number,
      power: number,
      w: number,
      h: number,
      dpr: number,
      columnWidth: number,
    ) {
      const particles = particlesRef.current;
      if (particles.length >= MAX_PARTICLES) return;
      const width = (0.01 + Math.random() * 0.99) * dpr;
      const height = (0.01 + Math.random() * 0.99) * dpr;
      const toneRoll = Math.random();
      particles.push({
        x: x + (Math.random() - 0.5) * Math.max(2 * dpr, columnWidth * 0.55),
        y: y + Math.random() * 2.5 * dpr,
        vx: (Math.random() - 0.5) * w * (0.004 + power * 0.01),
        vy: h * (0.015 + power * 0.055) * (0.55 + Math.random() * 0.75),
        width,
        height,
        mass: Math.max(0.12 * dpr, width * height),
        hue: toneRoll > 0.82 ? 42 : toneRoll > 0.48 ? 286 : 188,
        alpha: 0.7 + Math.random() * 0.28,
        flash: 0.25 + power * 0.55,
        band,
        angle: (Math.random() - 0.5) * 0.9,
        spin: (Math.random() - 0.5) * 6,
        age: 0,
        idle: 0,
      });
    }

    function collideParticles(particles: RadioParticle[], dpr: number) {
      particles.sort((a, b) => a.x - b.x);
      const reach = Math.max(3.5 * dpr, 4);
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          const dx = b.x - a.x;
          if (dx > reach) break;
          const dy = b.y - a.y;
          const ar = Math.max(a.width, a.height) * 0.65;
          const br = Math.max(b.width, b.height) * 0.65;
          const minDist = ar + br;
          const distSq = dx * dx + dy * dy;
          if (distSq <= 0 || distSq >= minDist * minDist) continue;

          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;
          const totalMass = a.mass + b.mass;
          const aShare = b.mass / totalMass;
          const bShare = a.mass / totalMass;

          a.x -= nx * overlap * aShare;
          a.y -= ny * overlap * aShare;
          b.x += nx * overlap * bShare;
          b.y += ny * overlap * bShare;

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const speed = rvx * nx + rvy * ny;
          if (speed > 0) continue;

          const impulse = (-(1 + COLLISION_RESTITUTION) * speed) / (1 / a.mass + 1 / b.mass);
          const ix = impulse * nx;
          const iy = impulse * ny;
          a.vx -= ix / a.mass;
          a.vy -= iy / a.mass;
          b.vx += ix / b.mass;
          b.vy += iy / b.mass;
          a.flash = Math.min(1.9, a.flash + 0.25);
          b.flash = Math.min(1.9, b.flash + 0.25);
        }
      }
    }

    function drawSpaceFlight(
      wave: Uint8Array<ArrayBuffer> | null,
      now: number,
      w: number,
      h: number,
      mid: number,
      dpr: number,
      tempo: TempoState,
      quality: number,
    ) {
      const t = now / 1000;
      let waveEnergy = 0;
      if (wave) {
        for (let i = 0; i < wave.length; i += 64) waveEnergy += Math.abs(wave[i] - 128) / 128;
        waveEnergy /= Math.ceil(wave.length / 64);
      }
      const energy = playingRef.current ? Math.min(1, waveEnergy * 1.9) : 0.18;
      const pulse = playingRef.current ? tempo.pulse : 0;
      const bpmScale = playingRef.current
        ? Math.min(1.85, Math.max(0.58, tempo.bpm / DEFAULT_VISUAL_BPM))
        : 0.52;
      const beatTime = playingRef.current ? t * (tempo.bpm / 60) : t * 0.32;
      const cx = w * 0.5 + Math.sin(t * 0.21) * w * 0.035;
      const cy = mid - h * 0.24 + Math.cos(t * 0.17) * h * 0.045;
      const speed = (0.2 + energy * 0.62) * bpmScale + pulse * 0.18;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      const coreGlow = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.55);
      coreGlow.addColorStop(0, `rgba(247,249,255,${0.07 + energy * 0.08 + pulse * 0.04})`);
      coreGlow.addColorStop(0.18, `rgba(0,213,255,${0.06 + energy * 0.08 + pulse * 0.05})`);
      coreGlow.addColorStop(0.44, `rgba(216,92,255,${0.035 + energy * 0.05 + pulse * 0.035})`);
      coreGlow.addColorStop(1, "rgba(2,6,23,0)");
      ctx.fillStyle = coreGlow;
      ctx.fillRect(0, 0, w, h);

      for (let ring = 0; ring < 5; ring++) {
        const phase = ((beatTime * (0.46 + energy * 0.08) + ring / 5) % 1);
        const rx = w * (0.07 + phase * 0.52);
        const ry = h * (0.035 + phase * 0.22);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle =
          ring % 2 === 0
            ? `rgba(0,213,255,${(0.1 + pulse * 0.08) * (1 - phase)})`
            : `rgba(216,92,255,${(0.085 + pulse * 0.07) * (1 - phase)})`;
        ctx.lineWidth = (0.7 + phase * 1.2) * dpr;
        // A halo drawn as plain strokes, never a shadow blur: under "lighter" every blurred stroke is its own GPU blur
        // pass, and these with the star streaks below held the open deck at 21 fps (lib/radio/visualizer-glow.ts).
        strokeGlow(ctx, (5 + energy * 10 + pulse * 10) * dpr);
      }

      const starLimit = Math.max(78, Math.floor(SPACE_STARS.length * (0.72 + quality * 0.28)));
      for (let i = 0; i < starLimit; i++) {
        const star = SPACE_STARS[i];
        const drift = Math.sin(t * 0.16 + star.drift) * 0.045;
        const depth = (star.depth + t * speed * star.speed * 0.44) % 1;
        const perspective = 1 / (0.14 + depth * 1.35);
        const len = (8 + energy * 34 + pulse * 24) * dpr * (1.15 - depth);
        const radius = Math.min(w, h) * star.spread * perspective;
        const angle = star.angle + drift;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius * 0.48;
        const px = x - Math.cos(angle) * len;
        const py = y - Math.sin(angle) * len * 0.48;
        if (x < -w * 0.08 || x > w * 1.08 || y < -h * 0.15 || y > h * 1.08) continue;

        const bright = Math.max(0.08, (1 - depth) * (0.32 + energy * 0.5 + pulse * 0.24));
        const tint = star.tint;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.strokeStyle =
          tint > 0.72
            ? `rgba(216,92,255,${bright})`
            : tint > 0.3
              ? `rgba(0,213,255,${bright})`
              : `rgba(247,249,255,${bright * 0.92})`;
        ctx.lineWidth = Math.max(0.75 * dpr, (1.4 - depth) * dpr);
        strokeGlow(ctx, (2 + energy * 7) * dpr);
      }
      ctx.restore();
    }

    function updateTempoFromBars(
      barValues: number[],
      barRises: number[],
      now: number,
      dt: number,
    ) {
      const tempo = tempoRef.current;
      const decay = Math.pow(0.055, dt);
      tempo.pulse *= decay;

      if (!playingRef.current || !barValues.length) {
        tempo.confidence *= Math.pow(0.98, dt * 60);
        return tempo;
      }

      const sampleCount = Math.min(24, barValues.length);
      let energy = 0;
      let rise = 0;
      let weightTotal = 0;
      for (let i = 0; i < sampleCount; i++) {
        const weight = 1.35 - i / sampleCount;
        energy += (barValues[i] ?? 0) * weight;
        rise += (barRises[i] ?? 0) * weight;
        weightTotal += weight;
      }
      energy /= weightTotal || 1;
      rise /= weightTotal || 1;

      tempo.energyAvg += (energy - tempo.energyAvg) * Math.min(1, dt * 4.8);
      const onset = energy - tempo.prevEnergy;
      tempo.prevEnergy = energy;

      const msSinceBeat = now - tempo.lastBeat;
      const threshold = tempo.energyAvg + Math.max(0.035, tempo.energyAvg * 0.3);
      const enoughSeparation = msSinceBeat > 260;
      const strongOnset = onset > Math.max(0.024, tempo.energyAvg * 0.11) || rise > 0.038;
      if (energy > threshold && strongOnset && enoughSeparation) {
        if (tempo.lastBeat > 0 && msSinceBeat < 1250) {
          let bpm = 60000 / msSinceBeat;
          while (bpm < 78) bpm *= 2;
          while (bpm > 188) bpm /= 2;
          if (bpm >= 70 && bpm <= 190) {
            const blend = tempo.confidence > 0.28 ? 0.18 : 0.08;
            tempo.bpm += (bpm - tempo.bpm) * blend;
            tempo.confidence = Math.min(1, tempo.confidence + 0.13);
          }
        }
        tempo.lastBeat = now;
        tempo.pulse = 1;
      } else if (msSinceBeat > 2600) {
        tempo.confidence *= Math.pow(0.985, dt * 60);
        tempo.bpm += (DEFAULT_VISUAL_BPM - tempo.bpm) * dt * 0.035;
      }

      return tempo;
    }

    function drawParticles(
      particles: RadioParticle[],
      barTops: number[],
      barValues: number[],
      barRises: number[],
      wave: Uint8Array<ArrayBuffer> | null,
      dt: number,
      w: number,
      h: number,
      mid: number,
      dpr: number,
    ) {
      const floor = h - 6 * dpr;
      const gravity = h * 1.35;
      const pressureDepth = h * 0.36;
      const particlesNext: RadioParticle[] = [];

      for (const p of particles) {
        p.age += dt;
        p.idle += dt;
        p.vx *= Math.pow(0.991, dt * 60);
        p.vy = p.vy * Math.pow(0.996, dt * 60) + gravity * dt;
        const sourceBand = Math.max(0, Math.min(barValues.length - 1, p.band));
        const columnCenter = ((sourceBand + 0.5) / barValues.length) * w;
        p.vx += (columnCenter - p.x) * dt * 5.5;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;

        const band = Math.max(0, Math.min(barValues.length - 1, Math.floor((p.x / w) * barValues.length)));
        const strength = barValues[band] ?? 0;
        const rise = barRises[band] ?? 0;
        const sourceStrength = Math.max(strength, barValues[sourceBand] ?? 0);
        const sourceRise = Math.max(rise, barRises[sourceBand] ?? 0);
        const barTop = Math.min(barTops[band] ?? mid, barTops[sourceBand] ?? mid);
        const pressureY = mid + pressureDepth * (1 - strength);
        const waveIndex = wave ? Math.max(0, Math.min(wave.length - 1, Math.floor((p.x / w) * wave.length))) : 0;
        const waveY = wave ? mid - ((wave[waveIndex] - 128) / 128) * h * 0.16 : mid;
        const launchZone = Math.min(pressureY, waveY + h * 0.08);

        if (playingRef.current && sourceStrength > 0.16) {
          const halfH = p.height * 0.5;
          const barHit = p.y + halfH >= barTop - 3 * dpr && p.y - halfH <= mid + 6 * dpr;
          const pressureHit = p.y + halfH >= launchZone && p.y < floor + halfH;
          if (barHit || pressureHit) {
            const hit = Math.min(1.35, sourceStrength * 0.92 + sourceRise * 2.8 + (barHit ? 0.18 : 0));
            p.y = Math.min(p.y, (barHit ? barTop : launchZone) - halfH);
            p.vy = Math.min(p.vy, -h * (0.26 + hit * 0.75));
            p.vx += ((p.x - columnCenter) / Math.max(8 * dpr, w / barValues.length)) * h * 0.018 * hit;
            p.vx += (Math.random() - 0.5) * h * 0.035 * hit;
            p.spin += (Math.random() - 0.5) * 11 * hit;
            p.flash = Math.min(2, p.flash + hit * 0.9);
            p.idle = 0;
          }
        }

        if (p.y + p.height * 0.5 > floor) {
          p.y = floor - p.height * 0.5;
          p.vy *= -0.24;
          p.vx += (columnCenter - p.x) * 0.02;
        }

        p.flash *= Math.pow(0.88, dt * 60);
        if (
          p.x > -w * 0.16 &&
          p.x < w * 1.16 &&
          p.idle < PARTICLE_IDLE_TTL &&
          p.age < PARTICLE_MAX_AGE
        ) {
          particlesNext.push(p);
        }
      }

      collideParticles(particlesNext, dpr);
      particlesRef.current = particlesNext;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const p of particlesNext) {
        const core =
          p.hue === 42 ? "247,199,120" : p.hue === 286 ? "216,92,255" : "0,213,255";
        const life = Math.max(0, 1 - p.idle / PARTICLE_IDLE_TTL);
        const flash = Math.min(0.95, (p.alpha + p.flash * 0.16) * life);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        // No shadow: a blur of at most 1.2 px is invisible at this size and was still a GPU pass per particle (240).
        ctx.fillStyle = `rgba(${core},${flash})`;
        ctx.fillRect(-p.width * 0.5, -p.height * 0.5, p.width, p.height);
        if (p.flash > 0.45 && life > 0.35) {
          ctx.fillStyle = `rgba(255,255,255,${Math.min(0.7, p.flash * 0.28 * life)})`;
          ctx.fillRect(-p.width * 0.18, -p.height * 0.5, Math.max(0.1 * dpr, p.width * 0.36), p.height);
        }
        ctx.restore();
      }
      ctx.restore();
    }

    function draw() {
      if (!alive) return;
      rafRef.current = requestAnimationFrame(draw);
      const dpr = Math.min(CANVAS_MAX_DPR, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.floor(el.clientWidth * dpr));
      const h = Math.max(1, Math.floor(el.clientHeight * dpr));
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      const now = performance.now();
      const dt = Math.min(0.033, Math.max(0.001, (now - (lastFrameRef.current || now)) / 1000));
      lastFrameRef.current = now;
      const perf = visualPerfRef.current;
      perf.avgDt += (dt - perf.avgDt) * 0.08;
      const targetQuality = perf.avgDt > 0.026 ? 0.62 : perf.avgDt > 0.021 ? 0.78 : 1;
      perf.quality += (targetQuality - perf.quality) * 0.08;
      ctx.clearRect(0, 0, w, h);

      const analyser = analyserRef.current;
      const bins = 96;
      const gap = Math.max(1, w / bins / 6);
      const bw = w / bins - gap;
      const mid = h * 0.78;

      let freq: Uint8Array<ArrayBuffer> | null = null;
      let wave: Uint8Array<ArrayBuffer> | null = null;
      if (analyser) {
        if (freqBufferRef.current?.length !== analyser.frequencyBinCount) {
          freqBufferRef.current = new Uint8Array(analyser.frequencyBinCount);
        }
        freq = freqBufferRef.current;
        analyser.getByteFrequencyData(freq);
        if (waveBufferRef.current?.length !== analyser.fftSize) {
          waveBufferRef.current = new Uint8Array(analyser.fftSize);
        }
        wave = waveBufferRef.current;
        analyser.getByteTimeDomainData(wave);
      }
      if (peaksRef.current.length !== bins) peaksRef.current = new Array(bins).fill(0);
      if (prevBarsRef.current.length !== bins) prevBarsRef.current = new Array(bins).fill(0);
      const barTops = new Array<number>(bins).fill(mid);
      const barValues = new Array<number>(bins).fill(0);
      const barRises = new Array<number>(bins).fill(0);
      const barHeights = new Array<number>(bins).fill(2);
      const barXs = new Array<number>(bins).fill(0);
      const hotBands: { i: number; x: number; y: number; v: number; rise: number }[] = [];

      // Log-spaced bands (35Hz → 16kHz) like a real spectrum analyzer — linear
      // mapping parks 80% of the bars on near-silent treble and they flatline.
      const sampleRate = analyser?.context.sampleRate ?? 44100;
      const nyquist = sampleRate / 2;
      const fMin = 35;
      const fMax = Math.min(16000, nyquist);
      const edge = (k: number) => fMin * Math.pow(fMax / fMin, k / bins);

      for (let i = 0; i < bins; i++) {
        // Idle = a slow breathing sine so the station never looks dead.
        const idle = reduceMotion
          ? 0.06
          : (Math.sin(now / 900 + i * 0.35) * 0.5 + 0.5) * 0.12 + 0.02;
        let v = idle;
        if (freq) {
          const lo = (edge(i) / nyquist) * (freq.length - 1);
          const hi = (edge(i + 1) / nyquist) * (freq.length - 1);
          let peak: number;
          if (hi - lo < 1) {
            // Band narrower than one FFT bin (bass end): interpolate at the
            // band center so neighbors differ smoothly instead of stepping
            // together in blocks.
            const pos = (lo + hi) / 2;
            const b0 = Math.min(freq.length - 2, Math.floor(pos));
            const frac = pos - b0;
            peak = freq[b0] * (1 - frac) + freq[b0 + 1] * frac;
          } else {
            peak = 0;
            for (let b = Math.floor(lo); b <= Math.min(freq.length - 1, Math.ceil(hi)); b++) {
              if (freq[b] > peak) peak = freq[b];
            }
          }
          v = peak / 255;
        }
        const prev = prevBarsRef.current[i] ?? 0;
        const rise = Math.max(0, v - prev);
        prevBarsRef.current[i] = v;
        barValues[i] = v;
        barRises[i] = rise;
        const bh = Math.max(2, v * mid * 0.96);
        const x = i * (bw + gap) + gap / 2;
        const top = mid - bh;
        barHeights[i] = bh;
        barXs[i] = x;
        barTops[i] = top;
      }

      const tempo = updateTempoFromBars(barValues, barRises, now, dt);
      if (!reduceMotion) drawSpaceFlight(wave, now, w, h, mid, dpr, tempo, perf.quality);

      for (let i = 0; i < bins; i++) {
        const v = barValues[i] ?? 0;
        const rise = barRises[i] ?? 0;
        const bh = barHeights[i] ?? 2;
        const x = barXs[i] ?? 0;

        const grad = ctx.createLinearGradient(0, mid - bh, 0, mid);
        grad.addColorStop(0, i % 2 === 0 ? BRAND.magenta : BRAND.violet);
        grad.addColorStop(0.38, BRAND.violet);
        grad.addColorStop(0.72, BRAND.blue);
        grad.addColorStop(1, "rgba(0,213,255,0.28)");
        ctx.fillStyle = grad;
        // The bars keep a real shadow glow while frames are fast (96 of them hold 60 fps on the GB10). The adaptive
        // quality is what gives first under load: rounded caps go at 0.9, and below 0.7 the shadow itself becomes a
        // drawn halo, so a slow machine sheds the blur passes instead of only the star count.
        if (perf.quality > 0.7) {
          ctx.shadowColor = i % 3 === 0 ? BRAND.magenta : BRAND.blue;
          ctx.shadowBlur = 14 * dpr * v;
          if (perf.quality > 0.9 && typeof ctx.roundRect === "function") {
            ctx.beginPath();
            ctx.roundRect(x, mid - bh, bw, bh, [Math.min(bw / 2, 2.5 * dpr), Math.min(bw / 2, 2.5 * dpr), 0, 0]);
            ctx.fill();
          } else ctx.fillRect(x, mid - bh, bw, bh);
        } else rectGlow(ctx, x, mid - bh, bw, bh, 9 * dpr * v);
        // mirrored reflection
        ctx.shadowBlur = 0;
        ctx.fillStyle = i % 2 === 0 ? "rgba(216,92,255,0.12)" : "rgba(46,123,255,0.12)";
        ctx.fillRect(x, mid + 2, bw, bh * 0.28);

        // falling peak caps
        const peaks = peaksRef.current;
        const oldPeak = peaks[i] ?? 0;
        const refreshedCap = !!freq && playingRef.current && v > Math.max(0.54, oldPeak + 0.032);
        peaks[i] = Math.max(oldPeak - 0.006, v);
        const py = mid - Math.max(2, peaks[i] * mid * 0.96) - 3 * dpr;
        ctx.fillStyle = refreshedCap ? "rgba(247,249,255,0.92)" : "rgba(247,199,120,0.78)";
        // A resting cap's 3 px glow is a drawn halo; a cap the music has just struck flares with a real shadow while
        // frames are fast, since only the few struck this frame pay for it.
        if (refreshedCap && perf.quality > 0.9) {
          ctx.shadowColor = BRAND.cyan;
          ctx.shadowBlur = 8 * dpr;
          ctx.fillRect(x, py, bw, 2 * dpr);
          ctx.shadowBlur = 0;
        } else rectGlow(ctx, x, py, bw, 2 * dpr, (refreshedCap ? 8 : 3) * dpr);

        if (refreshedCap) {
          hotBands.push({ i, x: x + bw / 2, y: py + dpr, v, rise });
        }
      }

      if (!reduceMotion && hotBands.length && particlesRef.current.length < MAX_PARTICLES) {
        hotBands.sort((a, b) => b.v * b.rise - a.v * a.rise);
        const pressure = Math.max(0, particlesRef.current.length - MAX_PARTICLES * 0.7);
        const spawnCooldown = 18 + pressure * 0.45;
        if (now - lastSpawnRef.current > spawnCooldown) {
          const budget = Math.min(3, hotBands.length);
          for (let i = 0; i < budget; i++) {
            const hot = hotBands[i];
            const burst = Math.min(
              2 + Math.floor(hot.v * 4),
              MAX_PARTICLES - particlesRef.current.length,
            );
            for (let j = 0; j < burst; j++) {
              emitParticle(hot.i, hot.x, hot.y, Math.min(1, hot.v + hot.rise * 1.8), w, h, dpr, bw);
            }
          }
          lastSpawnRef.current = now;
        }
      }

      // Hz scale — log-positioned ticks so you can SEE where the energy sits.
      ctx.shadowBlur = 0;
      ctx.font = `600 ${9 * dpr}px ui-sans-serif, system-ui, sans-serif`;
      const marks = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 16000];
      for (const f of marks) {
        if (f < fMin || f > fMax) continue;
        const x = (Math.log(f / fMin) / Math.log(fMax / fMin)) * w;
        ctx.fillStyle = "rgba(0,200,255,0.07)";
        ctx.fillRect(x, 0, 1, h);
        ctx.fillStyle = BRAND.muted;
        ctx.fillText(
          f >= 1000 ? `${f / 1000}kHz` : `${f}Hz`,
          x + 3 * dpr,
          h - 3 * dpr,
        );
      }

      // waveform ghost across the mid-line
      if (wave) {
        ctx.beginPath();
        const targetWavePoints = Math.max(180, Math.floor((260 + 220 * perf.quality) * dpr));
        const waveStep = Math.max(4, Math.floor(wave.length / targetWavePoints));
        for (let i = 0; i < wave.length; i += waveStep) {
          const x = (i / wave.length) * w;
          const y = mid - ((wave[i] - 128) / 128) * h * 0.12;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = "rgba(247,249,255,0.22)";
        ctx.lineWidth = 1.1 * dpr;
        ctx.shadowColor = BRAND.magenta;
        ctx.shadowBlur = 5 * dpr;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      if (reduceMotion) particlesRef.current = [];
      else drawParticles(particlesRef.current, barTops, barValues, barRises, wave, dt, w, h, mid, dpr);
    }
    draw();
    return () => {
      alive = false;
      motionQuery?.removeEventListener?.("change", onMotionChange);
      cancelAnimationFrame(rafRef.current);
    };
  }, [expanded]);

  const hasTracks = tracks.length > 0;
  const track = tracks[index] ?? { title: "Load an MP3", url: "" };
  const fmt = (s: number) =>
    `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const share = duration > 0 ? Math.min(1, progress / duration) : 0;
  const origin = !hasTracks
    ? "ready for local audio"
    : localTrackRef.current?.url === track.url
      ? "local preview"
      : "AI-generated original";

  return (
    // THE FOOTER (header-overhaul language, 2026-11-16): glass with the studio's signal line along its top edge, which
    // carries a slow light while the station plays (data-radio, app/globals.css zb-ftr). The transport is exactly
    // --transport-h tall (h-(--transport-h)), so everything that clears the bar reads the bar's real height.
    <div data-radio={playing ? "playing" : "idle"} className="fixed inset-x-0 bottom-0 z-40 select-none">
      <div aria-hidden="true" className="zb-hdr-signal zb-ftr-signal pointer-events-none absolute inset-x-0 -top-px z-10 h-[3px] overflow-hidden" />
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) loadLocalTrack(file);
          e.target.value = "";
        }}
      />
      {(playlistError || playbackError) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-warm/30 bg-panel/95 px-4 py-2 text-xs backdrop-blur-xl">
          <p role="alert" className="min-w-0 flex-1 text-warm">{[playlistError, playbackError].filter(Boolean).join(" ")}</p>
          {playlistError && (
            <button type="button" title="Retry radio library" disabled={playlistLoading} onClick={() => setPlaylistRefresh((value) => value + 1)} className="focusable rounded border border-line px-2 py-1 disabled:opacity-50">
              {playlistLoading ? "Reading library…" : "Retry library"}
            </button>
          )}
          {playbackError && (
            <button type="button" title="Retry playback" onClick={() => { void startPlayback(ensureAudio()); }} className="focusable rounded border border-line px-2 py-1">
              Retry playback
            </button>
          )}
        </div>
      )}
      {/* Expanded deck: the now-playing card | the visualizer | the station's tracks. On a phone they stack. */}
      {expanded && (
        <div className="zb-ftr-rise relative isolate overflow-hidden bg-bg">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
            <div className="absolute -left-24 -top-24 h-64 w-[30rem] rounded-full bg-radial from-accent/15 to-transparent blur-3xl" />
            <div className="absolute -bottom-32 -right-24 h-64 w-[30rem] rounded-full bg-radial from-brand-magenta/10 to-transparent blur-3xl" />
          </div>
          <div className="mx-auto grid w-full max-w-[1920px] gap-4 px-3 pb-3 pt-4 sm:px-5 md:grid-cols-[minmax(0,1fr)_17rem] md:items-center md:gap-x-5 lg:grid-cols-[22rem_minmax(0,1fr)_17rem]">
            <div className="flex min-w-0 items-center gap-4">
              <TrackArt title={track.title} playing={playing} large className="size-20 rounded-xl md:size-24" />
              <div className="min-w-0">
                <div className="text-2xs font-semibold uppercase tracking-[0.3em] text-accent">
                  ZeroBandwidth Radio
                </div>
                <div className="mt-1 truncate text-lg font-semibold leading-tight tracking-tight text-fg">
                  {track.title}
                </div>
                <div className="mt-0.5 text-meta text-muted">
                  {origin}{" "}
                  · track{" "}
                  {hasTracks ? index + 1 : 0}/{tracks.length}
                </div>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="zb-hdr-chip focusable mt-2.5 inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-2xs font-semibold uppercase tracking-[0.18em] text-accent"
                  title="Load local audio"
                >
                  <UploadGlyph className="size-3" />
                  Load MP3
                </button>
              </div>
            </div>
            {/* THE EDGES FADE WITHOUT A MASK (owner, 2026-11-16: "we got some lag on the eq... it was solid before"). A
                mask-image on the canvas's box sent every 60 fps frame through an offscreen mask pass; two static gradients
                over the canvas fade its sides for nothing per frame. */}
            <div className={cn(WELL, "relative h-24 min-w-0 overflow-hidden md:col-span-2 md:row-start-2 md:h-28 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:h-40")}>
              <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
              <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-[3%] bg-linear-to-r from-bg to-transparent" />
              <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-[3%] bg-linear-to-l from-bg to-transparent" />
            </div>
            {/* Track list */}
            <div className="min-w-0 md:col-start-2 md:row-start-1 lg:col-start-3">
              <div className="mb-1.5 flex items-baseline justify-between px-1 text-2xs font-semibold uppercase tracking-[0.25em] text-muted">
                <span>The station</span>
                <span className="tabular-nums tracking-normal">{tracks.length} {tracks.length === 1 ? "track" : "tracks"}</span>
              </div>
              <div className={cn(PANEL_2, "zb-ftr-list max-h-40 overflow-y-auto p-1 text-meta md:max-h-32")}>
                {hasTracks ? tracks.map((t, i) => (
                  <button
                    key={t.url}
                    onClick={() => playTrack(i)}
                    aria-current={i === index ? "true" : undefined}
                    data-n={String(i + 1).padStart(2, "0")}
                    className={cn(
                      "focusable group/track relative flex w-full items-center gap-2.5 rounded-md py-1.5 pl-2 pr-2 text-left transition-colors duration-150 motion-reduce:transition-none",
                      "before:w-5 before:shrink-0 before:text-right before:font-mono before:text-3xs before:tabular-nums before:text-muted/70 before:content-[attr(data-n)]",
                      i === index && playing && "before:hidden",
                      optionTone(i === index),
                    )}
                  >
                    {i === index && playing && <EqBars className="h-3 w-5 justify-end" />}
                    {i === index && <span aria-hidden="true" className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-linear-to-b from-accent to-brand-magenta" />}
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  </button>
                )) : (
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="focusable block w-full rounded px-2 py-1 text-left text-accent hover:bg-accent/10"
                  >
                    Load MP3
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Transport bar (always visible): the deck switch, the transport, the now-playing card, seek and volume. */}
      <div className="bg-bg/95">
        <div className="mx-auto flex h-(--transport-h) w-full max-w-[1920px] items-center gap-2 px-3 text-meta sm:gap-3 sm:px-5">
          <button
            onClick={() => setExpanded((v) => !v)}
            className="zb-hdr-chip focusable flex h-7 shrink-0 items-center gap-2 rounded-full px-2.5 text-2xs font-semibold uppercase tracking-[0.2em] text-accent"
            title={expanded ? "Collapse the deck" : "Open the deck"}
            aria-expanded={expanded}
          >
            {/* On air: the live light while the station plays. */}
            <span aria-hidden="true" className="relative grid size-2 place-items-center">
              {playing && <span className="zb-hdr-halo absolute inset-0 rounded-full bg-danger/60" />}
              <span className={cn("relative size-1.5 rounded-full", playing ? "bg-danger shadow-[0_0_6px_var(--color-danger)]" : "bg-muted")} />
            </span>
            <span className="max-sm:sr-only">ZB RADIO</span>
            <svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className={cn("size-3 transition-transform duration-200 motion-reduce:transition-none", expanded && "rotate-180")}>
              <path d="M3 7.5 6 4.5 9 7.5" />
            </svg>
          </button>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <button
              onClick={() => playTrack(nextIndex(-1))}
              className={TRANSPORT_BUTTON}
              title="Previous"
              aria-label="Previous track"
              disabled={!hasTracks}
            >
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="currentColor"><path d="M4 3h1.6v10H4zM13 3.6v8.8a.6.6 0 0 1-.92.5L6.3 8.5a.6.6 0 0 1 0-1l5.78-4.4a.6.6 0 0 1 .92.5z" /></svg>
            </button>
            {/* Play: the transport's lit centre, ringed by the track's progress. */}
            <span className="relative grid size-9 shrink-0 place-items-center">
              <svg aria-hidden="true" viewBox="0 0 36 36" className="pointer-events-none absolute inset-0 -rotate-90" fill="none">
                <circle cx="18" cy="18" r="16.5" strokeWidth={1.5} className="stroke-line/70" />
                {share > 0 && <circle cx="18" cy="18" r="16.5" strokeWidth={1.5} strokeLinecap="round" className="stroke-accent" style={{ strokeDasharray: 2 * Math.PI * 16.5, strokeDashoffset: 2 * Math.PI * 16.5 * (1 - share) }} />}
              </svg>
              <button
                onClick={toggle}
                className={cn("focusable relative grid size-7 place-items-center rounded-full bg-accent text-bg transition-[filter,box-shadow] duration-200 hover:brightness-110 disabled:opacity-50 motion-reduce:transition-none", playing && "zb-ftr-glow")}
                title={playing ? "Pause" : "Play"}
                disabled={!hasTracks}
              >
                {playing ? (
                  <span className="flex gap-[3px]">
                    <span className="h-3 w-[3px] rounded-[1px] bg-current" />
                    <span className="h-3 w-[3px] rounded-[1px] bg-current" />
                  </span>
                ) : (
                  // Optical centering: a triangle's visual mass sits left of its
                  // bounding box, so nudge it 1px right.
                  <svg width="11" height="11" viewBox="0 0 12 12" className="translate-x-[1px]">
                    <path d="M3 1.5 L10.5 6 L3 10.5 Z" fill="currentColor" />
                  </svg>
                )}
              </button>
            </span>
            <button
              onClick={() => playTrack(nextIndex(1))}
              className={TRANSPORT_BUTTON}
              title="Next"
              aria-label="Next track"
              disabled={!hasTracks}
            >
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="currentColor"><path d="M10.4 3H12v10h-1.6zM3 3.6v8.8a.6.6 0 0 0 .92.5L9.7 8.5a.6.6 0 0 0 0-1L3.92 3.1a.6.6 0 0 0-.92.5z" /></svg>
            </button>
            <button
              onClick={() => setShuffle((v) => !v)}
              className={cn(TRANSPORT_BUTTON, shuffle && "text-accent")}
              title="Shuffle"
              aria-label="Shuffle"
              aria-pressed={shuffle}
            >
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><path d="M2 4.5h2.2c1.3 0 2.1.6 2.8 1.6l2 2.8c.7 1 1.5 1.6 2.8 1.6H14M2 11.5h2.2c1.3 0 2.1-.6 2.8-1.6M9 6.1c.7-1 1.5-1.6 2.8-1.6H14M12.2 2.7 14 4.5l-1.8 1.8M12.2 9.7l1.8 1.8-1.8 1.8" /></svg>
              {shuffle && <span aria-hidden="true" className="absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-accent" />}
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              className={TRANSPORT_BUTTON}
              title="Load local audio"
              aria-label="Load local audio"
            >
              <UploadGlyph className="size-3.5" />
            </button>
          </div>

          {/* The now-playing card: the track's art, whether it plays, and its title. */}
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <TrackArt title={track.title} playing={playing} className="hidden size-7 rounded-md sm:block" />
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5 whitespace-nowrap text-3xs font-semibold uppercase tracking-[0.22em] text-muted">
                <EqBars className="h-2.5 w-3.5" live={playing} />
                <span className={playing ? "text-accent" : undefined}>{playing ? "now playing" : "on deck"}</span>
              </div>
              <div className="truncate text-xs font-medium text-fg">{track.title}</div>
            </div>
          </div>

          {/* seek + time */}
          <div className="hidden shrink-0 items-center gap-2 font-mono text-2xs tabular-nums text-muted sm:flex">
            <span>{fmt(progress)}</span>
            <span className="md:hidden">/</span>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.5}
              value={Math.min(progress, duration || 1)}
              onChange={(e) => {
                const el = ensureAudio();
                el.currentTime = Number(e.target.value);
              }}
              aria-label="Seek"
              style={{ "--fill": `${share * 100}%` } as React.CSSProperties}
              className="zb-ftr-range hidden w-40 md:block xl:w-56"
            />
            <span>{duration ? fmt(duration) : "–:––"}</span>
          </div>
          <div className="hidden shrink-0 items-center gap-2 text-muted lg:flex">
            <VolumeGlyph level={volume} />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              title="Volume"
              style={{ "--fill": `${volume * 100}%` } as React.CSSProperties}
              className="zb-ftr-range w-20"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** A transport icon button: quiet until hovered, lit when its state is on. */
const TRANSPORT_BUTTON = "focusable relative grid size-7 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-panel-2/70 hover:text-fg disabled:opacity-40 motion-reduce:transition-none";

/* The art palette: the brand's own lights, so every cover belongs to the station. Fixed colours, as a printed sleeve's. */
const ART_LIGHTS = ["#22ccff", "#8b5cf6", "#c05cff", "#3d6bff", "#2cefc7", "#e8c47f", "#ff4f8b"];

/**
 * A COVER FOR A TRACK THAT HAS NONE (2026-11-16). The station's tracks are a title and a file, with no artwork, so
 * each title is hashed into its own sleeve: two of the brand's lights at fixed places over a dark ground, the
 * signal's rings across it, and (large) the title's first letter. The same title always draws the same sleeve. While
 * the track plays the sleeve carries a soft glow. Decoration beside the title it names: aria-hidden.
 */
function TrackArt({ title, playing, large = false, className }: { title: string; playing: boolean; large?: boolean; className?: string }) {
  let hash = 2166136261;
  for (const char of title) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
  const first = ART_LIGHTS[hash % ART_LIGHTS.length];
  const second = ART_LIGHTS[(hash >>> 5) % ART_LIGHTS.length] === first ? ART_LIGHTS[(hash + 3) % ART_LIGHTS.length] : ART_LIGHTS[(hash >>> 5) % ART_LIGHTS.length];
  const x = 20 + ((hash >>> 9) % 40);
  const y = 15 + ((hash >>> 13) % 35);
  const background = [
    `radial-gradient(circle at ${x}% ${y}%, ${first}e6, transparent 58%)`,
    `radial-gradient(circle at ${100 - x}% ${100 - y / 2}%, ${second}cc, transparent 55%)`,
    `repeating-radial-gradient(circle at 50% 115%, rgb(255 255 255 / 0.07) 0 1px, transparent 1px 7px)`,
    "linear-gradient(160deg, #0a1030, #050821)",
  ].join(", ");
  const initial = title.trim().charAt(0).toUpperCase() || "·";
  return (
    <span aria-hidden="true" data-track-art={title} style={{ background }}
      className={cn("relative shrink-0 overflow-hidden ring-1 ring-inset ring-white/15", playing && "shadow-[0_0_22px_-6px_var(--color-accent)]", className)}>
      {large && <span className="absolute bottom-1.5 left-2.5 text-3xl font-semibold leading-none tracking-tighter text-white/85 drop-shadow-[0_2px_10px_rgb(0_0_0/0.6)]">{initial}</span>}
      {large && <span className="absolute right-2 top-1.5 text-3xs font-semibold uppercase tracking-[0.2em] text-white/70">ZB</span>}
    </span>
  );
}

/** Four small bars: they move while the station plays (zb-ftr-eq) and rest low when it does not. */
function EqBars({ className, live = true }: { className?: string; live?: boolean }) {
  return (
    <span aria-hidden="true" className={cn("flex shrink-0 items-end gap-[2px]", className)}>
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          className={cn("h-full w-[2px] origin-bottom rounded-full bg-accent", live ? "zb-ftr-eq" : "scale-y-[0.3] opacity-60")}
          style={live ? { animationDelay: `${-i * 170}ms`, animationDuration: `${640 + i * 110}ms` } : undefined}
        />
      ))}
    </span>
  );
}

function UploadGlyph({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 11V3M4.5 6.5 8 3l3.5 3.5M3 13h10" />
    </svg>
  );
}

/** The speaker beside the volume slider, its waves following the level. Decoration: the slider is the control. */
function VolumeGlyph({ level }: { level: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 6h2l3-2.5v9L4.5 10h-2z" fill="currentColor" stroke="none" />
      {level > 0 ? <path d="M10 6.2a2.5 2.5 0 0 1 0 3.6" /> : <path d="M10.5 6.5l3 3M13.5 6.5l-3 3" />}
      {level > 0.5 && <path d="M11.8 4.5a5 5 0 0 1 0 7" />}
    </svg>
  );
}
