import "server-only";
import { emitTrace } from "@/lib/trace/runtime";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { listActiveGpuJobs } from "@/lib/projects/gpu-job-store";
import {
  planningPassInFlight,
  plannerResident,
  releasePlannerForRender,
  type PlannerReleaseOutcome,
  type PlannerReleaseRender,
} from "@/lib/projects/planner-residency";
import type { HostMemoryPressure } from "@/lib/projects/model-residency";

/**
 * KEEPING THE PLANNER LOADED FOR A NAMED RENDER LANE (2026-11-24; the owner
 * approved measuring whether the Director's 35B can stay loaded while renders
 * run, so it can become the Director's primary model).
 *
 * Today every still and clip releases the planner before its model loads (D6,
 * `plannerReleaseFor` in lib/projects/model-residency.ts). This module lets a
 * reviewed list of lanes keep it instead, on the DGX Spark only, under two
 * guardian-owned checks:
 *
 *   1. BEFORE THE LOAD, a projection: MemAvailable now, minus the lane's
 *      largest recorded drop, must leave at least the abort floor plus 2 GiB.
 *      The abort floor is the guardian's free trigger (`HOST_FREE_TRIGGER_GB`,
 *      16 GiB) plus 4. Otherwise the planner is released exactly as today, and
 *      a trace says why in plain words.
 *   2. DURING THE RENDER, a watch: MemAvailable every 250 ms. Below the abort
 *      floor it releases the planner through today's `releasePlannerForRender`
 *      (as the idle reclaim calls it) and the render goes on. A planning pass
 *      writing is never cut off: the watch asks first, does not call the
 *      release under one, and says so at error level in its own words. The
 *      series is traced when the watch ends. It runs only while a kept render
 *      is in flight, and costs nothing otherwise.
 *
 * SHIPPED EMPTY. With `PLANNER_KEEP_FOR_LANES` empty, `plannerKeepLaneFor`
 * answers null before it reads anything, and every load releases the planner
 * exactly as before (tests/planner-keep.test.mjs). A measurement window sets
 * `["klein-base-4b-still"]` in one reviewed line and reverts the same way, or by the slot
 * rollback. No env var, setting or route changes it.
 */

export type PlannerKeepLaneId = "klein-base-4b-still";

export interface PlannerKeepLane {
  readonly id: PlannerKeepLaneId;
  /** What the lane is, in a trace's words. */
  readonly label: string;
  /** The lane's largest recorded drop in MemAvailable from the start of a run to its least, GiB (step 1, reviewed). */
  readonly dropGiB: number;
  readonly evidence: string;
  /** The Workflow Packages the drop was measured on: the lane is these and nothing else. */
  readonly packages: readonly string[];
  /** Whether a release the guardian is about to make is this lane's. */
  matches(render: PlannerReleaseRender, engine: string): boolean;
}

/**
 * THE PACKAGES BEHIND THE 27.0 GiB (review, 2026-11-24). Every one of the 895
 * runs measured is one of these four: 479, 315, 57 and 44 runs, largest drops
 * 25.8, 27.0, 8.5 and 24.8 GiB. Not the engine family: Z-Image Turbo and
 * Z-Image Base load the same engine and were never measured beside the planner,
 * and a legacy render-stage keyframe names no package at all. Pinned here, not
 * read from the still-engine registry, so a package added there later does not
 * join the lane unmeasured.
 */
const KLEIN_BASE_4B_STILL_PACKAGES: readonly string[] = Object.freeze([
  "flux2-klein-base-4b",
  "flux2-klein-base-4b-edit",
  "flux2-klein-base-4b-edit-two-reference",
  "flux2-klein-base-4b-edit-three-reference",
]);

export const PLANNER_KEEP_LANES: Readonly<Record<PlannerKeepLaneId, PlannerKeepLane>> = Object.freeze({
  "klein-base-4b-still": Object.freeze({
    id: "klein-base-4b-still" as const,
    label: "a FLUX.2 klein base 4B still",
    dropGiB: 27.0,
    packages: KLEIN_BASE_4B_STILL_PACKAGES,
    evidence: "Execution-memory receipts of 895 project-keyframe and Lab image runs on the DGX Spark, 2026-11-07..11-23, "
      + "all on the four FLUX.2 klein base 4B packages (z-image engine, planner released): the largest drop from a run's "
      + "MemAvailable before submit to its least was 27.0 GiB; with the planner loaded the machine idles at 89.9 GiB "
      + "available, which leaves 62.9 GiB at that drop. Evidence: the development residency cells of 2026-11-24 (private).",
    /* A still the caller named, on one of the measured packages, loading through prepareEngine: nothing else. */
    matches: (render: PlannerReleaseRender, engine: string) => render.workload === "still"
      && engine === "z-image"
      && typeof render.packageId === "string"
      && KLEIN_BASE_4B_STILL_PACKAGES.includes(render.packageId),
  }),
});

