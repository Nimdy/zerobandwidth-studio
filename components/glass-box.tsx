"use client";
import { useEffect, useRef, useState } from "react";
import { Badge, Heading, OVERLAY, Panel, SectionLabel } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/trace/log-view-model";
import {
  TRACE_BASE_HEIGHT,
  TRACE_EDGES,
  TRACE_NODES,
  TRACE_STAGES,
  type TraceLevel,
  type TraceNodeKind,
  type TraceNowLine,
  type TraceStage,
} from "@/lib/trace/topology";

/**
 * THE GLASS BOX (redrawn 2026-11-16): every part of the studio on one map, the
 * signals of the last half minute moving between them, and the jobs on the
 * ledger as lanes below. The drawing is a canvas; everything it says is also in
 * the list of parts under it, which a keyboard and a screen reader can use, and
 * which highlights the part on the map while it has focus or the pointer.
 *
 * It reads GET /api/trace once and then the /api/trace/events stream, and
 * hands each snapshot to the page (`onSnapshot`) so the page's header can say
 * what is happening now. It never writes.
 */

export interface GlassBoxNode {
  id: string;
  label: string;
  sub?: string;
  x: number;
  y: number;
  kind: TraceNodeKind;
  status?: string;
  caseHref?: string;
  title?: string;
  about?: string;
  stage?: TraceStage;
  lane?: "job" | "segment";
  last?: { ts: string; message: string; level: TraceLevel; kind: string };
}

interface GlassBoxEdge {
  from: string;
  to: string;
  kind: TraceNodeKind;
  active?: boolean;
}

interface GlassBoxSignal {
  id: string;
  path: string[];
  color: string;
  speed: number;
  level: TraceLevel;
  kind: string;
  message: string;
}

export interface GlassBoxSnapshot {
  ts: string;
  nodes: GlassBoxNode[];
  edges: GlassBoxEdge[];
  signals: GlassBoxSignal[];
  now?: TraceNowLine[];
  stats: { activeJobs: number; queuedJobs: number; runningJobs: number; traceReceipts: number };
  bridge: { comfyOnline: boolean; url: string };
}

interface DrawNode extends GlassBoxNode {
  pulse: number;
  heat: number;
}

interface Particle {
  from: DrawNode;
  to: DrawNode;
  t: number;
  speed: number;
  color: string;
  next: string[];
}

export interface GlassBoxFeed {
  /** Kept for compatibility with older callers; the trace snapshot is authoritative. */
  events?: { ts: string; kind: string; level: string }[];
  writes?: string[];
}

/** Each kind's colour token and its fallback, and what the kind means. */
export const GLASS_BOX_KINDS: readonly { readonly id: TraceNodeKind; readonly label: string; readonly token: string; readonly fallback: string }[] = Object.freeze([
  { id: "control", label: "Routes and decides", token: "--color-accent", fallback: "#22ccff" },
  { id: "compute", label: "Thinks or computes", token: "--color-accent-soft", fallback: "#3d6bff" },
  { id: "render", label: "Renders", token: "--color-brand-magenta", fallback: "#c05cff" },
  { id: "store", label: "Keeps records", token: "--color-muted", fallback: "#9aa6d8" },
  { id: "output", label: "Makes files", token: "--color-good", fallback: "#2cefc7" },
  { id: "error", label: "Failed", token: "--color-danger", fallback: "#ff4f8b" },
]);

export const GLASS_BOX_LEVELS: readonly { readonly id: TraceLevel; readonly label: string; readonly token: string; readonly fallback: string }[] = Object.freeze([
  { id: "info", label: "Something moved", token: "--color-accent", fallback: "#22ccff" },
  { id: "good", label: "Finished well", token: "--color-good", fallback: "#2cefc7" },
  { id: "warn", label: "Waiting or warned", token: "--color-warm", fallback: "#e8c47f" },
  { id: "error", label: "Failed", token: "--color-danger", fallback: "#ff4f8b" },
]);

