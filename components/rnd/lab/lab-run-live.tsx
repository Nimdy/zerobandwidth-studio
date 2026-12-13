"use client";
import { useMemo } from "react";
import { cn, formatClock } from "@/lib/utils";
import { RunLiveStatus, secondsSince, useRunLiveTelemetry, type RunLiveTelemetry } from "@/components/run-live-status";
import { useLabRecipe } from "@/components/rnd/lab/recipe-card";
import { labRunPhase, type LabRunPhase } from "@/lib/lab/lab-run-phase";

/**
 * A TAKE THAT IS STILL BEING MADE, SAID AS IT GOES (owner, 2026-12-06: the Runs tab showed "RUNNING · 8M 48S" and
 * "RUNNING…" while a 20 s take drew, "everywhere else we have rolling feedback on what is happening so the user doesnt
 * think its broken"). The Run's own live feed (`useRunLiveTelemetry`) read against its graph (`labRunPhase`): which part
 * of the work, which drawing pass of how many, its percentage and the clock. Mounted only for a take in flight.
 */
export function useLabRunLive(runId: string, running: boolean): { readonly live: RunLiveTelemetry; readonly phase: LabRunPhase; readonly nodeLabel: (nodeId: string) => string | null } {
  const live = useRunLiveTelemetry(running ? runId : null, running);
  const { recipe } = useLabRecipe(runId, running ? "live" : "settled");
  const classes = useMemo(() => new Map((recipe ? [...recipe.weights, ...recipe.sampling, ...recipe.conditioning, ...recipe.output, ...recipe.other] : [])
    .map((fact) => [fact.nodeId, fact.classType] as const)), [recipe]);
  const phase = labRunPhase({ node: live.node, progressNode: live.progressNode, value: live.value, max: live.max, classes });
  return { live, phase, nodeLabel: (nodeId) => classes.get(nodeId) ?? null };
}

/** The tile's line while a take is being made: what it is doing, its percentage, the clock, and a bar. */
export function LabTileLive({ runId, startedAt }: { runId: string; startedAt: string | null }) {
  const { live, phase } = useLabRunLive(runId, true);
  return <span role="status" data-lab-tile-live="" className="flex w-full max-w-[90%] flex-col items-center gap-1.5 text-center">
    <span className="text-xs font-medium text-accent">{phase.words}{phase.percent !== null ? ` · ${phase.percent}%` : ""}</span>
    <span aria-hidden className="block h-1 w-full overflow-hidden rounded-full bg-panel-2">
      <span className={cn("block h-full rounded-full bg-accent transition-[width] duration-300", phase.percent === null && "animate-pulse")} style={{ width: `${phase.percent ?? 100}%`, opacity: phase.percent === null ? 0.35 : 1 }} />
    </span>
    <span className="font-mono text-2xs text-muted">{formatClock(secondsSince(startedAt, live.now))}</span>
  </span>;
}

/** The take panel's status while it is queued or being made: the studio's run window, with the phase in words. */
export function LabTakeLive({ run }: { run: { readonly runId: string; readonly status: string; readonly startedAt: string | null; readonly createdAt: string } }) {
  const running = run.status === "running" || run.status === "claimed" || run.status === "stopping";
  const { live, phase, nodeLabel } = useLabRunLive(run.runId, running);
  return <RunLiveStatus title="This take" phase={running ? phase : null} live={live} now={live.now} nodeLabel={nodeLabel}
    view={{ phase: running ? "rendering" : "queued", runId: run.runId, since: running ? run.startedAt : run.createdAt, waiting: null }}
    note={running ? "It plays here when it is done. A long take spends most of its time drawing; turning it into frames shows no percentage, and the clock keeps moving." : "Waiting for the GPU; it starts when the work ahead of it finishes."} />;
}
