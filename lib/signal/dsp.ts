import { mulberry32 } from "@/lib/signal/prng";
import type { CompiledSong, ScheduledEvent } from "@/lib/signal/compile";

/**
 * The isomorphic DSP core, v2 — pure Float32Array math, no Web Audio, no Node
 * APIs; the same code renders the server export and the browser preview.
 *
 * v2 is built from the canonical recipes (research pass, issue #21):
 * - PolyBLEP anti-aliased saw/square (naive saws alias audibly)
 * - Cytomic trapezoidal SVF for all musical filters (stable under audio-rate
 *   cutoff modulation, unlike swept biquads)
 * - 808/909-derived drum voices: pitch-swept kick with click layer, two-tone
 *   (180/330Hz) snare, four-burst clap with tail, six-square-oscillator
 *   metallic hats (BP 10k → HP 7k) with open-hat choke
 * - Freeverb send bus (Jezar's public-domain tunings) — dry drums, wet pads
 * - Kick-keyed sidechain ducking (the four-on-floor pump)
 * - Master chain: DC block → glue compression → cubic soft clip → loudness
 *   normalize to a demo target with a true-peak ceiling
 */

export interface StereoBuffer {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

// ── primitives ────────────────────────────────────────────────────────────────

/** PolyBLEP residual: t = phase [0,1), dt = freq/sampleRate. */
function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/**
 * Cytomic trapezoidal SVF (SvfLinearTrapOptimised2). Returns a per-sample
 * tick; cutoff/Q may be changed every sample without instability.
 */
function svf(sampleRate: number) {
  let ic1 = 0;
  let ic2 = 0;
  return (x: number, cutoff: number, q: number, mode: "low" | "band" | "high"): number => {
    const g = Math.tan((Math.PI * Math.min(cutoff, sampleRate * 0.45)) / sampleRate);
    const k = 1 / Math.max(0.1, q);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    return mode === "low" ? v2 : mode === "band" ? v1 : x - k * v1 - v2;
  };
}

/** JOS DC blocker: zero at DC, pole at R (~35Hz corner at 44.1k). */
function dcBlocker() {
  let x1 = 0;
  let y1 = 0;
  return (x: number): number => {
    const y = x - x1 + 0.995 * y1;
    x1 = x;
    y1 = y;
    return y;
  };
}

/**
 * Cubic soft clip. NOTE: small-signal gain is 1.5 (slope of 1.5x - 0.5x³ at
 * 0), not unity — the drum/bass voices are calibrated WITH that drive baked
 * in. For unity-gain limiting (the master bus) use softKnee instead.
 */
const softClip = (x: number): number =>
  x >= 1 ? 1 : x <= -1 ? -1 : 1.5 * x - 0.5 * x * x * x;

/**
 * Unity-gain soft knee: y = x / (1 + |x|⁴)^¼ — slope exactly 1 at small
 * signal, smooth asymptote to ±1. The master clipper stage must be
 * loudness-transparent below the knee or the LUFS calibration lies.
 */
const softKnee = (x: number): number => {
  const a = Math.abs(x);
  return x / Math.pow(1 + a * a * a * a, 0.25);
};

/** RBJ peaking EQ (static — biquads are fine when not swept). */
function peakEq(sampleRate: number, freq: number, q: number, gainDb: number) {
  const A = Math.pow(10, gainDb / 40);
  const w = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const cosw = Math.cos(w);
  const b0 = 1 + alpha * A;
  const b1 = -2 * cosw;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cosw;
  const a2 = 1 - alpha / A;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number): number => {
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

/** 15-tap windowed-sinc halfband lowpass for the 2x oversampled clipper. */
const HALFBAND = (() => {
  const taps = new Float32Array(15);
  for (let k = 0; k < 15; k += 1) {
    const n = k - 7;
    const sinc = n === 0 ? 0.5 : Math.sin((Math.PI * n) / 2) / (Math.PI * n);
    const win = 0.54 - 0.46 * Math.cos((2 * Math.PI * k) / 14);
    taps[k] = sinc * win;
  }
  let sum = 0;
  for (const t of taps) sum += t;
  for (let k = 0; k < 15; k += 1) taps[k] /= sum; // unity DC gain
  return taps;
})();

/**
 * Soft-clip at 2x oversampling: zero-stuff → halfband → clip → halfband →
 * decimate. Nonlinearities alias when driven; oversampling pushes the fold
 * products above the halfband cutoff where the second filter removes them.
 */
function oversampledClip(buf: Float32Array, drive: number): void {
  const n = buf.length;
  const up = new Float32Array(n * 2);
  for (let i = 0; i < n; i += 1) up[i * 2] = buf[i] * 2; // stuff (×2 restores gain)
  const filt = (arr: Float32Array) => {
    const out = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i += 1) {
      let acc = 0;
      for (let k = 0; k < 15; k += 1) {
        const j = i - k + 7;
        if (j >= 0 && j < arr.length) acc += arr[j] * HALFBAND[k];
      }
      out[i] = acc;
    }
    return out;
  };
  let work = filt(up);
  for (let i = 0; i < work.length; i += 1) work[i] = softKnee(work[i] * drive);
  work = filt(work);
  for (let i = 0; i < n; i += 1) buf[i] = work[i * 2];
}

/**
 * Transient shaper: difference of fast/slow envelope followers boosts the
 * first ~10ms of each hit — "crisp" on drums, literally.
 */
function transientShape(L: Float32Array, R: Float32Array, sr: number, amount: number): void {
  const fastA = 1 - Math.exp(-1 / (0.0005 * sr));
  const fastR = 1 - Math.exp(-1 / (0.02 * sr));
  const slowA = 1 - Math.exp(-1 / (0.015 * sr));
  const slowR = 1 - Math.exp(-1 / (0.08 * sr));
  let fast = 0, slow = 0;
  for (let i = 0; i < L.length; i += 1) {
    const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    fast += (x > fast ? fastA : fastR) * (x - fast);
    slow += (x > slow ? slowA : slowR) * (x - slow);
    const transient = Math.max(0, fast - slow) / (slow + 1e-4);
    const g = 1 + Math.min(transient * amount, 1); // cap at +6dB
    L[i] *= g;
    R[i] *= g;
  }
}

/**
 * Lookahead true-peak-ish limiter: sliding-window max over the lookahead via
 * a monotonic deque (O(n)), instant attack to the window gain, ~120ms release.
 * Transients survive because the gain dips BEFORE the peak arrives.
 */
function lookaheadLimit(L: Float32Array, R: Float32Array, sr: number, ceiling: number): void {
  const n = L.length;
  const look = Math.max(1, Math.floor(0.0015 * sr));
  const relCoef = 1 - Math.exp(-1 / (0.12 * sr));
  const idx = new Int32Array(n + look + 1);
  let head = 0, tail = 0;
  const mag = (i: number) => (i < n ? Math.max(Math.abs(L[i]), Math.abs(R[i])) : 0);
  let gain = 1;
  for (let i = 0; i < look; i += 1) {
    while (tail > head && mag(idx[tail - 1]) <= mag(i)) tail -= 1;
    idx[tail] = i; tail += 1;
  }
  for (let i = 0; i < n; i += 1) {
    const incoming = i + look;
    while (tail > head && mag(idx[tail - 1]) <= mag(incoming)) tail -= 1;
    idx[tail] = incoming; tail += 1;
    while (idx[head] < i) head += 1;
    const winMax = mag(idx[head]);
    const target = winMax > ceiling ? ceiling / winMax : 1;
    gain = target < gain ? target : gain + (1 - gain) * relCoef;
    const g = Math.min(gain, target);
    L[i] *= g;
    R[i] *= g;
  }
}

/** Click-free AR envelope (min 1.5ms attack / 8ms release ramps). */
function arEnv(i: number, n: number, sr: number, attackSec: number, decayRate: number): number {
  const attack = Math.max(attackSec * sr, 0.0015 * sr);
  const release = 0.008 * sr;
  const a = i < attack ? i / attack : 1;
  const r = i > n - release ? Math.max(0, (n - i) / release) : 1;
  return a * r * Math.exp((-i / sr) * decayRate);
}

// ── drum voices (808/909-derived) ─────────────────────────────────────────────

type Voice = (ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number) => void;

function renderKick(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const n = Math.min(Math.floor(0.32 * sr), L.length - at);
  const rnd = mulberry32(ev.seed);
  const clickF = svf(sr);
  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    // 130Hz attack chirp (~6ms) falling to a ~48Hz fundamental (808/909).
    const f = 48 + 82 * Math.exp(-t * 160) + 14 * Math.exp(-t * 18);
    phase += f / sr;
    if (phase > 1) phase -= 1;
    const body = Math.sin(2 * Math.PI * phase) * arEnv(i, n, sr, 0.0015, 7.5);
    // Click layer: 2ms noise burst, lowpassed — the beater transient.
    const click = i < 0.002 * sr ? clickF(rnd() * 2 - 1, 3200, 0.9, "low") * (1 - i / (0.002 * sr)) * 0.55 : 0;
    const s = softClip((body + click) * 1.25) * ev.vel * 0.9;
    L[at + i] += s * pL;
    R[at + i] += s * pR;
  }
}

