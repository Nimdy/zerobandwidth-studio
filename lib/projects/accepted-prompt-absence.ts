import "server-only";
import type { PromptStopObservation } from "@/lib/comfy/client";
import {
  WORKFLOW_PACKAGE_EXECUTION_LOST_KIND,
  workflowPackageTerminalKind,
} from "@/lib/projects/workflow-package-job-contract";

/*
 * AN ACCEPTED PROMPT COMFYUI NO LONGER HOLDS IS LOST. Both GPU lanes count
 * such a prompt with this file: the Workflow Package worker (the R&D Lab,
 * keyframes, library renders) and the shot clip lane (the guarded LTX
 * reference lane). What they SHARE is the two constants, the durable count
 * (`parseAcceptedPromptAbsence`, `stepAcceptedPromptAbsence`), the lost
 * sentence (`acceptedPromptLostReason`) and a render batch's reading of a lost
 * Run (`executionLostReason`). What they do NOT share is how one observation
 * becomes a verdict, and the confirming second read: each lane owns those, and
 * they differ (below). This file is not the one owner of the whole rule.
 *
 * "Absent" means ComfyUI answered BOTH /queue and /history/<id> with a readable
 * body and the prompt is in neither (`observePromptForSafeStop`). A ComfyUI
 * restart produces exactly that for every prompt it had accepted, and nothing
 * brings such a prompt back. Until 2026-09-05 the Workflow Package lane held
 * such a Run forever (one sat "running" for an hour at forty-four attempts),
 * and until 2026-09-26 the shot clip lane still did: on the DGX Spark a BF16
 * clip OOM-killed ComfyUI twice that day (10:36 and 14:15 EDT), systemd
 * restarted it empty, and the clip's row said "running" until a person killed
 * it from the queue. The poll gave up after 41 unknowns as "Lost track of
 * render.", the Run was held, its lease expired, it was re-claimed and polled
 * again: a ~4-minute cycle, forever, with the heavy slot held throughout.
 *
 * WHAT BOTH LANES DO:
 *   - Count only a confirmed `absent` observation of a prompt whose
 *     acceptance is proven.
 *   - `active` clears the count: the prompt is alive.
 *   - `indeterminate` leaves the count untouched. Not knowing is evidence of
 *     nothing, either way.
 *   - The count is durable (in the Run's `result`, fenced), so a re-claim
 *     continues it rather than starting again.
 *
 * WHERE THEY DIFFER (recorded 2026-09-26; which reads clear the count is
 * pinned by tests on both lanes, the two confirming delays are not):
 *   - The shot clip lane turns an observation into a verdict with
 *     `acceptedPromptAbsenceAfter` (its only caller is
 *     `stepReferenceAcceptedPromptAbsence`, render-job-server.ts). Acceptance
 *     is a `submitted-graph:accepted` receipt and the ledger's promptId. A bare
 *     `getRenderStatus` "unknown" is never counted (it is also what an
 *     unreadable /history returns); it only cues the four-state observer. A
 *     positive status read (queued, rendering) clears the count, and so does a
 *     `terminal` observation: ComfyUI holds a history for the prompt, which is
 *     not absence. An `absent` first read is read again 500 ms later
 *     (`confirmAbsentObservation`).
 *   - The Workflow Package lane applies the rules inline
 *     (workflow-package-job-server.ts) and clears ONLY on `active`. A
 *     `terminal` observation goes to history parity and leaves the count as it
 *     stands: a parity-checked history settles the Run, and a history that is
 *     unavailable, missing or malformed holds it with the count untouched. An
 *     `absent` first read is read again 350 ms later
 *     (`observePromptForTerminalSettlement`). That is this lane's behaviour
 *     from before the count moved here, kept exactly; making it match the shot
 *     clip lane is a behaviour change and needs its own red-first test.
 *
 * THE BINDING RULE IS THE 45-SECOND SPAN. `ACCEPTED_PROMPT_ABSENCE_TOLERANCE`
 * only matters to a caller that observes once per CLAIM (the Workflow Package
 * lane, whose claims are a lease apart): three absent claims are three reads a
 * lease apart, and the span stops a burst of re-claims (worker supersessions
 * under hot reload can claim seconds apart) from counting as time. The shot
 * clip lane observes on every poll, about every four seconds, so it passes
 * three reads within seconds and the span is the whole rule there.
 *
 * WHY IT CANNOT SETTLE A RUNNING RENDER (checked against the ComfyUI installed
 * at ~/ComfyUI, 12d5279): POST /prompt queues the prompt before it answers, so
 * an accepted prompt is visible at once; a finishing prompt leaves the running
 * list and enters /history under one mutex that /queue and /history also take,
 * so there is no moment in which it is in neither; and a restarting ComfyUI
 * refuses connections until its nodes load, which throws in the reader and is
 * not counted. Absent can only mean a restart, a history wipe, a cancelled
 * pending prompt, or a different ComfyUI instance. The double read (500 ms or
 * 350 ms apart, by lane) and the span still protect older builds.
 */
export const ACCEPTED_PROMPT_ABSENCE_TOLERANCE = 3;
export const ACCEPTED_PROMPT_ABSENCE_MIN_SPAN_MS = 45_000;

/** The durable count, stored under a key each lane owns (`workflowPackageAcceptedPromptAbsence`, `referenceAcceptedPromptAbsence`). */
export interface AcceptedPromptAbsence {
  readonly contractVersion: 1;
  readonly streak: number;
  readonly firstObservedAt: string;
  readonly lastObservedAt: string;
}

