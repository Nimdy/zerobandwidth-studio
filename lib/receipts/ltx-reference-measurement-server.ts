import "server-only";

import { refToPath } from "@/lib/comfy/ffmpeg";
import { ltxSlotSnapshot, releaseLtxSlot } from "@/lib/comfy/ltx-lock";
import { getJob } from "@/lib/projects/gpu-job-store";
import { withDirectHeavyGpu } from "@/lib/projects/gpu-busy";
import { inspectComfyQueueSafety } from "@/lib/projects/comfy-queue-safety";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import {
  inspectLtxReferenceSemanticMeasurements,
  type LtxReferenceSemanticMeasurementResult,
} from "@/lib/qa/ltx-reference-measurements";
import { recordClipMetricsEvent, telemetryDeadLetter } from "@/lib/qa/intelligence";
import {
  LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
  LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
  recordLtxReferenceSemanticMeasurementsTerminal,
} from "@/lib/receipts/ltx-reference";
import {
  createLtxReferenceSemanticMeasurementWorker,
  LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY as WORKER_REQUEST_EVENT_KEY,
  LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY as WORKER_TERMINAL_EVENT_KEY,
  type LtxReferenceSemanticMeasurementArtifact,
  type LtxReferenceSemanticMeasurementPassSummary,
  type LtxReferenceSemanticMeasurementScan,
} from "@/lib/receipts/ltx-reference-measurement-worker";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { GenerationReceiptMeasurement, JsonValue } from "@/lib/receipts/types";
import { cockpitDb } from "@/lib/server/sqlite";
import { hasPendingDirectorQualityReview, runNextDirectorQualityReview } from "@/lib/director/quality-review-server";
import { hasDueFilmPlaceReading, runNextFilmPlaceReading } from "@/lib/projects/planning/film-place-reading-worker-server";
import { hasDueFilmStillPeopleCheck, runNextFilmStillPeopleCheck } from "@/lib/projects/film-still-people-server";

interface PendingRunRow {
  run_id: string;
  request_event_id: string;
}

interface MeasurementServerState {
  worker: ReturnType<
    typeof createLtxReferenceSemanticMeasurementWorker<LtxReferenceSemanticMeasurementResult>
  >;
  running: boolean;
  wakeRequested: boolean;
  coordinatedPass: Promise<LtxReferenceSemanticMeasurementPassSummary> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  /** Exact projection selected before this process acquires the workstation lane. */
  selectedScan: LtxReferenceSemanticMeasurementScan | null;
}

interface ProjectedPendingRequest {
  row: PendingRunRow;
  scan: LtxReferenceSemanticMeasurementScan;
}

export interface LtxReferenceSemanticMeasurementPassOptions {
  /**
   * Explicit diagnostic seam. Production callers omit it and retain the
   * fail-closed live ComfyUI queue check; CPU tests supply a deterministic
   * empty-queue observer instead of depending on a running render service.
   */
  inspectQueueSafety?: typeof inspectComfyQueueSafety;
}

const PENDING_PROJECTION_WINDOW = 32;

const stateHost = globalThis as typeof globalThis & {
  __zerobandwidthLtxReferenceSemanticWorkerV1?: MeasurementServerState;
};

// The documented deployment topology is one Next.js process co-located with
// ComfyUI. The global state prevents duplicate local scorers across HMR, while
// the deterministic SQLite owner supplies restart recovery. A clustered
// deployment would additionally need a fenced lease generation.

function objectValue(value: unknown): Record<string, JsonValue> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : null;
}

function artifactFromPayload(
  value: unknown,
  label: string,
): LtxReferenceSemanticMeasurementArtifact {
  const payload = objectValue(value);
  if (
    typeof payload?.sha256 !== "string"
    || !Number.isSafeInteger(payload.byteLength)
    || payload.byteLength as number < 0
    || payload.locator === null
    || typeof payload.locator !== "object"
    || Array.isArray(payload.locator)
  ) {
    throw new Error(`${label} has no exact artifact identity.`);
  }
  return {
    sha256: payload.sha256,
    byteLength: payload.byteLength as number,
    locator: payload.locator,
  };
}