/* Statuses that mean a part is doing something, and ones that mean it is down. */
const BUSY = new Set(["busy", "running", "held", "holding", "switching", "claimed", "waiting"]);
const DOWN = new Set(["offline", "failed", "unavailable", "short"]);

/** A part's present state in a few words: its own caption, else its status, else when a signal last passed. */
function statusWords(node: GlassBoxNode, nowMs: number): string {
  if (node.sub) return node.sub;
  if (node.status) return node.status;
  return node.last ? `last signal ${relativeTime(node.last.ts, nowMs) || "recently"}` : "quiet";
}

function toneOf(node: GlassBoxNode): "danger" | "warm" | "accent" | "good" | "muted" {
  if (node.kind === "error" || DOWN.has(node.status ?? "")) return "danger";
  if (node.status === "holding" || node.status === "switching" || node.status === "waiting") return "warm";
  if (BUSY.has(node.status ?? "")) return "accent";
  if (node.status === "online" || node.status === "done" || node.status === "succeeded") return "good";
  return "muted";
}

const TONE_DOT: Record<ReturnType<typeof toneOf>, string> = {
  danger: "bg-danger",
  warm: "bg-warm",
  accent: "bg-accent",
  good: "bg-good",
  muted: "bg-line-strong",
};

const FALLBACK: GlassBoxSnapshot = {
  ts: "",
  nodes: TRACE_NODES.map((node) => ({ ...node })),
  edges: TRACE_EDGES.map((edge) => ({ ...edge })),
  signals: [],
  now: [],
  stats: { activeJobs: 0, queuedJobs: 0, runningJobs: 0, traceReceipts: 0 },
  bridge: { comfyOnline: false, url: "" },
};

/** Where a client point lands on the map: the nearest part within reach, or none. */
function nearestNode(nodes: Iterable<DrawNode>, px: number, py: number, width: number): DrawNode | null {
  let best: DrawNode | null = null;
  let bestD = 22;
  for (const node of nodes) {
    const d = Math.hypot(node.x * width - px, node.y * TRACE_BASE_HEIGHT - py);
    if (d < bestD) {
      bestD = d;
      best = node;
    }
  }
  return best;
}

/** One part in plain words: its name and state, what it is, and the last signal that passed through it. */
function PartDetail({ node, nowMs }: { node: GlassBoxNode; nowMs: number }) {
  const tone = toneOf(node);
  return (
    <Panel level={2} className="p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-fg">{node.title ?? node.label}</p>
        {node.status && <Badge tone={tone}>{node.status}</Badge>}
      </div>
      {node.sub && <p className="mt-1 text-meta text-fg/90">{node.sub}</p>}
      {node.about && <p className="mt-1.5 text-meta leading-relaxed text-muted">{node.about}</p>}
      <p className="mt-2 text-meta text-muted">
        {node.last
          ? <>{`Last signal ${relativeTime(node.last.ts, nowMs) || "recently"}: `}<span className={node.last.level === "error" ? "text-danger" : "text-fg/90"}>{node.last.message}</span> <span className="font-mono text-2xs">({node.last.kind})</span></>
          : "No signal has passed through it in the recent trace."}
      </p>
    </Panel>
  );
}

