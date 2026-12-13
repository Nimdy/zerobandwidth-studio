"use client";
import { useEffect, useRef } from "react";
import type { DirectorAvatarState } from "@/lib/director/director-avatar-state";
import { cn } from "@/lib/utils";

/**
 * THE DIRECTOR'S AVATAR (owner, 2026-12-06: "the AI Director needs a avatar... it should look amazing and animated...
 * kinda like my jarvis screen code"). A compact emblem in the spirit of the owner's Jarvis visualizer: a breathing core
 * with a heartbeat, dashed counter-rotating orbits carrying bright nodes, ripples, and a field of particles whose motion
 * says what the Director is doing (`lib/director/director-avatar-state.ts`): drifting at rest, scanning while it reads,
 * orbiting while it thinks, radiating while it writes, converging while it waits for the artist, a warm burst on a
 * problem. Colours ease between states over 1.2 s, in the Studio's own tokens.
 *
 * PERFORMANCE IS PART OF THE DESIGN (the owner has measured frame-rate loss on this rig before): particles scale with
 * the size, the backing store is capped at 2x, nothing is blurred (light adds with `lighter`, never a blur pass), small
 * marks draw at 30 fps, and each avatar's one animation frame loop stops while it is off screen or the tab is hidden.
 * Under prefers-reduced-motion it draws one still frame and never animates. The canvas is decoration (aria-hidden): the
 * words beside it say what is happening.
 */
export function DirectorAvatar({ state, size = 28, className, title }: {
  state: DirectorAvatarState;
  /** CSS pixels, square. 28 for a header mark, up to about 160 for a hero. */
  size?: number;
  className?: string;
  /** Optional hover text for the mark. */
  title?: string;
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const engine = useRef<AvatarEngine | null>(null);
  const redraw = useRef<(() => void) | null>(null);
  const current = useRef(state); current.current = state;

  useEffect(() => {
    const element = canvas.current;
    if (!element || typeof window === "undefined") return;
    const context = element.getContext("2d");
    if (!context) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    element.width = Math.round(size * ratio); element.height = Math.round(size * ratio);
    const run = createAvatarEngine(size, studioColours(), current.current);
    engine.current = run;
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      redraw.current = () => { run.settle(); run.draw(context, ratio); };
      redraw.current();
      return () => { engine.current = null; redraw.current = null; };
    }
    const minFrameMs = size < 40 ? 33 : 0;
    let frame = 0, last = 0, drawn = 0, onScreen = true;
    const loop = (now: number) => {
      frame = 0;
      if (!onScreen || document.hidden) return;
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
      last = now;
      run.step(dt);
      if (now - drawn >= minFrameMs) { drawn = now; run.draw(context, ratio); }
      frame = requestAnimationFrame(loop);
    };
    const start = () => { if (frame || !onScreen || document.hidden) return; last = 0; frame = requestAnimationFrame(loop); };
    const stop = () => { if (frame) cancelAnimationFrame(frame); frame = 0; };
    redraw.current = () => run.draw(context, ratio);
    const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
      onScreen = entries.some(entry => entry.isIntersecting);
      if (onScreen) start(); else stop();
    }) : null;
    observer?.observe(element);
    const visibility = () => { if (document.hidden) stop(); else start(); };
    document.addEventListener("visibilitychange", visibility);
    start();
    return () => { stop(); observer?.disconnect(); document.removeEventListener("visibilitychange", visibility); engine.current = null; redraw.current = null; };
  }, [size]);

  useEffect(() => {
    engine.current?.setState(state);
    redraw.current?.();
  }, [state]);

  return <span data-director-avatar={state} title={title} className={cn("relative inline-grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
    <canvas ref={canvas} aria-hidden width={size} height={size} style={{ width: size, height: size }} className="block" />
  </span>;
}

/* ─────────────────────────────── the engine: plain canvas, no React ─────────────────────────────── */

type Rgb = readonly [number, number, number];
type Pattern = "drift" | "scan" | "orbit" | "radiate" | "converge" | "burst";
interface Look {
  readonly core: Rgb; readonly second: Rgb;
  /** Heartbeats a second (roughly), and how hard the particles move. */
  readonly pulse: number; readonly speed: number;
  readonly pattern: Pattern;
  /** Seconds between ripples; 0 for none. */
  readonly ripple: number;
  /** How bright the halo and core are, 0..1. */
  readonly glow: number;
  /** How fast the orbits turn. */
  readonly spin: number;
}
interface Colours { readonly accent: Rgb; readonly violet: Rgb; readonly magenta: Rgb; readonly warm: Rgb; readonly good: Rgb }

const FALLBACK = { accent: "#22ccff", violet: "#8b5cf6", magenta: "#c05cff", warm: "#e8c47f", good: "#2cefc7" } as const;
function hexRgb(value: string, fallback: string): Rgb {
  const text = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()) ? value.trim() : fallback;
  const digits = text.length === 4 ? text.slice(1).split("").map(digit => digit + digit).join("") : text.slice(1);
  return [parseInt(digits.slice(0, 2), 16), parseInt(digits.slice(2, 4), 16), parseInt(digits.slice(4, 6), 16)];
}
let readColours: Colours | null = null;
/** The Studio's own colours, read once from its tokens, with the tokens' values as the fallback. */
function studioColours(): Colours {
  if (readColours) return readColours;
  const style = typeof document !== "undefined" && typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement) : null;
  const read = (name: string, fallback: string) => hexRgb(style?.getPropertyValue(name) ?? "", fallback);
  readColours = { accent: read("--color-accent", FALLBACK.accent), violet: read("--color-brand-violet", FALLBACK.violet),
    magenta: read("--color-brand-magenta", FALLBACK.magenta), warm: read("--color-warm", FALLBACK.warm), good: read("--color-good", FALLBACK.good) };
  return readColours;
}

