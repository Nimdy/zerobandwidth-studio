/**
 * WHAT THE LAB'S QUEUE DRAWER SAYS, computed from `GET /api/queue`.
 *
 * Pure and client-safe, so the sentence the drawer shows is tested as a value.
 * Three rules it inherits from AGENTS.md rather than inventing:
 *
 *  - "empty" is an assertion about the GPU only when ComfyUI answered. An
 *    unreachable ComfyUI reads `unknown`, never `idle` (queue-admin's
 *    `comfyReachable`).
 *  - A Director planning pass is `jobClass: "cpu"`. It is listed so a person
 *    sees it before a sync, but it is NOT the card: a runner waiting for the
 *    card must ignore it, and so does this summary.
 *  - A Lab run is an ordinary ledger row (`resourceType: "lab-run"`), queued
 *    behind whatever production work is ahead of it, never beside it.
 *  - A running Lab LADDER is a GPU row of its own (`resourceType:
 *    "lab-ladder"`), listed even between two cells when no Run of it is in
 *    the ledger, because a sync in that gap cuts the ladder off.
 *  - An Upscale or Video -> Video CHAIN is not always a ledger row of a Run:
 *    between two windows (cutting the next) and while it writes its CPU
 *    master it has none. Since 2026-09-26 `/api/queue` lists every running
 *    chain as a row of its own (`resourceType: "lab-chain"`, "gpu" while
 *    windows are ahead, "cpu" through its join and master), so a sync check
 *    that reads only `/api/queue` sees it. The drawer still reads
 *    `GET /api/lab/chains?running=1` for each chain's step and window count;
 *    a chain is counted once, whichever of the two named it.
 */

/** A running Lab tool chain, as the drawer lists it. */
export interface LabQueueChain {
  readonly chainId: string;
  readonly label: string;
  readonly step: string;
  readonly stalled: boolean;
  readonly windowsDone: number;
  readonly windowCount: number;
}

export interface LabQueueItem {
  readonly jobId?: string;
  readonly promptId?: string;
  readonly kind: string;
  readonly status: string;
  readonly stopRequested?: boolean;
  readonly projectId?: string;
  readonly resourceType?: string;
  readonly resourceId?: string;
  readonly shotLabel?: string;
  readonly createdAt?: string;
  readonly jobClass?: "gpu" | "cpu";
  readonly stage?: string;
  readonly waiting?: string;
}

export interface LabQueueSnapshot {
  readonly items: readonly LabQueueItem[];
  readonly comfyReachable: boolean;
}

export type LabCardState = "busy" | "idle" | "unknown";

export interface LabQueueSummary {
  readonly card: LabCardState;
  /** One sentence, as the drawer's closed line reads. */
  readonly headline: string;
  readonly lab: readonly LabQueueItem[];
  readonly production: readonly LabQueueItem[];
  readonly cpu: readonly LabQueueItem[];
  readonly chains: readonly LabQueueChain[];
}

const ACTIVE = new Set(["running", "claimed"]);

export function isLabQueueItem(item: LabQueueItem): boolean {
  return item.resourceType === "lab-run" || item.resourceType === "lab-ladder" || item.resourceType === "lab-chain";
}

export function isLabLadderQueueItem(item: LabQueueItem): boolean {
  return item.resourceType === "lab-ladder";
}

export function isLabChainQueueItem(item: LabQueueItem): boolean {
  return item.resourceType === "lab-chain";
}

export function summarizeLabQueue(snapshot: LabQueueSnapshot | null, chains: readonly LabQueueChain[] = []): LabQueueSummary {
  if (!snapshot) {
    return { card: "unknown", headline: "Queue not read yet.", lab: [], production: [], cpu: [], chains };
  }
  /* A chain in its CPU join or master is not a planning pass: it is listed with the Lab rows, and never makes the card busy. */
  const cpu = snapshot.items.filter((item) => item.jobClass === "cpu" && !isLabChainQueueItem(item));
  const cpuChains = snapshot.items.filter((item) => item.jobClass === "cpu" && isLabChainQueueItem(item));
  const gpu = snapshot.items.filter((item) => item.jobClass !== "cpu");
  const lab = [...gpu.filter(isLabQueueItem), ...cpuChains];
  const production = gpu.filter((item) => !isLabQueueItem(item));
  const running = gpu.filter((item) => ACTIVE.has(item.status)).length;
  const waiting = gpu.length - running;
  const card: LabCardState = gpu.length > 0 ? "busy" : snapshot.comfyReachable ? "idle" : "unknown";
  const parts: string[] = [];
  if (card === "unknown") {
    parts.push("ComfyUI did not answer, so the card's state is unknown");
  } else if (card === "idle") {
    parts.push("GPU idle");
  } else {
    parts.push(`GPU busy: ${running} running, ${waiting} waiting`);
  }
  const ladders = lab.filter(isLabLadderQueueItem).length;
  const chainIds = new Set([...lab.filter(isLabChainQueueItem).map((item) => item.jobId ?? item.resourceId ?? ""), ...chains.map((chain) => chain.chainId)]);
  const runs = lab.length - ladders - lab.filter(isLabChainQueueItem).length;
  if (ladders > 0) parts.push(`${ladders} Lab ladder${ladders === 1 ? "" : "s"} running`);
  if (runs > 0) parts.push(`${runs} Lab run${runs === 1 ? "" : "s"}`);
  /* A training run is listed with the production rows but named for what it is: it holds the GPU for hours (issue #181). */
  const training = production.filter((item) => item.resourceType === "training-run").length;
  const jobs = production.length - training;
  if (training > 0) parts.push(`${training} training run${training === 1 ? "" : "s"} (holds the GPU for hours; do not sync)`);
  if (jobs > 0) parts.push(`${jobs} production job${jobs === 1 ? "" : "s"}`);
  if (cpu.length > 0) parts.push(`${cpu.length} planning pass${cpu.length === 1 ? "" : "es"} (CPU, not the card)`);
  if (chainIds.size > 0) parts.push(`${chainIds.size} Lab chain${chainIds.size === 1 ? "" : "s"} running (do not sync)`);
  return { card, headline: parts.join(" · "), lab, production, cpu, chains };
}
