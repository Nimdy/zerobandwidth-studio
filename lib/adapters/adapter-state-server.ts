import "server-only";

import { adapterLoraName, type AdapterRecord, type AdapterState } from "@/lib/adapters/adapter-registry";
import { AdapterStateError, setAdapterState } from "@/lib/adapters/adapter-store";
import { listActiveWorkflowPackageJobs } from "@/lib/projects/gpu-job-store";

/**
 * MOVING AN ADAPTER'S STATE: `PATCH /api/adapters/<sha256>` (2026-09-28,
 * #181 Phase 3).
 *
 * REVOKED IS REFUSED WHILE A RUN THAT NAMES THE ADAPTER IS STILL ACTIVE.
 * Compile refuses a revoked adapter, and the worker recompiles a Run's
 * payload whenever it picks the Run up again; a Run already submitted to
 * ComfyUI when its adapter was revoked could then not be reconstructed after
 * a restart, and the worker would HOLD it rather than guess, a row nothing
 * clears. So an adapter is retired first (no new Run may name it, the ones
 * admitted finish), and revoked once none of its Runs is admitting, queued,
 * claimed or running. Every other allowed move is immediate.
 */
export interface AdapterStateDependencies {
  activeJobs(): readonly { readonly id: string; readonly payload: unknown }[];
}

const DEFAULTS: AdapterStateDependencies = {
  activeJobs: listActiveWorkflowPackageJobs,
};

function namesAdapter(payload: unknown, loraName: string): boolean {
  const bindings = (payload as { bindings?: unknown } | null)?.bindings;
  return Array.isArray(bindings) && bindings.some((binding) =>
    binding !== null && typeof binding === "object" && (binding as { value?: unknown }).value === loraName);
}

export function changeAdapterState(
  sha256: string,
  next: AdapterState,
  reason: string,
  overrides: Partial<AdapterStateDependencies> = {},
): AdapterRecord {
  const dependencies = { ...DEFAULTS, ...overrides };
  if (next === "revoked" && /^[a-f0-9]{64}$/.test(sha256)) {
    const loraName = adapterLoraName(sha256);
    const active = dependencies.activeJobs().filter((job) => namesAdapter(job.payload, loraName));
    if (active.length > 0) {
      throw new AdapterStateError(
        `${active.length} Run(s) naming this adapter are still active (${active.slice(0, 4).map((job) => job.id.slice(0, 8)).join(", ")}). Retire it now (no new Run may name it) and revoke it once they settle; a Run revoked under its own feet could not be rebuilt after a restart.`,
        409,
      );
    }
  }
  return setAdapterState(sha256, next, reason);
}