export interface AcceptedPromptAbsenceStep {
  readonly absence: AcceptedPromptAbsence;
  readonly spanMs: number;
  /** Enough consecutive absent reads, over enough time, to call the render lost. */
  readonly lost: boolean;
}

export type AcceptedPromptAbsenceVerdict =
  | { readonly kind: "clear" }
  | { readonly kind: "unchanged" }
  | ({ readonly kind: "counted" } & AcceptedPromptAbsenceStep);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A stored count, or null for anything that is not one (absent, cleared, malformed). */
export function parseAcceptedPromptAbsence(value: unknown): AcceptedPromptAbsence | null {
  if (
    !isObject(value)
    || value.contractVersion !== 1
    || typeof value.streak !== "number"
    || !Number.isInteger(value.streak)
    || value.streak < 1
    || typeof value.firstObservedAt !== "string"
    || !value.firstObservedAt.trim()
    || typeof value.lastObservedAt !== "string"
    || !value.lastObservedAt.trim()
  ) return null;
  return {
    contractVersion: 1,
    streak: value.streak,
    firstObservedAt: value.firstObservedAt,
    lastObservedAt: value.lastObservedAt,
  };
}

/** Count one more absent observation at `observedAt`. */
export function stepAcceptedPromptAbsence(
  previous: AcceptedPromptAbsence | null,
  observedAt: string,
): AcceptedPromptAbsenceStep {
  const absence: AcceptedPromptAbsence = {
    contractVersion: 1,
    streak: (previous?.streak ?? 0) + 1,
    firstObservedAt: previous?.firstObservedAt ?? observedAt,
    lastObservedAt: observedAt,
  };
  const spanMs = Date.parse(absence.lastObservedAt) - Date.parse(absence.firstObservedAt);
  return {
    absence,
    spanMs,
    lost: absence.streak >= ACCEPTED_PROMPT_ABSENCE_TOLERANCE
      && spanMs >= ACCEPTED_PROMPT_ABSENCE_MIN_SPAN_MS,
  };
}

/**
 * The SHOT CLIP LANE's verdict for one four-state observation of an accepted
 * prompt: active and terminal clear, absent counts, anything else leaves the
 * count. The Workflow Package lane does not call this (it clears on active
 * only; see the header).
 */
export function acceptedPromptAbsenceAfter(
  previous: AcceptedPromptAbsence | null,
  observation: PromptStopObservation["state"],
  observedAt: string,
): AcceptedPromptAbsenceVerdict {
  if (observation === "active" || observation === "terminal") return { kind: "clear" };
  if (observation !== "absent") return { kind: "unchanged" };
  return { kind: "counted", ...stepAcceptedPromptAbsence(previous, observedAt) };
}

/** The lost sentence both lanes write; `advice` is the lane's own next step. */
export function acceptedPromptLostReason(
  step: Pick<AcceptedPromptAbsenceStep, "absence" | "spanMs">,
  advice: string,
): string {
  return "ComfyUI holds neither the accepted prompt nor a history for it across "
    + `${step.absence.streak} checks over ${Math.round(step.spanMs / 1000)}s; the render is lost `
    + `(a ComfyUI restart loses every prompt it had accepted). ${advice}`;
}

/**
 * WHAT TO DO NEXT, NAMING THE MEMORY TELEMETRY (2026-09-26). "Render the shot
 * again." was the wrong advice for the case that produced this rule: a BF16
 * clip that OOM-kills ComfyUI does it every time, so rendering it again under
 * the same memory mode kills ComfyUI again. The Run's own memory readings
 * (DGX Spark, `lib/comfy/host-memory-watch.ts`) are quoted when this process
 * still holds them, and named when it does not.
 */
export function lostRenderMemoryAdvice(
  watch: {
    readonly preSubmitMemAvailableMb: number | null;
    readonly minMemAvailableMb: number | null;
  } | null,
): string {
  const consequence = "a ComfyUI that was OOM-killed will be killed again by the same shot under the same memory mode.";
  const pre = watch?.preSubmitMemAvailableMb ?? null;
  const min = watch?.minMemAvailableMb ?? null;
  if (pre !== null && min !== null) {
    return `Read this before rendering the shot again: MemAvailable fell from ${pre} MB before submission `
      + `to ${min} MB while it was in flight (${pre - min} MB), and ${consequence}`;
  }
  return "Before rendering the shot again, read this Run's memory telemetry "
    + "(context_json.gpu: preSubmitMemAvailableMb - minMemAvailableMb on the DGX Spark): "
    + consequence;
}

/**
 * The lost sentence of a FAILED Run that ComfyUI lost, on either lane, or null
 * for any other Run. The shot clip lane records `result.executionLost`; the
 * Workflow Package lane records its terminal intent's kind `execution-lost`.
 * A render batch reads this to halt instead of sending the next shot into the
 * same ComfyUI death (render-batch-server.ts).
 */
export function executionLostReason(job: {
  readonly status: string;
  readonly lastError: string | null;
  readonly result: Readonly<Record<string, unknown>> | null | undefined;
}): string | null {
  if (job.status !== "failed") return null;
  const lost = isObject(job.result?.executionLost)
    || workflowPackageTerminalKind(job.result) === WORKFLOW_PACKAGE_EXECUTION_LOST_KIND;
  if (!lost) return null;
  return job.lastError?.trim() || "ComfyUI lost the accepted prompt.";
}
