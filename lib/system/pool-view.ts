import type { MachineFloors, MachineRunView } from "@/lib/system/machine-view";
import type { PoolLogLine, PoolSelftest, PoolSeries } from "@/lib/system/pool-ledger";

/**
 * THE POOL'S VIEW (pure, client-safe): what `GET /api/system/host-logs/pool`
 * answers, and the words of its one hypothesis card.
 *
 * Every number says which writer made it:
 *
 *   flight     a prompt's flight seal: the torch allocator series the status
 *              polls sampled, and ComfyUI's own log lines (model loads,
 *              sampler bars), kept when the prompt settled (since
 *              2026-09-27 19:20Z on this Spark)
 *   memwatch   the hand-run sampler's lines (MemAvailable, ComfyUI's VmRSS),
 *              every 2 s, only for the windows it was run in
 *   telemetry  a Run's MemAvailable read just before its submission, and the
 *              lowest a status poll saw (with no time)
 *   ledger     the Run rows and planning passes whose spans meet the window
 *   journal    ComfyUI's lives and the kernel's kills, from the journal import
 *   this build MemTotal as this host reads it now (no record carries it), and
 *              the Spark profile's floors as this build computes them
 */

export interface PoolTotal {
  /** MemTotal in MiB, or null when there is none to close against. */
  readonly mb: number | null;
  readonly source: "this-host-now" | null;
  readonly readAt: string | null;
  readonly detail: string;
}

export interface PoolWindowChoice {
  /** `run:<id>` for one Run's span, `log:<file>` for a whole memwatch log. */
  readonly id: string;
  readonly kind: "run" | "log";
  readonly startAt: string;
  readonly endAt: string;
  readonly runId: string | null;
  readonly runKind: string | null;
  readonly stage: string | null;
  readonly packageId: string | null;
  readonly status: string | null;
  readonly memoryMode: string | null;
  readonly sourceName: string | null;
  /** Which recorded series meet this window. */
  readonly torch: boolean;
  readonly memwatch: boolean;
}

export interface PoolRunLane {
  readonly run: MachineRunView;
  /** When the MemAvailable-at-submission reading was taken (it is read just before the POST), and which field says so. */
  readonly readingAt: string | null;
  readonly readingField: string | null;
}