/** THE REVIEWED LIST. Empty is today's release for every load; a window sets ["klein-base-4b-still"] in this one line. */
export const PLANNER_KEEP_FOR_LANES: readonly PlannerKeepLaneId[] = [];

/** Over the guardian's free trigger: the floor the watch releases the planner at. */
export const PLANNER_KEEP_ABORT_OVER_TRIGGER_GIB = 4;
/** Over the abort floor: what the projection must leave before a load to keep the planner. */
export const PLANNER_KEEP_PROJECTION_MARGIN_GIB = 2;
export const PLANNER_KEEP_SAMPLE_MS = 250;
/** How often the watch also asks whether its render is still on the ledger and the planner still loaded. */
const WATCH_CHECK_EVERY = 4;
/** A backstop: a still's longest recorded run was 269 s. */
const WATCH_MAX_MS = 30 * 60_000;
/** After a release the watch could not make (a pass writing, or a refusal), how long before it asks again. */
const RETRY_RELEASE_MS = 5_000;
/** At most this many points of the series go into the trace. */
const TRACE_POINTS = 240;

export interface PlannerKeepDependencies {
  readonly lanes: readonly PlannerKeepLaneId[];
  profileId(): string;
  plannerResident(): Promise<boolean>;
  /** The planning pass writing right now, or null (`planningPassInFlight`). */
  passInFlight(): { readonly id: string; readonly scope: string } | null;
  /** Any GPU work still on the ledger: while there is, the kept planner sits beside a render. */
  gpuWorkOnLedger(): boolean;
  release(render: PlannerReleaseRender): Promise<PlannerReleaseOutcome>;
  now(): number;
  sleep(ms: number): Promise<void>;
}

const DEFAULTS: PlannerKeepDependencies = {
  lanes: PLANNER_KEEP_FOR_LANES,
  profileId: () => currentRuntimePolicy().id,
  plannerResident: () => plannerResident(),
  passInFlight: () => planningPassInFlight(),
  gpuWorkOnLedger: () => listActiveGpuJobs().length > 0,
  /* Today's release, as the idle reclaim calls it (model-residency.ts): a pass in flight is never cut off. */
  release: (render) => releasePlannerForRender(render, () => undefined, { passWaitMs: 0 }),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
};

/** Test seam (tests/planner-keep.test.mjs). Nothing in the product calls it; null restores the defaults. */
let testOverrides: Partial<PlannerKeepDependencies> = {};
export function setPlannerKeepForTests(overrides: Partial<PlannerKeepDependencies> | null): void {
  testOverrides = overrides ?? {};
}

function dependencies(overrides: Partial<PlannerKeepDependencies>): PlannerKeepDependencies {
  return { ...DEFAULTS, ...testOverrides, ...overrides };
}

/**
 * The lane this release belongs to, when that lane is on the reviewed list, or
 * null. Synchronous and read-free when the list is empty: the caller then
 * releases the planner exactly as before. Only on the DGX Spark.
 */
export function plannerKeepLaneFor(
  render: PlannerReleaseRender,
  engine: string,
  overrides: Partial<PlannerKeepDependencies> = {},
): PlannerKeepLane | null {
  const deps = dependencies(overrides);
  if (deps.lanes.length === 0) return null;
  if (deps.profileId() !== "dgx-spark") return null;
  for (const id of deps.lanes) {
    const lane = PLANNER_KEEP_LANES[id];
    if (lane?.matches(render, engine)) return lane;
  }
  return null;
}

export interface PlannerKeepContext {
  /** The guardian's free trigger, GiB (`HOST_FREE_TRIGGER_GB`). */
  readonly freeTriggerGb: number;
  /** The guardian's own host-memory reader (`readHostMemoryPressure`, or a test's). */
  readHostMemory(): HostMemoryPressure;
}

const gib = (value: number): string => `${value.toFixed(1)} GiB`;

/**
 * Keep the planner for this render, or say why not. True: the planner stays
 * loaded and the watch runs until the render ends. False: the caller releases
 * the planner exactly as today (`releasePlannerForRender`).
 */