function durationFromRequest(value: unknown): number {
  const payload = objectValue(value);
  const measurements = Array.isArray(payload?.measurements)
    ? payload.measurements
    : [];
  const duration = measurements
    .map((candidate) => objectValue(candidate))
    .find((candidate) => candidate?.name === "durationSeconds");
  if (typeof duration?.value !== "number" || !Number.isFinite(duration.value)) {
    throw new Error("The semantic request has no finite duration measurement.");
  }
  return duration.value;
}

function exactPendingRequest(
  runId: string,
  eventId: string,
): PendingRunRow | null {
  return cockpitDb()
    .prepare(
      `SELECT request.run_id, request.event_id AS request_event_id
       FROM generation_receipt_events AS request
       JOIN cockpit_jobs AS run ON run.id = request.run_id
       WHERE request.run_id = ?
         AND request.event_id = ?
         AND request.event_key = ?
         AND request.link = 'measurements'
         AND request.state = 'present'
         AND run.status = 'succeeded'
         AND NOT EXISTS (
           SELECT 1 FROM generation_receipt_events AS terminal
           WHERE terminal.run_id = request.run_id
             AND terminal.event_key = ?
         )`,
    )
    .get(
      runId,
      eventId,
      LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
      LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
    ) as PendingRunRow | undefined ?? null;
}

function semanticOwner(row: PendingRunRow): string {
  return `semantic-qa:${row.run_id}:${row.request_event_id}`;
}

function semanticOwnerParts(value: string): { runId: string; eventId: string } | null {
  const prefix = "semantic-qa:";
  if (!value.startsWith(prefix)) return null;
  const separator = value.lastIndexOf(":");
  if (separator <= prefix.length) return null;
  const runId = value.slice(prefix.length, separator);
  const eventId = value.slice(separator + 1);
  return runId && /^[a-f0-9]{64}$/.test(eventId) ? { runId, eventId } : null;
}

/** Prefer or reap an exact semantic slot left by a crashed process. */
function resumableSlotRequest(): PendingRunRow | null {
  const holder = ltxSlotSnapshot();
  if (!holder) return null;
  const owner = semanticOwnerParts(holder.promptId);
  if (!owner) return null;
  const pending = exactPendingRequest(owner.runId, owner.eventId);
  if (pending) return pending;
  // Terminal receipt authority (or an invalid request) means no scorer owns
  // this deterministic lease anymore. Exact-owner delete cannot free a GPU
  // successor that replaced it between snapshot and cleanup.
  releaseLtxSlot(holder.promptId);
  return null;
}

function oldestPendingRequests(): PendingRunRow[] {
  return cockpitDb()
    .prepare(
      `SELECT request.run_id, request.event_id AS request_event_id
       FROM generation_receipt_events AS request
       JOIN cockpit_jobs AS run ON run.id = request.run_id
       WHERE request.event_key = ?
         AND request.link = 'measurements'
         AND request.state = 'present'
         AND run.status = 'succeeded'
         AND NOT EXISTS (
           SELECT 1 FROM generation_receipt_events AS terminal
           WHERE terminal.run_id = request.run_id
             AND terminal.event_key = ?
         )
       ORDER BY request.sequence ASC
       LIMIT ?`,
    )
    .all(
      LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
      LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
      PENDING_PROJECTION_WINDOW,
    ) as PendingRunRow[];
}