function renderSnare(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const n = Math.min(Math.floor(0.2 * sr), L.length - at);
  const rnd = mulberry32(ev.seed);
  const band = svf(sr);
  let p1 = 0;
  let p2 = 0;
  const ghost = ev.vel < 0.55; // ghost notes: mostly noise, softer tone
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    p1 += 180 / sr; if (p1 > 1) p1 -= 1;
    p2 += 330 / sr; if (p2 > 1) p2 -= 1;
    // 909 drumhead modes at 180/330Hz + banded noise ("snappy") on its own env.
    const tone = (Math.sin(2 * Math.PI * p1) * 0.6 + Math.sin(2 * Math.PI * p2) * 0.4) * Math.exp(-t * 26) * (ghost ? 0.3 : 0.55);
    const snap = band(rnd() * 2 - 1, 2300 + 1100 * ev.vel, 0.7, "band") * Math.exp(-t * 18) * 1.5;
    const s = (tone + snap) * arEnv(i, n, sr, 0.0015, 10) * ev.vel * 0.85;
    L[at + i] += s * pL;
    R[at + i] += s * pR;
  }
}

function renderClap(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const rnd = mulberry32(ev.seed);
  const band = svf(sr);
  const n = Math.min(Math.floor(0.16 * sr), L.length - at);
  const burstGap = Math.floor(0.011 * sr); // four 11ms retrigger cycles (808)
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    const cycle = i < 3 * burstGap ? (i % burstGap) / sr : (i - 3 * burstGap) / sr;
    const retrig = Math.exp(-cycle * 220);
    const tail = Math.exp(-t * 24) * 0.35; // parallel 100ms "room" envelope
    const noise = band(rnd() * 2 - 1, 1000, 1.6, "band");
    const s = noise * (retrig + tail) * ev.vel * 1.1;
    L[at + i] += s * pL;
    R[at + i] += s * pR;
  }
}

/** 808 metallic hats: six squares → bandpass 10k → highpass 7k → envelope. */
const HAT_RATIOS = [2, 3, 4.16, 5.43, 6.79, 8.21];
function renderHat(open: boolean, chokeAtSec: number | null, baseHz = 40): Voice {
  return (ev, L, R, at, sr, pL, pR) => {
    const baseLen = open ? 0.35 : 0.05;
    const choked = chokeAtSec != null ? Math.max(0.02, chokeAtSec - ev.timeSec) : baseLen;
    const n = Math.min(Math.floor(Math.min(baseLen, choked) * sr), L.length - at);
    const bp = svf(sr);
    const hp = svf(sr);
    const air = svf(sr);
    const rnd = mulberry32(ev.seed);
    const phases = HAT_RATIOS.map((r, i) => (i * 0.13) % 1);
    const decay = open ? 9 : 60;
    for (let i = 0; i < n; i += 1) {
      let metal = 0;
      for (let o = 0; o < 6; o += 1) {
        phases[o] += (baseHz * HAT_RATIOS[o]) / sr;
        if (phases[o] > 1) phases[o] -= 1;
        metal += phases[o] < 0.5 ? 1 : -1;
      }
      const shaped = hp(bp(metal / 6, 10000, 1.1, "band"), 7000, 0.7, "high");
      // Air layer: >11kHz noise sheen the square bank can't reach.
      const sheen = air(rnd() * 2 - 1, 11500, 0.7, "high") * 0.3;
      const s = (shaped + sheen) * arEnv(i, n, sr, 0.0015, decay) * ev.vel * 0.5;
      L[at + i] += s * pL;
      R[at + i] += s * pR;
    }
  };
}

// ── tonal voices ──────────────────────────────────────────────────────────────

function renderSub(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const f = (ev.freq ?? 55) >= 30 ? (ev.freq ?? 55) : 55;
  const n = Math.min(Math.floor(ev.durSec * sr), L.length - at);
  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    phase += f / sr;
    if (phase > 1) phase -= 1;
    const env = arEnv(i, n, sr, 0.004, 1.2);
    const s = (Math.sin(2 * Math.PI * phase) + 0.18 * Math.sin(4 * Math.PI * phase)) * env * ev.vel * 0.8;
    L[at + i] += s * pL;
    R[at + i] += s * pR;
  }
}

