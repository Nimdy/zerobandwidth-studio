"use client";
import { useEffect, useState } from "react";
import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";
import { cn, formatClock } from "@/lib/utils";
import { panelSurface } from "@/components/ui/primitives";

/*
 * ONE RUN, LIVE (owner, 2026-09-15: "status windows on each block like we do
 * with the other rendering, we cannot leave the user guessing"). The live half
 * of a Run's status: the sampler's step, the node running, the GPU, and a
 * clock, from ComfyUI's event relay filtered to the Run's own prompt. The
 * durable projection stays the authority for the phase; these facts are
 * ephemeral and only describe. Scene Builder's style proofs and the
 * direction key frames read the same hook.
 */

export type RunLiveTelemetry = {
  connected: boolean;
  value: number | null;
  max: number | null;
  node: string | null;
  /** The node the last step count came from, so a finished pass's count is never read as the next part's. */
  progressNode: string | null;
  now: number;
  gpu: { available: boolean; utilGpu?: number | null; memUsedMB?: number | null; memTotalMB?: number | null; tempC?: number | null } | null;
};

/** A clock that ticks each second while enabled. */
export function useSecondClock(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return now;
}

/** Exact-Run sampler/GPU facts are ephemeral; the durable projection stays authoritative. */
export function useRunLiveTelemetry(runId: string | null, enabled: boolean): RunLiveTelemetry {
  const [connected, setConnected] = useState(false);
  const [value, setValue] = useState<number | null>(null);
  const [progressNode, setProgressNode] = useState<string | null>(null);
  const [max, setMax] = useState<number | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const now = useSecondClock(Boolean(runId) && enabled);
  const [gpu, setGpu] = useState<RunLiveTelemetry["gpu"]>(null);
  useEffect(() => {
    setConnected(false);
    setValue(null);
    setMax(null);
    setNode(null);
    setProgressNode(null);
    if (!runId || !enabled) return;
    const events = new EventSource(COMFY_EVENTS_URL);
    events.onopen = () => setConnected(true);
    events.onerror = () => setConnected(false);
    events.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as { type?: string; data?: Record<string, unknown> };
        const data = message.data ?? {};
        if ((data.prompt_id ?? data.promptId) !== runId) return;
        if (message.type === "progress") {
          if (typeof data.value === "number") setValue(data.value);
          if (typeof data.max === "number" && data.max > 0) setMax(data.max);
          if (typeof data.node === "string") setProgressNode(data.node);
        } else if (message.type === "executing") {
          setNode(typeof data.node === "string" ? data.node : null);
        } else if (message.type === "execution_start") {
          setValue(null);
          setMax(null);
          setNode(null);
          setProgressNode(null);
        }
      } catch {
        // Durable polling remains authoritative if the live relay is malformed.
      }
    };
    return () => events.close();
  }, [enabled, runId]);
  useEffect(() => {
    if (!runId || !enabled) return;
    let current = true;
    const pollGpu = () => void fetch("/api/gpu", { cache: "no-store" })
      .then((response) => response.json())
      .then((next: RunLiveTelemetry["gpu"]) => { if (current) setGpu(next); })
      .catch(() => undefined);
    pollGpu();
    const gpuTimer = window.setInterval(pollGpu, 3_000);
    return () => {
      current = false;
      window.clearInterval(gpuTimer);
    };
  }, [enabled, runId]);
  return { connected, value, max, node, progressNode, now, gpu };
}

/** Whole seconds since an ISO time, never negative. */
export function secondsSince(iso: string | null | undefined, now: number): number {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / 1_000)) : 0;
}

export function livePercent(live: Pick<RunLiveTelemetry, "value" | "max"> | null): number | null {
  return live && live.value !== null && live.max ? Math.min(100, Math.round((live.value / live.max) * 100)) : null;
}

/**
 * Where one GPU Run is, in words: next in line on this page, waiting in the
 * ledger (and behind what), drawing with the sampler's step, or failed.
 */
export type RunStatusPhase = "next" | "queued" | "rendering" | "failed";

export interface RunStatusView {
  readonly phase: RunStatusPhase;
  readonly runId: string | null;
  /** When the phase's clock starts: the Run's start while rendering, its creation while queued. */
  readonly since: string | null;
  readonly waiting?: { readonly ahead: number; readonly rendering: boolean } | null;
  readonly error?: string | null;
}

export function runStatusHeadline(view: RunStatusView, live: RunLiveTelemetry | null): string {
  switch (view.phase) {
    case "next":
      return "Next in line";
    case "queued":
      return view.waiting && view.waiting.ahead > 0
        ? `Waiting for the GPU · ${view.waiting.ahead} ahead`
        : "Waiting for the GPU";
    case "rendering": {
      const percent = livePercent(live);
      return percent === null ? "Drawing · loading the model" : `Drawing ${percent}%`;
    }
    case "failed":
      return "Failed";
  }
}

