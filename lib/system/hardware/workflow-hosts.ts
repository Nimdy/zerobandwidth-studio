import WORKFLOW_HOSTS from "./workflow-hosts.json" with { type: "json" };

/**
 * WHICH MACHINE RUNS EACH WORKFLOW PACKAGE (#165, owner 2026-09-14: "now we
 * can have two clean setups... this way we can test them and know if dgx
 * configs are being respected vs the 5090 machines").
 *
 * `workflow-hosts.json` is the one declaration. A package listed there runs
 * only on its named first-party hardware profiles; a package not listed runs on
 * every machine. Every hardware gate (a saved choice, admission, the worker's
 * last door), every picker's offer, every default and Doctor's model check
 * reads it, so the DGX Spark setup and the 5090 setup are two declared sets
 * rather than a rule repeated in each feature. Client-safe: plain data.
 */

export type WorkflowHostProfile = "rtx5090" | "dgx-spark" | "generic-nvidia";

export const WORKFLOW_HOST_LABELS: Readonly<Record<WorkflowHostProfile, string>> = Object.freeze({
  "rtx5090": "the RTX 5090",
  "dgx-spark": "the DGX Spark",
  "generic-nvidia": "a generic NVIDIA machine",
});

interface WorkflowHostEntry {
  readonly template: string;
  readonly profiles: readonly WorkflowHostProfile[];
  readonly why: string;
  /**
   * Why ANOTHER machine refuses it, in one clause, when that is not "its
   * weights are not there" (2026-09-28). The Qwen packages are scoped off the
   * DGX Spark by the owner's decision while their weights sit installed there;
   * saying "where its weights are installed, and this machine is not" on the
   * Spark read as "the wiring thinks it's on the 5090".
   */
  readonly offHost?: string;
}

const ENTRIES = (WORKFLOW_HOSTS as { packages: Record<string, WorkflowHostEntry> }).packages;

/** The declared machines for a package, or null when every machine runs it. */
export function workflowPackageHosts(packageId: string): readonly WorkflowHostProfile[] | null {
  return Object.hasOwn(ENTRIES, packageId) ? ENTRIES[packageId].profiles : null;
}

export function workflowPackageRunsOn(packageId: string, hardwareProfileId: string | null | undefined): boolean {
  const hosts = workflowPackageHosts(packageId);
  return hosts === null || (typeof hardwareProfileId === "string" && (hosts as readonly string[]).includes(hardwareProfileId));
}

/** Every package scoped to particular machines, with its template and reason. */
export function scopedWorkflowPackages(): readonly (WorkflowHostEntry & { readonly packageId: string })[] {
  return Object.entries(ENTRIES).map(([packageId, entry]) => ({ packageId, ...entry }));
}

/**
 * Why this machine cannot run every one of these packages, or null when it
 * can. `what` names the choice in the artist's words ("FLUX.2 klein"); the
 * message names the machine that can.
 */
export function workflowPackagesHostRefusal(
  what: string,
  packageIds: readonly string[],
  hardwareProfileId: string | null | undefined,
): string | null {
  const blocked = packageIds.find((packageId) => !workflowPackageRunsOn(packageId, hardwareProfileId));
  if (!blocked) return null;
  const where = (workflowPackageHosts(blocked) ?? []).map((profile) => WORKFLOW_HOST_LABELS[profile]).join(" or ");
  const offHost = ENTRIES[blocked]?.offHost;
  return offHost
    ? `"${what}" runs only on ${where}: ${offHost}.`
    : `"${what}" runs only on ${where}, where its weights are installed, and this machine is not.`;
}
