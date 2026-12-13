"use client";

import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";
import { useEffect, useRef, useState } from "react";
import { formatClock } from "@/lib/utils";

/**
 * Live render telemetry that lives IN the media slot while a shot renders:
 * sampler %, pass counter, node trace, GPU
 * nerd stats. The job ledger single-flights the GPU, so the global SSE feed
 * (/api/comfy/events) IS this shot's render — no prompt filtering needed.
 */

interface GpuStats {
  available: boolean;
  utilGpu?: number | null;
  memUsedMB?: number | null;
  memTotalMB?: number | null;
  tempC?: number | null;
  powerW?: number | null;
}

export function RenderProgress({
  label,
  onStop,
  aspect = 16 / 9,
}: {
  label: string;
  /** Renders a ■ Stop control in the panel header. */
  onStop?: () => void;
  /** Match the media slot's aspect so the panel doesn't reshape the card. */
  aspect?: number;
}) {
  const [prog, setProg] = useState<{ value: number; max: number } | null>(null);
  const [activity, setActivity] = useState<"preparing" | "sampling" | "processing" | "confirming">("preparing");
  const [pass, setPass] = useState(1);
  const [feed, setFeed] = useState<string[]>([]);
  const [gpu, setGpu] = useState<GpuStats | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const lastValue = useRef(0);
  const started = useRef(Date.now());

  useEffect(() => {
    const push = (line: string) =>
      setFeed((prev) => [...prev.slice(-5), `${formatClock((Date.now() - started.current) / 1000)}  ${line}`]);

    const es = new EventSource(COMFY_EVENTS_URL);
    es.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as {
          type?: string;
          data?: { value?: number; max?: number; node?: string | null };
        };
        if (msg.type === "progress" && msg.data?.max) {
          const value = msg.data.value ?? 0;
          /*
           * A fresh sampler ramp means a new sampling pass. On `ltx25-i2v` there
           * is exactly one, so this stays at 1 for a whole take. On
           * `ltx25-i2v-two-stage` there are two: the half-resolution pass, then
           * the spatial upscale and the second pass over it.
           *
           * This used to be commented as a CHAIN SEGMENT, which was 2.3's fixed
           * fixed-length take being stitched back together. Nothing chains now, and
           * a stop terminates one graph.
           */
          if (value < lastValue.current && value <= 2) {
            setPass((p) => p + 1);
            push("next sampling pass");
          }
          lastValue.current = value;
          setProg({ value, max: msg.data.max });
          setActivity(value < msg.data.max ? "sampling" : "processing");
        } else if (msg.type === "executing" && msg.data?.node != null) {
          setActivity("processing");
          push(`executing node ${msg.data.node}`);
        } else if (msg.type === "executing" && msg.data?.node === null) {
          setActivity("confirming");
          push("graph ended, waiting for the studio to confirm");
        } else if (msg.type === "execution_cached") {
          push("cached nodes skipped");
        } else if (msg.type === "execution_success") {
          setActivity("confirming");
          push("graph complete, waiting for the studio to confirm");
        } else if (msg.type === "execution_error") {
          push("⚠ execution error, check Logs");
        }
      } catch {
        /* not ours */
      }
    };

    const pollGpu = () => {
      fetch("/api/gpu")
        .then((r) => r.json())
        .then((d: GpuStats) => setGpu(d))
        .catch(() => {});
    };
    pollGpu();
    const gpuTimer = setInterval(pollGpu, 3000);
    const clock = setInterval(
      () => setElapsed(Math.floor((Date.now() - started.current) / 1000)),
      1000,
    );
    return () => {
      es.close();
      clearInterval(gpuTimer);
      clearInterval(clock);
    };
  }, []);

  // Comfy reports the current sampler, not total job completion. Even its last
  // step can precede another pass, decoding and the worker's saved result.
  const pct = activity === "sampling" && prog && prog.value < prog.max
    ? Math.min(99, Math.round((prog.value / prog.max) * 100))
    : null;
  const activityLabel = activity === "confirming" ? "Waiting for saved result"
    : activity === "processing" ? "Processing render stages" : "Preparing render";

  return (
    <div className="flex max-h-[480px] w-full flex-col justify-between rounded-lg border border-accent/30 bg-black/80 p-3" style={{ aspectRatio: String(aspect) }}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-medium text-accent">
          <span className="size-2 animate-pulse rounded-full bg-accent" />
          {label}
        </span>
        <span className="flex items-center gap-2">
          <span className="font-mono text-meta text-muted">{formatClock(elapsed)}</span>
          {onStop && (
            <button
              type="button"
              onClick={onStop}
              title="Stop this render"
              className="focusable rounded-md border border-danger/40 px-2 py-0.5 text-meta text-danger hover:bg-danger/10"
            >
              ■ Stop
            </button>
          )}
        </span>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 font-mono">
          <span className="text-lg text-fg">{pct == null
            ? activityLabel
            : `Sampling pass ${pass} · ${pct}%`}</span>
          <span className="text-meta text-muted">
            {prog ? `step ${prog.value}/${prog.max}` : "waiting for sampler"} · pass {pass}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={pct == null ? activityLabel : `Sampling pass ${pass}`}
          aria-valuenow={pct ?? undefined}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 overflow-hidden rounded-full bg-panel-2"
        >
          <div
            className={`h-full rounded-full bg-accent ${pct == null ? "w-1/3 animate-pulse" : "transition-[width] duration-300"}`}
            style={pct == null ? undefined : { width: `${pct}%` }}
          />
        </div>
        <p className="text-xs text-muted">
          {activity === "confirming"
            ? "Waiting for the studio to confirm the result."
            : prog && prog.value >= prog.max
            ? `Sampling pass ${pass} complete. Rendering continues.`
            : "Sampler progress covers this pass only. The render is ready after the studio saves the result."}
        </p>
      </div>

      {/* nerd feed */}
      <div className="min-h-0 flex-1 overflow-hidden py-2 font-mono text-2xs leading-relaxed text-muted">
        {feed.length === 0 ? (
          <p>warming up, loading model into VRAM (first render up to ~3 min)…</p>
        ) : (
          feed.map((l, i) => (
            <p key={i} className={i === feed.length - 1 ? "text-fg" : ""}>
              {l}
            </p>
          ))
        )}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2 font-mono text-2xs text-muted">
        {gpu?.available ? (
          <>
            <span>
              GPU <span className="text-fg">{gpu.utilGpu ?? "–"}%</span>
            </span>
            <span>
              VRAM{" "}
              <span className="text-fg">
                {gpu.memUsedMB != null && gpu.memTotalMB != null
                  ? `${(gpu.memUsedMB / 1024).toFixed(1)}/${(gpu.memTotalMB / 1024).toFixed(1)}G`
                  : "–"}
              </span>
            </span>
            <span>
              {gpu.tempC ?? "–"}°C · {gpu.powerW != null ? Math.round(gpu.powerW) : "–"}W
            </span>
          </>
        ) : (
          <span>GPU stats unavailable</span>
        )}
      </div>
    </div>
  );
}
