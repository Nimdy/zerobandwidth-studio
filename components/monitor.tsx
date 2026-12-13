"use client";

import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { comfyMonitorLabels, comfySwitchWord, type ComfySwitchWord } from "@/lib/system/monitor-status";
import { OVERLAY, WELL } from "@/components/ui/primitives";

interface GpuStats {
  available: boolean;
  name?: string;
  utilGpu?: number | null;
  memUsedMB?: number | null;
  memTotalMB?: number | null;
  memUsedPct?: number | null;
  memoryKind?: "discrete" | "unified";
  tempC?: number | null;
  powerW?: number | null;
  powerLimitW?: number | null;
  fanPct?: number | null;
}

interface Live {
  rendering: boolean;
  node: string | null;
  value: number;
  max: number;
  queue: number | null;
}

/** Compact cockpit-work summary from /api/status (the job ledger). */
interface CockpitStatus {
  batch: {
    projectId: string;
    mode: string;
    phase: string;
    done: number;
    failed: number;
    total: number;
    currentShotId: string | null;
  } | null;
  separation: { projectId: string } | null;
  warm?: string | null;
  brain?: boolean;
  gpuJob: {
    kind: string;
    projectId: string;
    shotId: string | null;
    stage: string | null;
  } | null;
}

const gb = (mb?: number | null) => (mb != null ? (mb / 1024).toFixed(1) : "–");
const watts = (w?: number | null) => (w != null ? String(Math.round(w)) : "–");

/** One reading of the card for the sparkline: GPU activity and memory pressure, each a percentage or unknown. */
interface Sample {
  gpu: number | null;
  mem: number | null;
}
/** The sparkline's window: the last forty /api/gpu reads, a minute at the 1.5 s poll. Drawn from reads already made. */
const SAMPLES = 40;

function barColor(pct: number, hue: "accent" | "violet" = "accent") {
  if (pct >= 92) return "bg-danger";
  if (pct >= 75) return "bg-warm";
  return hue === "violet" ? "bg-linear-to-r from-brand-violet to-brand-magenta" : "bg-linear-to-r from-accent-soft to-accent";
}
/** The same thresholds for an SVG stroke: memory at the OOM edge is danger, heavy is warm. */
function strokeColor(pct: number) {
  if (pct >= 92) return "stroke-danger";
  if (pct >= 75) return "stroke-warm";
  return "stroke-brand-violet";
}

/*
 * /api/queue also lists Director planning passes (design §3.1): CPU work in
 * its own table that can run for hours with the card free. This monitor's
 * queue count and its "a readable EMPTY queue settles a missed terminal
 * event" rule are about renders, so those rows are not counted here. Nor is
 * an R&D Lab ladder's own row: it is listed so nobody syncs between its cells,
 * but the render is its current cell's Run, which has a row of its own.
 */
function renderQueueItems(items: unknown[]): unknown[] {
  return items.filter((item) => {
    const kind = (item as { kind?: unknown } | null)?.kind;
    return kind !== "planning pass" && kind !== "lab ladder";
  });
}