function pendingRequestCandidates(): PendingRunRow[] {
  const resumed = resumableSlotRequest();
  const candidates = [...(resumed ? [resumed] : []), ...oldestPendingRequests()];
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = `${candidate.run_id}\u0000${candidate.request_event_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function projectPendingReceipt(row: PendingRunRow): LtxReferenceSemanticMeasurementScan {
  const runId = row.run_id;
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available" || !receipt.run || !receipt.evidenceEpoch) {
    throw new Error(`Run ${runId} has no available semantic measurement receipt.`);
  }
  const request = receipt.history.find(
    (event) =>
      event.eventKey === LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY
      && event.eventId === row.request_event_id,
  );
  const intent = objectValue(receipt.links.intent.latestEvent?.payload);
  if (!request || request.state !== "present" || typeof intent?.lane !== "string") {
    throw new Error(`Run ${runId} has no valid semantic measurement request.`);
  }
  return {
    runId,
    runStatus: receipt.run.status,
    evidenceEpoch: receipt.evidenceEpoch,
    lane: intent.lane,
    durationSeconds: durationFromRequest(request.payload),
    events: receipt.history.map((event) => ({
      eventId: event.eventId,
      eventKey: event.eventKey,
      link: event.link,
      state: event.state,
      sequence: event.sequence,
    })),
    output: artifactFromPayload(
      receipt.links["output-artifact"].latestEvent?.payload,
      `Run ${runId} output`,
    ),
    frozenInput: artifactFromPayload(
      receipt.links["input-artifact"].latestEvent?.payload,
      `Run ${runId} frozen input`,
    ),
  };
}

function nextProjectablePendingRequest(): ProjectedPendingRequest | null {
  for (const row of pendingRequestCandidates()) {
    try {
      return { row, scan: projectPendingReceipt(row) };
    } catch (error) {
      telemetryDeadLetter("ltx-semantic-worker.project-receipt", error);
      // A crashed semantic process may still own this exact malformed request.
      // Releasing only its deterministic owner prevents one unprojectable row
      // from wedging both later measurements and all guarded GPU work.
      releaseLtxSlot(semanticOwner(row));
    }
  }
  return null;
}

function selectedReceiptScan(): LtxReferenceSemanticMeasurementScan[] {
  const selected = stateHost.__zerobandwidthLtxReferenceSemanticWorkerV1?.selectedScan;
  return selected ? [selected] : [];
}

function comfyRef(value: JsonValue, label: string): ComfyRef {
  const locator = objectValue(value);
  if (
    typeof locator?.filename !== "string"
    || typeof locator.subfolder !== "string"
    || (locator.type !== "input" && locator.type !== "output")
  ) {
    throw new Error(`${label} has no durable ComfyUI locator.`);
  }
  const ref: ComfyRef = {
    filename: locator.filename,
    subfolder: locator.subfolder,
    type: locator.type,
  };
  if (badRef(ref)) throw new Error(`${label} has an unsafe ComfyUI locator.`);
  return ref;
}

function createProductionWorker(): MeasurementServerState["worker"] {
  if (
    LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY !== WORKER_REQUEST_EVENT_KEY
    || LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY !== WORKER_TERMINAL_EVENT_KEY
  ) {
    throw new Error("The semantic receipt adapter and worker event keys disagree.");
  }
  return createLtxReferenceSemanticMeasurementWorker<LtxReferenceSemanticMeasurementResult>({
    scan: selectedReceiptScan,
    observeArtifact: ({ artifact, role }) =>
      identifyLocalArtifact(comfyRef(artifact.locator, role)),
    score: async (request) => inspectLtxReferenceSemanticMeasurements({
      clipPath: refToPath(comfyRef(request.output.locator, "output")),
    }),
    recordSuccess: async ({ request, score }) => {
      recordLtxReferenceSemanticMeasurementsTerminal({
        runId: request.runId,
        artifactSha256: request.output.sha256,
        durationSeconds: request.durationSeconds,
        outcome: score.state === "complete"
          ? { state: "complete", measurements: score.measurements }
          : {
              state: "failed",
              reason: score.reason ?? "Semantic instrumentation failed.",
              measurements: score.measurements,
            },
      });
      if (score.state === "complete") {
        const clip = comfyRef(request.output.locator, "output");
        projectMeasurementsToTelemetry({
          runId: request.runId,
          clipFilename: clip.filename,
          clipRef: clip,
          measurements: score.measurements,
        });
      }
      return score.state === "failed" ? "failed" : "succeeded";
    },
    recordFailure: async ({ request, failure }) => {
      recordLtxReferenceSemanticMeasurementsTerminal({
        runId: request.runId,
        artifactSha256: request.output.sha256,
        durationSeconds: request.durationSeconds,
        outcome: {
          state: "failed",
          reason: `${failure.code}: ${failure.message}`,
        },
      });
    },
    reportInfrastructureError: (site, error) => {
      telemetryDeadLetter(`ltx-semantic-worker.${site}`, error);
    },
  });
}

/**
 * Project a completed measurement into the cross-run analysis store.
 *
 * WHY A PROJECTION AND NOT A SECOND MEASUREMENT
 *
 * The receipt is the per-run evidence: immutable, hash-bound, and the authority
 * on what one Run proved. `telemetry_clip_metrics` is a different thing — a flat
 * table the intelligence layer clusters and diffs ACROSS runs to find where
 * generations degrade on this hardware. Both want the same numbers for different
 * questions, so the numbers are computed once and written twice.
 *
 * WHAT THIS FIXES
 *
 * `lib/qa/intelligence.ts` issues 43 queries against `telemetry_*`. Its only
 * writer for clip metrics was `render-batch-server.ts`, and render batches are
 * paused (`PUBLIC_ALPHA_RENDER_BATCH_ENABLED = false`). So the entire analysis
 * layer was reading a table the active manual lane never filled — 0 rows against
 * 29 recorded render attempts. The data was not missing; the writers had moved
 * to receipts and the readers had not.
 *
 * The obvious fix — calling `recordClipTelemetry` at settlement — would have run
 * `inspect_clip.py` a SECOND time and stored a strict subset of what the semantic
 * pass already computed. This carries the values already in memory instead.
 *
 * Advisory by construction: a failure here dead-letters and can never fail,
 * quarantine, or relabel a proven render.
 */
/**
 * The measurements go to the Run they measured, `runId`, and name its clip by `clipRef` when the caller has it (the
 * worker does: the receipt's output locator). They never go to whichever clip attempt is the shot's newest: the
 * semantic pass waits for the GPU, so it can run after the NEXT Run is admitted, and on 2026-11-11 Run 9ab435ad's
 * measurements were given to Run 6e923092 that way, which is the dead letter at this site (`upsertArtifact`,
 * lib/qa/intelligence.ts).
 */
export function projectMeasurementsToTelemetry(input: {
  readonly runId: string;
  readonly clipFilename: string;
  readonly clipRef?: ComfyRef;
  readonly measurements: readonly GenerationReceiptMeasurement[];
}): void {
  try {
    const motion = input.measurements.find(
      (measurement) => measurement.name === "motionProfile",
    );
    const profile = objectValue(motion?.value as JsonValue | undefined);
    // Only a complete profile carries numbers; a failed or not-run instrument
    // records its reason and must not become a row of nulls.
    if (!profile || profile.status !== "complete") return;

    // Identity travels in the SAME measurement set and was simply never carried
    // across. `telemetry_clip_metrics.identity_self` sat NULL for every row while
    // the semantic pass computed the value and threw it away — the exact "writes
    // NULL into that column for every render" hazard this function's own comment
    // warns about, realised on a different field.
    //
    // `selfFirstLast` is the within-take morph detector: does the last frame's
    // face still match the first? It needs no external anchor, so it is immune to
    // the framing confound that made an anchor comparison read 0.394 for a clip
    // that was actually holding its start frame at 0.896. `anchorLast` is carried
    // too but stays ADVISORY for exactly that reason.
    //
    // Since 2026-12-06 the semantic pass records no `identityProfile` (InsightFace was removed, §8dz), so a new
    // measurement set carries none and both columns stay absent; a set that does carry one still projects it.
    const identity = objectValue(
      input.measurements.find((measurement) => measurement.name === "identityProfile")
        ?.value as JsonValue | undefined,
    );
    const identityComplete = identity?.status === "complete";

    const job = getJob(input.runId);
    if (!job) return;

    // Mapped field by field, not spread. The two representations are NOT the
    // same shape: the receipt renamed `faceMotionMean` to `centerCropMotionMean`
    // (honestly — it is a centre crop, not a detected face), and the telemetry
    // writer still reads the old name. A spread compiles, runs, and writes NULL
    // into that column for every render. Listing them makes the next divergence
    // a visible edit instead of a silent null.
    recordClipMetricsEvent({
      kind: "clip-metrics",
      projectId: job.projectId,
      shotId: job.shotId,
      clip: input.clipFilename,
      engine: "ltx",
      frames: profile.frames,
      fps: profile.fps,
      seconds: profile.seconds,
      width: profile.width,
      height: profile.height,
      motionMean: profile.motionMean,
      faceMotionMean: profile.centerCropMotionMean,
      perSecondMotion: profile.perSecondMotion,
      deadSeconds: profile.deadSeconds,
      maxJumps: profile.maxJumps,
      colorSpread: profile.colorSpread,
      colorJumpMax: profile.colorJumpMax,
      // Absent rather than null when the identity instrument did not complete:
      // a recorded 0 would read as "the face changed completely" instead of
      // "not measured", and the intelligence layer diffs these across runs.
      ...(identityComplete && typeof identity?.selfFirstLast === "number"
        ? { identitySelf: identity.selfFirstLast }
        : {}),
      ...(identityComplete && typeof identity?.anchorLast === "number"
        ? { identityAnchor: identity.anchorLast }
        : {}),
    }, {
      renderAttemptId: job.id,
      clip: input.clipRef ?? { filename: input.clipFilename, subfolder: "", type: "output" },
    });
  } catch (error) {
    telemetryDeadLetter("ltx-semantic-worker.project-clip-metrics", error);
  }
}

function serverState(): MeasurementServerState {
  stateHost.__zerobandwidthLtxReferenceSemanticWorkerV1 ??= {
    worker: createProductionWorker(),
    running: false,
    wakeRequested: false,
    coordinatedPass: null,
    retryTimer: null,
    selectedScan: null,
  };
  return stateHost.__zerobandwidthLtxReferenceSemanticWorkerV1;
}

const EMPTY_PASS: LtxReferenceSemanticMeasurementPassSummary = {
  scanned: 0,
  eligible: 0,
  claimed: 0,
  succeeded: 0,
  failed: 0,
  held: 0,
  skipped: 0,
};

function scheduleRetry(state: MeasurementServerState, delayMs: number): void {
  if (state.retryTimer) return;
  state.retryTimer = setTimeout(() => {
    state.retryTimer = null;
    ensureLtxReferenceSemanticMeasurementWorker();
  }, delayMs);
  state.retryTimer.unref?.();
}

function hasPendingRequest(): boolean {
  return nextProjectablePendingRequest() !== null || hasPendingDirectorQualityReview() || hasDueFilmPlaceReading() || hasDueFilmStillPeopleCheck();
}

function coordinatedPass(
  state: MeasurementServerState,
  options: LtxReferenceSemanticMeasurementPassOptions = {},
): Promise<LtxReferenceSemanticMeasurementPassSummary> {
  if (state.coordinatedPass) return state.coordinatedPass;
  state.coordinatedPass = (async () => {
    const pending = nextProjectablePendingRequest();
    if (!pending) {
      /*
       * A FILM PLACE'S PICTURE, READ (film-blocking@2, 2026-11-19): the same vision model, so the same serialized
       * lifecycle and the same shared reservation, one reading a pass. It goes before a quality review because a
       * blocking waits on it; one that is not due yet (its reader was unavailable) comes back at its time.
       */
      let readingRetryMs: number | null = null;
      try {
        const reading = await runNextFilmPlaceReading();
        if (reading.worked) { scheduleRetry(state, 250); return EMPTY_PASS; }
        readingRetryMs = reading.nextDueMs;
      } catch (error) {
        telemetryDeadLetter("film-place-reading.qa-lifecycle", error);
        readingRetryMs = 60_000;
      }
      /* A FILM STILL'S PEOPLE, COUNTED (2026-12-07): the same reader and reservation, one still a pass, after a due place reading. */
      let peopleRetryMs: number | null = null;
      try {
        const count = await runNextFilmStillPeopleCheck();
        if (count.worked) { scheduleRetry(state, 250); return EMPTY_PASS; }
        peopleRetryMs = count.nextDueMs;
      } catch (error) {
        telemetryDeadLetter("film-still-people.qa-lifecycle", error);
        peopleRetryMs = 60_000;
      }
      // Use this existing serialized QA lifecycle and its restart cursor.
      // Quality review has no GPU Run/admission or artist-verdict authority.
      let qualityRetryMs: number | null = null;
      try {
        // A long movie is about a hundred passes: what this worker would do first goes between them.
        const quality = await runNextDirectorQualityReview({
          otherWork: () => nextProjectablePendingRequest() || hasDueFilmPlaceReading() || hasDueFilmStillPeopleCheck() ? "Waiting for a shorter reading to finish first" : null,
        });
        if (quality.pending) qualityRetryMs = quality.deferred ? 5_000 : 250;
      } catch (error) {
        telemetryDeadLetter("director-quality.qa-lifecycle", error);
        if (hasPendingDirectorQualityReview()) qualityRetryMs = 5_000;
      }
      const retryMs = [readingRetryMs, peopleRetryMs, qualityRetryMs].filter((ms): ms is number => ms !== null);
      if (retryMs.length) scheduleRetry(state, Math.max(250, Math.min(...retryMs)));
      return EMPTY_PASS;
    }
    const admission = await withDirectHeavyGpu(
      "Semantic QA · CPU/RAM",
      async () => {
        state.selectedScan = pending.scan;
        try {
          return await state.worker.runOnce();
        } finally {
          state.selectedScan = null;
        }
      },
      {
        ownerId: semanticOwner(pending.row),
        renewExistingOwner: true,
        inspectQueueSafety: options.inspectQueueSafety,
      },
    );
    if (!admission.admitted) {
      // A Cockpit or hand-run ComfyUI render owns the workstation. The retry
      // remains process-local convenience; the receipt request is the durable
      // restart cursor.
      scheduleRetry(state, 5_000);
      return EMPTY_PASS;
    }
    const summary = admission.value;
    if (summary.succeeded + summary.failed > 0 && hasPendingRequest()) {
      // Bound RAM retention and workstation latency: one Run per reservation,
      // release the shared lane, then let GPU work win before the next pass.
      scheduleRetry(state, 250);
    }
    return summary;
  })().finally(() => {
    state.coordinatedPass = null;
  });
  return state.coordinatedPass;
}

async function drain(state: MeasurementServerState): Promise<void> {
  try {
    do {
      state.wakeRequested = false;
      const summary = await coordinatedPass(state);
      if (summary.held > 0) {
        telemetryDeadLetter(
          "ltx-semantic-worker.held",
          new Error(`${summary.held} semantic measurement request(s) remain resumable.`),
        );
      }
    } while (state.wakeRequested);
  } catch (error) {
    telemetryDeadLetter("ltx-semantic-worker.loop", error);
  } finally {
    state.running = false;
    if (state.wakeRequested) ensureLtxReferenceSemanticMeasurementWorker();
  }
}

/** Run one awaited finite pass for diagnostics and explicit maintenance. */
export function runLtxReferenceSemanticMeasurementPass(
  options: LtxReferenceSemanticMeasurementPassOptions = {},
) {
  return coordinatedPass(serverState(), options);
}

/** Wake the finite CPU worker at Node startup and after a successful LTX Run. */
export function ensureLtxReferenceSemanticMeasurementWorker(): void {
  const state = serverState();
  if (state.retryTimer) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
  state.wakeRequested = true;
  if (state.running) return;
  state.running = true;
  void drain(state);
}