function looks(c: Colours): Record<DirectorAvatarState, Look> {
  return {
    idle: { core: c.violet, second: c.accent, pulse: 0.7, speed: 0.35, pattern: "drift", ripple: 0, glow: 0.5, spin: 0.22 },
    reading: { core: c.accent, second: c.good, pulse: 1.4, speed: 0.6, pattern: "scan", ripple: 0, glow: 0.65, spin: 0.45 },
    thinking: { core: c.accent, second: c.violet, pulse: 2.4, speed: 1.1, pattern: "orbit", ripple: 2.6, glow: 0.8, spin: 0.85 },
    writing: { core: c.magenta, second: c.accent, pulse: 3, speed: 1.3, pattern: "radiate", ripple: 1, glow: 0.95, spin: 1 },
    waiting: { core: c.accent, second: c.good, pulse: 1, speed: 0.55, pattern: "converge", ripple: 3.4, glow: 0.6, spin: 0.3 },
    problem: { core: c.warm, second: [255, 110, 92], pulse: 3.4, speed: 1.5, pattern: "burst", ripple: 0.75, glow: 0.9, spin: 0.55 },
  };
}

interface Particle { r: number; a: number; vr: number; va: number; age: number; life: number; size: number; tint: number; trail: number[] }
interface Ripple { r: number; alpha: number }

export interface AvatarEngine {
  setState(state: DirectorAvatarState): void;
  step(dt: number): void;
  /** A few seconds of motion at once, for the reduced-motion still frame. */
  settle(): void;
  draw(context: CanvasRenderingContext2D, ratio: number): void;
}

