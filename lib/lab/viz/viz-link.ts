import { parseBenchMoment, type BenchMoment } from "@/lib/lab/viz/bench-clock";

/**
 * THE VISUALIZE DEEP LINK (pure, client-safe):
 *
 *   /rnd?tab=visualize&run=<id>&partner=<id>&t=make:123.4
 *   /rnd?tab=visualize&run=<id>&t=play:57
 *   /rnd?tab=visualize&run=<id>&p=stage1.4.deaf.15
 *                                            the Prism, at stage 1's step 5 (0-based 4),
 *                                            arm DEAF, latent frame 15
 *   /rnd?tab=visualize&project=<id>          Film mode on one film
 *   /rnd?tab=visualize&mode=film             Film mode, choosing a film
 *   /rnd?tab=visualize&mode=machine          Machine mode (also &machine=1)
 *   /rnd?tab=visualize&mode=machine&view=pool&window=run:<id>
 *                                            Machine mode's Pool on one window
 *                                            (`window=log:<file>` for a whole
 *                                            memwatch log; no window: the last
 *                                            render with a flight record)
 *
 * `t` is one moment of the one clock: seconds of ComfyUI compute in MAKE, or
 * a film frame in PLAY. `partner` names a second Run for the Twin view (plan
 * step 5, not built); it is carried so a link made today keeps it. A
 * `project` opens Film mode (Visualize v2): the whole film on its song.
 * Machine mode (v2 row 22) is the Spark's own records of its memory deaths;
 * a `project` still opens Film mode when both are given.
 * `p` opens a take with Prism taps on its Prism view at one stage, step
 * (0-based, as the route names it), arm and latent frame; the take's own answer
 * decides whether that step exists, and a link naming one it did not record
 * opens on its first step. Only a take's link carries `p`.
 */

export type VisualizeMode = "take" | "film" | "machine";
/** Machine mode's two views: the kernel's OOM deaths (row 22) and the Pool (row 12). */
export type MachineView = "deaths" | "pool";

export interface VisualizeLink {
  readonly runId: string | null;
  readonly partnerId: string | null;
  readonly moment: BenchMoment | null;
  readonly projectId?: string | null;
  readonly mode?: VisualizeMode;
  /** Machine mode only: which view, and the Pool's window. */
  readonly machineView?: MachineView;
  readonly poolWindow?: string | null;
  readonly prism?: PrismLink | null;
}

/** A Prism view's place: the stage label, the step (0-based), the arm and the latent frame. */
export interface PrismLink {
  readonly stage: string;
  readonly step: number;
  readonly arm: string;
  readonly latentFrame: number;
}

const PRISM_LINK = /^(stage\d{1,2})\.(\d{1,3})\.([a-z]{1,32})\.(\d{1,3})$/;

export function parsePrismLink(value: unknown): PrismLink | null {
  const text = first(value);
  const match = typeof text === "string" ? PRISM_LINK.exec(text) : null;
  return match ? { stage: match[1], step: Number(match[2]), arm: match[3], latentFrame: Number(match[4]) } : null;
}

export function formatPrismLink(link: PrismLink): string {
  return `${link.stage}.${link.step}.${link.arm}.${link.latentFrame}`;
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/* Project ids are UUIDs in the cockpit; scratch and test projects use short slugs. Nothing else reaches the page. */
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
/* The Pool's window: one Run's span, or one whole memwatch log by its file name (the route's own shape). */
export const POOL_WINDOW_ID = /^(?:run:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|log:[a-z0-9][a-z0-9._-]{0,63}\.log)$/i;

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function runId(value: unknown): string | null {
  const text = first(value);
  return typeof text === "string" && RUN_ID.test(text) ? text.toLowerCase() : null;
}

function projectId(value: unknown): string | null {
  const text = first(value);
  return typeof text === "string" && PROJECT_ID.test(text) ? text : null;
}

function poolWindow(value: unknown): string | null {
  const text = first(value);
  return typeof text === "string" && POOL_WINDOW_ID.test(text) ? text : null;
}

export function parseVisualizeLink(params: { readonly run?: unknown; readonly partner?: unknown; readonly t?: unknown; readonly project?: unknown; readonly mode?: unknown; readonly machine?: unknown; readonly view?: unknown; readonly window?: unknown; readonly p?: unknown }): VisualizeLink {
  const project = projectId(params.project);
  const run = runId(params.run);
  const mode = first(params.mode);
  const resolved: VisualizeMode = project || mode === "film" ? "film" : mode === "machine" || first(params.machine) === "1" ? "machine" : "take";
  const pool = resolved === "machine" && first(params.view) === "pool";
  return {
    runId: run,
    partnerId: runId(params.partner),
    moment: parseBenchMoment(first(params.t)),
    projectId: project,
    mode: resolved,
    ...(resolved === "machine" ? { machineView: pool ? "pool" as const : "deaths" as const, poolWindow: pool ? poolWindow(params.window) : null } : {}),
    /* Only a take's link can name a Prism place; a link without one carries no key for it. */
    ...(resolved === "take" && run && parsePrismLink(params.p) ? { prism: parsePrismLink(params.p) } : {}),
  };
}

export function visualizeHref(link: { readonly runId?: string | null; readonly partnerId?: string | null; readonly moment?: string | null; readonly projectId?: string | null; readonly mode?: VisualizeMode; readonly machineView?: MachineView; readonly poolWindow?: string | null; readonly prism?: string | null }): string {
  const params = new URLSearchParams({ tab: "visualize" });
  if (link.mode === "machine" && !link.projectId) {
    params.set("mode", "machine");
    if (link.machineView === "pool") {
      params.set("view", "pool");
      if (link.poolWindow && POOL_WINDOW_ID.test(link.poolWindow)) params.set("window", link.poolWindow);
    }
    return `/rnd?${params.toString().replace(/%3A/g, ":")}`;
  }
  if (link.mode === "film" || link.projectId) {
    if (link.projectId) params.set("project", link.projectId);
    else params.set("mode", "film");
    return `/rnd?${params.toString()}`;
  }
  if (link.runId) params.set("run", link.runId);
  if (link.partnerId) params.set("partner", link.partnerId);
  if (link.moment) params.set("t", link.moment);
  if (link.runId && link.prism) params.set("p", link.prism);
  return `/rnd?${params.toString().replace(/%3A/g, ":")}`;
}