function renderAcidBass(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const f = ev.freq ?? 55;
  const n = Math.min(Math.floor(ev.durSec * sr), L.length - at);
  const filt = svf(sr);
  const dt = f / sr;
  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    phase += dt;
    if (phase > 1) phase -= 1;
    const saw = phase * 2 - 1 - polyBlep(phase, dt);
    // Envelope-swept resonant cutoff — the squelch — via the SVF (biquads
    // thump when swept at high Q; the trapezoidal SVF stays clean).
    const cutoff = 180 + (900 + 1400 * ev.vel) * Math.exp(-t * 14);
    const s = softClip(filt(saw, cutoff, 4, "low") * 1.6) * arEnv(i, n, sr, 0.002, 5) * ev.vel * 0.8;
    L[at + i] += s * pL;
    R[at + i] += s * pR;
  }
}

/** Detuned pad: 3 PolyBLEP saws per side (±7 cents), true stereo width. */
function renderPad(soft: boolean): Voice {
  return (ev, L, R, at, sr) => {
    const f = ev.freq ?? 220;
    const n = Math.min(Math.floor(ev.durSec * sr * 1.05), L.length - at);
    const attack = (soft ? 0.35 : 0.12) * sr;
    const filtL = svf(sr);
    const filtR = svf(sr);
    // Width that survives mono: detuned duplicates hard L/R, not Haas.
    const detunesL = [1, 1.004, 0.9965];
    const detunesR = [1.0002, 0.996, 1.0038];
    const phL = detunesL.map((_, i) => (i * 0.31) % 1);
    const phR = detunesR.map((_, i) => (i * 0.17) % 1);
    const cutoff = soft ? 1100 : 1900;
    for (let i = 0; i < n; i += 1) {
      let sL = 0;
      let sR = 0;
      for (let d = 0; d < 3; d += 1) {
        const dtL = (f * detunesL[d]) / sr;
        const dtR = (f * detunesR[d]) / sr;
        phL[d] += dtL; if (phL[d] > 1) phL[d] -= 1;
        phR[d] += dtR; if (phR[d] > 1) phR[d] -= 1;
        if (soft) {
          sL += Math.sin(2 * Math.PI * phL[d]) / 3;
          sR += Math.sin(2 * Math.PI * phR[d]) / 3;
        } else {
          sL += (phL[d] * 2 - 1 - polyBlep(phL[d], dtL)) / 3;
          sR += (phR[d] * 2 - 1 - polyBlep(phR[d], dtR)) / 3;
        }
      }
      const env = Math.min(i / attack, 1) * arEnv(i, n, sr, 0.003, 0.4);
      L[at + i] += filtL(sL, cutoff, 0.7, "low") * env * ev.vel * 0.5;
      R[at + i] += filtR(sR, cutoff, 0.7, "low") * env * ev.vel * 0.5;
    }
  };
}

function renderLead(kind: "pluck" | "sine"): Voice {
  return (ev, L, R, at, sr, pL, pR) => {
    const f = ev.freq ?? 440;
    const n = Math.min(Math.floor(ev.durSec * sr * 1.15), L.length - at);
    const filt = svf(sr);
    let phase = 0;
    for (let i = 0; i < n; i += 1) {
      const t = i / sr;
      const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * t);
      const dt = (f * vib) / sr;
      phase += dt;
      if (phase > 1) phase -= 1;
      const raw = kind === "pluck" ? phase * 2 - 1 - polyBlep(phase, dt) : Math.sin(2 * Math.PI * phase);
      const cutoff = kind === "pluck" ? (500 + 2900 * Math.exp(-t * 9)) * (0.55 + 0.6 * ev.vel) : 2600;
      const env = kind === "pluck" ? arEnv(i, n, sr, 0.002, 6) : arEnv(i, n, sr, 0.015, 2);
      const s = filt(raw, cutoff, 1.1, "low") * env * ev.vel * 0.55;
      L[at + i] += s * pL;
      R[at + i] += s * pR;
    }
  };
}

// ── FM + wavetable voices (the sound-design tier) ─────────────────────────────

/**
 * 2-operator FM: carrier phase-modulated by a modulator at `ratio`, with the
 * modulation index riding an envelope — high index = bright/growly attack
 * decaying to a purer tone. This one algorithm covers DX-style basses, bells,
 * and keys depending on ratio + index.
 */
function renderFm(ratio: number, index0: number, indexDecay: number, sub: boolean): Voice {
  return (ev, L, R, at, sr, pL, pR) => {
    const f = ev.freq ?? 110;
    const n = Math.min(Math.floor(ev.durSec * sr * 1.1), L.length - at);
    let carPhase = 0;
    let modPhase = 0;
    const filt = svf(sr);
    for (let i = 0; i < n; i += 1) {
      const t = i / sr;
      modPhase += (f * ratio) / sr;
      if (modPhase > 1) modPhase -= 1;
      const index = index0 * Math.exp(-t * indexDecay) * (0.5 + 0.7 * ev.vel);
      carPhase += f / sr + (index * Math.sin(2 * Math.PI * modPhase)) / sr / (2 * Math.PI) * f;
      if (carPhase > 1) carPhase -= 1;
      if (carPhase < 0) carPhase += 1;
      let sig = Math.sin(2 * Math.PI * carPhase);
      if (sub) sig = softClip(sig * 1.3) * 0.8 + 0.35 * Math.sin(2 * Math.PI * (carPhase - (index * Math.sin(2 * Math.PI * modPhase)) / (2 * Math.PI)));
      const env = arEnv(i, n, sr, 0.002, sub ? 4.5 : 2.2);
      const s = filt(sig, sub ? 2200 : 5200, 0.8, "low") * env * ev.vel * (sub ? 0.8 : 0.5);
      L[at + i] += s * pL;
      R[at + i] += s * pR;
    }
  };
}

/**
 * Electric piano (the muted-Rhodes ask): the DX-era recipe — a sine body
 * phase-modulated by a 14:1 "tine" whose index rides velocity and decays
 * fast, plus a soft bark partial. Struck envelope, per-note seeded strike
 * variation, gentle stereo detune, ~3k lowpass. Worn, not clean.
 */