const TAU = Math.PI * 2;
const ease = (x: number) => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
const mix = (a: number, b: number, f: number) => a + (b - a) * f;
const mixRgb = (a: Rgb, b: Rgb, f: number): Rgb => [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f)];
const rgba = (c: Rgb, alpha: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

/** The avatar's motion and drawing, for one size. Exported for the harness and the tests; the component is the API. */
export function createAvatarEngine(size: number, colours: Colours, initial: DirectorAvatarState): AvatarEngine {
  const table = looks(colours);
  const R = size / 2, coreR = Math.max(2.2, size * 0.105);
  const count = Math.round(Math.min(90, Math.max(12, size * 0.56)));
  /* Particles stay fine as the mark grows (a hero is a field of sparks, not confetti); larger marks add a faint glow. */
  const grain = Math.max(0.85, Math.sqrt(size / 60)), glowing = size >= 100;
  const bands = [0.42, 0.62, 0.78];
  const trailLength = size >= 60 ? 5 : 0;
  const rings = size < 40 ? 1 : size < 100 ? 2 : 3;
  const hud = size >= 56;
  let from: Look = table[initial], to: Look = table[initial], blend = 1, state = initial, t = rand(0, 10), lastRipple = 0;
  const ripples: Ripple[] = [];
  const look = (): Look => {
    if (blend >= 1) return to;
    const f = ease(blend);
    return { core: mixRgb(from.core, to.core, f), second: mixRgb(from.second, to.second, f), pulse: mix(from.pulse, to.pulse, f), speed: mix(from.speed, to.speed, f),
      pattern: f < 0.5 ? from.pattern : to.pattern, ripple: f < 0.5 ? from.ripple : to.ripple, glow: mix(from.glow, to.glow, f), spin: mix(from.spin, to.spin, f) };
  };

  function spawn(p: Particle, pattern: Pattern, speed: number, anywhere: boolean) {
    p.age = 0; p.trail = []; p.tint = Math.random(); p.size = rand(0.5, 1.15) * grain;
    p.a = rand(0, TAU);
    switch (pattern) {
      case "radiate": case "burst":
        p.r = anywhere ? rand(coreR, R * 0.9) : coreR * rand(0.9, 1.4);
        p.vr = R * rand(0.22, 0.55) * speed * (pattern === "burst" ? 1.5 : 1); p.va = rand(-0.4, 0.4); p.life = rand(1.4, 3); break;
      case "converge":
        p.r = anywhere ? rand(coreR * 1.5, R * 0.95) : R * rand(0.82, 0.98);
        p.vr = -R * rand(0.16, 0.34) * speed; p.va = rand(0.3, 0.9) * (Math.random() < 0.5 ? -1 : 1); p.life = rand(2.5, 5); break;
      case "orbit":
        /* Thinking reads as orbits: most sparks ride the rings' bands, a few wander between them. */
        p.r = Math.random() < 0.75 ? R * (bands[Math.floor(Math.random() * Math.min(3, rings + 1))] + rand(-0.035, 0.035)) : R * rand(0.3, 0.88); p.vr = 0; p.va = rand(0.9, 1.9) * speed * (Math.random() < 0.65 ? 1 : -1) / (p.r / R + 0.35); p.life = rand(3, 7); break;
      default:
        p.r = R * rand(0.25, 0.9); p.vr = R * rand(-0.03, 0.03); p.va = rand(0.15, 0.45) * (Math.random() < 0.5 ? -1 : 1); p.life = rand(4, 9);
    }
  }
  const particles: Particle[] = Array.from({ length: count }, () => { const p: Particle = { r: 0, a: 0, vr: 0, va: 0, age: 0, life: 1, size: 1, tint: 0, trail: [] }; spawn(p, to.pattern, to.speed, true); p.age = rand(0, p.life * 0.6); return p; });

  function step(dt: number) {
    t += dt;
    if (blend < 1) blend = Math.min(1, blend + dt / 1.2);
    const now = look();
    for (const p of particles) {
      p.age += dt;
      p.r += p.vr * dt; p.a += p.va * dt;
      if (now.pattern === "orbit") p.r += Math.sin(t * 1.7 + p.tint * 9) * R * 0.02 * dt;
      if (now.pattern === "burst") p.a += Math.sin(t * 13 + p.tint * 40) * 0.04;
      if (trailLength) { p.trail.push(Math.cos(p.a) * p.r, Math.sin(p.a) * p.r); if (p.trail.length > trailLength * 2) p.trail.splice(0, 2); }
      const outside = p.r > R * 0.98 || p.r < coreR * 0.85;
      if (p.age >= p.life || outside) spawn(p, now.pattern, now.speed, false);
    }
    if (now.ripple > 0 && t - lastRipple > now.ripple && ripples.length < 4) { ripples.push({ r: coreR * 1.2, alpha: 0.55 }); lastRipple = t; }
    for (let index = ripples.length - 1; index >= 0; index -= 1) {
      const ripple = ripples[index];
      ripple.r += R * 0.42 * dt * (0.6 + now.speed * 0.5);
      ripple.alpha = 0.55 * (1 - ripple.r / R);
      if (ripple.alpha <= 0.02) ripples.splice(index, 1);
    }
  }

  function draw(context: CanvasRenderingContext2D, ratio: number) {
    const now = look();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.setTransform(ratio, 0, 0, ratio, R * ratio, R * ratio);
    const heartbeat = Math.pow(Math.max(0, Math.sin(t * now.pulse * Math.PI)), 6) * 0.45;
    const breath = Math.sin(t * now.pulse * 0.5) * 0.12 + 0.88;

    /* The field: a soft disc of the state's colour, darkest at the rim. */
    const field = context.createRadialGradient(0, 0, 0, 0, 0, R);
    field.addColorStop(0, rgba(now.core, 0.2 * now.glow));
    field.addColorStop(0.55, rgba(now.second, 0.06 * now.glow));
    field.addColorStop(1, rgba(now.second, 0));
    context.fillStyle = field;
    context.beginPath(); context.arc(0, 0, R, 0, TAU); context.fill();

    context.lineCap = "round";
    /* The HUD rim: a fine ring with turning ticks, on larger marks only. */
    if (hud) {
      context.strokeStyle = rgba(now.second, 0.3); context.lineWidth = 0.75;
      context.beginPath(); context.arc(0, 0, R * 0.97, 0, TAU); context.stroke();
      const ticks = 60, turn = t * now.spin * 0.12;
      context.beginPath();
      for (let index = 0; index < ticks; index += 1) {
        const angle = turn + (index / ticks) * TAU, long = index % 5 === 0, inner = R * (long ? 0.875 : 0.905);
        context.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner); context.lineTo(Math.cos(angle) * R * 0.93, Math.sin(angle) * R * 0.93);
      }
      context.strokeStyle = rgba(now.core, 0.42); context.lineWidth = 0.7; context.stroke();
      /* Two bright arc segments sweeping the rim in opposite directions, like a targeting HUD. */
      context.lineWidth = Math.max(1.2, size * 0.011);
      for (const [from, span, speed] of [[0, 0.9, 0.55], [Math.PI, 0.5, -0.8]] as const) {
        const start = from + t * now.spin * speed;
        const arc = context.createLinearGradient(Math.cos(start) * R, Math.sin(start) * R, Math.cos(start + span) * R, Math.sin(start + span) * R);
        arc.addColorStop(0, rgba(now.core, 0)); arc.addColorStop(1, rgba(now.core, 0.75));
        context.strokeStyle = arc; context.beginPath(); context.arc(0, 0, R * 0.97, start, start + span); context.stroke();
      }
    } else {
      context.strokeStyle = rgba(now.core, 0.35); context.lineWidth = 1;
      context.beginPath(); context.arc(0, 0, R * 0.92, 0, TAU); context.stroke();
    }

    /* The orbits: dashed, counter-rotating, each carrying a bright node. */
    const radii = [0.42, 0.62, 0.78];
    context.globalCompositeOperation = "lighter";
    for (let index = 0; index < rings; index += 1) {
      const radius = R * radii[index] * (rings === 1 ? 1.45 : 1);
      const turn = t * now.spin * (index % 2 === 0 ? 1 : -0.75) + index * 1.3;
      context.save(); context.rotate(turn);
      context.setLineDash([Math.max(2, size * 0.03), Math.max(3, size * (0.05 + index * 0.025))]);
      context.strokeStyle = rgba(index % 2 ? now.second : now.core, 0.36 + 0.12 * Math.sin(t * 0.8 + index));
      context.lineWidth = Math.max(0.8, size * 0.007);
      context.beginPath(); context.arc(0, 0, radius, 0, TAU); context.stroke();
      context.setLineDash([]);
      /* Each orbit's node: a crisp spark with a small glow, never a smudge. */
      const nodeAngle = t * now.spin * 2.1 * (index % 2 === 0 ? 1.2 : -1), nx = Math.cos(nodeAngle) * radius, ny = Math.sin(nodeAngle) * radius, nodeR = Math.max(1.1, size * 0.016);
      const node = context.createRadialGradient(nx, ny, 0, nx, ny, nodeR * 3);
      node.addColorStop(0, "rgba(255,255,255,1)"); node.addColorStop(0.22, rgba(now.core, 0.85)); node.addColorStop(1, rgba(now.core, 0));
      context.fillStyle = node; context.beginPath(); context.arc(nx, ny, nodeR * 3, 0, TAU); context.fill();
      context.restore();
    }

    /* Ripples outward from the core. */
    for (const ripple of ripples) {
      context.strokeStyle = rgba(now.core, ripple.alpha * 0.6); context.lineWidth = Math.max(0.8, size * 0.01);
      context.beginPath(); context.arc(0, 0, ripple.r, 0, TAU); context.stroke();
    }

    /* Reading: a beam sweeping the field. */
    if (now.pattern === "scan") {
      const sweep = t * 1.6, beam = context.createLinearGradient(0, 0, Math.cos(sweep) * R, Math.sin(sweep) * R);
      beam.addColorStop(0, rgba(now.second, 0.42)); beam.addColorStop(1, rgba(now.second, 0));
      context.fillStyle = beam;
      context.beginPath(); context.moveTo(0, 0); context.arc(0, 0, R * 0.94, sweep - 0.32, sweep + 0.05); context.closePath(); context.fill();
    }

    /* The particles, with short trails on larger marks. */
    for (const p of particles) {
      const fadeIn = Math.min(1, p.age / 0.4), fadeOut = Math.min(1, (p.life - p.age) / 0.6), edge = Math.max(0, Math.min(1, (R * 0.97 - p.r) / (R * 0.2)));
      const alpha = fadeIn * fadeOut * edge;
      if (alpha < 0.02) continue;
      const colour = p.tint < 0.62 ? now.core : p.tint < 0.93 ? now.second : [235, 240, 255] as const;
      const x = Math.cos(p.a) * p.r, y = Math.sin(p.a) * p.r;
      if (trailLength && p.trail.length >= 4) {
        context.strokeStyle = rgba(colour, alpha * 0.28); context.lineWidth = p.size * 0.8;
        context.beginPath(); context.moveTo(p.trail[0], p.trail[1]);
        for (let index = 2; index < p.trail.length; index += 2) context.lineTo(p.trail[index], p.trail[index + 1]);
        context.stroke();
      }
      if (glowing) { context.fillStyle = rgba(colour, alpha * 0.1); context.beginPath(); context.arc(x, y, p.size * 3.2, 0, TAU); context.fill(); }
      context.fillStyle = rgba(colour, alpha * 0.95);
      context.beginPath(); context.arc(x, y, p.size, 0, TAU); context.fill();
    }

    /* The core: halo, body and a white heart that beats. */
    const r = coreR * (breath + heartbeat);
    const halo = context.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 3.4);
    halo.addColorStop(0, rgba(now.core, 0.42 * now.glow * (breath + heartbeat * 0.6))); halo.addColorStop(0.45, rgba(now.core, 0.1 * now.glow)); halo.addColorStop(1, rgba(now.core, 0));
    context.fillStyle = halo; context.beginPath(); context.arc(0, 0, r * 3.4, 0, TAU); context.fill();
    const bright = 0.65 + heartbeat * 0.8;
    const body = context.createRadialGradient(0, 0, 0, 0, 0, r);
    body.addColorStop(0, `rgba(255,255,255,${Math.min(1, bright).toFixed(3)})`); body.addColorStop(0.35, rgba(now.core, 0.85 * bright)); body.addColorStop(1, rgba(now.core, 0));
    context.fillStyle = body; context.beginPath(); context.arc(0, 0, r, 0, TAU); context.fill();
    context.globalCompositeOperation = "source-over";
  }

  return {
    setState(next) {
      if (next === state) return;
      from = look(); to = table[next]; blend = 0; state = next;
    },
    step,
    settle() { for (let index = 0; index < 90; index += 1) step(1 / 30); blend = 1; },
    draw,
  };
}
