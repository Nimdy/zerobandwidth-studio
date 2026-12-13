import { trainingContinuation } from "@/lib/training/training-continuation";
import type { TrainingEvaluation } from "@/lib/training/training-evaluation";
import type { TrainingRunRow } from "@/lib/training/training-run-store";
import type { AdapterRecord } from "@/lib/adapters/adapter-registry";

/** A projection of recorded training facts. Never scores identity, reads files, starts a judge, or rewrites history. */
const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const rows = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const number = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
const text = (v: unknown): string | null => typeof v === "string" ? v : null;
const sha = (v: unknown): string | null => typeof v === "string" && /^[a-f0-9]{64}$/.test(v) ? v : null;
const mean = (values: readonly number[]): number | null => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

/** One bucket of the loss curve: the mean of the recorded losses at the steps it covers. */
export interface TrainingLossBucket {
  /** The mean of its recorded steps, rounded: where the sparkline draws it. */
  readonly step: number;
  readonly loss: number;
  readonly fromStep: number;
  readonly toStep: number;
  readonly points: number;
}

export const LOSS_CURVE_BUCKETS = 48;

/**
 * THE LOSS AS A SPARKLINE (2026-11-15, owner: the report "should look sexy and have metrics"). The compact series'
 * `[launch, step, loss, lr, dt]` rows in at most `buckets` equal step buckets, each the plain mean of its points,
 * so a 2,000-step run draws as 48 points without a smoother inventing a shape. A resume discards the earlier
 * launch's steps from the later launch's first step on, as the live chart greys them (lib/training/training-live.ts
 * discardedSteps), so a step is never counted twice. A non-finite loss is skipped; no points, no curve.
 */
export function lossCurve(points: readonly unknown[][], buckets = LOSS_CURVE_BUCKETS): readonly TrainingLossBucket[] {
  const firstStep = new Map<unknown, number>();
  const order: unknown[] = [];
  for (const row of points) {
    const step = number(row[1]);
    if (step !== null && !firstStep.has(row[0])) { firstStep.set(row[0], step); order.push(row[0]); }
  }
  const kept = points.flatMap((row) => {
    const step = number(row[1]), loss = number(row[2]);
    if (step === null || loss === null) return [];
    const later = order.slice(order.indexOf(row[0]) + 1);
    return later.every((launch) => step < (firstStep.get(launch) ?? Infinity)) ? [{ step, loss }] : [];
  }).sort((a, b) => a.step - b.step);
  if (!kept.length || buckets < 1) return [];
  const low = kept[0].step, width = Math.max(1, (kept.at(-1)!.step - low + 1) / buckets);
  const groups = new Map<number, { step: number; loss: number }[]>();
  for (const point of kept) {
    const index = Math.min(buckets - 1, Math.floor((point.step - low) / width));
    const group = groups.get(index);
    if (group) group.push(point); else groups.set(index, [point]);
  }
  return [...groups.values()].map((group) => ({
    step: Math.round(mean(group.map((p) => p.step))!), loss: mean(group.map((p) => p.loss))!,
    fromStep: group[0].step, toStep: group.at(-1)!.step, points: group.length,
  }));
}