export function Monitor() {
  const [gpu, setGpu] = useState<GpuStats | null>(null);
  /* The readings the sparklines draw: kept from the GPU poll below, never a request of their own. */
  const [samples, setSamples] = useState<Sample[]>([]);
  const [work, setWork] = useState<CockpitStatus | null>(null);
  const [host, setHost] = useState<{ hostLabel?: string; profileId?: string; policySource?: string } | null>(null);
  const [comfyReachable, setComfyReachable] = useState<boolean | null>(null);
  /* A ComfyUI restart, start or stop the guardian has in flight, from /api/queue's own row (2026-11-23). */
  const [comfySwitch, setComfySwitch] = useState<ComfySwitchWord | null>(null);
  const [live, setLive] = useState<Live>({
    rendering: false,
    node: null,
    value: 0,
    max: 0,
    queue: null,
  });
  const [expanded, setExpanded] = useState(false);
  const liveRef = useRef(live);
  liveRef.current = live;

  // Poll GPU stats.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const r = await fetch("/api/gpu", { cache: "no-store" });
        const d = (await r.json()) as GpuStats;
        if (!cancelled) {
          setGpu(d);
          if (d.available) setSamples((prev) => [...prev.slice(1 - SAMPLES), { gpu: d.utilGpu ?? null, mem: d.memUsedPct ?? null }]);
        }
      } catch {
        if (!cancelled) setGpu({ available: false });
      }
    };
    poll();
    const t = setInterval(poll, 1500);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  // Poll cockpit work (batches, stem separation, GPU jobs) from the job ledger.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const r = await fetch("/api/status", { cache: "no-store" });
        const d = (await r.json()) as CockpitStatus;
        if (!cancelled) setWork(d);
      } catch {
        if (!cancelled) setWork(null);
      }
    };
    poll();
    const t = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  // Host pin + Comfy queue snapshot. SSE status frames are 5090-shaped; Spark
  // still answers /api/queue. Do not leave queue/status as "unknown" when idle.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const [healthRes, queueRes] = await Promise.all([
          fetch("/api/health", { cache: "no-store" }),
          fetch("/api/queue", { cache: "no-store" }),
        ]);
        if (healthRes.ok) {
          const health = (await healthRes.json()) as {
            hostLabel?: string;
            profileId?: string;
            policySource?: string;
          };
          if (!cancelled) setHost(health);
        }
        if (!queueRes.ok) {
          if (!cancelled) {
            setComfyReachable(false);
            setComfySwitch(null);
          }
          return;
        }
        const snapshot = (await queueRes.json()) as { items?: unknown[]; comfyReachable?: boolean };
        if (!cancelled) {
          setComfyReachable(snapshot.comfyReachable === true);
          setComfySwitch(Array.isArray(snapshot.items) ? snapshot.items.map(comfySwitchWord).find((word) => word !== null) ?? null : null);
          const queueItems = Array.isArray(snapshot.items) ? renderQueueItems(snapshot.items) : snapshot.items;
          if (snapshot.comfyReachable === true && Array.isArray(queueItems)) {
            setLive((prev) => (prev.queue == null ? { ...prev, queue: queueItems.length } : prev));
          }
        }
      } catch {
        if (!cancelled) {
          setComfyReachable(false);
          setComfySwitch(null);
        }
      }
    };
    poll();
    const t = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  // Live render progress via SSE relay of ComfyUI's websocket.
  // Manages its own reconnection with backoff so a down ComfyUI doesn't trigger
  // an immediate-retry storm (the browser's default EventSource behavior).
  useEffect(() => {
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = 3000;
    let closed = false;
    let revision = 0;
    let pollingQueue = false;

    // The relay can miss a terminal event. Only a readable empty Comfy queue
    // settles that stale progress; the cockpit ledger alone excludes external
    // work. Keep the last observation when the queue is unknown or nonempty.
    const reconcileQueue = async () => {
      if (closed || pollingQueue || !liveRef.current.rendering) return;
      pollingQueue = true;
      const observedRevision = revision;
      try {
        const response = await fetch("/api/queue", { cache: "no-store" });
        if (!response.ok) return;
        const snapshot = await response.json();
        if (snapshot?.comfyReachable !== true || !Array.isArray(snapshot.items) || renderQueueItems(snapshot.items).length !== 0) return;
        if (!closed && revision === observedRevision) {
          setLive((prev) => revision === observedRevision
            ? { ...prev, rendering: false, node: null, value: 0, max: 0, queue: 0 }
            : prev);
        }
      } catch {
        // Unread is not empty, and an empty queue says nothing about free VRAM.
      } finally {
        pollingQueue = false;
      }
    };
    const queueTimer = setInterval(reconcileQueue, 4000);

    const onMessage = (e: MessageEvent) => {
      let msg: { type?: string; data?: Record<string, unknown> };
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      const d = msg.data ?? {};
      // Fence an in-flight queue read against newer execution evidence.
      if (["execution_start", "executing", "progress", "execution_success", "execution_error", "execution_interrupted", "status"].includes(msg.type ?? "")) revision += 1;
      setLive((prev) => {
        switch (msg.type) {
          case "execution_start":
            return { ...prev, rendering: true, value: 0, max: 0, node: null };
          case "executing":
            if (d.node === null) return { ...prev, rendering: false, node: null, value: 0, max: 0 };
            return { ...prev, node: (d.node as string) ?? prev.node };
          case "progress":
            return {
              ...prev,
              rendering: true,
              value: (d.value as number) ?? prev.value,
              max: (d.max as number) ?? prev.max,
            };
          case "execution_success":
          case "execution_error":
          case "execution_interrupted":
            return { ...prev, rendering: false, node: null, value: 0, max: 0 };
          case "status": {
            // queue_remaining is broadcast to all clients — our reliable
            // "is anything rendering" signal (progress/executing refine it).
            const q = (d.status as { exec_info?: { queue_remaining?: number } })
              ?.exec_info?.queue_remaining;
            if (typeof q !== "number") return prev;
            return {
              ...prev,
              queue: q,
              rendering: q > 0,
              ...(q === 0 ? { value: 0, max: 0, node: null } : {}),
            };
          }
          default:
            return prev;
        }
      });
    };

    const connect = () => {
      if (closed) return;
      es = new EventSource(COMFY_EVENTS_URL);
      es.onopen = () => {
        delay = 3000; // reset backoff once connected
      };
      es.onmessage = onMessage;
      es.onerror = () => {
        es?.close();
        if (closed) return;
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000); // exponential backoff, capped
      };
    };
    connect();

    return () => {
      closed = true;
      clearInterval(queueTimer);
      if (timer) clearTimeout(timer);
      es?.close();
    };
  }, []);

  // ── Header ticker presentation ───────────────────────────────────────────
  // Click-off + Escape close the dropdown.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!expanded) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [expanded]);

  // Rotate the ticker (paused while the detail panel is open).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (expanded) return;
    const t = setInterval(() => setTick((v) => v + 1), 3500);
    return () => clearInterval(t);
  }, [expanded]);

  const stepPct =
    live.max > 0 ? Math.round((live.value / live.max) * 100) : null;
  const vramPct = gpu?.memUsedPct ?? 0;

  const memLabel = gpu?.memoryKind === "unified" ? "UNIFIED" : "VRAM";
  const monitorLabels = comfyMonitorLabels({
    queue: live.queue,
    rendering: live.rendering,
    comfyReachable,
    switching: comfySwitch,
  });
  /* On the DGX Spark a ComfyUI that does not answer, or one the guardian is bringing back, is one link from its row on the System page (2026-11-23). */
  const comfyRecoveryLink = host?.profileId === "dgx-spark" && !live.rendering && (monitorLabels.status === "unreachable" || comfySwitch !== null);
  /* The machine's state, for the chip's light and the header's signal line (app/globals.css zb-hdr). */
  const machine = live.rendering ? "rendering" : gpu?.available ? "online" : "offline";
  const gpuPct = gpu?.available ? gpu.utilGpu ?? null : null;
  const memPct = gpu?.available ? gpu.memUsedPct ?? null : null;

  // Build the rotating stat items — alerts and the active render phase lead. Each has a tone, its words' colour.
  const items: { key: string; tone: string; body: React.ReactNode }[] = [];
  if (vramPct >= 92) {
    items.push({ key: "vram-alert", tone: "text-danger", body: <>{gpu?.memoryKind === "unified" ? "memory" : "VRAM"} {Math.round(vramPct)}% · OOM edge</> });
  }
  // Cockpit phases (job ledger) rotate ahead of the raw GPU stats.
  if (work?.batch) {
    const b = work.batch;
    items.push({
      key: "batch",
      tone: "text-accent",
      body: b.phase === "assembling"
        ? "assembling final cut"
        : `batch ${Math.min(b.done + 1, Math.max(b.total, 1))}/${Math.max(b.total, 1)}${b.phase === "stopping" ? " · stopping" : ""}`,
    });
  }
  if (work?.separation) {
    items.push({ key: "separation", tone: "text-accent", body: "separating stems" });
  }
  if (work?.warm === "z-image" && !live.rendering) {
    items.push({ key: "warm", tone: "text-good", body: "Image engine warm" });
  }
  if (work?.brain) {
    items.push({ key: "brain", tone: "text-good", body: "brain online · AI suggest & chat" });
  }
  if (work?.gpuJob?.kind === "render-chain") {
    items.push({ key: "chain", tone: "text-accent", body: "chained take rendering" });
  }
  if (live.rendering) {
    items.push({
      key: "render",
      tone: "text-accent",
      body: <>rendering{stepPct != null ? ` ${stepPct}%` : ""}{live.node ? ` · node #${live.node}` : ""}</>,
    });
  }
  if (gpu?.available) {
    items.push({ key: "gpu", tone: "text-fg", body: <>GPU {gpu.utilGpu ?? "–"}% · {gb(gpu.memUsedMB)}/{gb(gpu.memTotalMB)} GB</> });
    items.push({ key: "thermals", tone: "text-fg", body: <>{gpu.tempC ?? "–"}°C · {watts(gpu.powerW)} W{gpu.fanPct != null ? ` · fan ${gpu.fanPct}%` : ""}</> }); // a card that reports no fan (the Spark) says nothing about one
  } else {
    items.push({ key: "na", tone: "text-muted", body: "GPU stats offline" });
  }
  if ((live.queue ?? 0) > 1) {
    items.push({ key: "queue", tone: "text-fg", body: <>queue {live.queue}</> });
  }
  const item = items[tick % items.length];

  return (
    <div ref={rootRef} className="relative hidden select-none text-xs md:block">
      {/*
        THE MACHINE CHIP (the header overhaul, 2026-11-16): a ring that reads the card at a glance (GPU activity
        outside, memory inside, the state light at the centre), the rotating line of what the machine is doing, the
        last minute of GPU activity as a sparkline where the header has room, and a render's progress along its foot.
      */}
      <button
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-controls="system-monitor-details"
        title="System monitor. Click for details"
        data-machine={machine}
        className="zb-hdr-chip focusable relative flex h-9 w-56 items-center gap-2.5 overflow-hidden rounded-full pl-1.5 pr-3 text-left lg:w-60 xl:w-64 2xl:w-80"
      >
        <MachineRing gpu={gpuPct} mem={memPct} size={26}>
          <span className={cn("size-1.5 rounded-full", machine === "rendering" ? "animate-pulse bg-accent shadow-[0_0_6px_var(--color-accent)] motion-reduce:animate-none" : machine === "online" ? "bg-good" : "bg-muted")} />
        </MachineRing>
        {/* keyed by rotation so each stat slides in */}
        <span key={`${item.key}-${tick}`} className={cn("animate-ticker-in min-w-0 flex-1 truncate tabular-nums", item.tone)}>
          {item.body}
        </span>
        {gpu?.available && <Sparkline id="zb-hdr-spark-chip" samples={samples} className="zb-hdr-spark hidden h-5 w-12 shrink-0 2xl:block" />}
        <Chevron open={expanded} />
        {/* live render progress along the chip's foot */}
        {live.rendering && (
          <span className="absolute inset-x-5 bottom-0 h-0.5 overflow-hidden rounded-full bg-line/60">
            <span
              className="block h-full rounded-full bg-linear-to-r from-accent via-brand-violet to-brand-magenta transition-[width] duration-500 motion-reduce:transition-none"
              style={{ width: `${stepPct ?? 5}%` }}
            />
          </span>
        )}
      </button>

      {/* detail dropdown: the machine, its render engine, and the guarded work queue */}
      {expanded && (
        <div id="system-monitor-details" className={cn(OVERLAY, "zb-hdr-pop absolute right-0 top-full z-40 mt-2.5 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden")}>
          <div className="relative isolate space-y-3 px-4 pb-4 pt-3.5">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-linear-to-br from-accent/10 via-transparent to-brand-magenta/10" />
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-accent">Machine</p>
                {host?.hostLabel ? (
                  <p className="truncate text-sm font-semibold text-fg">
                    {host.hostLabel}
                    <span className="font-normal text-muted">
                      {host.profileId ? ` · ${host.profileId}` : ""}
                      {host.policySource ? ` · ${host.policySource}` : ""}
                    </span>
                  </p>
                ) : null}
                {gpu?.available ? <p className="truncate text-meta text-muted">{gpu.name}</p> : null}
              </div>
              {gpu?.available ? (
                <MachineRing gpu={gpuPct} mem={memPct} size={60}>
                  <span className="text-meta font-semibold tabular-nums text-fg">{gpu.utilGpu ?? "–"}%</span>
                </MachineRing>
              ) : null}
            </div>
            {gpu?.available ? (
              <>
                <div className={cn(WELL, "px-2.5 pb-1.5 pt-2")}>
                  <Sparkline id="zb-hdr-spark-panel" samples={samples} memory className="block h-12 w-full" />
                  <div className="mt-1 flex items-center gap-3 text-2xs text-muted">
                    <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-0.5 w-3 rounded-full bg-accent" />GPU</span>
                    <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-0.5 w-3 rounded-full bg-brand-violet" />memory</span>
                    <span className="ml-auto">{samples.length >= SAMPLES ? "last minute" : "since this page opened"}</span>
                  </div>
                </div>
                <StatBar label={memLabel} value={`${gb(gpu.memUsedMB)} / ${gb(gpu.memTotalMB)} GB`} pct={vramPct} hue="violet" />
                <StatBar label="GPU" value={`${gpu.utilGpu ?? "–"}%`} pct={gpu.utilGpu ?? 0} />
                <div className="grid grid-cols-3 gap-2">
                  <Reading label="temp" value={`${gpu.tempC ?? "–"}°C`} />
                  <Reading label="power" value={gpu.powerLimitW != null ? `${watts(gpu.powerW)}/${watts(gpu.powerLimitW)} W` : `${watts(gpu.powerW)} W`} />
                  <Reading label="fan" value={gpu.fanPct != null ? `${gpu.fanPct}%` : "–"} />
                </div>
              </>
            ) : (
              <div className="text-meta text-muted">nvidia-smi not available.</div>
            )}
          </div>
          {/* The render engine: ComfyUI's queue and state, and the take in flight. */}
          <div className="border-t border-line/70 px-4 pb-3.5 pt-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-2xs font-semibold uppercase tracking-[0.25em] text-muted">Render engine</span>
              {live.rendering && stepPct != null && <span className="text-meta tabular-nums text-accent">{stepPct}%</span>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Reading label="queue" value={monitorLabels.queue} />
              <Reading label="status" value={monitorLabels.status} tone={live.rendering ? "text-accent" : monitorLabels.status === "unreachable" ? "text-warm" : comfySwitch ? "text-accent" : "text-fg"} />
              {live.rendering && (
                <>
                  <Reading label="node" value={`#${live.node ?? "…"}`} />
                  <Reading label="step" value={`${live.value}/${live.max || "?"}`} />
                </>
              )}
            </div>
            {comfyRecoveryLink && (
              <Link href="/system#service-comfyui" data-monitor-comfy-link="" className="focusable mt-2 inline-flex items-center gap-1 text-meta font-semibold text-accent hover:underline">
                {comfySwitch ? "Follow it on the System page" : "Recover it on the System page"} <span aria-hidden>→</span>
              </Link>
            )}
            {live.rendering && (
              <div aria-hidden="true" className="mt-2 h-1 overflow-hidden rounded-full bg-line/70">
                <div className="h-full rounded-full bg-linear-to-r from-accent via-brand-violet to-brand-magenta transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${stepPct ?? 5}%` }} />
              </div>
            )}
          </div>
          <QueuePanel />
        </div>
      )}
    </div>
  );
}