export async function keepPlannerForRender(
  render: PlannerReleaseRender,
  lane: PlannerKeepLane,
  context: PlannerKeepContext,
  overrides: Partial<PlannerKeepDependencies> = {},
): Promise<boolean> {
  const deps = dependencies(overrides);
  const abortFloorGiB = context.freeTriggerGb + PLANNER_KEEP_ABORT_OVER_TRIGGER_GIB;
  const needGiB = abortFloorGiB + PLANNER_KEEP_PROJECTION_MARGIN_GIB;
  const trace = { projectId: render.projectId ?? null, shotId: render.shotId ?? null, jobId: render.runId ?? null, path: ["model-residency", "planner"] };
  const meta = { lane: lane.id, workload: render.workload, engine: render.engine ?? null, packageId: render.packageId ?? null, dropGiB: lane.dropGiB, abortFloorGiB, needGiB };
  const declined = (why: string, extra: Record<string, unknown> = {}): false => {
    emitTrace({
      source: "model", kind: "planner.keep-declined", level: "info", ...trace,
      message: `The planner brain is released for this ${render.workload} as usual: ${why}`,
      meta: { ...meta, ...extra },
    });
    return false;
  };
  /* Nothing to keep: today's release finds it down and returns. */
  if (!(await deps.plannerResident())) return false;
  const pass = deps.passInFlight();
  if (pass) return declined(`a planning pass (${pass.scope}) is writing, and the watch could not release the planner under it.`, { planningJobId: pass.id });
  const available = context.readHostMemory().availableGb;
  if (available === null) return declined("MemAvailable could not be read, so nothing says the still fits beside it.");
  const leftGiB = available - lane.dropGiB;
  if (leftGiB < needGiB) {
    return declined(
      `${gib(available)} is available, ${lane.label} has taken up to ${gib(lane.dropGiB)}, which would leave ${gib(leftGiB)}, `
        + `under the ${gib(needGiB)} the guardian keeps it for (its abort floor ${gib(abortFloorGiB)} plus ${PLANNER_KEEP_PROJECTION_MARGIN_GIB} GiB).`,
      { availableGiB: available, leftGiB },
    );
  }
  emitTrace({
    source: "model", kind: "planner.keep", level: "info", ...trace,
    message: `The planner brain stays loaded for this ${render.workload} (${lane.id} lane): ${gib(available)} available, up to ${gib(lane.dropGiB)} for ${lane.label}, `
      + `leaving ${gib(leftGiB)}; it is released if MemAvailable falls under ${gib(abortFloorGiB)}.`,
    meta: { ...meta, availableGiB: available, leftGiB },
  });
  startWatch(render, lane, abortFloorGiB, context, deps);
  return true;
}

/* ------------------------------------------------------------- the watch */

interface Watch {
  stop(outcome: string): void;
  readonly done: Promise<void>;
}

let current: Watch | null = null;

/** The watch in flight, if any: for tests, which await it. */
export function plannerKeepWatchInFlight(): Promise<void> | null {
  return current?.done ?? null;
}

const WATCH_WORDS: Readonly<Record<string, string>> = {
  "render-ended": "the render ended with the planner loaded beside it",
  "planner-gone": "the planner brain went down during the render (another release)",
  "max-lifetime": "the watch reached its 30-minute backstop",
  replaced: "the next kept render took over the watch",
};