/** The small chip over a picture: the phase, the percentage, the clock. */
export function RunStatusChip({ view, live, now }: { view: RunStatusView; live: RunLiveTelemetry | null; now: number }) {
  const percent = view.phase === "rendering" ? livePercent(live) : null;
  const tone = view.phase === "failed" ? "border-danger/60 text-danger" : view.phase === "rendering" ? "border-accent/60 text-accent" : "border-line text-muted";
  const clock = view.phase === "queued" || view.phase === "rendering" ? ` · ${formatClock(secondsSince(view.since, now))}` : "";
  return (
    <span role="status" title={view.error ?? undefined}
      className={`pointer-events-none absolute inset-x-1 bottom-1 flex flex-col gap-1 rounded-md border bg-black/80 px-2 py-1 text-2xs font-medium ${tone}`}>
      <span className="flex items-center gap-1.5">
        {(view.phase === "rendering" || view.phase === "queued") && <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${view.phase === "rendering" ? "animate-pulse bg-accent" : "bg-muted"}`} />}
        <span className="truncate">{runStatusHeadline(view, live)}{clock}</span>
      </span>
      {view.phase === "rendering" && (
        <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-panel-2">
          <span className="block h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${percent ?? 3}%` }} />
        </span>
      )}
    </span>
  );
}

/** The whole status window for one Run: phase, clock, sampler, node, feed and GPU. */
export function RunLiveStatus({ title, view, live, now, note, nodeLabel, phase }: {
  title: string;
  view: RunStatusView;
  live: RunLiveTelemetry | null;
  now: number;
  note?: string;
  /** The running node's name, when the caller can read it from the Run's own graph (the relay reports only its id). */
  nodeLabel?: (nodeId: string) => string | null;
  /** What the Run is doing in words, read from its graph (`labRunPhase`): it leads the headline, and its percentage is the part running now. */
  phase?: { readonly words: string; readonly percent: number | null } | null;
}) {
  const percent = view.phase === "rendering" ? (phase ? phase.percent : livePercent(live)) : null;
  const headline = view.phase === "rendering" && phase ? (phase.percent === null ? phase.words : `${phase.words} · ${phase.percent}%`) : runStatusHeadline(view, live);
  const elapsed = secondsSince(view.since, now);
  const failed = view.phase === "failed";
  return (
    <section aria-label={`${title} status`} className={cn(panelSurface(2, failed ? "danger" : "selected"), "p-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`flex items-center gap-2 text-xs font-medium ${failed ? "text-danger" : "text-accent"}`}>
          {!failed && <span aria-hidden className={`size-2 rounded-full ${view.phase === "rendering" ? "animate-pulse bg-accent" : "bg-muted"}`} />}
          {title} · {headline}
        </span>
        {(view.phase === "queued" || view.phase === "rendering") && <span className="font-mono text-meta text-muted">{formatClock(elapsed)}</span>}
      </div>
      {failed ? (
        <p className="mt-2 text-xs text-danger">{view.error ?? "The Run failed without a reason recorded."}</p>
      ) : (
        <>
          <div className="mt-2 flex items-baseline justify-between gap-3 font-mono">
            <span className="text-2xl">{percent === null ? "…" : `${percent}%`}</span>
            <span className="text-2xs text-muted">
              {view.phase === "rendering"
                ? phase ? (phase.percent !== null && live?.value != null && live.max ? `step ${live.value} of ${live.max}` : "this part counts no steps; the clock shows it is moving")
                  : live && live.value !== null && live.max ? `sampler step ${live.value}/${live.max}` : "loading the model or waiting for the sampler"
                : view.phase === "queued"
                  ? view.waiting?.rendering ? "another Run holds the GPU; this one starts after it" : "admitted; the worker picks it up next"
                  : "starts when the one before it finishes"}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-2">
            <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${percent ?? (view.phase === "rendering" ? 3 : 1)}%` }} />
          </div>
          <dl className="mt-3 grid gap-x-4 gap-y-1 border-t border-line pt-2 font-mono text-2xs sm:grid-cols-2">
            <div className="flex min-w-0 justify-between gap-2"><dt className="text-muted">Run</dt><dd className="truncate" title={view.runId ?? undefined}>{view.runId ? view.runId.slice(0, 8) : "not admitted yet"}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted">Live feed</dt><dd className={live?.connected ? "text-good" : "text-warm"}>{view.phase !== "rendering" ? "—" : live?.connected ? "connected" : "reconnecting"}</dd></div>
            <div className="flex min-w-0 justify-between gap-2"><dt className="text-muted">Node</dt><dd className="truncate" title={live?.node ?? undefined}>{view.phase === "rendering" && live?.node ? (nodeLabel?.(live.node) ? `${live.node} · ${nodeLabel(live.node)}` : live.node) : "—"}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted">GPU</dt><dd>{live?.gpu?.available ? `${live.gpu.utilGpu ?? "–"}% · ${live.gpu.tempC ?? "–"}°C` : "—"}</dd></div>
            {live?.gpu?.available && live.gpu.memUsedMB != null && (
              <div className="flex justify-between gap-2 sm:col-span-2"><dt className="text-muted">VRAM</dt><dd>{Math.round(live.gpu.memUsedMB)} / {Math.round(live.gpu.memTotalMB ?? 0)} MB</dd></div>
            )}
          </dl>
        </>
      )}
      {note && <p className="mt-2 text-center text-2xs text-muted">{note}</p>}
    </section>
  );
}