interface QueueRow {
  jobId?: string;
  promptId?: string;
  kind: string;
  status: string;
  stopRequested?: boolean;
  shotLabel?: string;
  jobClass?: "gpu" | "cpu";
  /** Why the row waits on the planner brain (D6), from /api/queue. */
  waiting?: string;
  /** False for a ComfyUI restart in flight: nothing stops it half way, so it has no stop switch. */
  stoppable?: false;
}

/**
 * Every guarded CPU/GPU task, with stop switches — plus a sweep that
 * releases shots stuck showing "generating" when nothing is actually running.
 */
function QueuePanel() {
  const [items, setItems] = useState<QueueRow[]>([]);
  /*
   * Null until the first answer. An empty queue and an unreachable ComfyUI look
   * identical in `items`, and only one of them means the GPU is free.
   */
  const [comfyReachable, setComfyReachable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /*
   * One line under the list saying what the last click did. The stop switch
   * used to await its POST, drop the row from the local list and say nothing:
   * a refused stop, a cockpit that did not answer, and a stop the worker had
   * not settled yet all looked identical, and the next 4 s poll put the row
   * back as "running". The owner, 2026-09-05: "clicking doesn't do [anything]". Now
   * every outcome is written here and a stopped row reads "stopping" until the
   * ledger settles it.
   */
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/queue")
        .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then((d: { items?: QueueRow[]; comfyReachable?: boolean }) => {
          if (!alive) return;
          if (!Array.isArray(d.items) || typeof d.comfyReachable !== "boolean") throw new Error("Invalid queue response.");
          setItems(d.items);
          setComfyReachable(d.comfyReachable);
        })
        .catch(() => {
          // The cockpit itself did not answer; we know nothing about the GPU.
          if (alive) setComfyReachable(false);
        });
    load();
    const iv = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, []);

  async function kill(row: QueueRow) {
    const key = row.jobId ?? row.promptId ?? "";
    setBusy(key);
    setNote(null);
    try {
      const res = await fetch("/api/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "kill", jobId: row.jobId, promptId: row.promptId }),
      });
      const d = (await res.json().catch(() => ({}))) as { killed?: boolean; error?: string };
      if (!res.ok) {
        setNote(`stop refused: ${d.error ?? `HTTP ${res.status}`}`);
        return;
      }
      if (!d.killed) {
        setNote(`nothing to stop: ${row.kind} is no longer in the ledger`);
        return;
      }
      // The row stays. The ledger owns its status; the worker settles a stop on
      // its next check (within one lease, ~30 s), and the poll will show it.
      setItems((prev) =>
        prev.map((i) => ((i.jobId ?? i.promptId) === key ? { ...i, stopRequested: true } : i)),
      );
      setNote(`stop requested · ${row.kind}; the worker settles it on its next check`);
    } catch {
      setNote("stop failed: the Studio did not answer");
    } finally {
      setBusy(null);
    }
  }

  async function sweep() {
    setBusy("sweep");
    setNote(null);
    try {
      const res = await fetch("/api/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sweep" }),
      });
      const d = (await res.json()) as { released?: string[]; error?: string; skipped?: string };
      if (!res.ok) {
        setNote(`release refused: ${d.error ?? `HTTP ${res.status}`}`);
        return;
      }
      if (!Array.isArray(d.released)) throw new Error("Invalid release response.");
      if (d.skipped) {
        setNote(`release skipped: ${d.skipped}`);
        return;
      }
      setNote(
        d.released?.length
          ? `released: ${d.released.join(", ")}`
          : "nothing stuck, all clean",
      );
    } catch {
      setNote("sweep failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="border-t border-line/70 px-4 pb-3.5 pt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-2xs font-semibold uppercase tracking-[0.25em] text-muted">work queue</span>
        <button
          onClick={sweep}
          disabled={busy === "sweep"}
          title="Release shots stuck showing “generating” when nothing is actually running (safe: never touches a live render)"
          className="focusable inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-2xs font-medium text-muted ring-1 ring-inset ring-line transition-colors hover:text-warm hover:ring-warm/60 disabled:cursor-default disabled:opacity-50 motion-reduce:transition-none"
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="size-3">
            <path d="M13.5 2.5 8.5 7.5" />
            <path d="M7 6.5 9.5 9 6.5 13.5H2.5V9.5z" />
            <path d="M4.5 13.5 6 11" />
          </svg>
          {busy === "sweep" ? "Releasing…" : "Release stuck"}
        </button>
      </div>
      {items.length === 0 ? (
        /*
         * Only claim the GPU is free when the queue was actually READ. A failed
         * probe reports an empty list, and telling a producer the card is free
         * on the strength of a question we could not ask is how two heavy models
         * end up on a 32GB card.
         */
        comfyReachable === null ? (
          <div className="text-meta text-muted">Reading work queue…</div>
        ) : comfyReachable === false ? (
          <div className="text-meta leading-snug text-warm">
            queue unavailable; current work could not be verified, so GPU state is unknown
          </div>
        ) : (
          <div className="text-meta text-muted">empty; no guarded work in the queue</div>
        )
      ) : (
        <div className="space-y-1.5">
          {items.map((row) => {
            const key = row.jobId ?? row.promptId ?? row.kind;
            return (
              <div key={key} className={cn(WELL, "flex items-center gap-2 py-1.5 pl-2.5 pr-1.5 text-meta")}>
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    row.status === "running" || row.status === "claimed"
                      ? "animate-pulse bg-accent shadow-[0_0_6px_var(--color-accent)] motion-reduce:animate-none"
                      : "bg-warm",
                  )}
                />
                <span className="min-w-0 flex-1 truncate">
                  <span className="mr-1.5 rounded px-1 py-px font-mono text-3xs uppercase text-muted ring-1 ring-inset ring-line">
                    {row.jobClass ?? "gpu"}
                  </span>
                  <span className="text-fg">{row.kind}</span>
                  {row.shotLabel && <span className="text-muted"> · {row.shotLabel}</span>}
                  <span className={row.stopRequested ? "text-warm" : "text-muted"}>
                    {" "}· {row.stopRequested ? "stopping" : row.status}
                  </span>
                  {row.waiting && !row.stopRequested && (
                    <span className="text-warm" title={row.waiting}> · {row.waiting}</span>
                  )}
                </span>
                {row.stoppable !== false && (
                  <button
                    onClick={() => kill(row)}
                    disabled={busy === (row.jobId ?? row.promptId) || row.stopRequested === true}
                    title={row.stopRequested ? "Stop requested; the worker settles it on its next check" : "Stop this guarded task"}
                    className="focusable grid size-6 shrink-0 place-items-center rounded-full text-danger ring-1 ring-inset ring-danger/40 transition-colors hover:bg-danger/10 disabled:cursor-default disabled:opacity-40 motion-reduce:transition-none"
                  >
                    {busy === (row.jobId ?? row.promptId) ? "…" : "✕"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {note && <p className="mt-2 text-meta leading-snug text-muted">{note}</p>}
    </div>
  );
}

/** A labelled meter: memory in violet, GPU in the accent, both warm when heavy and danger at the OOM edge. */
function StatBar({ label, value, pct, hue = "accent" }: { label: string; value: string; pct: number; hue?: "accent" | "violet" }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-2xs font-semibold uppercase tracking-[0.2em] text-muted">{label}</span>
        <span className="text-xs font-medium tabular-nums text-fg">{value}</span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line/70">
        <div
          className={cn("h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none", barColor(pct, hue))}
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
    </div>
  );
}

/** One reading in a small well: its name over its value. */
function Reading({ label, value, tone = "text-fg" }: { label: string; value: string; tone?: string }) {
  return (
    <div className={cn(WELL, "min-w-0 px-2.5 py-1.5")}>
      <div className="text-3xs font-semibold uppercase tracking-[0.2em] text-muted">{label}</div>
      <div className={cn("mt-0.5 truncate text-xs font-medium tabular-nums", tone)}>{value}</div>
    </div>
  );
}

/**
 * THE MACHINE AT A GLANCE: GPU activity as the outer arc in the accent, memory as the inner one (violet, warm when
 * heavy, danger at the OOM edge: the bars' thresholds), and whatever the caller puts at its centre. An unknown reading
 * draws no arc. Decoration beside words that say the same, so it is hidden from assistive tech.
 */
function MachineRing({ gpu, mem, size, children }: { gpu: number | null; mem: number | null; size: number; children?: React.ReactNode }) {
  const arc = (radius: number, pct: number | null) => {
    if (pct == null || pct <= 0) return null;
    const length = 2 * Math.PI * radius;
    return { strokeDasharray: length, strokeDashoffset: length * (1 - Math.min(100, pct) / 100) };
  };
  const outer = arc(10.5, gpu);
  const inner = arc(7, mem);
  const sweep = "transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none";
  return (
    <span aria-hidden="true" className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={size} height={size} fill="none" strokeWidth={size > 30 ? 1.5 : 2} className="absolute inset-0 -rotate-90">
        <circle cx="12" cy="12" r="10.5" className="stroke-line" />
        {outer && <circle cx="12" cy="12" r="10.5" strokeLinecap="round" className={cn("stroke-accent", sweep)} style={outer} />}
        <circle cx="12" cy="12" r="7" className="stroke-line/60" />
        {inner && <circle cx="12" cy="12" r="7" strokeLinecap="round" className={cn(strokeColor(mem ?? 0), sweep)} style={inner} />}
      </svg>
      {children}
    </span>
  );
}

/**
 * Recent readings as a line, newest at the right edge, a gap where a reading was unknown: GPU activity in the accent
 * over a soft fill, and memory in violet when asked for. Drawn from the samples the GPU poll keeps; nothing fetched.
 */
function Sparkline({ id, samples, memory = false, className }: { id: string; samples: Sample[]; memory?: boolean; className?: string }) {
  const width = 100;
  const height = 30;
  const x = (index: number) => width - (samples.length - 1 - index) * (width / (SAMPLES - 1));
  const y = (pct: number) => height - 1.5 - (Math.min(100, Math.max(0, pct)) / 100) * (height - 3);
  const line = (key: keyof Sample) => {
    let path = "";
    let pen = false;
    samples.forEach((sample, index) => {
      const value = sample[key];
      if (value == null) { pen = false; return; }
      path += `${pen ? "L" : "M"}${x(index).toFixed(2)} ${y(value).toFixed(2)}`;
      pen = true;
    });
    return path;
  };
  const gpuLine = line("gpu");
  const memLine = memory ? line("mem") : "";
  const whole = samples.length > 1 && samples.every((sample) => sample.gpu != null);
  const area = whole ? `${gpuLine}L${x(samples.length - 1).toFixed(2)} ${height}L${x(0).toFixed(2)} ${height}Z` : "";
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: "var(--color-accent)", stopOpacity: 0.35 }} />
          <stop offset="100%" style={{ stopColor: "var(--color-accent)", stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {area && <path d={area} fill={`url(#${id})`} />}
      {memLine && <path d={memLine} fill="none" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="stroke-brand-violet" />}
      {gpuLine && <path d={gpuLine} fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="stroke-accent" />}
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"
      className={cn("size-3 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}>
      <path d="M3 4.5 6 7.5 9 4.5" />
    </svg>
  );
}