export interface PoolPlanningLane {
  readonly id: string;
  readonly stage: string;
  readonly status: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PoolLifeLane {
  readonly index: number;
  readonly label: string | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly end: string;
}

export interface PoolKillMark {
  readonly index: number;
  readonly at: string;
  readonly comfy: boolean;
  readonly comm: string | null;
  readonly pid: number | null;
}

export interface PoolSwitchMark {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly reason: string;
  readonly issuedAt: string;
  readonly closedAt: string | null;
}

export interface PoolSealLog {
  readonly promptId: string;
  readonly lines: readonly PoolLogLine[];
  readonly basis: string | null;
}

export interface PoolWindowData {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly series: readonly PoolSeries[];
  /** ComfyUI's own log lines from the seals that meet the window (model classes and numbers only). */
  readonly logs: readonly PoolSealLog[];
  readonly runs: readonly PoolRunLane[];
  readonly planning: readonly PoolPlanningLane[];
  readonly lives: readonly PoolLifeLane[];
  readonly kills: readonly PoolKillMark[];
  readonly switches: readonly PoolSwitchMark[];
  /** A reading on record larger than MemTotal: the total is refused for this window (null when none). */
  readonly totalRefusal: string | null;
}

export interface PoolModeStats {
  /** The ComfyUI life's label (studio, d0, ...) the samples fall inside, by time; null when none does. */
  readonly mode: string | null;
  readonly samples: number;
  readonly rssMedianMb: number | null;
  readonly rssMaxMb: number | null;
  /** Samples where VmRSS plus MemAvailable passed MemTotal, and by how much at most. */
  readonly openSamples: number;
  readonly maxOverlapMb: number | null;
  /** MemTotal minus VmRSS minus MemAvailable, where it is not negative. */
  readonly unattributedMedianMb: number | null;
  readonly sources: readonly string[];
}

export interface PoolHypothesisEvidence {
  /** How many of the most recent flight records were read for it. */
  readonly sealsRead: number;
  readonly sealsOnRecord: number;
  /** LTX's text encoder loads ComfyUI logged, found by the exact class name. */
  readonly teClass: string;
  readonly teLoads: number;
  readonly teLoadedMb: readonly number[];
  /** Each flight record's largest torch reserved, as a median across them. */
  readonly torchReservedPeakMedianMb: number | null;
  readonly torchPeaksRead: number;
  readonly byMode: readonly PoolModeStats[];
  /** Does any window on record hold the torch series and VmRSS at once? */
  readonly bothInOneWindow: boolean;
  readonly firstTorchAt: string | null;
  readonly lastMemwatchAt: string | null;
}

export interface PoolView {
  readonly generatedAt: string;
  readonly selftest: PoolSelftest;
  readonly total: PoolTotal;
  readonly floors: MachineFloors;
  /** The journal's own offset, for printing times; null when the stamps disagree. */
  readonly offsetMinutes: number | null;
  readonly windows: readonly PoolWindowChoice[];
  readonly defaultWindowId: string | null;
  /** The window asked for (or the default), and why another was not read. */
  readonly window: PoolWindowData | null;
  readonly windowRefusal: string | null;
  readonly hypothesis: PoolHypothesisEvidence;
  /** What the record does not hold, in plain words. */
  readonly unrecorded: readonly string[];
}

/* -------------------------------------------------------------- hypothesis */

export interface PoolHypothesisCard {
  readonly question: string;
  readonly status: "hypothesis";
  readonly forEvidence: readonly string[];
  readonly againstEvidence: readonly string[];
  readonly wouldSettle: readonly string[];
}

function gib(mb: number): string {
  return `${(mb / 1024).toFixed(1)} GiB`;
}

/**
 * How close two medians must be for the card to call them alike: within this
 * fraction of the larger. Declared, not fitted: the RIG doc's one same-window
 * comparison (41.0 GiB unattributed under studio against 44.0 GiB of torch
 * reserved peaks) is 7% apart; the Spark's pooled studio samples (the 4K
 * upscale chain dominates them) read 69.8 against 43.3, 38% apart, and are
 * printed as two numbers that differ, never as a resemblance.
 */
export const POOL_RESEMBLANCE_TOLERANCE = 0.1;

/** Two medians side by side: "within X GiB of each other" when inside the declared tolerance, else how far apart. Never a match. */
export function poolMedianComparison(aMb: number, bMb: number): { readonly alike: boolean; readonly apartMb: number; readonly text: string } {
  const apartMb = Math.abs(aMb - bMb);
  const larger = Math.max(Math.abs(aMb), Math.abs(bMb));
  const alike = larger > 0 && apartMb <= POOL_RESEMBLANCE_TOLERANCE * larger;
  const tolerance = `${Math.round(POOL_RESEMBLANCE_TOLERANCE * 100)}% of the larger`;
  return {
    alike,
    apartMb,
    text: alike
      ? `they are ${gib(apartMb)} apart, inside this card's declared tolerance (${tolerance}): a resemblance, measured on different Runs in different windows, not a match`
      : `they differ by ${gib(apartMb)}, more than this card's declared tolerance for calling two medians alike (${tolerance})`,
  };
}

function mbList(values: readonly number[]): string {
  const distinct = [...new Set(values.map((value) => value.toFixed(2)))];
  if (distinct.length === 0) return "no size";
  if (distinct.length === 1) return `${Number(distinct[0]).toLocaleString("en-US", { minimumFractionDigits: 2 })} MB`;
  const sorted = values.slice().sort((a, b) => a - b);
  return `${sorted[0].toLocaleString("en-US", { minimumFractionDigits: 2 })} to ${sorted.at(-1)!.toLocaleString("en-US", { minimumFractionDigits: 2 })} MB`;
}

/**
 * "IS THE TEXT ENCODER RESIDENT TWICE?" as a HYPOTHESIS: the question, what on
 * record points each way, and what would settle it. Built only from the
 * evidence's numbers; a line whose numbers are not on record is left out,
 * never filled in. Nothing here is a finding.
 */
export function gemmaHypothesisCard(evidence: PoolHypothesisEvidence): PoolHypothesisCard {
  const forEvidence: string[] = [];
  const againstEvidence: string[] = [];
  if (evidence.teLoads > 0) {
    forEvidence.push(
      `ComfyUI's own log says LTX's text encoder (class ${evidence.teClass}, found by that exact class name, not by hash) was "loaded completely" onto its device ${evidence.teLoads} time${evidence.teLoads === 1 ? "" : "s"} in the ${evidence.sealsRead} most recent flight records, at ${mbList(evidence.teLoadedMb)}. On the GB10 that device memory is the same DRAM as ComfyUI's host pages.`,
    );
  }
  const studio = evidence.byMode.find((entry) => entry.mode === "studio" && entry.rssMedianMb !== null);
  if (studio) {
    forEvidence.push(
      `Under studio, while memwatch ran (${studio.sources.join(", ")}), ComfyUI's own resident pages (VmRSS) were a median ${gib(studio.rssMedianMb!)} and at most ${gib(studio.rssMaxMb!)}: pages the process holds besides what the allocator holds, IF the allocator's pages are not in VmRSS.`,
    );
    /*
     * The two medians side by side. Only when they are within the declared
     * tolerance does the line point toward the question (the remainder the
     * size of the allocator, with VmRSS on top of it); otherwise it is printed
     * as two numbers that differ, among what leaves the question open.
     */
    if (studio.unattributedMedianMb !== null && evidence.torchReservedPeakMedianMb !== null) {
      const comparison = poolMedianComparison(studio.unattributedMedianMb, evidence.torchReservedPeakMedianMb);
      const line = `In those studio samples the unattributed remainder was a median ${gib(studio.unattributedMedianMb)}; the flight records' torch reserved peaks are a median ${gib(evidence.torchReservedPeakMedianMb)}: ${comparison.text}.`;
      (comparison.alike ? forEvidence : againstEvidence).push(line);
    }
  }
  againstEvidence.push("VmRSS counts the file pages ComfyUI maps from the model files. Those are page cache the kernel can drop, not a second copy that has to stay.");
  const opened = evidence.byMode.filter((entry) => entry.openSamples > 0 && entry.maxOverlapMb !== null);
  for (const entry of opened) {
    againstEvidence.push(`Under ${entry.mode ?? "a mode no life on record names"}, VmRSS plus MemAvailable passed MemTotal in ${entry.openSamples.toLocaleString("en-US")} memwatch sample${entry.openSamples === 1 ? "" : "s"}, by up to ${gib(entry.maxOverlapMb!)}: at least that much of ComfyUI's resident set was also counted as available. A resident size is not an exclusive holding.`);
  }
  againstEvidence.push("Nothing on record reads which file ComfyUI's pages belong to (no smaps, no mincore), so its resident gigabytes could be any of the model files, or none.");
  if (!evidence.bothInOneWindow) {
    againstEvidence.push(`No window on record holds the torch series and VmRSS at once${evidence.firstTorchAt && evidence.lastMemwatchAt ? ` (the torch series begin ${evidence.firstTorchAt.slice(0, 16).replace("T", " ")}Z, after the last memwatch sample, ${evidence.lastMemwatchAt.slice(0, 16).replace("T", " ")}Z)` : ""}, so how much the two overlap is not measured.`);
  }
  return {
    question: "Is the text encoder resident twice: once in torch's allocator and again in ComfyUI's host pages?",
    status: "hypothesis",
    forEvidence,
    againstEvidence,
    wouldSettle: [
      "A device census inside ComfyUI: the device and dtype of every loaded tensor. That is code running in ComfyUI, so it needs the owner's approval and a parity check; not built.",
      "ComfyUI's smaps (or mincore over the model files) read beside the torch series, at idle and during a render: a host read, no runtime change; not built.",
    ],
  };
}