function startWatch(
  render: PlannerReleaseRender,
  lane: PlannerKeepLane,
  abortFloorGiB: number,
  context: PlannerKeepContext,
  deps: PlannerKeepDependencies,
): void {
  /* One render on the GPU at a time: a new kept render replaces the watch of the one before it. */
  current?.stop("replaced");
  const started = deps.now();
  const series: [number, number | null][] = [];
  const state: { outcome: string | null; released: PlannerReleaseOutcome | null; refusal: string | null; crossed: boolean } = { outcome: null, released: null, refusal: null, crossed: false };
  const trace = { projectId: render.projectId ?? null, shotId: render.shotId ?? null, jobId: render.runId ?? null, path: ["model-residency", "planner"] };

  const run = async (): Promise<void> => {
    let tick = 0;
    let retryAt = 0;
    /* The pass (or the refusal) that last stopped a release, so each is said once, not every 5 s. */
    let blockedBy: string | null = null;
    while (state.outcome === null) {
      await deps.sleep(PLANNER_KEEP_SAMPLE_MS);
      if (state.outcome !== null) break;
      const now = deps.now();
      const available = context.readHostMemory().availableGb;
      series.push([now - started, available]);
      if (available !== null && available < abortFloorGiB) {
        state.crossed = true;
        if (now >= retryAt) {
          /*
           * A PASS WRITING IS NEVER CUT OFF, AND THE RENDER PATH'S RELEASE IS
           * NOT ASKED UNDER ONE (review, 2026-11-24): it would wait, note the
           * queue's render wait, and refuse in a render's words ("not loaded
           * beside it") about a still that is rendering. The watch asks
           * itself and says what is true.
           */
          const pass = deps.passInFlight();
          if (pass) {
            retryAt = now + RETRY_RELEASE_MS;
            if (blockedBy !== `pass:${pass.id}`) {
              blockedBy = `pass:${pass.id}`;
              emitTrace({
                source: "model", kind: "planner.keep-watch", level: "error", ...trace,
                message: `MemAvailable is ${gib(available)}, under the abort floor (${gib(abortFloorGiB)}), beside this ${render.workload}, `
                  + `and the planner could not be released because a planning pass (${pass.scope}) is writing. The render goes on; `
                  + "the planner is released once the pass has finished, if MemAvailable is still under the floor.",
                meta: { lane: lane.id, event: "release-blocked", availableGiB: available, abortFloorGiB, planningJobId: pass.id },
              });
            }
          } else {
            try {
              state.released = await deps.release(render);
              state.outcome = "released";
              break;
            } catch (error) {
              const refusal = error instanceof Error ? error.message : String(error);
              state.refusal = refusal;
              retryAt = now + RETRY_RELEASE_MS;
              if (blockedBy !== `refusal:${refusal}`) {
                blockedBy = `refusal:${refusal}`;
                emitTrace({
                  source: "model", kind: "planner.keep-watch", level: "error", ...trace,
                  message: `MemAvailable is ${gib(available)}, under the abort floor (${gib(abortFloorGiB)}), beside this ${render.workload}, `
                    + `and the planner's release was refused: ${refusal}`,
                  meta: { lane: lane.id, event: "release-refused", availableGiB: available, abortFloorGiB },
                });
              }
            }
          }
        }
      }
      tick += 1;
      if (tick % WATCH_CHECK_EVERY === 0) {
        if (!deps.gpuWorkOnLedger()) state.outcome = "render-ended";
        else if (!(await deps.plannerResident())) state.outcome = "planner-gone";
        else if (now - started >= WATCH_MAX_MS) state.outcome = "max-lifetime";
      }
    }
    const values = series.map(([, value]) => value).filter((value): value is number => value !== null);
    const least = values.length ? Math.min(...values) : null;
    const stride = Math.max(1, Math.ceil(series.length / TRACE_POINTS));
    const points = series
      .filter((_, index) => index % stride === 0 || index === series.length - 1)
      .map(([t, value]) => [t, value === null ? null : Math.round(value * 100) / 100]);
    const outcome = state.outcome ?? "stopped";
    /* A floor crossed and never released is not an info line, whatever ended the watch. */
    const unreleased = state.crossed && outcome !== "released";
    const what = outcome === "released"
      ? `MemAvailable fell under the abort floor (${gib(abortFloorGiB)}), so the planner brain was released through the usual release (${state.released?.action ?? "unknown"}); the render went on`
      : WATCH_WORDS[outcome] ?? outcome;
    emitTrace({
      source: "model", kind: "planner.keep-watch", level: outcome === "released" ? "warn" : unreleased ? "error" : "info", ...trace,
      message: `Planner kept for this ${render.workload} (${lane.id} lane): ${what}. `
        + `${series.length} samples every ${PLANNER_KEEP_SAMPLE_MS} ms; least MemAvailable ${least === null ? "unreadable" : gib(least)}.`
        + (unreleased ? ` MemAvailable fell under the abort floor (${gib(abortFloorGiB)}) and the planner was not released${state.refusal ? ` (refused: ${state.refusal})` : " (a planning pass was writing)"}.` : ""),
      meta: {
        lane: lane.id, outcome, abortFloorGiB, samples: series.length, sampleMs: PLANNER_KEEP_SAMPLE_MS,
        leastAvailableGiB: least, crossedFloor: state.crossed, released: state.released?.action ?? null,
        releaseRefusal: state.refusal, series: points,
      },
    });
  };

  const stop = (why: string): void => {
    if (state.outcome === null) state.outcome = why;
  };
  const tracked: Watch = {
    stop,
    done: run()
      .catch((error) => {
        emitTrace({
          source: "model", kind: "planner.keep-watch", level: "error", ...trace,
          message: `The planner keep watch failed: ${error instanceof Error ? error.message : String(error)}`,
          meta: { lane: lane.id },
        });
      })
      .finally(() => {
        if (current === tracked) current = null;
      }),
  };
  current = tracked;
}