export interface TrainingReportAttemptClock {
  readonly jobId: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

export function projectTrainingReport(run: TrainingRunRow, adapters: readonly AdapterRecord[], clocks: readonly TrainingReportAttemptClock[] = [], evaluation: TrainingEvaluation | null = null) {
  const record = run.record;
  const continuation = (() => {
    try {
      const c = trainingContinuation(record.continuation);
      if (c && (c.targetSteps !== run.recipe.steps || c.parentSetDigest !== run.setDigest)) throw new Error("Continuation does not match this Run.");
      return c ? { status: "recorded" as const, parentRunId: c.parentRunId,
        parentReportUrl: `/api/training/runs/${c.parentRunId}/report`, parentCheckpointSha256: c.pair.checkpoint.sha256,
        inheritedUpdates: c.pair.nextStep, additionalRequested: c.additionalSteps, cumulativeTarget: c.targetSteps,
        optimizerSha256: c.pair.optimizer.sha256, optimizerProvenance: c.optimizerProvenance,
        rngState: c.rngState, dataOrder: c.dataOrder,
        meaning: "This child inherits weights and optimizer updates. Loss and timing here cover this child's attempts; parent measurements remain in the parent report. RNG state was not retained and data order restarts." } : null;
    } catch {
      return { status: "unavailable" as const, reason: "The recorded continuation lineage is invalid; inherited steps are unknown." };
    }
  })();
  const streams = object(record.streams);
  const compact = object(streams.lossSeries);
  const launches = rows(compact.launches);
  const allPoints = rows(compact.points).filter((row): row is unknown[] => Array.isArray(row) && row.length === 5);
  const candidates = adapters.filter((a) => a.provenance.trainingRunId === run.runId
    && a.provenance.datasetSha256 === run.setDigest && a.provenance.recipeSha256 === run.recipeDigest);
  const attempts = rows(record.attempts).map((value) => {
    const a = object(value), m = object(a.memory), t = object(a.timing), launch = object(a.launch);
    const clock = clocks.find((c) => c.jobId === a.jobId);
    const start = clock?.startedAt ?? null, end = clock?.finishedAt ?? null;
    const elapsed = start && end ? (Date.parse(end) - Date.parse(start)) / 1000 : null;
    const points = allPoints.filter((p) => launches[Number(p[0])] === launch.launchId && number(p[2]) !== null);
    const losses = points.map((p) => p[2] as number);
    const window = Math.min(100, Math.floor(losses.length / 2));
    return {
      jobId: text(a.jobId), launchId: text(launch.launchId), outcome: text(a.outcome), steps: number(a.steps), exitCode: number(a.exitCode),
      startedAt: start, finishedAt: end, elapsedSeconds: elapsed !== null && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null,
      timing: { loadSeconds: number(t.loadS), medianStepSeconds: number(t.sPerStepMedian), lastStepElapsedSeconds: number(t.lastStepS) },
      loss: { count: losses.length, first: losses[0] ?? null, last: losses.at(-1) ?? null, windowSize: window,
        firstWindowMean: window ? mean(losses.slice(0, window)) : null, lastWindowMean: window ? mean(losses.slice(-window)) : null },
      memory: { recordedSamples: number(m.samples), startAvailableGiB: number(m.startGiB), finalAvailableGiB: number(m.availableGiB), minAvailableGiB: number(m.minGiB), poolDropGiB: number(m.poolDropGiB), trainerRssPeakGiB: number(m.rssPeakGiB), swapUsedDeltaGiB: number(m.swapUsedDeltaGiB),
        streamSha256: sha(object(object(streams.files).memory).sha256), gaps: null },
      supervisorSha256: sha(launch.scriptSha256),
    };
  });
  const completed = attempts.findLast((a) => a.outcome === "completed" && a.steps === run.recipe.steps);
  const checkpoints = rows(record.checkpoints).map((value) => {
    const c = object(value), hash = sha(c.sha256);
    const final = c.file === "lora.safetensors";
    const recordedStep = number(c.step);
    const trainingState = object(c.trainingState);
    const metadataStep = trainingState.source === "safetensors-training-info" && typeof trainingState.step === "number"
      && Number.isSafeInteger(trainingState.step) && trainingState.step >= 0 ? trainingState.step : null;
    const adapter = candidates.find((a) => a.sha256 === hash);
    // A null filename step on an interrupted final file is NOT the target step.
    const inferredStep = final && completed && run.status === "succeeded" ? completed.steps : null;
    return {
      file: text(c.file), sha256: hash, byteLength: number(c.byteLength), step: recordedStep ?? metadataStep ?? inferredStep,
      stepSource: recordedStep !== null ? "checkpoint-record" : metadataStep !== null ? "checkpoint-training-state" : inferredStep !== null ? "completed-run-final" : "unrecorded",
      final, keys: number(c.keys), modules: number(c.loraModules), audioKeys: number(c.audioKeys),
      keysMatchReference: typeof c.keysMatchReference === "boolean" ? c.keysMatchReference : null,
      adapter: adapter ? { state: adapter.state, reason: adapter.stateReason, stateChangedAt: adapter.stateChangedAt, importedAt: adapter.importedAt,
        recordedStep: adapter.provenance.checkpointStep, keyMap: adapter.keyMap } : null,
      adapterUrl: hash ? `/api/adapters/${hash}` : null,
    };
  }).sort((a, b) => (a.step ?? -1) - (b.step ?? -1));
  const items = run.manifest.items;
  const sourceRuns = [...new Set(items.flatMap((item) => { const id = text(object(item.source).runId); return id ? [id] : []; }))];
  const audit = object(record.setAudit);
  const boundAudit = object(audit.report);
  const auditItems = rows(boundAudit.items).map(object);
  const auditMatches = boundAudit.setId === run.setId && boundAudit.setDigest === run.setDigest && boundAudit.recipeDigest === run.recipeDigest;
  const measured = auditMatches ? auditItems.filter((i) => i.status === "measured") : [];
  const detectedFaces = measured.reduce((n, i) => n + rows(i.faces).length, 0);
  const streamFiles = Object.fromEntries(Object.entries(object(streams.files)).map(([name, value]) => { const f = object(value); return [name, { sha256: sha(f.sha256), rows: number(f.rows) }]; }));
  const samples = rows(streams.samples).map(object).filter((s) => sha(s.sha256) !== null).map((s) => ({
    step: number(s.step), cell: number(s.index), sha256: sha(s.sha256)!, width: number(s.width), height: number(s.height), bytes: number(s.bytes), launchId: text(s.launchId),
    url: `/api/training/runs/${run.runId}/samples/${s.sha256}`,
  }));
  const base = object(object(record.preflight).base);
  return {
    version: 1 as const,
    run: { id: run.runId, subjectId: run.subjectId, subjectName: run.subjectName, status: run.status, createdAt: run.createdAt, updatedAt: run.updatedAt,
      recipeId: run.recipeId, recipeDigest: run.recipeDigest, recipe: run.recipe, backendId: run.backendId, trigger: run.trigger },
    checkpoint: checkpoints.find((c) => c.final) ?? checkpoints.at(-1) ?? null,
    checkpoints, attempts, continuation,
    loss: { recordedPoints: allPoints.length, curve: lossCurve(allPoints), source: text(compact.source), meaning: "Training loss measures fit to the training set, not identity or held-out quality. Windows are non-overlapping, per launch; resumed/discarded steps remain in the raw record.", seriesUrl: `/api/training/runs/${run.runId}/live?full=1` },
    memory: { unit: "GiB (2^30 bytes)", source: "/proc/meminfo and trainer process-group RSS, supervisor sampled at approximately 1 Hz",
      limits: "Spark host and GPU share memory. Pool drop is system-wide and includes other consumers; RSS overlaps the pool and is not dedicated VRAM. Sampled extrema are not continuous peaks; gaps and preview-specific peaks were not recorded as coverage facts." },
    dataset: { setId: run.setId, digest: run.setDigest, train: items.filter((i) => i.role === "train").length, heldOut: items.filter((i) => i.role === "held-out").length, dropped: items.filter((i) => i.role === "dropped").length,
      items: items.map((i) => ({ position: i.position, kind: i.kind, role: i.role, bytesSha256: i.bytesSha256, source: i.source, caption: i.caption })),
      sourceRuns: sourceRuns.map((id) => ({ runId: id, receiptUrl: `/api/receipts/${id}` })),
      frozenAudit: { status: Object.hasOwn(record, "setAudit") ? text(audit.status) ?? "unavailable" : "not-recorded-at-start", sha256: sha(audit.auditSha256),
        matchesRun: auditMatches, measuredItems: auditMatches ? measured.length : null, detectedFaces: auditMatches ? detectedFaces : null,
        unknownItems: auditMatches ? auditItems.filter((i) => i.status !== "measured").length : null,
        itemFacts: auditMatches ? auditItems.map((i) => ({ position: number(i.position), bytesSha256: sha(i.bytesSha256), status: text(i.status), faces: rows(i.faces), reason: text(i.reason) })) : [],
        meaning: "Dataset face presence/pose only; not a trained-output identity score. A later set inspection is separate evidence and is never substituted into this Run." },
      latestInspectionUrl: `/api/training/sets/${run.setId}/audit` },
    provenance: { streamFiles, baseFiles: rows(base.files).map((value) => { const f = object(value); return { role: text(f.role), sha256: sha(f.sha256), verification: text(f.verified), byteLength: number(f.byteLength) }; }) },
    previews: { plan: run.previewPlan, planSha256: run.previewPlanDigest, samples, meaning: "Trainer sampler previews, not judged Lab takes. A held-out prompt label does not establish held-out image data or unseen lineage." },
    evaluation: { aggregateScore: null, coverage: evaluation?.coverage ?? null, judgments: evaluation?.judgments ?? [], checkpoint: evaluation?.checkpoint ?? null,
      /* Each counted take's strength, so a verdict reads in strength names ("Full better than LoRA off"). */
      takes: (evaluation?.cells ?? []).flatMap((cell) => (cell.takes ?? []).map((take) => ({ runId: take.runId, strength: take.strength }))), limits: evaluation?.limits ?? [], reason: "No calibrated overall identity score is recorded. Review exact checkpoint takes and existing artist verdicts separately.", url: `/api/training/runs/${run.runId}/evaluation`,
      missingMetrics: ["held-out validation loss", "trained-output identity score", "outfit cluster score", "gradient norm", "per-sigma loss"] },
    links: { run: `/api/training/runs/${run.runId}`, live: `/api/training/runs/${run.runId}/live?full=1`, report: `/api/training/runs/${run.runId}/report` },
  };
}
export type TrainingReport = ReturnType<typeof projectTrainingReport>;
