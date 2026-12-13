import {
  fetchStoryboardPanelSketch,
  renderStoryboardPanel,
  saveStoryboardBoardStyleContract,
} from "@/lib/api-client";
import type { ComfyRef } from "@/lib/projects/types";
import type {
  StoryboardSketchFidelity,
  StoryboardSketchMedium,
} from "@/lib/projects/storyboard-board-types";
import type { StoryboardStyleContractV1 } from "@/lib/projects/storyboard-style-contract";

/**
 * ONE PANEL DRAWN UNDER SEVERAL LOOKS, one after another, and the board's own
 * look put back at the end. The bake-off has done this since 2026-08-27; the
 * guided face (#118) draws the three directions' story cards the same way.
 * ONE implementation, here, so the two cannot disagree about the part that
 * matters: settlement is `art.runId === thisRunId`, never mere presence,
 * because an older sketch otherwise reads as this one's success.
 *
 * Serial, deliberately: the GPU guardian admits one heavy job at a time, so
 * parallel requests would queue behind each other while looking faster. Each
 * render goes through the panel route, the same admission and receipt a
 * producer clicking the panel gets.
 *
 * The `finally` restores the original look even when an arm fails or the
 * caller stops it. A board left on a compared look is the one failure this
 * must not leave behind, and `restored: false` says so when it could not.
 */
export const COMPARISON_POLL_MS = 3_000;
export const COMPARISON_PANEL_TIMEOUT_MS = 10 * 60_000;

export interface ComparisonLook {
  readonly id: string;
  readonly name: string;
  readonly contract: StoryboardStyleContractV1;
}

export interface ComparisonResult {
  readonly id: string;
  readonly name: string;
  readonly ref: ComfyRef | null;
  readonly error: string | null;
}

export interface ComparisonOriginal {
  readonly contract: StoryboardStyleContractV1;
  readonly fidelity: StoryboardSketchFidelity;
  readonly medium: StoryboardSketchMedium;
}

/** Render one panel and wait for THAT run to settle. Null when stopped. */
export async function sketchPanelOnce(
  projectId: string,
  panelId: string,
  shouldStop: () => boolean = () => false,
): Promise<ComfyRef | null> {
  const admitted = await renderStoryboardPanel(projectId, panelId);
  const runId = admitted.runId ?? null;
  if (!runId) throw new Error("the panel was not admitted");
  const deadline = Date.now() + COMPARISON_PANEL_TIMEOUT_MS;
  for (;;) {
    if (shouldStop()) return null;
    if (Date.now() > deadline) throw new Error("it took too long and was left");
    await new Promise((resolve) => setTimeout(resolve, COMPARISON_POLL_MS));
    const projection = await fetchStoryboardPanelSketch(projectId, panelId).catch(() => null);
    if (!projection) continue;
    if (projection.phase === "failed") throw new Error(projection.error ?? "the sketch failed");
    if (projection.panel?.art?.runId === runId) return projection.panel.art.ref;
  }
}

/** Put the board's own look back, after waiting out a sketch still in flight on the panel. */
export async function restoreComparisonLook(
  projectId: string,
  panelId: string | null,
  original: ComparisonOriginal,
): Promise<boolean> {
  const deadline = Date.now() + COMPARISON_PANEL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const projection = panelId ? await fetchStoryboardPanelSketch(projectId, panelId).catch(() => null) : null;
    const phase = projection?.phase ?? null;
    if (phase !== "queued" && phase !== "rendering") break;
    await new Promise((resolve) => setTimeout(resolve, COMPARISON_POLL_MS));
  }
  try {
    await saveStoryboardBoardStyleContract(projectId, original.contract, original.fidelity, original.medium);
    return true;
  } catch {
    return false;
  }
}

export async function runStoryboardComparison(input: {
  readonly projectId: string;
  readonly panelId: string;
  readonly looks: readonly ComparisonLook[];
  readonly original: ComparisonOriginal;
  readonly shouldStop?: () => boolean;
  /** Called after each arm settles or fails, with everything so far. */
  readonly onProgress?: (current: string | null, results: readonly ComparisonResult[]) => void;
}): Promise<{ readonly results: readonly ComparisonResult[]; readonly restored: boolean }> {
  const shouldStop = input.shouldStop ?? (() => false);
  const results: ComparisonResult[] = [];
  try {
    for (const look of input.looks) {
      if (shouldStop()) break;
      input.onProgress?.(look.name, results);
      try {
        await saveStoryboardBoardStyleContract(
          input.projectId, look.contract, input.original.fidelity, input.original.medium,
        );
        const ref = await sketchPanelOnce(input.projectId, input.panelId, shouldStop);
        if (ref) results.push({ id: look.id, name: look.name, ref, error: null });
      } catch (cause) {
        results.push({ id: look.id, name: look.name, ref: null, error: cause instanceof Error ? cause.message : "failed" });
      }
      input.onProgress?.(null, results);
    }
  } finally {
    const restored = await restoreComparisonLook(input.projectId, input.panelId, input.original);
    return { results, restored };
  }
}
