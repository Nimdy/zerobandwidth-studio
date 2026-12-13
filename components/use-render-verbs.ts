"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchProject, renderAllShots } from "@/lib/api-client";
import type { Project } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import { renderVerbTargets, shotRenderInFlight, stillQueueReady } from "@/lib/projects/render-queue-order";
import {
  renderVerbInFlight,
  renderVerbMediaOf,
  type RenderVerbPhase,
  type RenderVerbWatch,
} from "@/components/render-verbs-watch";

export { renderVerbInFlight, renderVerbMediaKey } from "@/components/render-verbs-watch";
export type { RenderVerbPhase, RenderVerbWatch } from "@/components/render-verbs-watch";

/**
 * THE TWO DURABLE VERBS' STATE (#111): Generate all stills, Animate all.
 *
 * One request admits the shots and the job ledger owns them from there, so
 * what this holds is not a loop but a WATCH: which shots were admitted,
 * what each had before, and how many have landed since. The project is
 * re-read while a watch is open; the counts derive from the project, so a
 * still that lands through any route counts.
 *
 * Held as a controller for the same reason the sketch pass is: the render
 * box on the table renders it, and the guided face starts the same verb
 * from the conversation. The workshop's box makes its own.
 */
export interface RenderVerbsController {
  /** The verb whose request is in flight, while it is. */
  readonly busy: RenderVerbPhase | null;
  readonly watch: RenderVerbWatch | null;
  /** Watched shots whose new picture has landed. */
  readonly landed: number;
  /** Watched shots the worker reported failed, in their own words. */
  readonly failed: readonly string[];
  /** What the admission refused, in the policy's words. */
  readonly refused: readonly string[];
  readonly summary: string | null;
  readonly run: (phase: RenderVerbPhase, shotIds?: readonly string[]) => Promise<{
    readonly admitted: number;
    readonly refused: readonly string[];
  } | null>;
}

const POLL_MS = 4_000;
/** A watch outlives any one render; after this it stops re-reading and the counts stay as they are. */
const WATCH_MAX_MS = 6 * 60 * 60_000;

export function useRenderVerbs(input: {
  readonly project: Project;
  /** Refreshes include their observed baseline so a state owner can compare at commit time. */
  readonly onProjectUpdated: (project: Project, expectedProject?: Project) => void;
}): RenderVerbsController {
  const { project, onProjectUpdated } = input;
  const [busy, setBusy] = useState<RenderVerbPhase | null>(null);
  const [watch, setWatch] = useState<RenderVerbWatch | null>(null);
  const [refused, setRefused] = useState<readonly string[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const submitting = useRef(false);
  const projectRef = useRef(project);
  projectRef.current = project;
  const onUpdatedRef = useRef(onProjectUpdated);
  onUpdatedRef.current = onProjectUpdated;

  const { landed, failed } = useMemo(() => {
    if (!watch) return { landed: 0, failed: [] as string[] };
    let landedCount = 0;
    const failures: string[] = [];
    for (const shotId of watch.shotIds) {
      const shot = project.shots.find((entry) => entry.id === shotId);
      if (!shot) continue;
      if (renderVerbMediaOf(project, shotId, watch.phase) !== watch.before[shotId]) landedCount += 1;
      else if (shot.status === "failed" && shot.error) failures.push(`${shot.label || `Shot ${shotNumber(shot, project.shots)}`}: ${shot.error}`);
    }
    return { landed: landedCount, failed: failures };
  }, [project, watch]);

  const open = project.shots.some(shotRenderInFlight)
    || (Boolean(watch) && landed + failed.length < (watch?.shotIds.length ?? 0)
      && Date.now() - (watch?.startedAt ?? 0) < WATCH_MAX_MS);

  useEffect(() => {
    if (!open) return;
    let live = true;
    let checking = false;
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      const expectedProject = projectRef.current;
      void fetchProject(expectedProject.id)
        .then((latest) => {
          if (live && projectRef.current === expectedProject && latest.id === expectedProject.id) {
            onUpdatedRef.current(latest, expectedProject);
          }
        })
        .catch(() => { /* the next tick reads again */ })
        .finally(() => { checking = false; });
    }, POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [open]);

  const run = useCallback(async (phase: RenderVerbPhase, shotIds?: readonly string[]) => {
    if (submitting.current) return null;
    submitting.current = true;
    setBusy(phase);
    setRefused([]);
    setSummary(null);
    try {
      const current = projectRef.current;
      /* Unnamed, the stills verb takes only what the server will queue: a still not yet reviewed is refused there. */
      const targets = renderVerbTargets(current, phase, shotIds).filter((shot) => shotIds || phase !== "keyframes" || stillQueueReady(current, shot));
      if (targets.length === 0) {
        setSummary(phase === "keyframes" && !shotIds && renderVerbTargets(current, phase).length > 0
          ? "No still is reviewed yet. On Still, open a shot, check its exact instruction and accept it; then it renders."
          : "No shots are ready for this render.");
        return { admitted: 0, refused: [] };
      }
      const result = await renderAllShots(current.id, phase, targets.map((shot) => shot.id));
      const refusals = result.refused.map((entry) => `${entry.label}: ${entry.reason}`);
      setRefused(refusals);
      if (result.admitted.length > 0) {
        const before: Record<string, string | null> = {};
        for (const entry of result.admitted) before[entry.shotId] = renderVerbMediaOf(current, entry.shotId, phase);
        setWatch({ phase, shotIds: result.admitted.map((entry) => entry.shotId), before, startedAt: Date.now() });
      }
      if (result.project) onUpdatedRef.current(result.project);
      setSummary(
        result.admitted.length === 0
          ? "Nothing was queued."
          : `${result.admitted.length} queued${refusals.length > 0 ? `, ${refusals.length} refused` : ""}. The queue is the ledger's now; this tab can close.`,
      );
      return { admitted: result.admitted.length, refused: refusals };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The request failed.";
      setRefused([message]);
      return { admitted: 0, refused: [message] };
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  }, []);

  return { busy, watch, landed, failed, refused, summary, run };
}
