/**
 * THE GPU WORKER'S ONE PROCESS-WIDE HOST (#83).
 *
 * Next dev re-evaluates a server module in the SAME process whenever a file it
 * imports changes, and the instrumentation bundle holds its own copy besides.
 * `render-job-server` kept its worker state in module-level variables --
 * `moduleGeneration` and `running` -- so every copy had its own, and the
 * failure that produced is the opposite of the one #83 predicted:
 *
 *   A copy bumps the authoritative generation at most ONCE. After a hot
 *   reload the old copy is not a rival worker; it is INERT. Asked to work, it
 *   skips the bump, sets `running`, calls the loop with its stale generation,
 *   and the loop's `while` is false on its first evaluation. It returns having
 *   started nothing and reported nothing. Because the loop is started on
 *   demand rather than running forever, an enqueue that reached a stale copy
 *   left the job sitting `queued` with no worker at all. A silent stall.
 *
 * So the state lives on `globalThis`, the HMR-safe singleton this tree already
 * uses for the Director heartbeat and the direct-heavy watcher, and it holds
 * three things:
 *
 *   generation          the authoritative generation this process's loop runs
 *                       under, mirrored from `cockpit_worker_instances`;
 *   runningGeneration   which generation's loop is currently running, or null
 *                       when the queue drained and the loop went idle;
 *   ensure              the current code revision's `ensure`, so an old copy
 *                       whose reference was captured in some other module's
 *                       dependency table delegates instead of running old code.
 *
 * THE SUPERSEDE. In development, the compiler binds a revision to the worker's
 * built dependency closure. An equal revision loaded through a cold route keeps
 * the current owner; a late older bundle cannot undo a newer build. Changed
 * code bumps the generation -- exactly what a
 * server restart does, "a generation bump with extra steps" -- which retires
 * the previous loop at its next generation check through the fences that
 * already exist (`heartbeatJob`, `ownsActiveJobLease`, `updateJobStrict` all
 * carry the authoritative generation), and starts a loop holding the new
 * copy's bindings. An absent/uninjected token conservatively keeps the original
 * per-evaluation supersession policy. Production starts as before, from
 * instrumentation, without development supersession.
 *
 * WHAT A RETIRING LOOP DOES WITH A JOB IN FLIGHT is unchanged and was settled
 * in `docs/SIZE_ISSUE_83_WORKER_SUPERSEDE.md`: before the ComfyUI POST it
 * releases the slot; after the durable submission boundary it stops renewing
 * and keeps the slot, and the successor reclaims that same job by its durable
 * prompt id once the 30s lease lapses. The two loops overlap for at most one
 * iteration and cannot both write, because the old one fails every fenced
 * write.
 *
 * TWO TRACES OR NONE. `gpu-worker.supersede` proves the NEW copy took over;
 * it never proves the OLD loop died -- that loop only notices at its next
 * check. `gpu-worker.retired` is emitted by the loop that noticed, so "did my
 * change take effect" has both halves of its answer. One without the other is
 * the "looks identical" trap #83 exists to close.
 *
 * Pure: every dependency is injected, so the whole protocol is tested without
 * sqlite, a queue or a GPU. The sizing that settled the four points the issue
 * named is `docs/SIZE_ISSUE_83_WORKER_SUPERSEDE.md`.
 */

export interface GpuWorkerHostState {
  readonly version: number;
  generation: number | null;
  runningGeneration: number | null;
  ensure: (() => void) | null;
  /** How many times a hot reload superseded the loop in this process. */
  supersedes: number;
  lastSupersedeAt: string | null;
  lastRetiredAt: string | null;
  /** Compile-bound code identity; optional for a host already alive before this change. */
  revision?: string | null;
}

export const GPU_WORKER_HOST_VERSION = 1;

export function blankGpuWorkerHostState(): GpuWorkerHostState {
  return {
    version: GPU_WORKER_HOST_VERSION,
    generation: null,
    runningGeneration: null,
    ensure: null,
    supersedes: 0,
    lastSupersedeAt: null,
    lastRetiredAt: null,
  };
}

export interface GpuWorkerHostDependencies {
  /** Bump and persist the authoritative generation; returns the new one. */
  boot(): number;
  /** Read the authoritative generation. */
  current(): number;
  /** One worker iteration under `generation`; "idle" ends the loop. */
  iterate(generation: number): Promise<"worked" | "waiting" | "idle">;
  /** Called before a loop starts (the ComfyUI trace bridge, today). */
  onStart(): void;
  trace(event: { kind: string; message: string; meta: Record<string, unknown> }): void;
  deadLetter(site: string, error: unknown): void;
  now(): string;
  isProduction(): boolean;
  /** This module copy's owner id, for the traces. */
  owner: string;
  /** Emitted by the dev compiler, never derived from mutable disk at runtime. */
  revision?: string;
}

export type GpuWorkerAdoptReason = "boot" | "module-evaluated" | "generation-moved";