function renderEpKeys(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number): void {
  const f = ev.freq ?? 220;
  const n = Math.min(Math.floor(ev.durSec * sr * 1.08), L.length - at);
  const rnd = mulberry32(ev.seed);
  const strike = 0.9 + rnd() * 0.2; // no two hits identical
  const filtL = svf(sr);
  const filtR = svf(sr);
  const detune = 1 + 0.0012 * (rnd() - 0.5);
  let phL = 0;
  let phR = rnd() * 0.1;
  let phTine = 0;
  let phBark = 0;
  const cutoff = 2400 + 1400 * ev.vel;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    phL += f / sr;
    phR += (f * detune) / sr;
    phTine += (f * 14) / sr;
    phBark += (f * 2) / sr;
    if (phL > 1) phL -= 1;
    if (phR > 1) phR -= 1;
    if (phTine > 1) phTine -= 1;
    if (phBark > 1) phBark -= 1;
    const tineIdx = (0.5 + 1.1 * ev.vel) * strike * Math.exp(-t * 16);
    const mod = tineIdx * Math.sin(2 * Math.PI * phTine);
    const bark = 0.16 * Math.sin(2 * Math.PI * phBark) * Math.exp(-t * 6);
    const env = arEnv(i, n, sr, 0.002, 1.15);
    const yL = (Math.sin(2 * Math.PI * phL + mod) + bark) * env;
    const yR = (Math.sin(2 * Math.PI * phR + mod) + bark) * env;
    L[at + i] += filtL(yL, cutoff, 0.7, "low") * ev.vel * 0.5;
    R[at + i] += filtR(yR, cutoff, 0.7, "low") * ev.vel * 0.5;
  }
}

/**
 * The "signal" pluck: glowing dots, not a lead. FM sine (2:1, small fast-
 * decaying index), sharp decay, ~5k lowpass — meant to ride the dotted-8th
 * ping-pong delay and answer the vocal.
 */
function renderSignalPluck(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const f = ev.freq ?? 440;
  const n = Math.min(Math.floor(Math.max(ev.durSec, 0.28) * sr), L.length - at);
  const filt = svf(sr);
  let ph = 0;
  let phM = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    ph += f / sr;
    phM += (f * 2) / sr;
    if (ph > 1) ph -= 1;
    if (phM > 1) phM -= 1;
    const idx = 0.7 * Math.exp(-t * 12) * (0.5 + 0.6 * ev.vel);
    const y = Math.sin(2 * Math.PI * ph + idx * Math.sin(2 * Math.PI * phM));
    const s = filt(y, 5000, 0.8, "low") * arEnv(i, n, sr, 0.001, 8) * ev.vel * 0.5;
    L[at + i] += s * pL;
    R[at + i] += s * pR;
  }
}

/** Two single-cycle wavetables: soft harmonic bed ↔ bright formant saw. */
const WT_SIZE = 2048;
const WAVETABLES = (() => {
  const soft = new Float32Array(WT_SIZE);
  const bright = new Float32Array(WT_SIZE);
  for (let i = 0; i < WT_SIZE; i += 1) {
    const ph = (2 * Math.PI * i) / WT_SIZE;
    let a = 0;
    let b = 0;
    for (let h = 1; h <= 24; h += 1) {
      a += h <= 6 ? Math.sin(ph * h) / (h * h) : 0; // soft: 1/h² rolloff
      const formant = Math.exp(-((h - 9) * (h - 9)) / 30); // bright: saw + formant bump
      b += (Math.sin(ph * h) / h) * (1 + 2.2 * formant);
    }
    soft[i] = a;
    bright[i] = b;
  }
  const norm = (t: Float32Array) => {
    let peak = 1e-6;
    for (const v of t) peak = Math.max(peak, Math.abs(v));
    for (let i = 0; i < WT_SIZE; i += 1) t[i] /= peak;
  };
  norm(soft);
  norm(bright);
  return { soft, bright };
})();

const wtRead = (table: Float32Array, phase: number): number => {
  const pos = phase * WT_SIZE;
  const i0 = Math.floor(pos) % WT_SIZE;
  const frac = pos - Math.floor(pos);
  return table[i0] * (1 - frac) + table[(i0 + 1) % WT_SIZE] * frac;
};

/** Morphing wavetable pad: position sweeps soft→bright→soft over the note. */
function renderWtPad(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number): void {
  const f = ev.freq ?? 220;
  const n = Math.min(Math.floor(ev.durSec * sr * 1.05), L.length - at);
  const attack = 0.25 * sr;
  const filtL = svf(sr);
  const filtR = svf(sr);
  const detunes: [number, number][] = [
    [1.0035, 0.9985],
    [0.9962, 1.0018],
  ];
  const ph = [0.1, 0.6, 0.35, 0.8];
  for (let i = 0; i < n; i += 1) {
    const x = i / n;
    const morph = Math.sin(Math.PI * x) ** 2 * (0.35 + 0.5 * ev.vel); // soft→bright→soft
    let sL = 0;
    let sR = 0;
    for (let d = 0; d < 2; d += 1) {
      ph[d * 2] += (f * detunes[d][0]) / sr;
      if (ph[d * 2] > 1) ph[d * 2] -= 1;
      ph[d * 2 + 1] += (f * detunes[d][1]) / sr;
      if (ph[d * 2 + 1] > 1) ph[d * 2 + 1] -= 1;
      sL += (wtRead(WAVETABLES.soft, ph[d * 2]) * (1 - morph) + wtRead(WAVETABLES.bright, ph[d * 2]) * morph) / 2;
      sR += (wtRead(WAVETABLES.soft, ph[d * 2 + 1]) * (1 - morph) + wtRead(WAVETABLES.bright, ph[d * 2 + 1]) * morph) / 2;
    }
    const env = Math.min(i / attack, 1) * arEnv(i, n, sr, 0.003, 0.4);
    L[at + i] += filtL(sL, 1600 + 1200 * morph, 0.8, "low") * env * ev.vel * 0.5;
    R[at + i] += filtR(sR, 1600 + 1200 * morph, 0.8, "low") * env * ev.vel * 0.5;
  }
}

// ── texture / fx ──────────────────────────────────────────────────────────────

function renderNoiseSwell(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const n = Math.min(Math.floor(ev.durSec * sr), L.length - at);
  const rnd = mulberry32(ev.seed);
  const filt = svf(sr);
  for (let i = 0; i < n; i += 1) {
    const x = i / n;
    const env = Math.sin(Math.PI * x) ** 2;
    const s = filt(rnd() * 2 - 1, 500 + 900 * env, 0.8, "low") * env * ev.vel * 0.2;
    L[at + i] += s * pL * 0.9;
    R[at + i] += s * pR * 1.1;
  }
}

/**
 * Granular cloud: dozens of short hann-windowed sine grains scattered
 * (seeded) across the event — pitch drawn from root octaves + fifth, pan
 * alternating wide. The shimmer/texture answer to "granular?" — zero assets.
 */
