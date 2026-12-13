"use client";
import { useEffect, useState } from "react";
import { measuredRenderTime, renderPressCost, type MeasuredRenderTime, type RenderPressMedium } from "@/lib/projects/render-cost";
import type { ViewRender } from "@/lib/telemetry/telemetry-view";
import { cn } from "@/lib/utils";

/** This machine's measured time for a shot's still and a shot's clip; null where none has finished here. */
export interface MeasuredRenderTimes {
  readonly still: MeasuredRenderTime | null;
  readonly clip: MeasuredRenderTime | null;
}

/* One read of the telemetry serves every chip on the page for two minutes: the times move slowly, the answer is large. */
const FRESH_MS = 120_000;
let cached: { readonly at: number; readonly times: MeasuredRenderTimes } | null = null;
let reading: Promise<MeasuredRenderTimes | null> | null = null;

function readMeasuredRenderTimes(): Promise<MeasuredRenderTimes | null> {
  if (cached && Date.now() - cached.at < FRESH_MS) return Promise.resolve(cached.times);
  reading ??= fetch("/api/telemetry?limit=200", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) return null;
      const body = await response.json().catch(() => null) as { renders?: unknown } | null;
      const renders = Array.isArray(body?.renders) ? body.renders as ViewRender[] : [];
      const times = { still: measuredRenderTime(renders, "still"), clip: measuredRenderTime(renders, "clip") };
      cached = { at: Date.now(), times };
      return times;
    })
    .catch(() => null)
    .finally(() => { reading = null; });
  return reading;
}

/** The measured times, read once from `GET /api/telemetry`; undefined until the answer is in. A read: it writes nothing. */
export function useMeasuredRenderTimes(): MeasuredRenderTimes | null | undefined {
  const [times, setTimes] = useState<MeasuredRenderTimes | null | undefined>(() => cached?.times);
  useEffect(() => {
    let live = true;
    void readMeasuredRenderTimes().then((next) => { if (live) setTimes(next); });
    return () => { live = false; };
  }, []);
  return times;
}

/**
 * THE COST A PRESS CARRIES, beside the press (spec §3): "GPU · 1 clip · 8.0 s · about 4 min". The time is this machine's
 * measured median for the same lane, or "time not measured on this machine yet"; until the telemetry answers (or when it
 * cannot be read) the chip names only the GPU and the count. Its title says where the time came from. It presses nothing.
 */
export function RenderCostChip({ medium, count = 1, lengthSeconds = null, unmeasuredLane, className }: {
  medium: RenderPressMedium;
  count?: number;
  lengthSeconds?: number | null;
  /** A lane with no time of its own here (a clip effect): the chip says so rather than borrow a shot clip's time. */
  unmeasuredLane?: string;
  className?: string;
}) {
  const times = useMeasuredRenderTimes();
  const cost = renderPressCost({ medium, count, lengthSeconds, measured: times ? times[medium] : undefined, unmeasuredLane });
  return (
    <span data-render-cost={medium} title={cost.basis}
      className={cn("inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-medium leading-4 ring-1",
        cost.measured ? "text-brand-magenta ring-brand-magenta/45" : "text-muted ring-line", className)}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", cost.measured ? "bg-brand-magenta" : "bg-muted")} />
      <span className="min-w-0 truncate">{cost.text}</span>
    </span>
  );
}