export interface GpuWorkerHost {
  /** Run the LATEST copy's ensure: boot or adopt if needed, then start if idle. */
  ensure(): void;
  /** This copy's ensure, undelegated. Exposed for the host's own tests. */
  ensureThisCopy(): void;
  /** Register compiled code; only a newer different revision supersedes in development. */
  register(): { superseded: boolean; generation: number | null };
  status(): {
    generation: number | null;
    running: boolean;
    runningGeneration: number | null;
    supersedes: number;
    lastSupersedeAt: string | null;
    lastRetiredAt: string | null;
    revision: string | null;
  };
}

export function createGpuWorkerHost(
  state: GpuWorkerHostState,
  deps: GpuWorkerHostDependencies,
): GpuWorkerHost {
  async function loop(generation: number): Promise<void> {
    let outcome: "idle" | "retired" = "retired";
    while (deps.current() === generation) {
      const result = await deps.iterate(generation);
      if (result === "idle") { outcome = "idle"; break; }
    }
    if (outcome === "retired") {
      state.lastRetiredAt = deps.now();
      deps.trace({
        kind: "gpu-worker.retired",
        message: `GPU worker generation ${generation} retired; generation ${deps.current()} owns the queue now`,
        meta: { generation, current: deps.current(), owner: deps.owner },
      });
    }
  }

  function start(generation: number): boolean {
    if (state.runningGeneration === generation) return false;
    state.runningGeneration = generation;
    deps.onStart();
    void loop(generation)
      .catch((error) => deps.deadLetter("gpu-worker.loop", error))
      .finally(() => {
        /* Compare-and-clear: a successor may own the flag by now. */
        if (state.runningGeneration === generation) state.runningGeneration = null;
      });
    return true;
  }

  function adopt(reason: GpuWorkerAdoptReason): number {
    const from = state.generation;
    const to = deps.boot();
    state.generation = to;
    if (reason === "boot") {
      deps.trace({
        kind: "gpu-worker.boot",
        message: `GPU worker booted at generation ${to}`,
        meta: { generation: to, owner: deps.owner },
      });
    } else {
      state.supersedes += 1;
      state.lastSupersedeAt = deps.now();
      deps.trace({
        kind: "gpu-worker.supersede",
        message: reason === "module-evaluated"
          ? `GPU worker superseded: a reloaded module took over at generation ${to} (was ${from})`
          : `GPU worker superseded: the authoritative generation moved past ${from}; this process took over at ${to}`,
        meta: { from, to, reason, owner: deps.owner },
      });
    }
    return to;
  }

  function ensureThisCopy(): void {
    let generation = state.generation;
    if (generation == null) generation = adopt("boot");
    else if (deps.current() !== generation) generation = adopt("generation-moved");
    start(generation);
  }

  function register(): { superseded: boolean; generation: number | null } {
    const previous = state.ensure;
    const incoming = compiledRevision(deps.revision);
    const current = compiledRevision(state.revision);
    if (previous && !deps.isProduction() && incoming && current) {
      if (incoming.at < current.at || incoming.sha256 === current.sha256) {
        // Keep the established closure and owner even after it goes idle.
        // Obsolete bundles cannot undo a newer compile; a freshly compiled
        // source revert has a newer timestamp and can intentionally take over.
        if (incoming.at > current.at) state.revision = deps.revision!;
        return { superseded: false, generation: state.generation };
      }
    }
    state.ensure = ensureThisCopy;
    state.revision = incoming ? deps.revision! : null;
    if (previous && !deps.isProduction()) {
      const generation = adopt("module-evaluated");
      start(generation);
      return { superseded: true, generation };
    }
    return { superseded: false, generation: state.generation };
  }

  return {
    ensure: () => (state.ensure ?? ensureThisCopy)(),
    ensureThisCopy,
    register,
    status: () => ({
      generation: state.generation,
      running: state.runningGeneration != null,
      runningGeneration: state.runningGeneration,
      supersedes: state.supersedes,
      lastSupersedeAt: state.lastSupersedeAt,
      lastRetiredAt: state.lastRetiredAt,
      revision: state.revision ?? null,
    }),
  };
}

function compiledRevision(value: string | null | undefined): { at: number; sha256: string } | null {
  const match = typeof value === "string" && /^v1:([0-9]+):([a-f0-9]{64})$/.exec(value);
  if (!match) return null;
  const at = Number(match[1]);
  return Number.isSafeInteger(at) && at > 0 ? { at, sha256: match[2] } : null;
}

/** The process-wide host state, HMR-safe like the Director heartbeat's. */
export function gpuWorkerHostState(): GpuWorkerHostState {
  const g = globalThis as typeof globalThis & { __zerobandwidthGpuWorkerHostV1?: GpuWorkerHostState };
  if (!g.__zerobandwidthGpuWorkerHostV1 || g.__zerobandwidthGpuWorkerHostV1.version !== GPU_WORKER_HOST_VERSION) {
    g.__zerobandwidthGpuWorkerHostV1 = blankGpuWorkerHostState();
  }
  return g.__zerobandwidthGpuWorkerHostV1;
}