function renderGrainCloud(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const n = Math.min(Math.floor(ev.durSec * sr), L.length - at);
  if (n <= 0) return;
  const rnd = mulberry32(ev.seed);
  const base = ev.freq ?? 220;
  const choices = [base, base * 2, base * 3, base * 4, base * 1.5];
  const grains = Math.max(8, Math.floor(ev.durSec * (18 + 22 * ev.vel)));
  for (let g = 0; g < grains; g += 1) {
    const startFrac = rnd();
    const gLen = Math.floor((0.06 + rnd() * 0.09) * sr);
    const g0 = at + Math.floor(startFrac * Math.max(1, n - gLen));
    const f = choices[Math.floor(rnd() * choices.length)] * (1 + (rnd() - 0.5) * 0.01);
    const pan = rnd() * 2 - 1;
    const gL = Math.SQRT1_2 * (1 - pan);
    const gR = Math.SQRT1_2 * (1 + pan);
    // Cloud swells with the section position (sin² macro-envelope).
    const macro = Math.sin(Math.PI * startFrac) ** 2;
    let phase = rnd();
    for (let i = 0; i < gLen && g0 + i < L.length; i += 1) {
      phase += f / sr;
      if (phase > 1) phase -= 1;
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / gLen);
      const sVal = Math.sin(2 * Math.PI * phase) * win * macro * ev.vel * 0.16;
      L[g0 + i] += sVal * gL * pL * 2;
      R[g0 + i] += sVal * gR * pR * 2;
    }
  }
}

function renderFx(ev: ScheduledEvent, L: Float32Array, R: Float32Array, at: number, sr: number, pL: number, pR: number): void {
  const rnd = mulberry32(ev.seed);
  if (ev.fxKind === "swell") {
    // Deep sub swell into the next section — the restrained genres' riser:
    // a root-pitched sine one octave down, sin² envelope, zero noise.
    const n = Math.min(Math.floor(ev.durSec * sr), L.length - at);
    const f = Math.max(28, (ev.freq ?? 58) / 2);
    let phase = 0;
    for (let i = 0; i < n; i += 1) {
      const x = i / n;
      phase += f / sr;
      if (phase > 1) phase -= 1;
      const env = Math.sin((Math.PI * x) / 2) ** 2; // rises, released by section end
      const sVal = Math.sin(2 * Math.PI * phase) * env * ev.vel * 0.55;
      L[at + i] += sVal * pL;
      R[at + i] += sVal * pR;
    }
    return;
  }
  if (ev.fxKind === "riser") {
    const n = Math.min(Math.floor(ev.durSec * sr), L.length - at);
    const hp = svf(sr);
    let phase = 0;
    for (let i = 0; i < n; i += 1) {
      const x = i / n;
      const f = 180 + 1500 * x * x;
      phase += f / sr;
      if (phase > 1) phase -= 1;
      // Opening highpassed noise + pitch riser — the standard build layer.
      const noise = hp(rnd() * 2 - 1, 6000 - 5200 * x, 0.7, "high");
      const s = (noise * 0.6 + Math.sin(2 * Math.PI * phase) * 0.22) * x * x * ev.vel * 0.5;
      L[at + i] += s * pL;
      R[at + i] += s * pR;
    }
  } else {
    const n = Math.min(Math.floor(1.1 * sr), L.length - at);
    const filt = svf(sr);
    for (let i = 0; i < n; i += 1) {
      const t = i / sr;
      const boom = Math.sin(2 * Math.PI * (52 + 34 * Math.exp(-t * 11)) * t) * Math.exp(-t * 3.5);
      const burst = filt(rnd() * 2 - 1, 1400, 0.8, "low") * Math.exp(-t * 6);
      const s = softClip((boom * 0.95 + burst * 0.4) * 1.1) * ev.vel * 0.8;
      L[at + i] += s * pL;
      R[at + i] += s * pR;
    }
  }
}

// ── Freeverb (Jezar's public-domain tunings, 44.1k; scaled to sr) ─────────────

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];
const SPREAD = 23;

function freeverbChannel(sr: number, spread: number) {
  const scale = sr / 44100;
  const combs = COMBS.map((c) => ({
    buf: new Float32Array(Math.floor((c + spread) * scale)),
    idx: 0,
    store: 0,
  }));
  const passes = ALLPASSES.map((a) => ({
    buf: new Float32Array(Math.floor((a + spread) * scale)),
    idx: 0,
  }));
  const feedback = 0.84; // roomsize 0.5 * 0.28 + 0.7
  const damp = 0.2;
  return (x: number): number => {
    const input = x * 0.015;
    let out = 0;
    for (const c of combs) {
      const y = c.buf[c.idx];
      c.store = y * (1 - damp) + c.store * damp;
      c.buf[c.idx] = input + c.store * feedback;
      c.idx = (c.idx + 1) % c.buf.length;
      out += y;
    }
    for (const p of passes) {
      const y = p.buf[p.idx];
      p.buf[p.idx] = out + y * 0.5;
      out = y - out;
      p.idx = (p.idx + 1) % p.buf.length;
    }
    return out;
  };
}

// ── Dattorro 1997 plate (JAES 45(9), Table 1/2 — paper-faithful) ─────────────
// All delay lengths are samples at the paper's 29761 Hz, scaled to sr. The
// output-tap signs follow the PAPER (the popular MIT port flips two of them).

