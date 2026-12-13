/**
 * THE SKETCH PASS LOOP: every panel that needs a sketch, one after another.
 *
 * ONE LOOP, TWO CALLERS. The workshop's sketch-pass button and the guided
 * face's "sketch them" (the chip, or the words typed to the Director) run
 * this same function, so what "needs a sketch" means and how a Run is judged
 * settled cannot drift between them.
 *
 * SERIAL, AND THAT IS THE WHOLE POINT rather than a simplification. Measured on
 * this rig 2026-08-27: z-image takes 18.2s on a cold load and 8.1s warm (n=5).
 * Back-to-back requests keep the model resident, so a 108-panel board sketches
 * in about 18 minutes instead of paying a ~10s load per panel. It is also what
 * the GPU guardian would enforce anyway -- heavy work admits one at a time --
 * so parallel requests would queue behind each other while looking faster.
 *
 * CLIENT-DRIVEN, deliberately. It reuses the per-panel render route exactly as
 * a producer clicking each panel would, so every admission guard, every CAS
 * claim and every receipt is identical to the single-panel path. A server-side
 * batch would be a second lane to keep in step with the first, plus a durable
 * worker that AGENTS.md rule 4 says needs a dev restart to change.
 *
 * The cost is honest and stated on screen: closing the tab stops the pass.
 * Panels already sketched keep their art, and pressing it again resumes.
 *
 * ONE FAILURE DOES NOT STOP THE PASS. On a 108-panel board, stopping at the
 * first bad panel would waste everything after it; failures are collected and
 * reported at the end.
 *
 * Pure apart from the injected calls, so the judging rules are held by a test
 * with fakes rather than by a mounted component.
 */
import { fetchStoryboardPanelSketch, renderStoryboardPanel } from "@/lib/api-client";
import { storyboardPanelIsDerivedLanding, type StoryboardBoardV1, type StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";

export interface SketchPassProgress {
  readonly done: number;
  readonly total: number;
  readonly current: string | null;
}

export interface SketchPassOutcome {
  /** Panels that settled or failed; a panel left mid-render by Stop is not counted. */
  readonly completed: number;
  readonly failures: readonly string[];
  readonly stopped: boolean;
}

/** How long to wait on one panel before giving up on it and moving on. */
export const SKETCH_PANEL_TIMEOUT_MS = 240_000;
export const SKETCH_POLL_MS = 1_500;
/** Warm, measured 2026-08-27 (n=5); the estimate the screen shows. */
export const SKETCH_SECONDS_PER_PANEL = 8.1;

/**
 * WHAT NEEDS SKETCHING: a panel with no art, or one whose art no longer
 * matches its text. Both, because after a style change every panel is the
 * second kind and re-sketching them is exactly what the producer wants.
 * Never a derived landing (`storyboardPanelIsDerivedLanding`): its still is
 * an edit of its opening's still, and no drawing of it is ever bound.
 */
export function pendingSketchPanels(
  board: Pick<StoryboardBoardV1, "panels"> | null,
  staleIds: readonly string[],
): readonly StoryboardPanelV1[] {
  if (!board) return [];
  const stale = new Set(staleIds);
  return [...board.panels]
    .sort((a, b) => a.order - b.order)
    .filter((panel) => (!panel.art || stale.has(panel.id)) && !storyboardPanelIsDerivedLanding(panel));
}

export interface SketchPassDependencies {
  readonly render: (projectId: string, panelId: string) => Promise<{ runId?: string | null }>;
  readonly project: (projectId: string, panelId: string) => Promise<{
    readonly phase: string;
    readonly error: string | null;
    readonly panel: { readonly art: { readonly runId: string } | null } | null;
  } | null>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
  readonly timeoutMs: number;
  readonly pollMs: number;
}

const LIVE: SketchPassDependencies = {
  render: renderStoryboardPanel,
  project: fetchStoryboardPanelSketch,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  timeoutMs: SKETCH_PANEL_TIMEOUT_MS,
  pollMs: SKETCH_POLL_MS,
};

type PanelResult = { kind: "settled" } | { kind: "stopped" } | { kind: "failed"; message: string };

async function sketchOne(
  projectId: string,
  panel: StoryboardPanelV1,
  stopped: () => boolean,
  deps: SketchPassDependencies,
): Promise<PanelResult> {
  const name = panel.beat || "a panel";
  const admitted = await deps.render(projectId, panel.id);
  const runId = admitted.runId ?? null;
  if (!runId) return { kind: "failed", message: `${name} was not admitted.` };

  const deadline = deps.now() + deps.timeoutMs;
  for (;;) {
    if (stopped()) return { kind: "stopped" };
    if (deps.now() > deadline) return { kind: "failed", message: `${name} took too long and was left.` };
    await deps.sleep(deps.pollMs);
    const projection = await deps.project(projectId, panel.id).catch(() => null);
    if (!projection) continue;
    if (projection.phase === "failed") {
      return { kind: "failed", message: `${name}: ${projection.error ?? "the sketch failed."}` };
    }
    /*
     * Settled means the panel's own art names THIS Run. Checking the run id
     * rather than mere presence is what stops an older sketch from reading as
     * this one's success.
     */
    if (projection.panel?.art?.runId === runId) return { kind: "settled" };
  }
}

export async function runStoryboardSketchPass(
  input: {
    readonly projectId: string;
    readonly panels: readonly StoryboardPanelV1[];
    /** Read between polls and between panels; the Run in flight is never cancelled. */
    readonly stopped: () => boolean;
    readonly onProgress: (progress: SketchPassProgress) => void;
    /** After each panel settles or fails; the caller decides whether to re-read the board here. */
    readonly onPanelDone?: (panel: StoryboardPanelV1, failure: string | null) => Promise<void> | void;
  },
  deps: SketchPassDependencies = LIVE,
): Promise<SketchPassOutcome> {
  const failures: string[] = [];
  let completed = 0;
  let stopped = false;
  for (const panel of input.panels) {
    if (input.stopped()) { stopped = true; break; }
    input.onProgress({ done: completed, total: input.panels.length, current: panel.beat || "a panel" });
    let failure: string | null = null;
    try {
      const result = await sketchOne(input.projectId, panel, input.stopped, deps);
      if (result.kind === "stopped") { stopped = true; break; }
      if (result.kind === "failed") failure = result.message;
    } catch (cause) {
      failure = `${panel.beat || "a panel"}: ${cause instanceof Error ? cause.message : "failed"}`;
    }
    if (failure) failures.push(failure);
    completed += 1;
    await input.onPanelDone?.(panel, failure);
  }
  return { completed, failures, stopped };
}