export function GlassBox({ onSnapshot }: { feed?: GlassBoxFeed; onSnapshot?: (snapshot: GlassBoxSnapshot) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef<Map<string, DrawNode>>(new Map());
  const edgesRef = useRef<GlassBoxEdge[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const queueRef = useRef<GlassBoxSignal[]>([]);
  const seenRef = useRef<Set<string>>(new Set());
  const focusRef = useRef<string | null>(null);
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  const [view, setView] = useState<GlassBoxSnapshot>(FALLBACK);
  const [readError, setReadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; id: string } | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const focused = hovered ?? selected;
  focusRef.current = focused;
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;

  const applySnapshot = (snapshot: GlassBoxSnapshot) => {
    setReadError(null);
    const previous = nodesRef.current;
    const next = new Map<string, DrawNode>();
    for (const node of snapshot.nodes ?? []) {
      const old = previous.get(node.id);
      next.set(node.id, { ...node, pulse: old?.pulse ?? 0, heat: old?.heat ?? 0 });
    }
    if (next.size) nodesRef.current = next;
    edgesRef.current = snapshot.edges ?? [];
    for (const signal of snapshot.signals ?? []) {
      if (seenRef.current.has(signal.id)) continue;
      seenRef.current.add(signal.id);
      queueRef.current.push(signal);
    }
    if (seenRef.current.size > 600) seenRef.current = new Set([...seenRef.current].slice(-300));
    const shown = { ...FALLBACK, ...snapshot, now: snapshot.now };
    setView(shown);
    // The drawn-from-topology placeholder is not news: the page keeps its own reading until a real snapshot.
    if (snapshot !== FALLBACK) onSnapshotRef.current?.(shown);
  };

  useEffect(() => {
    if (!nodesRef.current.size) applySnapshot(FALLBACK);
    let alive = true;
    let stream: EventSource | null = null;
    const fetchSnapshot = async () => {
      try {
        const response = await fetch("/api/trace", { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const snapshot = (await response.json()) as GlassBoxSnapshot;
        if (alive) applySnapshot(snapshot);
      } catch (cause) {
        if (alive) setReadError(`The pipeline map could not refresh, so it shows the last snapshot. ${cause instanceof Error ? cause.message : "Connection failed."}`);
      }
    };
    void fetchSnapshot();
    const poll = setInterval(fetchSnapshot, 5000);
    try {
      stream = new EventSource("/api/trace/events");
      stream.onmessage = (event) => {
        try {
          const snapshot = JSON.parse(event.data) as GlassBoxSnapshot;
          if (snapshot.nodes && alive) applySnapshot(snapshot);
        } catch {
          /* a frame that is not a snapshot */
        }
      };
    } catch {
      /* polling is already running */
    }
    return () => {
      alive = false;
      clearInterval(poll);
      stream?.close();
    };
    // The subscription is made once; applySnapshot reads refs and setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* A system that asks for reduced motion gets glowing parts instead of moving dots. */
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const el = canvas;
    const draw2d = ctx;
    let alive = true;
    let raf = 0;
    const css = getComputedStyle(document.documentElement);
    const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    const kindColor = Object.fromEntries(GLASS_BOX_KINDS.map((kind) => [kind.id, token(kind.token, kind.fallback)])) as Record<TraceNodeKind, string>;
    const levelColor = Object.fromEntries(GLASS_BOX_LEVELS.map((level) => [level.id, token(level.token, level.fallback)])) as Record<TraceLevel, string>;
    const fg = token("--color-fg", "#f5f7ff");
    const muted = token("--color-muted", "#9aa6d8");
    const line = token("--color-line-strong", "#4a55b4");
    const warm = token("--color-warm", "#e8c47f");
    const danger = token("--color-danger", "#ff4f8b");
    const font = token("--font-sans", "ui-sans-serif, system-ui, sans-serif");
    const ground = token("--color-bg", "#050821");

    const at = (node: DrawNode, w: number, dpr: number): [number, number] => [node.x * w, node.y * TRACE_BASE_HEIGHT * dpr];
    const curve = (a: [number, number], b: [number, number], dpr: number): [number, number, number, number, number, number] => {
      const bow = Math.min(18, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.05) * dpr;
      return [a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - bow, b[0], b[1]];
    };
    const along = (t: number, p: [number, number, number, number, number, number]): [number, number] => {
      const u = 1 - t;
      return [u * u * p[0] + 2 * u * t * p[2] + t * t * p[4], u * u * p[1] + 2 * u * t * p[3] + t * t * p[5]];
    };
    const fit = (value: string, max: number) => {
      let out = value;
      while (out.length > 4 && draw2d.measureText(out).width > max) out = `${out.slice(0, -2)}…`;
      return out;
    };
    const alpha = (hex: string, a: number) => {
      const m = /^#([0-9a-f]{6})$/i.exec(hex);
      if (!m) return hex;
      const n = parseInt(m[1], 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    };

    function frame() {
      if (!alive) return;
      raf = requestAnimationFrame(frame);
      const reduced = reducedRef.current;
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const nodes = nodesRef.current;
      let maxY = 0.9;
      for (const node of nodes.values()) maxY = Math.max(maxY, node.y);
      const cssH = Math.ceil(Math.max(TRACE_BASE_HEIGHT, (maxY + 0.12) * TRACE_BASE_HEIGHT));
      if (el.style.height !== `${cssH}px`) el.style.height = `${cssH}px`;
      const w = (el.width = Math.floor(el.clientWidth * dpr));
      el.height = Math.floor(cssH * dpr);
      draw2d.clearRect(0, 0, w, el.height);
      const focus = focusRef.current;
      const near = new Set<string>();
      if (focus) {
        near.add(focus);
        for (const edge of edgesRef.current) {
          if (edge.from === focus) near.add(edge.to);
          if (edge.to === focus) near.add(edge.from);
        }
      }

      /* The jobs strip, under the map. */
      if ([...nodes.values()].some((node) => node.lane === "job")) {
        const y = (1.02) * TRACE_BASE_HEIGHT * dpr;
        draw2d.strokeStyle = alpha(line, 0.35);
        draw2d.lineWidth = dpr;
        draw2d.beginPath();
        draw2d.moveTo(0, y);
        draw2d.lineTo(w, y);
        draw2d.stroke();
        draw2d.font = `600 ${10 * dpr}px ${font}`;
        draw2d.fillStyle = muted;
        draw2d.textAlign = "left";
        draw2d.fillText("JOBS ON THE LEDGER", 12 * dpr, y + 16 * dpr);
      }

      /* New signals: a moving dot each, or a glow along the path when motion is reduced. */
      for (const signal of queueRef.current.splice(0, 28)) {
        const path = signal.path.filter((id) => nodes.has(id));
        if (path.length < 2) continue;
        const color = levelColor[signal.level] ?? signal.color;
        if (reduced) {
          for (const id of path) {
            const node = nodes.get(id);
            if (node) node.heat = 1;
          }
          continue;
        }
        particlesRef.current.push({ from: nodes.get(path[0])!, to: nodes.get(path[1])!, t: 0, speed: Math.max(0.006, Math.min(0.045, (signal.speed || 1) * 0.012)), color, next: path.slice(2) });
      }

      for (const edge of edgesRef.current) {
        const from = nodes.get(edge.from);
        const to = nodes.get(edge.to);
        if (!from || !to) continue;
        const p = curve(at(from, w, dpr), at(to, w, dpr), dpr);
        const lit = edge.active || (focus !== null && (edge.from === focus || edge.to === focus));
        const hot = reduced && (from.heat > 0.2 && to.heat > 0.2);
        draw2d.beginPath();
        draw2d.moveTo(p[0], p[1]);
        draw2d.quadraticCurveTo(p[2], p[3], p[4], p[5]);
        draw2d.strokeStyle = lit || hot ? alpha(kindColor[edge.kind] ?? line, focus && !lit ? 0.25 : 0.7) : alpha(line, focus ? 0.12 : 0.32);
        draw2d.lineWidth = (lit || hot ? 1.6 : 1) * dpr;
        draw2d.stroke();
      }

      const parts = particlesRef.current;
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        const particle = parts[i];
        particle.t += particle.speed;
        const p = curve(at(particle.from, w, dpr), at(particle.to, w, dpr), dpr);
        for (let k = 0; k < 6; k += 1) {
          const [x, y] = along(Math.max(0, particle.t - k * 0.028), p);
          draw2d.beginPath();
          draw2d.arc(x, y, (3.4 - k * 0.42) * dpr, 0, Math.PI * 2);
          draw2d.fillStyle = particle.color;
          draw2d.globalAlpha = Math.max(0, 0.9 - k * 0.14);
          draw2d.shadowColor = particle.color;
          draw2d.shadowBlur = 10 * dpr;
          draw2d.fill();
        }
        draw2d.globalAlpha = 1;
        draw2d.shadowBlur = 0;
        if (particle.t >= 1) {
          particle.to.pulse = 1;
          particle.to.heat = Math.min(1, particle.to.heat + 0.4);
          const next = particle.next.length ? nodes.get(particle.next[0]) : undefined;
          if (next) {
            particle.from = particle.to;
            particle.to = next;
            particle.next = particle.next.slice(1);
            particle.t = 0;
            continue;
          }
          parts.splice(i, 1);
        }
      }

      for (const node of nodes.values()) {
        const [x, y] = at(node, w, dpr);
        node.pulse = Math.max(0, node.pulse - 0.025);
        node.heat = Math.max(0, node.heat - (reduced ? 0.004 : 0.01));
        const failed = node.kind === "error" || DOWN.has(node.status ?? "");
        const busy = BUSY.has(node.status ?? "");
        const color = failed ? danger : kindColor[node.kind] ?? kindColor.control;
        const dim = focus !== null && !near.has(node.id);
        const quiet = !busy && !failed && node.heat < 0.05 && node.status !== "online";
        const r = (node.lane === "segment" ? 4.5 : node.lane === "job" ? 5.5 : 7) * dpr;
        draw2d.globalAlpha = dim ? 0.3 : quiet ? 0.7 : 1;

        if (!reduced && node.pulse > 0) {
          draw2d.beginPath();
          draw2d.arc(x, y, (12 + (1 - node.pulse) * 26) * dpr, 0, Math.PI * 2);
          draw2d.strokeStyle = alpha(color, node.pulse * 0.45);
          draw2d.lineWidth = 1.3 * dpr;
          draw2d.stroke();
        }
        const glow = draw2d.createRadialGradient(x, y, 0, x, y, r * 3.2);
        glow.addColorStop(0, alpha(color, 0.35 + node.heat * 0.45));
        glow.addColorStop(1, "rgba(0,0,0,0)");
        draw2d.fillStyle = glow;
        draw2d.fillRect(x - r * 3.2, y - r * 3.2, r * 6.4, r * 6.4);
        draw2d.beginPath();
        draw2d.arc(x, y, r, 0, Math.PI * 2);
        draw2d.fillStyle = color;
        draw2d.fill();
        if (busy || failed || node.id === focus) {
          draw2d.beginPath();
          draw2d.arc(x, y, r + 3.5 * dpr, 0, Math.PI * 2);
          draw2d.strokeStyle = node.id === focus ? fg : failed ? danger : node.status === "holding" || node.status === "switching" || node.status === "waiting" ? warm : color;
          draw2d.lineWidth = 1.5 * dpr;
          draw2d.stroke();
        }

        const lane = node.lane !== undefined;
        draw2d.textAlign = lane ? "left" : "center";
        const tx = lane ? x + r + 8 * dpr : x;
        const max = (node.lane === "segment" ? 76 : lane ? 300 : 150) * dpr;
        /* A halo of the page's own dark keeps a caption legible where a line passes under it. */
        draw2d.lineJoin = "round";
        draw2d.lineWidth = 3.5 * dpr;
        draw2d.strokeStyle = alpha(ground, 0.9);
        draw2d.font = `600 ${11 * dpr}px ${font}`;
        draw2d.fillStyle = fg;
        const caption = fit(node.label, max);
        draw2d.strokeText(caption, tx, lane ? y - 1 * dpr : y + r + 15 * dpr);
        draw2d.fillText(caption, tx, lane ? y - 1 * dpr : y + r + 15 * dpr);
        if (node.sub) {
          draw2d.font = `${10 * dpr}px ${font}`;
          draw2d.fillStyle = failed ? danger : muted;
          const sub = fit(node.sub, max);
          draw2d.strokeText(sub, tx, lane ? y + 12 * dpr : y + r + 28 * dpr);
          draw2d.fillText(sub, tx, lane ? y + 12 * dpr : y + r + 28 * dpr);
        }
        draw2d.globalAlpha = 1;
      }
    }
    raf = requestAnimationFrame(frame);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, []);

  const hitNode = (clientX: number, clientY: number): DrawNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return nearestNode(nodesRef.current.values(), clientX - rect.left, clientY - rect.top, rect.width);
  };

  const onMove = (event: React.MouseEvent) => {
    const node = hitNode(event.clientX, event.clientY);
    const canvas = canvasRef.current;
    if (canvas) canvas.style.cursor = node ? "pointer" : "default";
    setHovered(node?.id ?? null);
    setTooltip(node ? { x: event.clientX, y: event.clientY, id: node.id } : null);
  };

  const onClick = (event: React.MouseEvent) => {
    const node = hitNode(event.clientX, event.clientY);
    // A job lane opens the telemetry attempt joined to it by job_id; a part shows its details.
    if (node?.caseHref) window.location.href = node.caseHref;
    else setSelected((current) => (node && current !== node.id ? node.id : null));
  };

  const nodes = [...nodesRef.current.values()];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const detail = focused ? byId.get(focused) ?? null : null;
  const tipNode = tooltip ? byId.get(tooltip.id) ?? null : null;
  const cases = nodes.filter((node) => node.caseHref);
  const nowMs = view.ts ? Date.parse(view.ts) : Date.now();
  const stamp = view.ts ? new Date(view.ts).toLocaleTimeString([], { hour12: false }) : "";
  const { stats, bridge } = view;

  return (
    <Panel as="section" aria-labelledby="glass-box-heading" className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0 max-w-3xl">
          <Heading id="glass-box-heading">Pipeline</Heading>
          <p className="mt-0.5 text-sm text-muted">
            Every part of the studio, and the signals moving between them over the last half minute. Point at a part, or pick it in the list below, to see what it is and what it is doing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-meta text-muted">
          <span title="The trace listens to ComfyUI while work is queued or running; when it is idle it does not need to.">
            <Badge tone={bridge.comfyOnline ? "good" : "muted"}>{bridge.comfyOnline ? "Listening to ComfyUI" : "Not listening to ComfyUI"}</Badge>
          </span>
          <span className="tabular-nums">{stats.activeJobs} active · {stats.runningJobs} running · {stats.queuedJobs} waiting</span>
          {stamp && <span className="tabular-nums">updated {stamp}</span>}
        </div>
      </div>

      <div role="group" aria-label="How to read the map" className="flex flex-wrap gap-x-6 gap-y-2 px-4 pt-3 sm:px-5">
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
          <li><SectionLabel as="span">Parts</SectionLabel></li>
          {GLASS_BOX_KINDS.map((kind) => (
            <li key={kind.id} className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: `var(${kind.token}, ${kind.fallback})` }} />
              {kind.label}
            </li>
          ))}
        </ul>
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
          <li><SectionLabel as="span">Signals</SectionLabel></li>
          {GLASS_BOX_LEVELS.map((level) => (
            <li key={level.id} className="flex items-center gap-1.5">
              <span aria-hidden className="h-0.5 w-4 rounded-full" style={{ background: `var(${level.token}, ${level.fallback})` }} />
              {level.label}
            </li>
          ))}
          <li className="text-muted/80">· a ring marks a part at work{reducedMotion ? " · motion is reduced, so parts glow instead of dots moving" : ""}</li>
        </ul>
      </div>

      <p className="px-4 pt-2 text-meta text-muted sm:px-5 lg:hidden">The map is wide: scroll it sideways, or read the same parts in the list below it.</p>
      <div tabIndex={0} role="region" aria-label="Pipeline map (the list below says the same in words)" className="focusable mt-2 overflow-x-auto">
        <canvas
          ref={canvasRef}
          aria-hidden
          className="block w-full min-w-[1100px]"
          style={{ height: TRACE_BASE_HEIGHT }}
          onMouseMove={onMove}
          onMouseLeave={() => { setTooltip(null); setHovered(null); }}
          onClick={onClick}
        />
      </div>
      {readError && <p role="alert" className="px-4 pb-2 text-sm text-warm sm:px-5">{readError}</p>}

      {cases.length > 0 && (
        <nav aria-label="Recorded job cases" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line/60 px-4 py-2 text-meta sm:px-5">
          <SectionLabel as="span">Job case files</SectionLabel>
          {cases.map((node) => (
            <a key={node.id} href={node.caseHref} className="focusable text-accent underline underline-offset-2">{node.label}</a>
          ))}
        </nav>
      )}

      <div className="grid gap-4 border-t border-line/60 px-4 py-4 sm:px-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          {TRACE_STAGES.map((stage) => (
            <section key={stage.id} aria-label={stage.title} className="min-w-0">
              <SectionLabel as="h3">{stage.title}</SectionLabel>
              <ul className="mt-1.5 space-y-0.5">
                {nodes.filter((node) => !node.lane && (node.stage ?? "run") === stage.id).map((node) => {
                  const tone = toneOf(node);
                  return (
                    <li key={node.id}>
                      <button type="button" aria-pressed={selected === node.id} title={node.about} onClick={() => setSelected((current) => (current === node.id ? null : node.id))} onMouseEnter={() => setHovered(node.id)} onMouseLeave={() => setHovered(null)} onFocus={() => setHovered(node.id)} onBlur={() => setHovered(null)}
                        className={cn("focusable flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-panel-2/60", selected === node.id && "bg-accent/10")}
                      >
                        <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONE_DOT[tone])} />
                        <span className="min-w-0">
                          <span className="block truncate text-sm text-fg">{node.title ?? node.label}</span>
                          <span className={cn("block truncate text-meta", tone === "danger" ? "text-danger" : "text-muted")}>{node.status && <span className="sr-only">{`${node.status}: `}</span>}{statusWords(node, nowMs)}</span>
                        </span>
                      </button>
                      {/* Below the wide layout the details open under the part picked, not a screen away. */}
                      {selected === node.id && <div className="mt-1 xl:hidden"><PartDetail node={node} nowMs={nowMs} /></div>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        <aside aria-live="polite" aria-label="Selected part" className="hidden min-w-0 xl:block">
          {detail ? <PartDetail node={detail} nowMs={nowMs} /> : (
            <p className="text-meta text-muted">Pick a part to read what it is, its present state and the last signal that passed through it.</p>
          )}
        </aside>
      </div>

      {tooltip && tipNode && (
        <div role="tooltip" className={cn(OVERLAY, "pointer-events-none fixed z-50 max-w-[320px] px-3 py-2")} style={{ left: tooltip.x + 14, top: tooltip.y + 12 }}>
          <p className="text-sm font-semibold text-fg">{tipNode.title ?? tipNode.label}</p>
          <p className={cn("text-meta", toneOf(tipNode) === "danger" ? "text-danger" : "text-fg/85")}>{tipNode.status && tipNode.sub ? `${tipNode.status} · ${tipNode.sub}` : statusWords(tipNode, nowMs)}</p>
          {tipNode.about && <p className="mt-1 text-meta leading-snug text-muted">{tipNode.about}</p>}
          {tipNode.caseHref && <p className="mt-1 text-meta text-accent">Click to open its recorded case file.</p>}
        </div>
      )}
    </Panel>
  );
}