function dattorroPlate(sr: number) {
  const scale = sr / 29761;
  const S = (n: number) => Math.max(2, Math.round(n * scale));
  const ring = (n: number) => ({ buf: new Float32Array(n), idx: 0, n });
  type Ring = ReturnType<typeof ring>;
  const push = (r: Ring, v: number) => {
    r.buf[r.idx] = v;
    r.idx = (r.idx + 1) % r.n;
  };
  /** Value written k samples ago (1 <= k <= n). */
  const tap = (r: Ring, k: number) => r.buf[(r.idx - k + 2 * r.n) % r.n];
  const tapF = (r: Ring, k: number) => {
    const k0 = Math.floor(k);
    const frac = k - k0;
    return tap(r, k0) * (1 - frac) + tap(r, k0 + 1) * frac;
  };

  const predelay = ring(S(480));
  let bandwidthState = 0;
  const BANDWIDTH = 0.9995;
  const DECAY = 0.5;
  const DD1 = 0.7; // negated in the APF per Fig. 1
  const DD2 = Math.min(0.5, Math.max(0.25, DECAY + 0.15));
  const DAMPING = 0.25; // our voicing (paper default 0.0005 is glassy-bright)
  const inAp = [
    { r: ring(S(142)), g: 0.75 },
    { r: ring(S(107)), g: 0.75 },
    { r: ring(S(379)), g: 0.625 },
    { r: ring(S(277)), g: 0.625 },
  ];
  // Tank half A (paper nodes 23-39) and half B (nodes 46-63).
  const modApA = ring(S(672) + S(24));
  const modApB = ring(S(908) + S(24));
  const delayA1 = ring(S(4453));
  const delayB1 = ring(S(4217));
  const apA2 = ring(S(1800));
  const apB2 = ring(S(2656));
  const delayA2 = ring(S(3720));
  const delayB2 = ring(S(3163));
  let dampA = 0;
  let dampB = 0;
  let lfoPhase = 0;
  const lfoInc = (2 * Math.PI * 1) / sr; // ~1 Hz quadrature
  const EXC = 8 * scale;

  return (xMono: number): [number, number] => {
    // Input chain: predelay → bandwidth one-pole → 4 diffusion allpasses.
    const pre = tap(predelay, predelay.n - 1);
    push(predelay, xMono);
    bandwidthState = BANDWIDTH * pre + (1 - BANDWIDTH) * bandwidthState;
    let x = bandwidthState;
    for (const { r, g } of inAp) {
      const delayed = tap(r, r.n - 1);
      const v = x - g * delayed;
      push(r, v);
      x = delayed + g * v;
    }

    lfoPhase += lfoInc;
    if (lfoPhase > 2 * Math.PI) lfoPhase -= 2 * Math.PI;

    // Cross-feedback from the other half's final delay.
    const fbA = tap(delayB2, delayB2.n - 1) * DECAY;
    const fbB = tap(delayA2, delayA2.n - 1) * DECAY;

    const half = (
      input: number,
      modAp: Ring,
      modBase: number,
      exc: number,
      d1: Ring,
      damp: number,
      ap2: Ring,
      d2: Ring,
    ): { out: number; damp: number } => {
      // Decay-diffusion-1 (modulated tap, NEGATED coefficient).
      const m = modBase + exc;
      const delayed = tapF(modAp, m);
      const v = input - -DD1 * delayed;
      push(modAp, v);
      const ap1out = delayed + -DD1 * v;
      push(d1, ap1out);
      const d1out = tap(d1, d1.n - 1);
      // Damping one-pole, then decay.
      const newDamp = (1 - DAMPING) * d1out + DAMPING * damp;
      let t = newDamp * DECAY;
      // Decay-diffusion-2 (positive coefficient).
      const del2 = tap(ap2, ap2.n - 1);
      const v2 = t - DD2 * del2;
      push(ap2, v2);
      t = del2 + DD2 * v2;
      push(d2, t);
      return { out: t, damp: newDamp };
    };

    const a = half(x + fbA, modApA, S(672), EXC * Math.sin(lfoPhase), delayA1, dampA, apA2, delayA2);
    dampA = a.damp;
    const b = half(x + fbB, modApB, S(908), EXC * Math.cos(lfoPhase), delayB1, dampB, apB2, delayB2);
    dampB = b.damp;

    // Output taps (Table 2, paper signs), ×0.6.
    const yL =
      0.6 *
      (tap(delayB1, S(266)) +
        tap(delayB1, S(2974)) -
        tap(apB2, S(1913)) +
        tap(delayB2, S(1996)) -
        tap(delayA1, S(1990)) -
        tap(apA2, S(187)) -
        tap(delayA2, S(1066)));
    const yR =
      0.6 *
      (tap(delayA1, S(353)) +
        tap(delayA1, S(3627)) -
        tap(apA2, S(1228)) +
        tap(delayA2, S(2673)) -
        tap(delayB1, S(2111)) -
        tap(apB2, S(335)) -
        tap(delayB2, S(121)));
    return [yL, yR];
  };
}

// ── voice registry / sends ────────────────────────────────────────────────────

const VOICES: Record<string, Voice> = {
  sub: renderSub,
  acidBass: renderAcidBass,
  softPad: renderPad(true),
  sawPad: renderPad(false),
  pluckLead: renderLead("pluck"),
  sineLead: renderLead("sine"),
  fmBass: renderFm(1, 4.5, 9, true),
  fmBell: renderFm(3.5, 3, 3.5, false),
  epKeys: renderEpKeys,
  signalPluck: renderSignalPluck,
  wtPad: renderWtPad,
  noiseSwell: renderNoiseSwell,
  grainCloud: renderGrainCloud,
  fxRiser: renderFx,
};

/** Reverb send per lane (drums nearly dry, pads/fx wet — mix research). */
const REVERB_SEND: Record<string, number> = {
  drums: 0.05,
  bass: 0,
  chords: 0.28,
  lead: 0.3,
  texture: 0.35,
  fx: 0.3,
};

/** Sidechain duck depth per lane (kick-keyed pump; ~6dB on bass). */
const DUCK_DEPTH: Record<string, number> = {
  bass: 0.5,
  chords: 0.4,
  texture: 0.4,
  lead: 0.18,
  fx: 0.15,
  drums: 0,
};

function applyDelay(L: Float32Array, R: Float32Array, sr: number, bpm: number, feedback: number, mix: number): void {
  const d = Math.floor((((60 / bpm) * 3) / 4) * sr); // dotted 8th
  const tapL = new Float32Array(L.length);
  const tapR = new Float32Array(R.length);
  for (let i = 0; i < L.length; i += 1) {
    const eL = i >= d ? tapR[i - d] * feedback : 0; // ping-pong
    const eR = i >= d ? tapL[i - d] * feedback : 0;
    tapL[i] = L[i] + eL;
    tapR[i] = R[i] + eR;
    L[i] += eL * mix;
    R[i] += eR * mix;
  }
}

export interface RenderOptions {
  sampleRate?: number;
  onProgress?: (done: number, total: number) => void;
  isCancelled?: () => boolean;
  /**
   * Loudness target: "streaming" ≈ -14 LUFS (normalization-proof, transients
   * intact) or "club" ≈ -10 LUFS (denser, for big-room playback). One master
   * can't serve both — normalized platforms just turn the loud one down.
   */
  loudness?: "streaming" | "club";
  /**
   * Skip the master bus (glue/knee/limiter/loudness) — for STEM renders,
   * where each lane must keep its natural in-mix balance. DC block and a
   * peak-safety trim still apply.
   */
  skipMaster?: boolean;
  /**
   * Decoded PCM for the spec's audio layers, keyed by SampleClip.id
   * (44.1kHz stereo). Provided by the server render path; the isomorphic
   * core itself never touches the filesystem.
   */
  sampleBuffers?: Record<string, { left: Float32Array; right: Float32Array }>;
}

/** Render a compiled song to stereo PCM. Pure and deterministic. */
export function renderSong(song: CompiledSong, opts: RenderOptions = {}): StereoBuffer {
  const sr = opts.sampleRate ?? song.sampleRate;
  const total = Math.ceil((song.durationSec + 2) * sr);
  const mixL = new Float32Array(total);
  const mixR = new Float32Array(total);
  const sendL = new Float32Array(total);
  const sendR = new Float32Array(total);

  // Sidechain envelope keyed by kick events: fast ~3ms duck, tempo-timed
  // exponential recovery so the pump fully releases before the next beat.
  const drums = song.lanes.find((l) => l.id === "drums" && !l.muted);
  const kickTimes = (drums?.events ?? []).filter((e) => e.hit === "kick").map((e) => e.timeSec);
  const duck = new Float32Array(total).fill(1);
  const releaseSec = Math.min(0.35, (60 / song.bpm) * 0.55);
  for (const t of kickTimes) {
    const at = Math.floor(t * sr);
    const attack = Math.floor(0.003 * sr);
    const span = Math.min(Math.floor(releaseSec * 2.2 * sr), total - at);
    for (let i = 0; i < span; i += 1) {
      const env = i < attack ? i / attack : 1 - (i - attack) / (releaseSec * sr);
      const d = Math.max(0, Math.min(1, env));
      if (d < 1 - duck[at + i]) continue; // deeper duck wins
      duck[at + i] = 1 - d;
    }
  }

  const audible = song.lanes.filter((l) => !l.muted);
  audible.forEach((lane, idx) => {
    if (opts.isCancelled?.()) return;
    const L = new Float32Array(total);
    const R = new Float32Array(total);
    const pL = Math.SQRT1_2 * (1 - lane.pan);
    const pR = Math.SQRT1_2 * (1 + lane.pan);

    if (lane.id === "drums") {
      // Open-hat choke: a following hat cuts the open tail (shared 808 voice).
      const hats = lane.events.filter((e) => e.hit === "hatC" || e.hit === "hatO");
      for (const ev of lane.events) {
        const at = Math.floor(ev.timeSec * sr);
        if (at >= total) continue;
        if (ev.hit === "kick") renderKick(ev, L, R, at, sr, pL, pR);
        else if (ev.hit === "snare") renderSnare(ev, L, R, at, sr, pL, pR);
        else if (ev.hit === "clap") renderClap(ev, L, R, at, sr, pL, pR);
        else if (ev.hit === "hatC" || ev.hit === "hatO") {
          const next = hats.find((h) => h.timeSec > ev.timeSec + 0.005);
          const choke = ev.hit === "hatO" && next ? next.timeSec : null;
          renderHat(ev.hit === "hatO", choke, song.hatTune)(ev, L, R, at, sr, pL * 0.92, pR * 1.08);
        }
      }
    } else {
      const voice = VOICES[lane.voice];
      for (const ev of lane.events) {
        const at = Math.floor(ev.timeSec * sr);
        if (at >= total) continue;
        // Key-aware FX: the sub swell pitches to the song root.
        const evp = lane.id === "fx" && ev.fxKind === "swell" ? { ...ev, freq: song.rootHz } : ev;
        voice?.(evp, L, R, at, sr, pL, pR);
      }
    }

    if (lane.id === "lead" || lane.id === "fx") {
      applyDelay(L, R, sr, song.bpm, 0.32, 0.26);
    }

    // Frequency slotting: highpass everything that isn't bass/kick out of the
    // low end, dip the pad low-mids — the classic anti-mud carve.
    const carve: Record<string, { hpf?: number; dip?: [number, number, number] }> = {
      chords: { hpf: 120, dip: [300, 1.0, -2.5] },
      lead: { hpf: 150 },
      texture: { hpf: 220 },
      fx: { hpf: 70 },
    };
    const c = carve[lane.id];
    if (c) {
      const hpL = svf(sr);
      const hpR = svf(sr);
      const dipL = c.dip ? peakEq(sr, c.dip[0], c.dip[1], c.dip[2]) : null;
      const dipR = c.dip ? peakEq(sr, c.dip[0], c.dip[1], c.dip[2]) : null;
      for (let i = 0; i < total; i += 1) {
        let l = c.hpf ? hpL(L[i], c.hpf, 0.7, "high") : L[i];
        let r = c.hpf ? hpR(R[i], c.hpf, 0.7, "high") : R[i];
        if (dipL && dipR) {
          l = dipL(l);
          r = dipR(r);
        }
        L[i] = l;
        R[i] = r;
      }
    }
    if (lane.id === "drums") {
      transientShape(L, R, sr, 0.8);
    }

    // Automation: per-section filter sweeps (log-interpolated cutoff) — the
    // build-up HPF that "removes the lows like a dominant chord pulling to
    // tonic", or an opening lowpass on an intro.
    for (const sweep of song.sweeps.filter((sw) => sw.laneId === lane.id)) {
      const i0 = Math.max(0, Math.floor(sweep.startSec * sr));
      const i1 = Math.min(total, Math.floor(sweep.endSec * sr));
      if (i1 <= i0) continue;
      const swL = svf(sr);
      const swR = svf(sr);
      const logFrom = Math.log(sweep.fromHz);
      const logTo = Math.log(sweep.toHz);
      const mode = sweep.param === "highpass" ? "high" as const : "low" as const;
      for (let i = i0; i < i1; i += 1) {
        const x = (i - i0) / (i1 - i0);
        const cutoff = Math.exp(logFrom + (logTo - logFrom) * x);
        L[i] = swL(L[i], cutoff, 0.75, mode);
        R[i] = swR(R[i], cutoff, 0.75, mode);
      }
    }

    // Cell fades: the lane ramps in/out across a whole section — gradual
    // layer entrances instead of hard on/off (equal-power curves).
    for (const fade of song.cellFades.filter((f) => f.laneId === lane.id)) {
      const i0 = Math.max(0, Math.floor(fade.startSec * sr));
      const i1 = Math.min(total, Math.floor(fade.endSec * sr));
      if (i1 <= i0) continue;
      for (let i = i0; i < i1; i += 1) {
        const x = (i - i0) / (i1 - i0);
        const g = fade.dir === "in" ? Math.sin((x * Math.PI) / 2) : Math.cos((x * Math.PI) / 2);
        L[i] *= g;
        R[i] *= g;
      }
    }

    const depth = DUCK_DEPTH[lane.id] ?? 0;
    const send = REVERB_SEND[lane.id] ?? 0;
    for (let i = 0; i < total; i += 1) {
      const g = lane.gain * (depth > 0 ? 1 - depth * (1 - duck[i]) : 1);
      const l = L[i] * g;
      const r = R[i] * g;
      mixL[i] += l;
      mixR[i] += r;
      if (send > 0) {
        sendL[i] += l * send;
        sendR[i] += r * send;
      }
    }
    opts.onProgress?.(idx + 1, audible.length + 1);
  });

  // Audio layers (recorded stems): mixed at their set gain/pan, optionally
  // riding the same kick duck as the synth lanes. No reverb send — recorded
  // material brings its own space.
  for (const clip of song.samples) {
    if (clip.muted) continue;
    const buf = opts.sampleBuffers?.[clip.id];
    if (!buf) continue;
    const at = Math.max(0, Math.floor(clip.offsetSec * sr));
    const pLs = Math.SQRT1_2 * (1 - clip.pan);
    const pRs = Math.SQRT1_2 * (1 + clip.pan);
    const n = Math.min(buf.left.length, total - at);
    for (let i = 0; i < n; i += 1) {
      const g = clip.gain * (clip.duck ? 1 - 0.5 * (1 - duck[at + i]) : 1);
      mixL[at + i] += buf.left[i] * g * pLs;
      mixR[at + i] += buf.right[i] * g * pRs;
    }
  }

  // Reverb return (ducked lightly so the tail pumps with the kick too).
  if (!opts.isCancelled?.()) {
    // Return EQ: highpass 180Hz (reverb rumble = mud), lowpass 9k (fizz).
    const retHpL = svf(sr);
    const retHpR = svf(sr);
    const retLpL = svf(sr);
    const retLpR = svf(sr);
    if (song.reverb === "plate") {
      const plate = dattorroPlate(sr);
      for (let i = 0; i < total; i += 1) {
        const g = 1 - 0.25 * (1 - duck[i]);
        const [wl, wr] = plate((sendL[i] + sendR[i]) * 0.5 * 0.35);
        mixL[i] += retLpL(retHpL(wl, 180, 0.7, "high"), 9000, 0.7, "low") * g;
        mixR[i] += retLpR(retHpR(wr, 180, 0.7, "high"), 9000, 0.7, "low") * g;
      }
    } else {
      const revL = freeverbChannel(sr, 0);
      const revR = freeverbChannel(sr, SPREAD);
      for (let i = 0; i < total; i += 1) {
        const g = 1 - 0.25 * (1 - duck[i]);
        mixL[i] += retLpL(retHpL(revL(sendL[i]), 180, 0.7, "high"), 9000, 0.7, "low") * g;
        mixR[i] += retLpR(retHpR(revR(sendR[i]), 180, 0.7, "high"), 9000, 0.7, "low") * g;
      }
    }
    opts.onProgress?.(audible.length + 1, audible.length + 1);
  }

  // ── master: DC block → glue comp → soft clip → loudness normalize ──────────
  const dcL = dcBlocker();
  const dcR = dcBlocker();
  for (let i = 0; i < total; i += 1) {
    mixL[i] = dcL(mixL[i]);
    mixR[i] = dcR(mixR[i]);
  }

  if (opts.skipMaster) {
    let peak = 1e-6;
    for (let i = 0; i < total; i += 1) {
      const a = Math.max(Math.abs(mixL[i]), Math.abs(mixR[i]));
      if (a > peak) peak = a;
    }
    if (peak > 0.94) {
      const trim = 0.94 / peak;
      for (let i = 0; i < total; i += 1) {
        mixL[i] *= trim;
        mixR[i] *= trim;
      }
    }
    return { left: mixL, right: mixR, sampleRate: sr };
  }

  // Glue compression: 2:1 above an adaptive threshold, 15ms attack / 150ms
  // release peak follower — 1-3dB of GR that makes the lanes read as one mix.
  let peak = 1e-6;
  for (let i = 0; i < total; i += 1) {
    const a = Math.max(Math.abs(mixL[i]), Math.abs(mixR[i]));
    if (a > peak) peak = a;
  }
  const thresh = peak * 0.55;
  const attCoef = 1 - Math.exp(-1 / (0.015 * sr));
  const relCoef = 1 - Math.exp(-1 / (0.15 * sr));
  let envF = 0;
  for (let i = 0; i < total; i += 1) {
    const x = Math.max(Math.abs(mixL[i]), Math.abs(mixR[i]));
    envF += (x > envF ? attCoef : relCoef) * (x - envF);
    const g = envF > thresh ? (thresh + (envF - thresh) / 2) / envF : 1;
    mixL[i] *= g;
    mixR[i] *= g;
  }

  // Track fades (equal-power curves) — the from-scratch producer's ask.
  if (song.fadeInSec > 0 || song.fadeOutSec > 0) {
    const inN = Math.min(Math.floor(song.fadeInSec * sr), total);
    const outStart = Math.max(0, Math.floor((song.durationSec - song.fadeOutSec) * sr));
    for (let i = 0; i < inN; i += 1) {
      const g = Math.sin(((i / inN) * Math.PI) / 2);
      mixL[i] *= g;
      mixR[i] *= g;
    }
    if (song.fadeOutSec > 0) {
      const span = total - outStart;
      for (let i = outStart; i < total; i += 1) {
        const g = Math.cos((((i - outStart) / span) * Math.PI) / 2);
        mixL[i] *= g;
        mixR[i] *= g;
      }
    }
  }

  // Mid/side: mono below 120Hz — the sub must fold down intact (side-channel
  // low end collapses on clubs/phones and eats headroom for nothing).
  const sideHp = svf(sr);
  for (let i = 0; i < total; i += 1) {
    const mid = (mixL[i] + mixR[i]) * 0.5;
    const side = sideHp((mixL[i] - mixR[i]) * 0.5, 120, 0.7, "high");
    mixL[i] = mid + side;
    mixR[i] = mid - side;
  }

  // Loudness pre-gain to target, then 2x-oversampled soft clip (shaves 1-2dB
  // of transient cleanly), then the lookahead limiter catches what remains.
  let sumSq = 0;
  for (let i = 0; i < total; i += 1) {
    sumSq += mixL[i] * mixL[i] + mixR[i] * mixR[i];
  }
  const rms = Math.sqrt(sumSq / (total * 2));
  // Calibrated against ffmpeg ebur128 on the full chain (the clipper+limiter
  // add density, so RMS→LUFS shifted): 0.143 measures ≈ -14 LUFS integrated,
  // 0.33 ≈ -8 (the club range is -8..-6).
  // Calibrated vs ffmpeg ebur128 on the full chain — and now analytically
  // honest too (the master knee is unity-gain): 0.2 → ≈ -14 LUFS integrated
  // (streaming), 0.46 → ≈ -8 LUFS (club range is -8..-6).
  const targetRms = opts.loudness === "club" ? 0.46 : 0.2;
  const pre = Math.min(targetRms / Math.max(rms, 1e-6), 8);
  for (let i = 0; i < total; i += 1) {
    mixL[i] *= pre;
    mixR[i] *= pre;
  }
  oversampledClip(mixL, 1.05);
  oversampledClip(mixR, 1.05);
  lookaheadLimit(mixL, mixR, sr, 0.94);

  return { left: mixL, right: mixR, sampleRate: sr };
}
