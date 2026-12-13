import "server-only";
import { comfyEngineIdentity, takeGpuPeak } from "@/lib/comfy/client";
import { gpuPeaksAreBoxWide, takeHostMemoryWatch } from "@/lib/comfy/host-memory-watch";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { resolveMotionEngine } from "@/lib/comfy/ltx-timing";
import { measured } from "@/lib/qa/metrics";
import {
  telemetryAttemptScope,
  type TelemetryAttemptScope,
} from "@/lib/qa/telemetry-attempt-scope";
import { TELEMETRY_RECOVERY_POLICY } from "@/lib/qa/telemetry-recovery";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { cockpitDb } from "@/lib/server/sqlite";
import { readDeadLetterCounter } from "@/lib/qa/telemetry-dead-letter-history";
import { composeShotPrompt, shotCastCharacterIds, shotCharacterId } from "@/lib/projects/prompt";
import { resolvedLtxMotionPrompt } from "@/lib/projects/ltx-reference-snapshot";
import { resolveNegative } from "@/lib/projects/presets";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";

/**
 * Durable render-intelligence store. Projects are disposable workspaces; this
 * SQLite ledger is the long-term lab notebook that survives project deletion.
 */

export const TELEMETRY_SCHEMA_VERSION = "telemetry-intelligence-v1";

type Primitive = string | number | null;

export interface DashboardRender {
  id: string;
  kind: string;
  stage: string | null;
  status: string;
  shotId: string | null;
  projectId: string | null;
  shotLabel?: string | null;
  projectName?: string | null;
  engine?: string | null;
  method?: string | null;
  seconds: number | null;
  attempts: number;
  at: string;
  error: string | null;
}

export type ForensicPriority = "critical" | "high" | "medium" | "info";
export type ForensicCategory =
  | "failure"
  | "qa"
  | "motion"
  | "critic"
  | "performance"
  | "duration"
  | "prompt"
  | "baseline";

export interface ForensicCase {
  id: string;
  kind: string;
  scope: TelemetryAttemptScope;
  /**
   * Exact durable job-ledger identity, when telemetry.job_id joins a real Run.
   * A prompt id or telemetry attempt id is never promoted into this shape.
   */
  run: {
    id: string;
    kind: string;
    projectId: string;
    shotId: string | null;
    resourceType: string | null;
    resourceId: string | null;
    /** Present only when the Run has at least one immutable receipt event. */
    receiptPath: string | null;
  } | null;
  priority: ForensicPriority;
  category: ForensicCategory;
  title: string;
  summary: string;
  projectId: string | null;
  projectName: string | null;
  shotId: string | null;
  shotLabel: string | null;
  stage: string | null;
  status: string;
  engine: string | null;
  method: string | null;
  templateId: string | null;
  at: string;
  seconds: number | null;
  queueSeconds: number | null;
  dimensions: string | null;
  seed: number | null;
  qualityTier: string | null;
  evidence: string[];
  recommendations: string[];
  prompt: string | null;
  negativePrompt: string | null;
  context: Record<string, unknown>;
  measurements: Record<string, unknown>;
  workflow: {
    hash: string | null;
    templateId: string | null;
    nodeCount: number;
    nodeTypes: Record<string, number>;
    graph: unknown | null;
  };
  knobs: SamplerKnobs;
  artifacts: {
    role: string;
    filename: string;
    subfolder: string | null;
    type: string | null;
    mediaKind: string | null;
    width: number | null;
    height: number | null;
    seconds: number | null;
    existsOnDisk: boolean | null;
  }[];
  /** Direct media refs off the attempt row — present even when telemetry_artifacts has no rows (library renders). */
  keyframeRef: { filename: string; subfolder: string; type: string } | null;
  clipRef: { filename: string; subfolder: string; type: string } | null;
  siblings: {
    id: string;
    status: string;
    stage: string | null;
    engine: string | null;
    seconds: number | null;
    at: string;
    seed: number | null;
    workflowHash: string | null;
    qualityTier: string | null;
    gateScore: number | null;
    gateVerdict: string | null;
    /** Human-readable deltas vs THIS attempt — what actually changed. */
    diff: string[];
    /** Full prompt so the UI can word-diff it against the focal attempt. */
    prompt: string | null;
    knobs: SamplerKnobs;
    /** Node-level graph deltas vs the focal attempt (only when hashes differ). */
    workflowDiff: string[];
    keyframeRef: { filename: string; subfolder: string; type: string } | null;
    /** True when the user kept this take (keyframe-adopted preference). */
    adopted: boolean;
  }[];
  /** Gate retake ladder: every review with its keyframe file, oldest first. */
  retakes: {
    verdict: string;
    score: number;
    attempt: number | null;
    reasons: string[];
    keyframe: string | null;
    at: string;
  }[];
  recommendationStates: Record<string, { id: string; status: "open" | "tried" | "worked" | "failed" }>;
}

export interface TelemetryDashboardPayload {
  generatedAt: string;
  schemaVersion: string;
  recovery: typeof TELEMETRY_RECOVERY_POLICY & {
    quarantinedRecommendationRecords: number;
  };
  renders: DashboardRender[];
  gate: {
    total: number;
    pass: number;
    fail: number;
    retakes: number;
    savedByRetake: number;
    recent: Record<string, unknown>[];
  };
  vlm: { scores: number[]; recent: Record<string, unknown>[] };
  clips: Record<string, unknown>[];
  intelligence: {
    attempts: number;
    succeeded: number;
    failed: number;
    stopped: number;
    gpuSeconds: number;
    wastedSeconds: number;
    topFailures: { reason: string; count: number }[];
    byEngine: {
      engine: string;
      stage: string;
      count: number;
      avgSeconds: number | null;
      failRate: number;
    }[];
    preferenceEvents: number;
    recentPreferences: Record<string, unknown>[];
  };
  forensics: {
    cases: ForensicCase[];
    watchCount: number;
    criticalCount: number;
  };
  insights: {
    clusters: {
      kind: "gate-reason" | "vlm-problem" | "dead-motion" | "render-regression";
      key: string;
      count: number;
      /** Distinct shots/entities involved — 1 shot × 12 fails reads very differently from 12 shots × 1. */
      shots: number;
      observation: string;
    }[];
    deadLetters: { site: string; count: number; lastError: string; lastAt: string }[];
    /** Measured gate-metric distributions vs their thresholds — is contrast-floor-12 even right? */
    calibration: {
      metric: string;
      threshold: number;
      values: number[];
      failShare: number | null;
    }[];
    /** Scenes where the gate fails disproportionately — location/prompt problems, not shot problems. */
    hotspots: {
      sceneNumber: number;
      projectName: string | null;
      attempts: number;
      gateFails: number;
      failRate: number;
    }[];
    /** Recent-window vs baseline quality trend. Null when the sample is too small to mean anything. */
    drift: {
      metric: string;
      recent: number;
      baseline: number;
      recentN: number;
      baselineN: number;
    }[];
    /**
     * Confounded next-attempt outcomes. These are associations only: the old
     * receipts do not prove a fixed seed plus prompt/graph-only delta.
     */
    observedNextAttemptOutcomes: {
      reason: string;
      laterLadderAttempts: number;
      laterLadderPasses: number;
      laterResetAttempts: number;
      laterResetPasses: number;
      provenance: "confounded";
    }[];
  };
}

interface JobLike {
  id: string;
  kind: string;
  status: string;
  projectId: string;
  shotId: string | null;
  stage: "keyframe" | "clip" | null;
  parentId?: string | null;
  promptId?: string | null;
  attempts?: number;
  payload?: Record<string, unknown>;
  result?: Record<string, unknown>;
  lastError?: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

function now(): string {
  return new Date().toISOString();
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return "{}";
  }
}

function parseJson(value: unknown, fallback: unknown): unknown {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

function hash(value: unknown): string {
  return createHash("sha1").update(safeJson(value)).digest("hex");
}

function workflowStats(workflow: unknown): { nodeCount: number; nodeTypes: Record<string, number> } {
  if (!workflow || typeof workflow !== "object" || Array.isArray(workflow)) {
    return { nodeCount: 0, nodeTypes: {} };
  }
  const nodeTypes: Record<string, number> = {};
  let nodeCount = 0;
  for (const node of Object.values(workflow as Record<string, unknown>)) {
    if (!node || typeof node !== "object" || Array.isArray(node)) continue;
    nodeCount += 1;
    const classType = (node as { class_type?: unknown }).class_type;
    const key = typeof classType === "string" && classType ? classType : "unknown";
    nodeTypes[key] = (nodeTypes[key] ?? 0) + 1;
  }
  return { nodeCount, nodeTypes };
}

// Shared, unit-tested coercion — null/undefined/"" → null, never a fake 0.
const num = measured;

function boolInt(value: boolean | null | undefined): number | null {
  return value == null ? null : value ? 1 : 0;
}

function upsert(table: string, record: Record<string, Primitive>): void {
  const keys = Object.keys(record);
  const placeholders = keys.map(() => "?").join(", ");
  const updates = keys
    .filter((k) => k !== "id")
    .map((k) => `${k} = excluded.${k}`)
    .join(", ");
  cockpitDb()
    .prepare(
      // COALESCE keeps an existing attempt linkage: a replayed/duplicate event
      // must never re-point history at whatever attempt is newest right now.
      `INSERT INTO ${table} (${keys.join(", ")}) VALUES (${placeholders})
       ON CONFLICT(id) DO UPDATE SET ${updates}`.replace(
        "render_attempt_id = excluded.render_attempt_id",
        "render_attempt_id = COALESCE(${table}.render_attempt_id, excluded.render_attempt_id)".replace("${table}", table),
      ),
    )
    .run(...keys.map((k) => record[k]));
}

/*
 * ONE ARTIFACT ROW PER ATTEMPT, ROLE AND FILENAME -- WHEN THE RECORDS CAN BE ONE FILE.
 *
 * `telemetry_artifacts` has a unique index on (render_attempt_id, role,
 * filename), and `recordArtifact`'s id hashes the whole ComfyUI reference,
 * subfolder included. A writer that knows only a clip's filename records
 * subfolder "", so for a clip saved into a folder its id differs from the full
 * reference's, `ON CONFLICT(id)` does not apply, and the second insert used to
 * fail on the index.
 *
 * That is how the dead letter at `ltx-semantic-worker.project-clip-metrics`,
 * 2026-11-11T14:37:51.820Z, failed, but the two records were not one Run's
 * (read off the live database, 2026-11-23). Run 9ab435ad rendered
 * a-b-take_ltx_reference_00001_.mp4 into video/comfyui-v0-45-0-a-b-2026-11-11.
 * Run 6e923092 was admitted at 14:32:04, and its render snapshot recorded the
 * shot's clip AT ADMISSION, 9ab435ad's take, under 6e923092. 9ab435ad's
 * semantic pass ran at 14:37:51, after 6e923092's render, and
 * `recordClipMetricsEvent` gave it to the shot's NEWEST clip attempt,
 * 6e923092. Merging that write would have put 9ab435ad's measurements on
 * 6e923092. The semantic pass now names the Run it measured and the clip's full
 * reference (`projectMeasurementsToTelemetry`), so it lands on 9ab435ad.
 *
 * The second clause still makes two records of ONE file idempotent: the row
 * already there is updated and keeps its id and first-recorded time. It MERGES:
 * a measurement the incoming record does not carry (null) never erases one
 * already recorded, and an empty subfolder -- a writer that knows only the
 * filename -- never erases a folder another writer named. It merges only when
 * the two records can name one file: the same type, and subfolders that are
 * equal or of which one is unknown (""). Two files of one name in two folders
 * are two files; the index cannot hold both, and merging would put one file's
 * folder and measurements on the other, so that write is REFUSED (it throws,
 * and its writer dead-letters) and the row stays as it was. A null attempt never
 * reaches this clause, since NULLs are distinct in a SQLite unique index, so
 * attempt-less rows behave exactly as before. The id clause is unchanged,
 * COALESCE on the attempt linkage included, and runs first when both match:
 * the id hashes the attempt, role and whole reference, so a row matching on id
 * is the row matching on the triple.
 */
function upsertArtifact(record: Record<string, Primitive>): void {
  const keys = Object.keys(record);
  const placeholders = keys.map(() => "?").join(", ");
  const sameReference = keys
    .filter((k) => k !== "id")
    .map((k) =>
      k === "render_attempt_id"
        ? "render_attempt_id = COALESCE(telemetry_artifacts.render_attempt_id, excluded.render_attempt_id)"
        : `${k} = excluded.${k}`,
    )
    .join(", ");
  const sameTriple = keys
    .filter((k) => !["id", "render_attempt_id", "role", "filename", "created_at"].includes(k))
    .map((k) => {
      if (k === "subfolder") {
        return "subfolder = CASE WHEN COALESCE(excluded.subfolder, '') = '' THEN telemetry_artifacts.subfolder ELSE excluded.subfolder END";
      }
      if (k === "updated_at") return "updated_at = excluded.updated_at";
      return `${k} = COALESCE(excluded.${k}, telemetry_artifacts.${k})`;
    })
    .join(", ");
  const sameFile = `COALESCE(excluded.type, '') = COALESCE(telemetry_artifacts.type, '')
       AND (COALESCE(excluded.subfolder, '') = '' OR COALESCE(telemetry_artifacts.subfolder, '') = ''
            OR excluded.subfolder = telemetry_artifacts.subfolder)`;
  const written = cockpitDb()
    .prepare(
      `INSERT INTO telemetry_artifacts (${keys.join(", ")}) VALUES (${placeholders})
       ON CONFLICT(id) DO UPDATE SET ${sameReference}
       ON CONFLICT(render_attempt_id, role, filename) DO UPDATE SET ${sameTriple} WHERE ${sameFile}`,
    )
    .run(...keys.map((k) => record[k]));
  // An insert, or either update, changes one row. Nothing changed only when the
  // triple matched a row naming a different file and the WHERE above refused it.
  if (Number(written.changes) === 0) {
    throw new Error(
      `telemetry_artifacts already records a different ${String(record.role)} named ${String(record.filename)} `
        + `for attempt ${String(record.render_attempt_id)} (another subfolder or type); the two files were not merged.`,
    );
  }
}

function refJson(ref: ComfyRef | null | undefined): string {
  return safeJson(ref ?? {});
}

function sceneKey(shot: Shot): string | null {
  return shot.sceneNumber == null ? null : String(shot.sceneNumber);
}

function activeSceneLook(project: Project, shot: Shot) {
  const key = sceneKey(shot);
  const look = key ? project.sceneLooks?.[key] : undefined;
  return look && look.characterId === shotCharacterId(shot) ? look : null;
}

/*
 * `activeLocation`, `activeLocationLook` and `selectedDesignAssets` were deleted
 * with #57 (2026-08-24): every field they read is gone. Their three telemetry
 * COLUMNS stay and are written null -- rows recorded before this still carry
 * their values, and dropping a column to stop writing it would destroy the
 * history that makes the old rows readable.
 */

function engineFor(job: JobLike, shot: Shot): string {
  // Keyframes are z-image, NOT the motion engine — without this branch a
  // keyframe attempt was labeled 'wan-ti2v', so the byEngine table attributed
  // z-image keyframe renders (and their gate failures) to the WAN video engine.
  // Match templateFor() and the library path.
  if (job.stage === "keyframe") return shot.pose?.imageName ? "z-image-pose" : "z-image";
  if (job.payload?.lane === "ltx-template-reference") return "ltx-template-reference";
  if (job.kind === "render-chain") {
    const e = typeof job.result?.engine === "string" ? job.result.engine : null;
    if (e === "motion") return "wan-ti2v-chain";
    if (e === "lipsync") return "wan-s2v-chain";
  }
  if (shot.method === "lipsync") return "wan-s2v";
  if (resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx") return "ltx";
  return "wan-ti2v";
}

function templateFor(job: JobLike, shot: Shot): string {
  if (job.stage === "keyframe") return shot.pose?.imageName ? "z-image-pose" : "z-image-turbo";
  if (job.payload?.lane === "ltx-template-reference") return "ltx-i2v-reference";
  if (shot.method === "lipsync") return "wan22-s2v";
  if (resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx") return "ltx25-i2v";
  return "wan22-ti2v-5b";
}

function duration(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 100) / 10) : null;
}

export function latestAttemptId(
  projectId: unknown,
  shotId: unknown,
  stage: "keyframe" | "clip" | null,
): string | null {
  if (typeof projectId !== "string" || typeof shotId !== "string") return null;
  const stageClause = stage ? "AND stage = ?" : "";
  const args = stage ? [projectId, shotId, stage] : [projectId, shotId];
  const row = cockpitDb()
    .prepare(
      `SELECT id FROM telemetry_render_attempts
       WHERE project_id = ? AND shot_id = ? ${stageClause}
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(...args) as { id?: string } | undefined;
  return row?.id ?? null;
}

export function recordRenderAttemptSnapshot(input: {
  job: JobLike;
  project: Project;
  shot: Shot;
}): void {
  const { job, project, shot } = input;
  if (job.kind !== "render-stage" && job.kind !== "render-chain") return;

  const composed = composeShotPrompt(project, shot);
  const negative = shot.useProjectNegative
    ? resolveNegative(project.negativePreset, project.customNegative)
    : shot.negativeOverride;
  const look = activeSceneLook(project, shot);
  const engine = engineFor(job, shot);
  const templateId = templateFor(job, shot);
  const createdAt = job.createdAt || now();

  upsert("telemetry_render_attempts", {
    id: job.id,
    job_id: job.id,
    parent_job_id: job.parentId ?? null,
    kind: job.kind,
    project_id: project.id,
    project_name: project.name,
    project_slug: project.slug,
    shot_id: shot.id,
    shot_label: shot.label,
    shot_index: shot.index,
    scene_number: shot.sceneNumber ?? null,
    stage: job.stage,
    method: shot.method,
    engine,
    template_id: templateId,
    workflow_hash: null,
    status: job.status,
    prompt_id: job.promptId ?? null,
    seed: shot.seed,
    quality_tier: shot.renderQuality ?? project.renderQuality ?? "draft",
    width: shot.width,
    height: shot.height,
    fps: shot.fps,
    frames: null,
    requested_duration: shot.durationSeconds,
    actual_duration: null,
    queue_seconds: duration(job.createdAt, job.startedAt),
    render_seconds: duration(job.startedAt, job.finishedAt),
    error: job.lastError ?? null,
    /*
     * STAGE-CORRECT since 2026-08-23. This was `shot.prompt` unconditionally.
     *
     * A sheet-pinned Shot carries TWO prompts: `Shot.prompt` is the KEYFRAME
     * text and `Shot.motionPrompt` is the CLIP text. Recording the keyframe
     * text as a CLIP attempt's raw prompt means two clips whose motion prompts
     * differ are recorded as having the same raw prompt -- and the sibling-diff
     * analysis in this same file reads `prompt_compiled ?? prompt_raw` when
     * asking why two renders came out differently.
     *
     * `resolvedLtxMotionPrompt` is the lane's own resolver, falling back to
     * `prompt` for legacy Shots that never had a motion prompt, so this records
     * exactly what the clip lane would submit rather than a second opinion.
     */
    prompt_raw: job.stage === "clip" ? resolvedLtxMotionPrompt(shot) : shot.prompt,
    prompt_compiled: composed,
    negative_prompt: negative,
    mood: project.mood,
    color_world: project.colorWorld,
    camera_move: shot.cameraMove ?? "",
    energy: shot.energy,
    character_description: project.castDescriptors?.[shotCharacterId(shot) ?? ""]?.description ?? null,
    character_look_name: look?.name ?? null,
    character_look_description: look?.description ?? null,
    // Always empty since #57 — see the note above the deleted helpers.
    //
    // `design_assets_json` is NOT NULL with a DEFAULT of '[]', so writing null
    // failed the constraint and took the whole telemetry_render_attempts row with
    // it: four clip-metric rows landed with only two attempt rows beside them, and
    // every join through `job_id` came back empty. The AI Director's dead-letter
    // validator caught it -- "NOT NULL constraint failed:
    // telemetry_render_attempts.design_assets_json" -- while I was blaming my own
    // queries for the missing links.
    //
    // '[]' is also the honest value. The other two columns are nullable and null
    // is right for them: no location was resolved. An empty ARRAY says no design
    // assets were attached, which is a fact, where null would say "unknown".
    location_description: null,
    location_look_description: null,
    design_assets_json: "[]",
    context_json: safeJson({
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      projectKind: project.kind ?? "music-video",
      aspect: project.aspect,
      continuity: project.continuity ?? "off",
      includeCharacter: shotCastCharacterIds(shot).length > 0,
      audioStart: shot.audioStart,
      audioEnd: shot.audioEnd,
      mode: shot.mode,
      promptEnhance: shot.promptEnhance,
      ltxProseSource: shot.ltxProseSource ?? null,
    }),
    artifact_keyframe_json: refJson(shot.keyframe),
    artifact_clip_json: refJson(shot.clip),
    created_at: createdAt,
    updated_at: now(),
    started_at: job.startedAt,
    finished_at: job.finishedAt,
  });

  if (shot.keyframe) {
    recordArtifact({
      renderAttemptId: job.id,
      projectId: project.id,
      shotId: shot.id,
      role: "keyframe",
      ref: shot.keyframe,
      mediaKind: "image",
    });
  }
  if (shot.clip) {
    recordArtifact({
      renderAttemptId: job.id,
      projectId: project.id,
      shotId: shot.id,
      role: "clip",
      ref: shot.clip,
      mediaKind: "video",
    });
  }
}

/**
 * Merge sampled VRAM/host peaks into an attempt's context receipts.
 *
 * ON THE DGX SPARK THE TWO PEAKS ARE ONE POOL READ TWICE, box-wide, helpers
 * included, so they are labelled `peakScope: "box-wide"` and joined by the
 * Run's own memory: MemAvailable just before submission and the lowest
 * MemAvailable, MemFree and SwapFree its polls saw (`host-memory-watch.ts`).
 * A Spark Run that ComfyUI never answered for still records those, because
 * they are the reading an OOM-killed Run needs. Every other profile writes
 * exactly the three keys it always wrote. All added keys are optional on read
 * (`lib/qa/gpu-memory-telemetry.ts`).
 */
function attachGpuPeak(whereColumn: "job_id" | "id", key: string, promptId: string | null): void {
  try {
    const peak = promptId ? takeGpuPeak(promptId) : null;
    const hostMemory = promptId ? takeHostMemoryWatch(promptId) : null;
    const sampledPeak = peak !== null && peak.samples > 0 ? peak : null;
    if (!sampledPeak && !hostMemory) return;
    const row = cockpitDb()
      .prepare(`SELECT context_json FROM telemetry_render_attempts WHERE ${whereColumn} = ?`)
      .get(key) as { context_json?: string } | undefined;
    if (!row) return;
    const ctx = asRecord(parseJson(row.context_json ?? "{}", {}));
    const gpu: Record<string, unknown> = sampledPeak
      ? { vramPeakMb: sampledPeak.vramUsedMb, hostPeakMb: sampledPeak.hostUsedMb, samples: sampledPeak.samples }
      : {};
    if (hostMemory) Object.assign(gpu, hostMemory);
    else if (gpuPeaksAreBoxWide()) gpu.peakScope = "box-wide";
    ctx.gpu = gpu;
    // WHICH ENGINE RAN IT. Recorded beside the peaks because the peaks are
    // meaningless without it: `--lowvram` and `--reserve-vram` change the
    // allocator behaviour that dominates them, and every node-internal fact this
    // repo pins (the in-node centre crop, the sigma ladder, the 0.7 conditioning
    // default) is a property of a ComfyUI build. Omitted rather than guessed when
    // no sample carried it.
    const engine = comfyEngineIdentity();
    if (engine) ctx.engine = engine;
    cockpitDb()
      .prepare(`UPDATE telemetry_render_attempts SET context_json = ? WHERE ${whereColumn} = ?`)
      .run(safeJson(ctx), key);
  } catch (error) {
    telemetryDeadLetter("attachGpuPeak", error);
  }
}

/** Mirror the durable job's parity state into the forensic attempt context. */
function attachTemplateParity(jobId: string, templateParity: unknown): void {
  if (!templateParity || typeof templateParity !== "object" || Array.isArray(templateParity)) return;
  const row = cockpitDb()
    .prepare("SELECT context_json FROM telemetry_render_attempts WHERE job_id = ?")
    .get(jobId) as { context_json?: string } | undefined;
  if (!row) return;
  const ctx = asRecord(parseJson(row.context_json ?? "{}", {}));
  ctx.templateParity = templateParity;
  cockpitDb()
    .prepare("UPDATE telemetry_render_attempts SET context_json = ?, updated_at = ? WHERE job_id = ?")
    .run(safeJson(ctx), now(), jobId);
}

export function updateRenderAttemptFromJob(job: JobLike): void {
  if (job.kind !== "render-stage" && job.kind !== "render-chain") return;
  const queueSeconds = duration(job.createdAt, job.startedAt);
  const renderSeconds = duration(job.startedAt, job.finishedAt);
  const output = job.result?.output;
  const outputRef =
    output && typeof output === "object" && !Array.isArray(output)
      ? (output as Partial<ComfyRef>)
      : null;
  const artifactPatch =
    outputRef &&
    typeof outputRef.filename === "string" &&
    typeof outputRef.subfolder === "string" &&
    typeof outputRef.type === "string"
      ? job.stage === "keyframe"
        ? { artifact_keyframe_json: safeJson(outputRef), artifact_clip_json: undefined }
        : { artifact_keyframe_json: undefined, artifact_clip_json: safeJson(outputRef) }
      : { artifact_keyframe_json: undefined, artifact_clip_json: undefined };

  const fields: Record<string, Primitive | undefined> = {
    status: job.status,
    prompt_id: job.promptId ?? null,
    queue_seconds: queueSeconds,
    render_seconds: renderSeconds,
    error: job.lastError ?? null,
    updated_at: now(),
    started_at: job.startedAt,
    finished_at: job.finishedAt,
    ...artifactPatch,
  };
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return;
  const set = entries.map(([k]) => `${k} = ?`).join(", ");
  cockpitDb()
    .prepare(`UPDATE telemetry_render_attempts SET ${set} WHERE job_id = ?`)
    .run(...entries.map(([, v]) => v), job.id);
  if (job.result?.templateParity !== undefined) {
    attachTemplateParity(job.id, job.result.templateParity);
  }
  if (job.finishedAt && job.promptId) attachGpuPeak("job_id", job.id, job.promptId);
}

/**
 * Dead-letter signal (P3): the lab notebook must never die silently. Every
 * telemetry write failure lands here — an in-memory counter (survives sqlite
 * outages), a throttled console.warn, and a best-effort kv mirror the
 * dashboard surfaces as a red banner. A receipts system whose own failures
 * are invisible decays into confident lies (review, 2026-07-05).
 *
 * THE PERSISTED ROW IS MERGED, NEVER REPLACED BY THIS PROCESS'S MEMORY
 * (2026-11-23). The mirror used to be written as `Object.fromEntries(deadLetters)`,
 * the failures THIS process had seen. After a restart that map starts empty, so
 * the first failure anywhere rewrote the row with that one site, at a count of 1:
 * every other site's recorded failures were erased, and a site that failed again
 * restarted its count. The row is the only record of those failures, and the
 * Director's "Mark as history" promises it is kept, so each write now starts from
 * the row: a site's count continues from the larger of the row's and memory's,
 * and every site the row holds stays in it.
 *
 * AND THE READ AND THE WRITE ARE ONE IMMEDIATE TRANSACTION. Next and the planning
 * runner are separate processes that both dead-letter; read and written apart,
 * a failure the other process saved between them was overwritten, and a read
 * that failed while the write succeeded wrote this process's memory alone, the
 * erasure above by another road. Inside a caller's open transaction the write
 * joins it (SQLite has no nested BEGIN, and a ROLLBACK here would end the
 * caller's). With sqlite down, the failure is counted in memory alone.
 */
const deadLetters = new Map<string, { count: number; lastError: string; lastAt: string }>();
const deadLetterWarned = new Map<string, number>();

export function telemetryDeadLetter(site: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const lastError = message.slice(0, 300);
  const lastAt = new Date().toISOString();
  let counted = false;
  // Counts this failure on top of `persisted` and returns the row to save: every
  // site the row holds, each at the larger of its saved and remembered count.
  const count = (persisted: Record<string, { count: number; lastError: string; lastAt: string }>) => {
    const stored = Object.hasOwn(persisted, site) ? persisted[site] : undefined;
    const prior = Math.max(deadLetters.get(site)?.count ?? 0, typeof stored?.count === "number" ? stored.count : 0);
    deadLetters.set(site, { count: prior + 1, lastError, lastAt });
    counted = true;
    const all = { ...persisted };
    for (const [name, remembered] of deadLetters) {
      const kept = Object.hasOwn(all, name) ? all[name] : undefined;
      if (!kept || typeof kept.count !== "number" || kept.count <= remembered.count) all[name] = { ...remembered };
    }
    return all;
  };
  try {
    const db = cockpitDb();
    const ownTransaction = (db as unknown as { isTransaction?: boolean }).isTransaction !== true;
    if (ownTransaction) db.exec("BEGIN IMMEDIATE");
    try {
      const all = count(readDeadLetterCounter(db).letters);
      db.prepare(
        `INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('telemetry_dead_letters', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(JSON.stringify(all), lastAt);
      if (ownTransaction) db.exec("COMMIT");
    } catch (failure) {
      if (ownTransaction) {
        try {
          db.exec("ROLLBACK");
        } catch {
          /* the transaction is already gone */
        }
      }
      throw failure;
    }
  } catch {
    /* sqlite itself down — the in-memory counter still holds the signal */
    if (!counted) count({});
  }
  const last = deadLetterWarned.get(site) ?? 0;
  if (Date.now() - last > 60_000) {
    deadLetterWarned.set(site, Date.now());
    console.warn(`[telemetry dead-letter] ${site}: ${message}`);
  }
}

export function telemetryDeadLetterReport(): Record<string, { count: number; lastError: string; lastAt: string }> {
  const merged: Record<string, { count: number; lastError: string; lastAt: string }> = {};
  try {
    const row = cockpitDb()
      .prepare(`SELECT value FROM cockpit_kv WHERE key = 'telemetry_dead_letters'`)
      .get() as { value?: string } | undefined;
    if (row?.value) Object.assign(merged, JSON.parse(row.value));
  } catch {
    /* fall through to memory */
  }
  for (const [site, entry] of deadLetters) {
    const prev = merged[site];
    if (!prev || prev.count < entry.count) merged[site] = { ...entry };
  }
  return merged;
}

/**
 * Library render receipts (P1): character turnarounds/looks/edits, location
 * establishing/views/looks, project character refs, design assets, and
 * keyframe variations previously called ComfyUI with NO receipt — invisible
 * to the lab notebook and to wasted-GPU accounting (review, 2026-07-05).
 * One row per queued prompt, finalized when the caller's poller adopts the
 * output. Reuses telemetry_render_attempts: entity name → shot_label,
 * sub-entity (look/view name) → character_look_name.
 */
/**
 * Batch-path cold-start attribution: the worker calls this AFTER its
 * prepareEngine call, patching the flag onto the attempt that actually pays
 * the model load. Reading the kv stamp at enqueue time attributed the load to
 * the WRONG attempt — the exact false alarm it was meant to fix (review
 * finding, 2026-07-05).
 */
export function markAttemptColdStart(jobId: string): void {
  try {
    const row = cockpitDb()
      .prepare(`SELECT context_json FROM telemetry_render_attempts WHERE job_id = ?`)
      .get(jobId) as { context_json?: string } | undefined;
    if (!row) return;
    const ctx = asRecord(parseJson(row.context_json ?? "{}", {}));
    ctx.coldStart = { at: now() };
    cockpitDb()
      .prepare(`UPDATE telemetry_render_attempts SET context_json = ?, updated_at = ? WHERE job_id = ?`)
      .run(safeJson(ctx), now(), jobId);
  } catch (error) {
    telemetryDeadLetter("markAttemptColdStart", error);
  }
}

/**
 * Cold-start context: prepareEngine stamps cockpit_kv when it frees VRAM for a
 * family switch. An attempt recorded within the window after that stamp paid a
 * model load — its render_seconds include load time, which otherwise reads as
 * "slow render" (the 115s Sunrise Shoreline false alarm, 2026-07-05).
 */
function recentColdStart(): { engine: string; at: string } | null {
  try {
    const row = cockpitDb()
      .prepare(`SELECT value FROM cockpit_kv WHERE key = 'last_cold_start'`)
      .get() as { value?: string } | undefined;
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as { engine?: string; workload?: string; at?: string };
    // Heavy Qwen shares an image-family policy marker, but records its actual
    // workload separately. Old stamps without that field retain their engine.
    const engine = parsed.workload || parsed.engine;
    if (!engine || !parsed.at) return null;
    const ageMs = Date.now() - new Date(parsed.at).getTime();
    // 15s: library routes record the attempt milliseconds after their own
    // prepareEngine; a wider window credits someone else's model load.
    return ageMs >= 0 && ageMs < 15_000 ? { engine, at: parsed.at } : null;
  } catch {
    return null;
  }
}

export function recordLibraryRenderAttempt(input: {
  kind: string;
  promptId: string;
  entityId?: string | null;
  entityName?: string | null;
  subEntityName?: string | null;
  projectId?: string | null;
  prompt: string;
  negativePrompt?: string | null;
  /** Exact engine when the caller owns one; omitted legacy calls remain Z-Image. */
  engine?: string | null;
  seed?: number | null;
  templateId?: string | null;
  width?: number | null;
  height?: number | null;
  workflow?: unknown;
  /** The trained weight live in the pipeline for this render (null = base model). */
  activeWeightRef?: string | null;
  activeWeightId?: string | null;
}): boolean {
  try {
    // Deterministic prompt ids make acceptance replay normal. Never let a
    // recovery pass reset an existing attempt's started/finished state (most
    // importantly, never regress terminal telemetry back to running).
    const existing = cockpitDb()
      .prepare("SELECT 1 AS present FROM telemetry_render_attempts WHERE id = ?")
      .get(input.promptId) as { present?: 1 } | undefined;
    if (existing?.present === 1) return true;
    const ts = now();
    upsert("telemetry_render_attempts", {
      id: input.promptId,
      job_id: input.promptId,
      parent_job_id: null,
      kind: input.kind,
      project_id: input.projectId ?? null,
      project_name: null,
      project_slug: null,
      shot_id: input.entityId ?? null,
      shot_label: input.entityName ?? null,
      shot_index: null,
      scene_number: null,
      stage: "keyframe",
      method: null,
      engine: input.engine ?? "z-image",
      template_id: input.templateId ?? "z-image-turbo",
      workflow_hash: input.workflow ? hash(input.workflow) : null,
      status: "running",
      prompt_id: input.promptId,
      seed: input.seed ?? null,
      quality_tier: null,
      width: input.width ?? null,
      height: input.height ?? null,
      fps: null,
      frames: null,
      requested_duration: null,
      actual_duration: null,
      queue_seconds: 0,
      render_seconds: null,
      error: null,
      prompt_raw: input.prompt,
      prompt_compiled: input.prompt,
      negative_prompt: input.negativePrompt ?? null,
      mood: null,
      color_world: null,
      camera_move: null,
      energy: null,
      character_description: null,
      character_look_name: input.subEntityName ?? null,
      character_look_description: null,
      location_description: null,
      location_look_description: null,
      design_assets_json: safeJson([]),
      active_weight_ref: input.activeWeightRef ?? null,
      active_weight_id: input.activeWeightId ?? null,
      context_json: safeJson({
        schemaVersion: "telemetry-intelligence-v1",
        libraryKind: input.kind,
        activeWeightRef: input.activeWeightRef ?? null,
        coldStart: recentColdStart(),
      }),
      artifact_keyframe_json: safeJson({}),
      artifact_clip_json: safeJson({}),
      created_at: ts,
      updated_at: ts,
      started_at: ts,
      finished_at: null,
    });
    if (input.workflow) {
      upsert("telemetry_workflow_snapshots", {
        id: hash(["workflow", input.promptId, hash(input.workflow)]),
        render_attempt_id: input.promptId,
        template_id: input.templateId ?? "z-image-turbo",
        workflow_hash: hash(input.workflow),
        workflow_json: safeJson(input.workflow),
        node_count: workflowStats(input.workflow).nodeCount,
        node_types_json: safeJson(workflowStats(input.workflow).nodeTypes),
        created_at: ts,
        updated_at: ts,
      });
    }
    return true;
  } catch (error) {
    telemetryDeadLetter("recordLibraryRenderAttempt", error);
    return false;
  }
}

/** Finalize a library render attempt when its poller adopts (or fails) it. */
export function finalizeLibraryRenderAttempt(
  promptId: string,
  status: "succeeded" | "failed",
  opts: { error?: string | null; artifact?: unknown } = {},
): void {
  attachGpuPeak("id", promptId, promptId);
  try {
    const ts = now();
    cockpitDb()
      .prepare(
        `UPDATE telemetry_render_attempts
         SET status = ?, error = ?, finished_at = ?, updated_at = ?,
             render_seconds = CASE
               WHEN started_at IS NOT NULL
               THEN (julianday(?) - julianday(started_at)) * 86400.0
               ELSE render_seconds END,
             artifact_keyframe_json = CASE WHEN ? != '' THEN ? ELSE artifact_keyframe_json END
         WHERE id = ? AND finished_at IS NULL`,
      )
      .run(
        status,
        opts.error ?? null,
        ts,
        ts,
        ts,
        opts.artifact ? safeJson(opts.artifact) : "",
        opts.artifact ? safeJson(opts.artifact) : "",
        promptId,
      );
  } catch (error) {
    telemetryDeadLetter("finalizeLibraryRenderAttempt", error);
  }
}

export function recordRenderWorkflow(input: {
  jobId: string;
  templateId: string;
  workflow: unknown;
  prompt?: string;
  negativePrompt?: string | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  frames?: number | null;
  actualDuration?: number | null;
  /** Trained weight spliced into this graph (null = base model) — render provenance. */
  activeWeightRef?: string | null;
  activeWeightId?: string | null;
  /** The attempt this artifact was DERIVED from (a clip's keyframe, a segment's
   *  predecessor, a V2V source) — the lineage link that lets you trace the chain. */
  parentJobId?: string | null;
}): void {
  const workflowHash = hash(input.workflow);
  const stats = workflowStats(input.workflow);
  const ts = now();
  const patch: Record<string, Primitive> = {
    template_id: input.templateId,
    workflow_hash: workflowHash,
    updated_at: ts,
  };
  if (input.prompt !== undefined) patch.prompt_compiled = input.prompt;
  if (input.negativePrompt !== undefined) patch.negative_prompt = input.negativePrompt;
  if (input.width !== undefined) patch.width = input.width;
  if (input.height !== undefined) patch.height = input.height;
  if (input.fps !== undefined) patch.fps = input.fps;
  if (input.frames !== undefined) patch.frames = input.frames;
  if (input.activeWeightRef !== undefined) patch.active_weight_ref = input.activeWeightRef;
  if (input.activeWeightId !== undefined) patch.active_weight_id = input.activeWeightId;
  if (input.parentJobId != null) patch.parent_job_id = input.parentJobId;
  if (input.actualDuration !== undefined) patch.actual_duration = input.actualDuration;
  const entries = Object.entries(patch);
  cockpitDb()
    .prepare(
      `UPDATE telemetry_render_attempts
       SET ${entries.map(([k]) => `${k} = ?`).join(", ")}
       WHERE job_id = ?`,
    )
    .run(...entries.map(([, v]) => v), input.jobId);

  upsert("telemetry_workflow_snapshots", {
    id: hash(["workflow", input.jobId, workflowHash]),
    render_attempt_id: input.jobId,
    template_id: input.templateId,
    workflow_hash: workflowHash,
    workflow_json: safeJson(input.workflow),
    node_count: stats.nodeCount,
    node_types_json: safeJson(stats.nodeTypes),
    created_at: ts,
    updated_at: ts,
  });
}

/** Read the exact pre-queue graph captured for a guarded render attempt. */
export function getSubmittedRenderWorkflow(
  jobId: string,
  templateId: string,
  expectedStableSha256?: string | null,
): unknown | null {
  const rows = cockpitDb()
    .prepare(
      `SELECT workflow_json FROM telemetry_workflow_snapshots
       WHERE render_attempt_id = ? AND template_id = ?
       ORDER BY created_at DESC, rowid DESC`,
    )
    .all(jobId, templateId) as { workflow_json?: string }[];
  for (const row of rows) {
    if (!row.workflow_json) continue;
    const workflow = parseJson(row.workflow_json, null);
    if (!expectedStableSha256) return workflow;
    try {
      if (stableJsonSha256(workflow) === expectedStableSha256) return workflow;
    } catch {
      // Keep searching older snapshots; malformed evidence must never match.
    }
  }
  return null;
}

/**
 * Preserve ComfyUI's post-replacement history graph beside (never over) the
 * submitted snapshot. Its role-specific id prevents identical graphs from
 * collapsing into one row.
 */
export function recordExecutedRenderWorkflow(input: {
  jobId: string;
  promptId: string;
  templateId: string;
  workflow: unknown;
}): void {
  const workflowHash = hash(input.workflow);
  const stats = workflowStats(input.workflow);
  const ts = now();
  upsert("telemetry_workflow_snapshots", {
    id: hash(["workflow", "executed", input.jobId, input.promptId, workflowHash]),
    render_attempt_id: input.jobId,
    template_id: `${input.templateId}:executed`,
    workflow_hash: workflowHash,
    workflow_json: safeJson(input.workflow),
    node_count: stats.nodeCount,
    node_types_json: safeJson(stats.nodeTypes),
    created_at: ts,
    updated_at: ts,
  });
}

export function recordArtifact(input: {
  renderAttemptId: string | null;
  projectId?: string | null;
  shotId?: string | null;
  role: string;
  ref: ComfyRef;
  mediaKind?: "image" | "video" | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  seconds?: number | null;
  fileSize?: number | null;
  phash?: string | null;
  existsOnDisk?: boolean | null;
}): void {
  const id = hash(["artifact", input.renderAttemptId, input.role, input.ref]);
  const ts = now();
  upsertArtifact({
    id,
    render_attempt_id: input.renderAttemptId,
    project_id: input.projectId ?? null,
    shot_id: input.shotId ?? null,
    role: input.role,
    filename: input.ref.filename,
    subfolder: input.ref.subfolder,
    type: input.ref.type,
    media_kind: input.mediaKind ?? null,
    width: input.width ?? null,
    height: input.height ?? null,
    fps: input.fps ?? null,
    seconds: input.seconds ?? null,
    file_size: input.fileSize ?? null,
    phash: input.phash ?? null,
    exists_on_disk: boolInt(input.existsOnDisk),
    created_at: ts,
    updated_at: ts,
  });
}

export function recordPreferenceEvent(record: Record<string, unknown>): void {
  const at = typeof record.at === "string" ? record.at : now();
  const kind = typeof record.kind === "string" ? record.kind : "preference";
  const projectId = typeof record.projectId === "string" ? record.projectId : null;
  const shotId = typeof record.shotId === "string" ? record.shotId : null;
  const keyframe = typeof record.keyframe === "string" ? record.keyframe : null;
  const artifact = keyframe ?? (typeof record.clip === "string" ? record.clip : null);
  const seed = num(record.seed);
  const renderAttemptId =
    kind === "qa-keyframe" || kind === "vlm-keyframe" || kind === "keyframe-adopted"
      ? latestAttemptId(projectId, shotId, "keyframe")
      : latestAttemptId(projectId, shotId, null);

  upsert("telemetry_preferences", {
    id: hash(["pref", kind, at, projectId, shotId, artifact, seed, record]),
    kind,
    render_attempt_id: renderAttemptId,
    project_id: projectId,
    shot_id: shotId,
    prompt: typeof record.prompt === "string" ? record.prompt : null,
    seed,
    artifact_filename: artifact,
    event_json: safeJson(record),
    created_at: at,
  });

  if (kind === "qa-keyframe") recordKeyframeReview(record, at, renderAttemptId);
  if (kind === "vlm-keyframe") recordVlmReview(record, at, renderAttemptId);
}

function recordKeyframeReview(
  record: Record<string, unknown>,
  at: string,
  renderAttemptId: string | null,
): void {
  const projectId = typeof record.projectId === "string" ? record.projectId : null;
  const shotId = typeof record.shotId === "string" ? record.shotId : null;
  const keyframe = typeof record.keyframe === "string" ? record.keyframe : null;
  const verdict = record.verdict === "pass" ? "pass" : "fail";
  const score = num(record.score) ?? 0;
  const attempt = num(record.attempt);
  upsert("telemetry_keyframe_reviews", {
    id: hash(["qa", at, projectId, shotId, keyframe, record.seed, attempt]),
    render_attempt_id: renderAttemptId,
    project_id: projectId,
    shot_id: shotId,
    method: typeof record.method === "string" ? record.method : null,
    seed: num(record.seed),
    attempt,
    verdict,
    score,
    reasons_json: safeJson(Array.isArray(record.reasons) ? record.reasons : []),
    measured_json: safeJson(record.measured ?? {}),
    keyframe_filename: keyframe,
    phash: typeof record.phash === "string" ? record.phash : null,
    gate_version: typeof record.gateVersion === "string" ? record.gateVersion : null,
    thresholds_json: safeJson(record.thresholds ?? {}),
    created_at: at,
  });
}

function recordVlmReview(
  record: Record<string, unknown>,
  at: string,
  renderAttemptId: string | null,
): void {
  const projectId = typeof record.projectId === "string" ? record.projectId : null;
  const shotId = typeof record.shotId === "string" ? record.shotId : null;
  const keyframe = typeof record.keyframe === "string" ? record.keyframe : null;
  const score = num(record.score);
  if (score == null) return;
  upsert("telemetry_vlm_reviews", {
    id: hash(["vlm", at, projectId, shotId, keyframe, record.seed, score]),
    render_attempt_id: renderAttemptId,
    project_id: projectId,
    shot_id: shotId,
    keyframe_filename: keyframe,
    seed: num(record.seed),
    score,
    problems_json: safeJson(Array.isArray(record.problems) ? record.problems : []),
    note: typeof record.note === "string" ? record.note : null,
    created_at: at,
  });
}

/**
 * `measured` names the Run that rendered the clip and the clip's full ComfyUI
 * reference, for a writer that knows them: the semantic pass measures one Run's
 * output (`projectMeasurementsToTelemetry`). Without it the clip goes to the
 * shot's NEWEST clip attempt with subfolder "", which is the Run that rendered
 * it only until the next one is admitted: on 2026-11-11 a semantic pass that ran
 * after the next Run's render gave Run 9ab435ad's clip to Run 6e923092 (see
 * `upsertArtifact`).
 */
export function recordClipMetricsEvent(
  record: Record<string, unknown>,
  measured?: { renderAttemptId: string; clip: ComfyRef },
): void {
  if (record.kind !== "clip-metrics") return;
  const at = typeof record.at === "string" ? record.at : now();
  const projectId = typeof record.projectId === "string" ? record.projectId : null;
  const shotId = typeof record.shotId === "string" ? record.shotId : null;
  const clip = measured?.clip.filename ?? (typeof record.clip === "string" ? record.clip : null);
  const renderAttemptId = measured?.renderAttemptId ?? latestAttemptId(projectId, shotId, "clip");
  const seconds = num(record.seconds);
  upsert("telemetry_clip_metrics", {
    id: hash(["clip", at, projectId, shotId, clip]),
    render_attempt_id: renderAttemptId,
    project_id: projectId,
    shot_id: shotId,
    clip_filename: clip,
    method: typeof record.method === "string" ? record.method : null,
    engine: typeof record.engine === "string" ? record.engine : null,
    label: typeof record.label === "string" ? record.label : null,
    frames: num(record.frames),
    fps: num(record.fps),
    seconds,
    width: num(record.width),
    height: num(record.height),
    motion_mean: num(record.motionMean),
    face_motion_mean: num(record.faceMotionMean),
    per_second_motion_json: safeJson(
      Array.isArray(record.perSecondMotion) ? record.perSecondMotion : [],
    ),
    dead_seconds: num(record.deadSeconds),
    max_jumps_json: safeJson(Array.isArray(record.maxJumps) ? record.maxJumps : []),
    color_spread: num(record.colorSpread),
    color_jump_max: num(record.colorJumpMax),
    identity_self: num(record.identitySelf),
    identity_anchor: num(record.identityAnchor),
    meta_json: safeJson(record),
    created_at: at,
  });
  if (clip) {
    recordArtifact({
      renderAttemptId,
      projectId,
      shotId,
      role: "clip",
      ref: measured?.clip ?? { filename: clip, subfolder: "", type: "output" },
      mediaKind: "video",
      width: num(record.width),
      height: num(record.height),
      fps: num(record.fps),
      seconds,
      existsOnDisk: null,
    });
  }
}

async function readJsonl(file: string, limit: number): Promise<Record<string, unknown>[]> {
  try {
    const raw = await fs.readFile(file, "utf8");
    return raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .slice(-limit)
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return {};
        }
      });
  } catch {
    return [];
  }
}

export async function backfillLegacyTelemetryLedgers(
  limit = 5000,
  options?: { acknowledgedLinkageRisk?: boolean },
): Promise<void> {
  if (!options?.acknowledgedLinkageRisk) {
    throw new Error(
      "Legacy telemetry import is quarantined; run it only as an explicit maintenance migration with linkage risk acknowledged.",
    );
  }
  // Explicit maintenance migration only. Replaying legacy events re-derived
  // each event's render_attempt_id as "the shot's newest attempt at replay
  // time" and the upsert overwrote the stored linkage — historical gate
  // failures silently migrated onto NEW attempts, poisoning sibling
  // comparison and forensics (review receipts, 2026-07-05).
  const db = cockpitDb();
  const done = db
    .prepare(`SELECT value FROM cockpit_kv WHERE key = 'telemetry_backfill_v1'`)
    .get() as { value?: string } | undefined;
  if (done?.value) return;
  // The guarded resolver, migrated 2026-08-23 with the other eight modules that
  // inlined this condition. Function-local rather than module-level because this
  // reader is called per request; the guard behaves identically either way.
  const dataDir = resolveStoreDataDir();
  const [preferences, clips] = await Promise.all([
    readJsonl(path.join(dataDir, "preferences.jsonl"), limit),
    readJsonl(path.join(dataDir, "telemetry.jsonl"), limit),
  ]);
  for (const r of preferences) recordPreferenceEvent(r);
  for (const r of clips) recordClipMetricsEvent(r);
  const stamp = new Date().toISOString();
  db.prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('telemetry_backfill_v1', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(stamp, stamp);
}

function rows<T = Record<string, unknown>>(
  sql: string,
  args: Primitive[] = [],
): T[] {
  return cockpitDb().prepare(sql).all(...args) as T[];
}

function one<T = Record<string, unknown>>(
  sql: string,
  args: Primitive[] = [],
): T | null {
  return (cockpitDb().prepare(sql).get(...args) as T | undefined) ?? null;
}

function projectWhere(projectId?: string | null, alias = ""): { sql: string; args: Primitive[] } {
  if (!projectId) return { sql: "", args: [] };
  const prefix = alias ? `${alias}.` : "";
  return { sql: `WHERE ${prefix}project_id = ?`, args: [projectId] };
}

function renderRowsFromAttempts(projectId: string | null, limit: number): DashboardRender[] {
  const where = projectWhere(projectId);
  return rows<{
    id: string;
    kind: string;
    stage: string | null;
    status: string;
    shot_id: string | null;
    project_id: string | null;
    shot_label: string | null;
    project_name: string | null;
    engine: string | null;
    method: string | null;
    render_seconds: number | null;
    created_at: string;
    error: string | null;
  }>(
    `SELECT id, kind, stage, status, shot_id, project_id, shot_label, project_name,
            engine, method, render_seconds, created_at, error
     FROM telemetry_render_attempts ${where.sql}
     ORDER BY created_at DESC LIMIT ?`,
    [...where.args, limit],
  ).map((r) => ({
    id: r.id,
    kind: r.kind,
    stage: r.stage,
    status: r.status,
    shotId: r.shot_id,
    projectId: r.project_id,
    shotLabel: r.shot_label,
    projectName: r.project_name,
    engine: r.engine,
    method: r.method,
    seconds: r.render_seconds,
    attempts: 0,
    at: r.created_at,
    error: r.error,
  }));
}

function renderRowsFromJobs(projectId: string | null, limit: number, skipIds: Set<string>): DashboardRender[] {
  const where = projectId ? "WHERE project_id = ?" : "";
  const args: Primitive[] = projectId ? [projectId, limit] : [limit];
  return rows<{
    id: string;
    kind: string;
    status: string;
    project_id: string | null;
    shot_id: string | null;
    stage: string | null;
    attempts: number;
    created_at: string;
    started_at: string | null;
    finished_at: string | null;
    last_error: string | null;
  }>(
    `SELECT id, kind, status, project_id, shot_id, stage, attempts, created_at,
            started_at, finished_at, last_error
     FROM cockpit_jobs ${where}
     ORDER BY created_at DESC LIMIT ?`,
    args,
  )
    .filter((r) => !skipIds.has(r.id) && (r.kind === "render-stage" || r.kind === "render-chain"))
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      stage: r.stage,
      status: r.status,
      shotId: r.shot_id,
      projectId: r.project_id,
      seconds: duration(r.started_at, r.finished_at),
      attempts: r.attempts,
      at: r.created_at,
      error: r.last_error,
    }));
}

interface AttemptRow {
  id: string;
  job_id: string | null;
  kind: string;
  project_id: string | null;
  project_name: string | null;
  shot_id: string | null;
  shot_label: string | null;
  stage: string | null;
  method: string | null;
  engine: string | null;
  template_id: string | null;
  workflow_hash: string | null;
  status: string;
  seed: number | null;
  quality_tier: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  frames: number | null;
  requested_duration: number | null;
  actual_duration: number | null;
  queue_seconds: number | null;
  render_seconds: number | null;
  error: string | null;
  prompt_raw: string | null;
  prompt_compiled: string | null;
  negative_prompt: string | null;
  context_json: string;
  artifact_keyframe_json: string;
  artifact_clip_json: string;
  created_at: string;
  durable_run_id: string | null;
  durable_run_kind: string | null;
  durable_run_project_id: string | null;
  durable_run_shot_id: string | null;
  durable_run_resource_type: string | null;
  durable_run_resource_id: string | null;
  has_generation_receipt: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function priorityRank(priority: ForensicPriority): number {
  if (priority === "critical") return 4;
  if (priority === "high") return 3;
  if (priority === "medium") return 2;
  return 1;
}

function strongerPriority(a: ForensicPriority, b: ForensicPriority): ForensicPriority {
  return priorityRank(a) >= priorityRank(b) ? a : b;
}

function dimensions(r: AttemptRow): string | null {
  return r.width && r.height ? `${r.width}x${r.height}` : null;
}

function uniqueList(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

/**
 * The gate's retake ladder for a shot: reviews bind one-per-attempt-row (each
 * seed re-roll re-render creates a NEW attempt), so "reviews of this attempt"
 * is always a single rung (review finding, 2026-07-05). The ladder lives at
 * the SHOT level: newest reviews sliced back to the latest attempt=0 rung —
 * the most recent gate run, oldest first.
 */
function shotRetakeLadder(
  shotId: string | null,
  projectId: string | null,
): ForensicCase["retakes"] {
  if (!shotId) return [];
  const recent = rows<{
    verdict: string;
    score: number;
    attempt: number | null;
    reasons_json: string;
    keyframe_filename: string | null;
    created_at: string;
  }>(
    `SELECT verdict, score, attempt, reasons_json, keyframe_filename, created_at
     FROM telemetry_keyframe_reviews
     WHERE shot_id = ? ${projectId ? "AND project_id = ?" : ""}
     ORDER BY created_at DESC LIMIT 12`,
    projectId ? [shotId, projectId] : [shotId],
  ).reverse();
  let start = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    if ((recent[i].attempt ?? 0) === 0) {
      start = i;
      break;
    }
  }
  return recent.slice(start).map((g) => ({
    verdict: g.verdict,
    score: g.score,
    attempt: g.attempt,
    reasons: asStringArray(parseJson(g.reasons_json, [])),
    keyframe: g.keyframe_filename,
    at: g.created_at,
  }));
}

function forensicCases(
  projectId: string | null,
  limit: number,
  exactCaseId: string | null = null,
): ForensicCase[] {
  const where = projectWhere(projectId, "a");
  let attempts = rows<AttemptRow>(
    `SELECT a.id, a.job_id, a.kind, a.project_id, a.project_name, a.shot_id,
            a.shot_label, a.stage, a.method, a.engine, a.template_id,
            a.workflow_hash, a.status, a.seed, a.quality_tier, a.width,
            a.height, a.fps, a.frames, a.requested_duration, a.actual_duration,
            a.queue_seconds, a.render_seconds, a.error, a.prompt_raw,
            a.prompt_compiled, a.negative_prompt, a.context_json,
            a.artifact_keyframe_json, a.artifact_clip_json, a.created_at,
            j.id AS durable_run_id, j.kind AS durable_run_kind,
            j.project_id AS durable_run_project_id,
            j.shot_id AS durable_run_shot_id,
            j.resource_type AS durable_run_resource_type,
            j.resource_id AS durable_run_resource_id,
            CASE WHEN j.id IS NOT NULL AND EXISTS (
              SELECT 1 FROM generation_receipt_events receipt
              WHERE receipt.run_id = j.id
            ) THEN 1 ELSE 0 END AS has_generation_receipt
     FROM telemetry_render_attempts a
     LEFT JOIN cockpit_jobs j ON j.id = a.job_id
     ${where.sql}
     ORDER BY a.created_at DESC LIMIT ?`,
    [...where.args, Math.max(80, limit)],
  );
  if (exactCaseId && !attempts.some((attempt) => attempt.id === exactCaseId)) {
    const exact = one<AttemptRow>(
      `SELECT a.id, a.job_id, a.kind, a.project_id, a.project_name, a.shot_id,
              a.shot_label, a.stage, a.method, a.engine, a.template_id,
              a.workflow_hash, a.status, a.seed, a.quality_tier, a.width,
              a.height, a.fps, a.frames, a.requested_duration,
              a.actual_duration, a.queue_seconds, a.render_seconds, a.error,
              a.prompt_raw, a.prompt_compiled, a.negative_prompt,
              a.context_json, a.artifact_keyframe_json, a.artifact_clip_json,
              a.created_at, j.id AS durable_run_id,
              j.kind AS durable_run_kind,
              j.project_id AS durable_run_project_id,
              j.shot_id AS durable_run_shot_id,
              j.resource_type AS durable_run_resource_type,
              j.resource_id AS durable_run_resource_id,
              CASE WHEN j.id IS NOT NULL AND EXISTS (
                SELECT 1 FROM generation_receipt_events receipt
                WHERE receipt.run_id = j.id
              ) THEN 1 ELSE 0 END AS has_generation_receipt
       FROM telemetry_render_attempts a
       LEFT JOIN cockpit_jobs j ON j.id = a.job_id
       WHERE a.id = ?`,
      [exactCaseId],
    );
    if (exact && (!projectId || exact.project_id === projectId)) {
      attempts = [exact, ...attempts];
    }
  }

  const cases = attempts.map((attempt) => {
    const gate = rows<{
      verdict: string;
      score: number;
      attempt: number | null;
      reasons_json: string;
      measured_json: string;
      keyframe_filename: string | null;
      created_at: string;
    }>(
      `SELECT verdict, score, attempt, reasons_json, measured_json, keyframe_filename, created_at
       FROM telemetry_keyframe_reviews
       WHERE render_attempt_id = ?
       ORDER BY created_at DESC LIMIT 5`,
      [attempt.id],
    );
    const vlm = rows<{
      score: number;
      problems_json: string;
      note: string | null;
      created_at: string;
    }>(
      `SELECT score, problems_json, note, created_at
       FROM telemetry_vlm_reviews
       WHERE render_attempt_id = ?
       ORDER BY created_at DESC LIMIT 5`,
      [attempt.id],
    );
    const clip = one<{
      frames: number | null;
      fps: number | null;
      seconds: number | null;
      motion_mean: number | null;
      face_motion_mean: number | null;
      per_second_motion_json: string;
      dead_seconds: number | null;
      color_spread: number | null;
      color_jump_max: number | null;
    }>(
      `SELECT frames, fps, seconds, motion_mean, face_motion_mean,
              per_second_motion_json, dead_seconds, color_spread, color_jump_max
       FROM telemetry_clip_metrics
       WHERE render_attempt_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [attempt.id],
    );
    const workflow = one<{
      workflow_hash: string;
      template_id: string;
      workflow_json: string;
      node_count: number;
      node_types_json: string;
    }>(
      `SELECT workflow_hash, template_id, workflow_json, node_count, node_types_json
       FROM telemetry_workflow_snapshots
       WHERE render_attempt_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [attempt.id],
    );
    const artifacts = rows<{
      role: string;
      filename: string;
      subfolder: string | null;
      type: string | null;
      media_kind: string | null;
      width: number | null;
      height: number | null;
      seconds: number | null;
      exists_on_disk: number | null;
    }>(
      `SELECT role, filename, subfolder, type, media_kind, width, height, seconds, exists_on_disk
       FROM telemetry_artifacts
       WHERE render_attempt_id = ?
       ORDER BY created_at ASC`,
      [attempt.id],
    );
    // Siblings: same shot within a project, or same library entity (library
    // attempts carry the entity id in shot_id with a NULL project). Each row
    // brings the knobs that differ between takes — seed, workflow, prompt,
    // tier, gate score — so "what changed between the good one and this one"
    // is answerable without opening two case files.
    const siblingWhere = attempt.shot_id
      ? attempt.project_id
        ? { sql: "a.project_id = ? AND a.shot_id = ?", args: [attempt.project_id, attempt.shot_id] }
        : { sql: "a.project_id IS NULL AND a.shot_id = ?", args: [attempt.shot_id] }
      : null;
    const siblingRows = siblingWhere
      ? rows<{
          id: string;
          status: string;
          stage: string | null;
          engine: string | null;
          seconds: number | null;
          at: string;
          seed: number | null;
          workflow_hash: string | null;
          quality_tier: string | null;
          prompt_compiled: string | null;
          prompt_raw: string | null;
          artifact_keyframe_json: string;
          workflow_json: string | null;
          gate_score: number | null;
          gate_verdict: string | null;
        }>(
          `SELECT a.id, a.status, a.stage, a.engine, a.render_seconds AS seconds,
                  a.created_at AS at, a.seed, a.workflow_hash, a.quality_tier,
                  a.prompt_compiled, a.prompt_raw, a.artifact_keyframe_json,
                  (SELECT w.workflow_json FROM telemetry_workflow_snapshots w
                   WHERE w.render_attempt_id = a.id ORDER BY w.created_at DESC LIMIT 1) AS workflow_json,
                  (SELECT g.score FROM telemetry_keyframe_reviews g
                   WHERE g.render_attempt_id = a.id ORDER BY g.created_at DESC LIMIT 1) AS gate_score,
                  (SELECT g.verdict FROM telemetry_keyframe_reviews g
                   WHERE g.render_attempt_id = a.id ORDER BY g.created_at DESC LIMIT 1) AS gate_verdict
           FROM telemetry_render_attempts a
           WHERE ${siblingWhere.sql} AND a.id != ?
           ORDER BY a.created_at DESC LIMIT 8`,
          [...siblingWhere.args, attempt.id],
        )
      : [];
    const myPrompt = attempt.prompt_compiled ?? attempt.prompt_raw;
    const myGateScore = gate.length ? gate[0].score : null;
    const myGraph = workflow ? parseJson(workflow.workflow_json, null) : null;
    // Which takes did the user actually keep? keyframe-adopted preferences
    // carry the artifact filename — the ⭐ in the history view.
    const adoptedFiles = new Set(
      attempt.shot_id
        ? rows<{ artifact_filename: string | null }>(
            `SELECT artifact_filename FROM telemetry_preferences
             WHERE kind = 'keyframe-adopted' AND shot_id = ?`,
            [attempt.shot_id],
          )
            .map((r) => r.artifact_filename)
            .filter((f): f is string => Boolean(f))
        : [],
    );
    const keyframeRefOf = (json: string): { filename: string; subfolder: string; type: string } | null => {
      const parsed = asRecord(parseJson(json, {}));
      const img = asRecord(parsed.image ?? parsed);
      return typeof img.filename === "string" && img.filename
        ? {
            filename: img.filename,
            subfolder: typeof img.subfolder === "string" ? img.subfolder : "",
            type: typeof img.type === "string" ? img.type : "output",
          }
        : null;
    };
    const siblings = siblingRows.map((sib) => {
      const diff: string[] = [];
      if (attempt.seed != null && sib.seed != null) {
        diff.push(sib.seed === attempt.seed ? "same seed" : "different seed");
      }
      if (attempt.workflow_hash && sib.workflow_hash) {
        diff.push(sib.workflow_hash === attempt.workflow_hash ? "same workflow" : "workflow changed");
      }
      const sibPrompt = sib.prompt_compiled ?? sib.prompt_raw;
      if (myPrompt && sibPrompt) {
        diff.push(hash(sibPrompt) === hash(myPrompt) ? "same prompt" : "prompt changed");
      }
      if (attempt.quality_tier && sib.quality_tier && sib.quality_tier !== attempt.quality_tier) {
        diff.push(`tier ${attempt.quality_tier} → ${sib.quality_tier}`);
      }
      if (myGateScore != null && sib.gate_score != null) {
        const delta = sib.gate_score - myGateScore;
        if (Math.abs(delta) >= 0.01) diff.push(`gate ${delta > 0 ? "+" : ""}${delta.toFixed(2)}`);
      }
      const sibGraph = sib.workflow_json ? parseJson(sib.workflow_json, null) : null;
      const sibKeyframe = keyframeRefOf(sib.artifact_keyframe_json);
      return {
        id: sib.id,
        status: sib.status,
        stage: sib.stage,
        engine: sib.engine,
        seconds: sib.seconds,
        at: sib.at,
        seed: sib.seed,
        workflowHash: sib.workflow_hash,
        qualityTier: sib.quality_tier,
        gateScore: sib.gate_score,
        gateVerdict: sib.gate_verdict,
        diff,
        prompt: sibPrompt ?? null,
        knobs: extractSamplerKnobs(sibGraph),
        workflowDiff:
          myGraph && sibGraph && sib.workflow_hash !== attempt.workflow_hash
            ? diffWorkflows(myGraph, sibGraph)
            : [],
        keyframeRef: sibKeyframe,
        adopted: sibKeyframe ? adoptedFiles.has(sibKeyframe.filename) : false,
      };
    });
    // Same-kind average only: library attempts measure time-to-adoption (next
    // poll), batch attempts measure GPU time — mixing them makes healthy
    // renders read as "slow". Guard on n>=4 so two data points can't set a baseline.
    const avgRow = one<{ avg_seconds: number | null; n: number }>(
      `SELECT AVG(render_seconds) AS avg_seconds, COUNT(*) AS n
       FROM telemetry_render_attempts
       WHERE engine IS ? AND stage IS ? AND kind IS ? AND status = 'succeeded' AND render_seconds IS NOT NULL`,
      [attempt.engine, attempt.stage, attempt.kind],
    );
    const avg = avgRow && avgRow.n >= 4 ? avgRow.avg_seconds : null;

    const evidence: string[] = [];
    let priority: ForensicPriority = "info";
    let category: ForensicCategory = "baseline";

    if (attempt.status === "failed" || attempt.status === "stopped") {
      priority = attempt.status === "failed" ? "critical" : "high";
      category = "failure";
      evidence.push(`${attempt.status} render${attempt.error ? `: ${attempt.error}` : ""}`);
    }

    const failingGate = gate.find((g) => g.verdict === "fail");
    if (failingGate) {
      priority = strongerPriority(priority, "high");
      category = category === "failure" ? category : "qa";
      const reasons = asStringArray(parseJson(failingGate.reasons_json, []));
      evidence.push(`QA gate failed at ${failingGate.score.toFixed(2)}${reasons.length ? `: ${reasons.join(", ")}` : ""}`);
    }

    const lowVlm = vlm.find((v) => v.score < 6);
    if (lowVlm) {
      priority = strongerPriority(priority, "medium");
      category = category === "baseline" ? "critic" : category;
      const problems = asStringArray(parseJson(lowVlm.problems_json, []));
      evidence.push(`VLM critic score ${lowVlm.score}/10${problems.length ? `: ${problems.join(", ")}` : ""}`);
    }

    if (clip?.dead_seconds && clip.dead_seconds > 0) {
      priority = strongerPriority(priority, "high");
      category = category === "baseline" ? "motion" : category;
      evidence.push(`${clip.dead_seconds}s of near-dead motion in the generated clip`);
    } else if (clip?.motion_mean != null && clip.motion_mean < 0.8) {
      priority = strongerPriority(priority, "medium");
      category = category === "baseline" ? "motion" : category;
      evidence.push(`Low motion mean (${clip.motion_mean.toFixed(2)})`);
    }

    const attemptContext = asRecord(parseJson(attempt.context_json, {}));
    const coldStart = Boolean(attemptContext.coldStart);
    if (coldStart && attempt.render_seconds != null && avg != null && attempt.render_seconds > avg * 1.6) {
      // Slow because a model load preceded it — residency fact, not a render problem.
      evidence.push(`Render includes an engine model load (cold start), ${attempt.render_seconds.toFixed(1)}s total`);
    } else if (attempt.render_seconds != null && ((avg != null && attempt.render_seconds > avg * 1.6) || attempt.render_seconds > 600)) {
      priority = strongerPriority(priority, "medium");
      category = category === "baseline" ? "performance" : category;
      evidence.push(avg ? `Slow render: ${attempt.render_seconds.toFixed(1)}s vs ${avg.toFixed(1)}s average for this kind` : `Slow render: ${attempt.render_seconds.toFixed(1)}s`);
    }

    if (
      attempt.requested_duration != null &&
      attempt.actual_duration != null &&
      Math.abs(attempt.requested_duration - attempt.actual_duration) > 1
    ) {
      // An engine label does not prove which template, frame math, or final-cut
      // policy ran. Report the receipt mismatch without encoding a 5s
      // cap/stretch doctrine from an `ltx*` prefix.
      priority = strongerPriority(priority, "medium");
      category = category === "baseline" ? "duration" : category;
      evidence.push(`Duration mismatch: requested ${attempt.requested_duration}s, rendered ${attempt.actual_duration}s`);
    }

    const prompt = attempt.prompt_compiled ?? attempt.prompt_raw;
    if (prompt && prompt.length > 1200) {
      priority = strongerPriority(priority, "medium");
      category = category === "baseline" ? "prompt" : category;
      evidence.push(`Long compiled prompt (${prompt.length} chars) may dilute style or LoRA influence`);
    }

    if (!workflow) {
      priority = strongerPriority(priority, "medium");
      evidence.push("No workflow snapshot is attached to this attempt");
    }

    if (!evidence.length) {
      evidence.push("No anomaly detected in the captured measurements.");
    }

    const graph = workflow ? parseJson(workflow.workflow_json, null) : null;
    const attemptKeyframeRef = (() => {
      const parsed = asRecord(parseJson(attempt.artifact_keyframe_json ?? "{}", {}));
      const img = asRecord(parsed.image ?? parsed);
      return typeof img.filename === "string" && img.filename
        ? {
            filename: img.filename,
            subfolder: typeof img.subfolder === "string" ? img.subfolder : "",
            type: typeof img.type === "string" ? img.type : "output",
          }
        : null;
    })();
    const attemptClipRef = (() => {
      const parsed = asRecord(parseJson(attempt.artifact_clip_json ?? "{}", {}));
      const clip = asRecord(parsed.video ?? parsed.clip ?? parsed);
      return typeof clip.filename === "string" && clip.filename
        ? {
            filename: clip.filename,
            subfolder: typeof clip.subfolder === "string" ? clip.subfolder : "",
            type: typeof clip.type === "string" ? clip.type : "output",
          }
        : null;
    })();

    // Historical recommendation rows remain in SQLite, but the recovery read
    // path neither generates nor loads recommendation actions.
    const recStates: ForensicCase["recommendationStates"] = {};
    const run = attempt.durable_run_id && attempt.durable_run_kind
      ? {
          id: attempt.durable_run_id,
          kind: attempt.durable_run_kind,
          projectId: attempt.durable_run_project_id ?? "",
          shotId: attempt.durable_run_shot_id,
          resourceType: attempt.durable_run_resource_type,
          resourceId: attempt.durable_run_resource_id,
          receiptPath: attempt.has_generation_receipt === 1
            ? `/runs/${encodeURIComponent(attempt.durable_run_id)}`
            : null,
        }
      : null;

    const titleShot = attempt.shot_label ?? attempt.shot_id ?? "render";
    const title =
      category === "failure"
        ? `Broken render · ${titleShot}`
        : category === "qa"
          ? `Gate failure · ${titleShot}`
          : category === "motion"
            ? `Motion anomaly · ${titleShot}`
            : category === "performance"
              ? `Slow attempt · ${titleShot}`
              : category === "prompt"
                ? `Prompt pressure · ${titleShot}`
                : `Case file · ${titleShot}`;

    return {
      id: attempt.id,
      kind: attempt.kind,
      scope: telemetryAttemptScope(attempt.kind, attempt.project_id),
      run,
      priority,
      category,
      title,
      summary: evidence[0],
      projectId: attempt.project_id,
      projectName: attempt.project_name,
      shotId: attempt.shot_id,
      shotLabel: attempt.shot_label,
      stage: attempt.stage,
      status: attempt.status,
      engine: attempt.engine,
      method: attempt.method,
      templateId: attempt.template_id,
      at: attempt.created_at,
      seconds: attempt.render_seconds,
      queueSeconds: attempt.queue_seconds,
      dimensions: dimensions(attempt),
      seed: attempt.seed,
      qualityTier: attempt.quality_tier,
      evidence: uniqueList(evidence),
      recommendations: [],
      prompt,
      negativePrompt: attempt.negative_prompt,
      context: attemptContext,
      knobs: extractSamplerKnobs(graph),
      keyframeRef: attemptKeyframeRef,
      clipRef: attemptClipRef,
      retakes: shotRetakeLadder(attempt.shot_id, attempt.project_id),
      recommendationStates: recStates,
      measurements: {
        gate: gate.map((g) => ({
          verdict: g.verdict,
          score: g.score,
          attempt: g.attempt,
          reasons: parseJson(g.reasons_json, []),
          measured: parseJson(g.measured_json, {}),
          keyframe: g.keyframe_filename,
          at: g.created_at,
        })),
        vlm: vlm.map((v) => ({
          score: v.score,
          problems: parseJson(v.problems_json, []),
          note: v.note,
          at: v.created_at,
        })),
        clip: clip
          ? {
              frames: clip.frames,
              fps: clip.fps,
              seconds: clip.seconds,
              motionMean: clip.motion_mean,
              faceMotionMean: clip.face_motion_mean,
              perSecondMotion: parseJson(clip.per_second_motion_json, []),
              deadSeconds: clip.dead_seconds,
              colorSpread: clip.color_spread,
              colorJumpMax: clip.color_jump_max,
            }
          : null,
      },
      workflow: {
        hash: workflow?.workflow_hash ?? attempt.workflow_hash,
        templateId: workflow?.template_id ?? attempt.template_id,
        nodeCount: workflow?.node_count ?? 0,
        nodeTypes: asRecord(parseJson(workflow?.node_types_json, {})) as Record<string, number>,
        graph,
      },
      artifacts: artifacts.map((a) => ({
        role: a.role,
        filename: a.filename,
        subfolder: a.subfolder,
        type: a.type,
        mediaKind: a.media_kind,
        width: a.width,
        height: a.height,
        seconds: a.seconds,
        existsOnDisk: a.exists_on_disk == null ? null : Boolean(a.exists_on_disk),
      })),
      siblings,
    } satisfies ForensicCase;
  });

  // Legacy JSONL-era cases have no attempt snapshot to investigate — they are
  // context, not casework. Demote them to info priority, cap them, and sort
  // them after every live attempt so they can't drown fresh cases (the queue
  // was 6/7 legacy on 2026-07-05).
  const legacy = legacyForensicCases(projectId, 6).map((c) => ({
    ...c,
    priority: "info" as ForensicPriority,
  }));

  /*
   * NEWEST FIRST, severity only as a tiebreak. Owner, 2026-09-20: "the forensic
   * analysis items [should be] the latest ones shown and not just by alert
   * level."
   *
   * Sorting by priority first was not merely an ordering preference — the list
   * is then CUT to 24 below, so the cut kept the 24 most severe cases and threw
   * away everything newer. On a rig that renders all day the panel could sit on
   * high-priority cases from hours earlier while the run in front of the
   * producer never appeared. A forensic panel whose first row is not the most
   * recent thing that happened is answering a question nobody asked.
   *
   * Legacy cases cannot jump the queue as a result: they are sorted and
   * concatenated separately below, so they stay last however this orders them.
   */
  const sortCases = (list: ForensicCase[]) =>
    list.sort((a, b) => {
      const recency = b.at.localeCompare(a.at);
      return recency || priorityRank(b.priority) - priorityRank(a.priority);
    });

  const recentCases = sortCases(cases).slice(0, 24);
  const exactCase = exactCaseId
    ? cases.find((entry) => entry.id === exactCaseId) ?? null
    : null;
  const selectedCases =
    exactCase && !recentCases.some((entry) => entry.id === exactCase.id)
      ? [exactCase, ...recentCases.slice(0, 23)]
      : recentCases;

  return [...selectedCases, ...sortCases(legacy).slice(0, 6)].slice(
    0,
    Math.min(30, Math.max(8, Math.floor(limit / 4))),
  );
}

function legacyForensicCases(projectId: string | null, limit: number): ForensicCase[] {
  if (limit <= 0) return [];
  const projectClause = projectId ? "AND project_id = ?" : "";
  const gateRows = rows<{
    id: string;
    project_id: string | null;
    shot_id: string | null;
    method: string | null;
    seed: number | null;
    attempt: number | null;
    score: number;
    reasons_json: string;
    measured_json: string;
    keyframe_filename: string | null;
    created_at: string;
  }>(
    `SELECT id, project_id, shot_id, method, seed, attempt, score, reasons_json,
            measured_json, keyframe_filename, created_at
     FROM telemetry_keyframe_reviews
     WHERE verdict = 'fail' AND render_attempt_id IS NULL ${projectClause}
     ORDER BY created_at DESC LIMIT ?`,
    projectId ? [projectId, limit] : [limit],
  );
  const clipRows = rows<{
    id: string;
    project_id: string | null;
    shot_id: string | null;
    clip_filename: string | null;
    method: string | null;
    engine: string | null;
    label: string | null;
    frames: number | null;
    fps: number | null;
    seconds: number | null;
    width: number | null;
    height: number | null;
    motion_mean: number | null;
    face_motion_mean: number | null;
    per_second_motion_json: string;
    dead_seconds: number | null;
    color_spread: number | null;
    color_jump_max: number | null;
    created_at: string;
  }>(
    `SELECT id, project_id, shot_id, clip_filename, method, engine, label, frames,
            fps, seconds, width, height, motion_mean, face_motion_mean,
            per_second_motion_json, dead_seconds, color_spread, color_jump_max, created_at
     FROM telemetry_clip_metrics
     WHERE render_attempt_id IS NULL
       AND (COALESCE(dead_seconds, 0) > 0 OR COALESCE(motion_mean, 99) < 0.8)
       ${projectClause}
     ORDER BY created_at DESC LIMIT ?`,
    projectId ? [projectId, limit] : [limit],
  );

  const gateCases = gateRows.map((r) => {
    const reasons = asStringArray(parseJson(r.reasons_json, []));
    return {
      id: `legacy-qa-${r.id}`,
      priority: "high",
      category: "qa",
      kind: "legacy-gate",
      scope: telemetryAttemptScope("legacy-gate", r.project_id),
      run: null,
      title: `Legacy gate failure · ${r.keyframe_filename ?? r.shot_id ?? "keyframe"}`,
      summary: `QA gate failed at ${r.score.toFixed(2)}${reasons.length ? `: ${reasons.join(", ")}` : ""}`,
      projectId: r.project_id,
      projectName: null,
      shotId: r.shot_id,
      shotLabel: null,
      stage: "keyframe",
      status: "legacy",
      engine: null,
      method: r.method,
      templateId: null,
      at: r.created_at,
      seconds: null,
      queueSeconds: null,
      dimensions: null,
      seed: r.seed,
      qualityTier: null,
      evidence: uniqueList([
        `QA gate failed at ${r.score.toFixed(2)}`,
        ...reasons,
        "Legacy receipt has no render-attempt snapshot attached.",
      ]),
      recommendations: [],
      prompt: null,
      negativePrompt: null,
      context: {},
      measurements: {
        gate: [
          {
            verdict: "fail",
            score: r.score,
            attempt: r.attempt,
            reasons,
            measured: parseJson(r.measured_json, {}),
            at: r.created_at,
          },
        ],
      },
      workflow: {
        hash: null,
        templateId: null,
        nodeCount: 0,
        nodeTypes: {},
        graph: null,
      },
      artifacts: r.keyframe_filename
        ? [{ role: "keyframe", filename: r.keyframe_filename, subfolder: null, type: null, mediaKind: "image", width: null, height: null, seconds: null, existsOnDisk: null }]
        : [],
      knobs: { steps: null, cfg: null, sampler: null, scheduler: null, denoise: null },
      keyframeRef: null,
      clipRef: null,
      retakes: [],
      recommendationStates: {},
      siblings: [],
    } satisfies ForensicCase;
  });

  const clipCases = clipRows.map((r) => {
    const dead = r.dead_seconds ?? 0;
    const lowMotion = r.motion_mean != null && r.motion_mean < 0.8;
    return {
      id: `legacy-clip-${r.id}`,
      priority: dead > 0 ? "high" : "medium",
      category: "motion",
      kind: "legacy-clip",
      scope: telemetryAttemptScope("legacy-clip", r.project_id),
      run: null,
      title: `Legacy motion anomaly · ${r.label ?? r.clip_filename ?? r.shot_id ?? "clip"}`,
      summary: dead > 0 ? `${dead}s of near-dead motion` : `Low motion mean (${r.motion_mean?.toFixed(2) ?? "unknown"})`,
      projectId: r.project_id,
      projectName: null,
      shotId: r.shot_id,
      shotLabel: r.label,
      stage: "clip",
      status: "legacy",
      engine: r.engine,
      method: r.method,
      templateId: null,
      at: r.created_at,
      seconds: r.seconds,
      queueSeconds: null,
      dimensions: r.width && r.height ? `${r.width}x${r.height}` : null,
      seed: null,
      qualityTier: null,
      evidence: uniqueList([
        dead > 0 ? `${dead}s of near-dead motion` : "",
        lowMotion ? `Low motion mean (${r.motion_mean?.toFixed(2)})` : "",
        "Legacy clip metric has no render-attempt snapshot attached.",
      ]),
      recommendations: [],
      prompt: null,
      negativePrompt: null,
      context: {},
      measurements: {
        clip: {
          frames: r.frames,
          fps: r.fps,
          seconds: r.seconds,
          motionMean: r.motion_mean,
          faceMotionMean: r.face_motion_mean,
          perSecondMotion: parseJson(r.per_second_motion_json, []),
          deadSeconds: r.dead_seconds,
          colorSpread: r.color_spread,
          colorJumpMax: r.color_jump_max,
        },
      },
      workflow: {
        hash: null,
        templateId: null,
        nodeCount: 0,
        nodeTypes: {},
        graph: null,
      },
      artifacts: r.clip_filename
        ? [{ role: "clip", filename: r.clip_filename, subfolder: null, type: null, mediaKind: "video", width: r.width, height: r.height, seconds: r.seconds, existsOnDisk: null }]
        : [],
      knobs: { steps: null, cfg: null, sampler: null, scheduler: null, denoise: null },
      keyframeRef: null,
      clipRef: null,
      retakes: [],
      recommendationStates: {},
      siblings: [],
    } satisfies ForensicCase;
  });

  return [...gateCases, ...clipCases];
}

/** Sampler knobs — the "which knob?" answer lives inside the stored graph. */
export interface SamplerKnobs {
  steps: number | null;
  cfg: number | null;
  sampler: string | null;
  scheduler: string | null;
  denoise: number | null;
}

export function extractSamplerKnobs(workflow: unknown): SamplerKnobs {
  const knobs: SamplerKnobs = { steps: null, cfg: null, sampler: null, scheduler: null, denoise: null };
  if (!workflow || typeof workflow !== "object") return knobs;
  for (const node of Object.values(workflow as Record<string, unknown>)) {
    if (!node || typeof node !== "object") continue;
    const classType = (node as { class_type?: unknown }).class_type;
    const inputs = (node as { inputs?: Record<string, unknown> }).inputs;
    if (typeof classType !== "string" || !inputs) continue;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const str = (v: unknown) => (typeof v === "string" ? v : null);
    if (/sampler|scheduler|guider|noise/i.test(classType)) {
      knobs.steps = knobs.steps ?? num(inputs.steps);
      knobs.cfg = knobs.cfg ?? num(inputs.cfg);
      knobs.sampler = knobs.sampler ?? str(inputs.sampler_name);
      knobs.scheduler = knobs.scheduler ?? str(inputs.scheduler);
      knobs.denoise = knobs.denoise ?? num(inputs.denoise);
    }
  }
  return knobs;
}

/**
 * Node-level workflow diff: turns two 80-node graphs into "KSampler #3:
 * steps 20→28" lines. Link inputs (["4",0] tuples) are skipped — rewiring
 * shows up as added/removed nodes, scalar knob changes as input diffs.
 */
export function diffWorkflows(a: unknown, b: unknown, cap = 12): string[] {
  const out: string[] = [];
  const objA = (a && typeof a === "object" ? a : {}) as Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;
  const objB = (b && typeof b === "object" ? b : {}) as Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;
  const ids = new Set([...Object.keys(objA), ...Object.keys(objB)]);
  const isLink = (v: unknown) => Array.isArray(v) && v.length === 2 && typeof v[0] === "string";
  // Always-different bookkeeping inputs and knobs already surfaced as chips
  // (seed) or the prompt word-diff (text) — showing them here is pure noise.
  const SKIP_INPUTS = new Set(["filename_prefix", "seed", "noise_seed", "text", "prompt"]);
  for (const id of ids) {
    if (out.length >= cap) break;
    const na = objA[id];
    const nb = objB[id];
    if (na && !nb) { out.push(`- ${na.class_type ?? "node"} #${id} removed`); continue; }
    if (!na && nb) { out.push(`+ ${nb.class_type ?? "node"} #${id} added`); continue; }
    if (!na || !nb) continue;
    if (na.class_type !== nb.class_type) { out.push(`${id}: ${na.class_type} → ${nb.class_type}`); continue; }
    const keys = new Set([...Object.keys(na.inputs ?? {}), ...Object.keys(nb.inputs ?? {})]);
    for (const k of keys) {
      if (out.length >= cap) break;
      if (SKIP_INPUTS.has(k)) continue;
      const va = na.inputs?.[k];
      const vb = nb.inputs?.[k];
      if (isLink(va) || isLink(vb)) continue;
      if (JSON.stringify(va) !== JSON.stringify(vb)) {
        const show = (v: unknown) => (typeof v === "string" ? v : String(v));
        out.push(`${na.class_type} #${id}: ${k} ${show(va)} → ${show(vb)}`);
      }
    }
  }
  return out;
}

/** Failure clustering. Recurrence is reported as evidence, not causal advice. */
function telemetryInsightClusters(
  projectId: string | null,
): TelemetryDashboardPayload["insights"]["clusters"] {
  const clusters: TelemetryDashboardPayload["insights"]["clusters"] = [];
  const projectClause = projectId ? "AND r.project_id = ?" : "";
  const projectArgs = projectId ? [projectId] : [];

  // 1) Gate-fail reasons, keyword-normalized, over the recent window.
  const gateFails = rows<{ reasons_json: string; shot_id: string | null }>(
    `SELECT r.reasons_json, r.shot_id
     FROM telemetry_keyframe_reviews r
     WHERE r.verdict = 'fail' ${projectClause}
     ORDER BY r.created_at DESC LIMIT 400`,
    projectArgs,
  );
  const reasonCounts = new Map<string, { count: number; shots: Set<string> }>();
  for (const row of gateFails) {
    for (const reason of asStringArray(parseJson(row.reasons_json, []))) {
      // Normalize measured values out of the reason ("contrast 8.2 below 12"
      // and "contrast 9.1 below 12" are the same cluster).
      const key = reason.replace(/[\d.]+/g, "#").trim();
      const entry = reasonCounts.get(key) ?? { count: 0, shots: new Set<string>() };
      entry.count += 1;
      entry.shots.add(row.shot_id ?? "unknown");
      reasonCounts.set(key, entry);
    }
  }
  for (const [key, entry] of reasonCounts) {
    if (entry.count < 3) continue;
    clusters.push({
      kind: "gate-reason",
      key,
      count: entry.count,
      shots: entry.shots.size,
      observation: `${entry.count} recorded failures across ${entry.shots.size} shot${entry.shots.size === 1 ? "" : "s"}. Recurrence alone does not identify whether the cause is the prompt, graph, seed, input, or gate.`,
    });
  }

  // 2) VLM problem clusters on low-scoring reviews.
  const vlmLows = rows<{ problems_json: string; shot_id: string | null }>(
    `SELECT r.problems_json, r.shot_id
     FROM telemetry_vlm_reviews r
     WHERE r.score < 6 ${projectClause}
     ORDER BY r.created_at DESC LIMIT 400`,
    projectArgs,
  );
  const problemCounts = new Map<string, { count: number; shots: Set<string> }>();
  for (const row of vlmLows) {
    for (const problem of asStringArray(parseJson(row.problems_json, []))) {
      const key = problem.toLowerCase().replace(/[\d.]+/g, "#").trim().slice(0, 80);
      const entry = problemCounts.get(key) ?? { count: 0, shots: new Set<string>() };
      entry.count += 1;
      entry.shots.add(row.shot_id ?? "unknown");
      problemCounts.set(key, entry);
    }
  }
  for (const [key, entry] of problemCounts) {
    if (entry.count < 3) continue;
    clusters.push({
      kind: "vlm-problem",
      key,
      count: entry.count,
      shots: entry.shots.size,
      observation: `The critic recorded this ${entry.count} times across ${entry.shots.size} shot${entry.shots.size === 1 ? "" : "s"}. Different receipt inputs may be confounded.`,
    });
  }

  // 3) Dead-motion clusters per engine (wasted clip renders).
  const deadRows = rows<{ engine: string | null; n: number; shots: number; dead: number }>(
    `SELECT a.engine, COUNT(*) AS n, COUNT(DISTINCT a.shot_id) AS shots,
            SUM(c.dead_seconds) AS dead
     FROM telemetry_clip_metrics c
     JOIN telemetry_render_attempts a ON a.id = c.render_attempt_id
     WHERE c.dead_seconds > 0 ${projectId ? "AND a.project_id = ?" : ""}
     GROUP BY a.engine HAVING COUNT(*) >= 3`,
    projectArgs,
  );
  for (const row of deadRows) {
    clusters.push({
      kind: "dead-motion",
      key: `near-dead motion · ${row.engine ?? "unknown engine"}`,
      count: row.n,
      shots: row.shots,
      observation: `${row.n} clip receipts record ~${Math.round(row.dead)}s of near-dead motion on ${row.engine ?? "an unknown engine"} across ${row.shots} shot${row.shots === 1 ? "" : "s"}; this is an association, not an engine verdict.`,
    });
  }

  // 4) Render-time regression per engine+stage: recent 10 vs prior baseline.
  // Scope to the project like the other three clusters (these queries have no
  // `r.` alias, so use a bare project_id clause) — else a project dashboard
  // surfaces other projects' slowdowns.
  const regClause = projectId ? "AND project_id = ?" : "";
  const engines = rows<{ engine: string | null; stage: string | null }>(
    `SELECT DISTINCT engine, stage FROM telemetry_render_attempts
     WHERE status = 'succeeded' AND render_seconds IS NOT NULL ${regClause}`,
    projectArgs,
  );
  for (const e of engines) {
    const recent = rows<{ s: number }>(
      `SELECT render_seconds AS s FROM telemetry_render_attempts
       WHERE engine IS ? AND stage IS ? AND status = 'succeeded' AND render_seconds IS NOT NULL ${regClause}
       ORDER BY created_at DESC LIMIT 10`,
      [e.engine, e.stage, ...projectArgs],
    ).map((r) => r.s);
    const prior = rows<{ s: number }>(
      `SELECT render_seconds AS s FROM telemetry_render_attempts
       WHERE engine IS ? AND stage IS ? AND status = 'succeeded' AND render_seconds IS NOT NULL ${regClause}
       ORDER BY created_at DESC LIMIT 30 OFFSET 10`,
      [e.engine, e.stage, ...projectArgs],
    ).map((r) => r.s);
    if (recent.length < 5 || prior.length < 5) continue;
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const recentAvg = avg(recent);
    const priorAvg = avg(prior);
    if (recentAvg > priorAvg * 1.4 && recentAvg - priorAvg > 20) {
      clusters.push({
        kind: "render-regression",
        key: `${e.engine ?? "unknown"} · ${e.stage ?? "?"} slowed ${priorAvg.toFixed(0)}s → ${recentAvg.toFixed(0)}s`,
        count: recent.length,
        shots: recent.length,
        observation:
          "The recent receipt window is >40% slower than the prior window. Dimensions, graph, model residency, and machine state are not held constant here.",
      });
    }
  }

  return clusters.sort((a, b) => b.count - a.count).slice(0, 12);
}

/** Gate calibration: measured metric distributions vs the thresholds judging them. */
function telemetryCalibration(projectId: string | null): TelemetryDashboardPayload["insights"]["calibration"] {
  const projectClause = projectId ? "AND project_id = ?" : "";
  const reviews = rows<{ measured_json: string; verdict: string }>(
    `SELECT measured_json, verdict FROM telemetry_keyframe_reviews
     WHERE measured_json IS NOT NULL ${projectClause}
     ORDER BY created_at DESC LIMIT 400`,
    projectId ? [projectId] : [],
  );
  // Thresholds live in lib/qa/render-gate GATE — mirror the two numeric floors
  // the gate actually enforces. If GATE moves, move these with it.
  const METRICS: { metric: string; key: string; threshold: number }[] = [
    { metric: "contrast", key: "contrast", threshold: 12 },
    { metric: "sharpness", key: "sharpness", threshold: 20 },
  ];
  const out: TelemetryDashboardPayload["insights"]["calibration"] = [];
  for (const m of METRICS) {
    const values: number[] = [];
    let fails = 0;
    for (const r of reviews) {
      const measured = asRecord(parseJson(r.measured_json, {}));
      const v = measured[m.key];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      values.push(Math.round(v * 100) / 100);
      if (v < m.threshold) fails += 1;
    }
    if (values.length < 8) continue; // below this a histogram is noise
    out.push({ metric: m.metric, threshold: m.threshold, values: values.slice(0, 300), failShare: fails / values.length });
  }
  return out;
}

/** Scene hotspots: which scenes eat the retakes. */
function telemetryHotspots(projectId: string | null): TelemetryDashboardPayload["insights"]["hotspots"] {
  const projectClause = projectId ? "AND a.project_id = ?" : "";
  return rows<{ scene_number: number; project_name: string | null; attempts: number; gate_fails: number }>(
    // Denominator scoped to KEYFRAME attempts only: gate_fails come exclusively
    // from keyframe reviews (clip attempts have none), so counting clip attempts
    // in the denominator understated failRate and could push it outside [0,1].
    `SELECT a.scene_number, MAX(a.project_name) AS project_name,
            COUNT(DISTINCT CASE WHEN a.stage = 'keyframe' THEN a.id END) AS attempts,
            COUNT(DISTINCT CASE WHEN r.verdict = 'fail' THEN r.id END) AS gate_fails
     FROM telemetry_render_attempts a
     LEFT JOIN telemetry_keyframe_reviews r ON r.render_attempt_id = a.id
     WHERE a.scene_number IS NOT NULL ${projectClause}
     GROUP BY a.scene_number, a.project_id
     HAVING COUNT(DISTINCT CASE WHEN a.stage = 'keyframe' THEN a.id END) >= 3`,
    projectId ? [projectId] : [],
  )
    .map((r) => ({
      sceneNumber: r.scene_number,
      projectName: r.project_name,
      attempts: r.attempts,
      gateFails: r.gate_fails,
      // clamp: re-gating one attempt can log multiple fail reviews, so gate_fails
      // (distinct review rows) can exceed the keyframe-attempt count.
      failRate: r.attempts ? Math.min(1, r.gate_fails / r.attempts) : 0,
    }))
    .filter((r) => r.gateFails > 0)
    .sort((a, b) => b.failRate - a.failRate)
    .slice(0, 8);
}

/** Quality drift: recent window vs baseline for pass-rate / VLM / motion. */
function telemetryDrift(projectId: string | null): TelemetryDashboardPayload["insights"]["drift"] {
  const projectClause = projectId ? "WHERE project_id = ?" : "";
  const args = projectId ? [projectId] : [];
  const out: TelemetryDashboardPayload["insights"]["drift"] = [];
  const windows = <T,>(all: T[]): { recent: T[]; baseline: T[] } => ({
    recent: all.slice(0, 50),
    baseline: all.slice(50, 250),
  });
  const gate = windows(
    rows<{ verdict: string }>(
      `SELECT verdict FROM telemetry_keyframe_reviews ${projectClause} ORDER BY created_at DESC LIMIT 250`,
      args,
    ),
  );
  if (gate.recent.length >= 20 && gate.baseline.length >= 20) {
    const rate = (xs: { verdict: string }[]) => xs.filter((x) => x.verdict === "pass").length / xs.length;
    out.push({ metric: "gate pass rate", recent: rate(gate.recent), baseline: rate(gate.baseline), recentN: gate.recent.length, baselineN: gate.baseline.length });
  }
  const vlm = windows(
    rows<{ score: number }>(
      `SELECT score FROM telemetry_vlm_reviews ${projectClause} ORDER BY created_at DESC LIMIT 250`,
      args,
    ),
  );
  if (vlm.recent.length >= 15 && vlm.baseline.length >= 15) {
    const avg = (xs: { score: number }[]) => xs.reduce((a, x) => a + x.score, 0) / xs.length;
    out.push({ metric: "VLM score", recent: avg(vlm.recent), baseline: avg(vlm.baseline), recentN: vlm.recent.length, baselineN: vlm.baseline.length });
  }
  const motion = windows(
    rows<{ motion_mean: number }>(
      `SELECT motion_mean FROM telemetry_clip_metrics ${projectId ? "WHERE project_id = ? AND" : "WHERE"} motion_mean IS NOT NULL ORDER BY created_at DESC LIMIT 250`,
      args,
    ),
  );
  if (motion.recent.length >= 10 && motion.baseline.length >= 10) {
    const avg = (xs: { motion_mean: number }[]) => xs.reduce((a, x) => a + x.motion_mean, 0) / xs.length;
    out.push({ metric: "motion mean", recent: avg(motion.recent), baseline: avg(motion.baseline), recentN: motion.recent.length, baselineN: motion.baseline.length });
  }
  return out;
}

/**
 * What verdict followed a failed receipt on the same shot. The attempt counter
 * only distinguishes a later ladder rung from a reset rung; it does not prove
 * that seed, prompt, or graph was the sole changed variable. Treat every row as
 * a confounded association until exact fixed-input provenance is joined here.
 */
function telemetryObservedNextAttemptOutcomes(
  projectId: string | null,
): TelemetryDashboardPayload["insights"]["observedNextAttemptOutcomes"] {
  const projectClause = projectId ? "AND project_id = ?" : "";
  const reviews = rows<{
    render_attempt_id: string | null;
    shot_id: string | null;
    verdict: string;
    attempt: number | null;
    reasons_json: string;
    created_at: string;
  }>(
    `SELECT render_attempt_id, shot_id, verdict, attempt, reasons_json, created_at
     FROM telemetry_keyframe_reviews
     WHERE shot_id IS NOT NULL ${projectClause}
     ORDER BY created_at DESC LIMIT 1000`,
    projectId ? [projectId] : [],
  ).reverse(); // newest 1000, chronological for the consecutive-pair loop
  const byShot = new Map<string, typeof reviews>();
  for (const r of reviews) {
    const list = byShot.get(r.shot_id!) ?? [];
    list.push(r);
    byShot.set(r.shot_id!, list);
  }
  const stats = new Map<string, {
    laterLadderAttempts: number;
    laterLadderPasses: number;
    laterResetAttempts: number;
    laterResetPasses: number;
  }>();
  const bump = (
    reason: string,
    field: "laterLadderAttempts" | "laterLadderPasses" | "laterResetAttempts" | "laterResetPasses",
  ) => {
    const key = reason.replace(/[\d.]+/g, "#").trim();
    const entry = stats.get(key) ?? {
      laterLadderAttempts: 0,
      laterLadderPasses: 0,
      laterResetAttempts: 0,
      laterResetPasses: 0,
    };
    entry[field] += 1;
    stats.set(key, entry);
  };
  for (const list of byShot.values()) {
    for (let i = 0; i < list.length - 1; i++) {
      const cur = list[i];
      if (cur.verdict !== "fail") continue;
      const next = list[i + 1];
      const reasons = asStringArray(parseJson(cur.reasons_json, []));
      // This is intentionally only a ladder/reset distinction. Older code
      // mislabeled these groups as seed rerolls and prompt/knob edits without
      // proving which graph inputs changed.
      const sameLadder = (next.attempt ?? 0) > (cur.attempt ?? 0);
      for (const reason of reasons) {
        if (sameLadder) {
          bump(reason, "laterLadderAttempts");
          if (next.verdict === "pass") bump(reason, "laterLadderPasses");
        } else {
          bump(reason, "laterResetAttempts");
          if (next.verdict === "pass") bump(reason, "laterResetPasses");
        }
      }
    }
  }
  return [...stats.entries()]
    .filter(([, v]) => v.laterLadderAttempts + v.laterResetAttempts >= 5)
    .map(([reason, v]) => ({ reason, ...v, provenance: "confounded" as const }))
    .sort((a, b) => b.laterLadderAttempts + b.laterResetAttempts - (a.laterLadderAttempts + a.laterResetAttempts))
    .slice(0, 8);
}

// Case-building is heavy (sibling graphs, diffs, preference lookups) and the
// dashboard polls every 5s — a short TTL cache makes each interval pay once.
let dashboardCache: { key: string; at: number; data: TelemetryDashboardPayload } | null = null;

export function telemetryDashboardData(input?: {
  projectId?: string | null;
  limit?: number;
  caseId?: string | null;
}): TelemetryDashboardPayload {
  const projectId = input?.projectId ?? null;
  const limit = Math.min(500, Math.max(20, input?.limit ?? 200));
  const caseId = input?.caseId?.trim() || null;
  const cacheKey = `${projectId ?? "*"}:${limit}:${caseId ?? "*"}`;
  if (dashboardCache && dashboardCache.key === cacheKey && Date.now() - dashboardCache.at < 4_000) {
    return dashboardCache.data;
  }
  const attemptRenders = renderRowsFromAttempts(projectId, limit);
  const renders = [
    ...attemptRenders,
    ...renderRowsFromJobs(projectId, limit, new Set(attemptRenders.map((r) => r.id))),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
  const cases = forensicCases(projectId, limit, caseId);

  const gateWhere = projectWhere(projectId);
  const gateRows = rows<{
    id: string;
    verdict: string;
    score: number;
    attempt: number | null;
    reasons_json: string;
    measured_json: string;
    project_id: string | null;
    shot_id: string | null;
    keyframe_filename: string | null;
    created_at: string;
  }>(
    `SELECT id, verdict, score, attempt, reasons_json, measured_json, project_id,
            shot_id, keyframe_filename, created_at
     FROM telemetry_keyframe_reviews ${gateWhere.sql}
     ORDER BY created_at ASC`,
    gateWhere.args,
  );
  const gateRecent = gateRows.slice(-60).map((r) => ({
    id: r.id,
    verdict: r.verdict,
    score: r.score,
    attempt: r.attempt,
    reasons: parseJson(r.reasons_json, []),
    measured: parseJson(r.measured_json, {}),
    projectId: r.project_id,
    shotId: r.shot_id,
    keyframe: r.keyframe_filename,
    at: r.created_at,
  }));

  const vlmWhere = projectWhere(projectId);
  const vlmRows = rows<{
    id: string;
    score: number;
    problems_json: string;
    note: string | null;
    project_id: string | null;
    shot_id: string | null;
    keyframe_filename: string | null;
    created_at: string;
  }>(
    `SELECT id, score, problems_json, note, project_id, shot_id, keyframe_filename, created_at
     FROM telemetry_vlm_reviews ${vlmWhere.sql}
     ORDER BY created_at ASC`,
    vlmWhere.args,
  );

  const clipWhere = projectWhere(projectId);
  const clipRows = rows<{
    id: string;
    project_id: string | null;
    shot_id: string | null;
    clip_filename: string | null;
    method: string | null;
    engine: string | null;
    label: string | null;
    frames: number | null;
    fps: number | null;
    seconds: number | null;
    width: number | null;
    height: number | null;
    motion_mean: number | null;
    face_motion_mean: number | null;
    per_second_motion_json: string;
    dead_seconds: number | null;
    max_jumps_json: string;
    color_spread: number | null;
    color_jump_max: number | null;
    created_at: string;
  }>(
    `SELECT * FROM telemetry_clip_metrics ${clipWhere.sql}
     ORDER BY created_at DESC LIMIT 2000`,
    clipWhere.args,
  ).reverse(); // newest 2000, chronological (ASC LIMIT froze on the oldest rows)

  const reasonCounts = new Map<string, number>();
  for (const r of gateRows) {
    const reasons = parseJson(r.reasons_json, []);
    if (!Array.isArray(reasons)) continue;
    for (const reason of reasons) {
      if (typeof reason !== "string" || !reason) continue;
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
  }

  const byEngineWhere = projectWhere(projectId);
  const byEngine = rows<{
    engine: string | null;
    stage: string | null;
    count: number;
    avg_seconds: number | null;
    failed: number;
  }>(
    `SELECT COALESCE(engine, 'unknown') AS engine,
            COALESCE(stage, 'unknown') AS stage,
            COUNT(*) AS count,
            AVG(render_seconds) AS avg_seconds,
            SUM(CASE WHEN status IN ('failed', 'stopped') THEN 1 ELSE 0 END) AS failed
     FROM telemetry_render_attempts ${byEngineWhere.sql}
     GROUP BY COALESCE(engine, 'unknown'), COALESCE(stage, 'unknown')
     ORDER BY count DESC`,
    byEngineWhere.args,
  ).map((r) => ({
    engine: r.engine ?? "unknown",
    stage: r.stage ?? "unknown",
    count: r.count,
    avgSeconds: r.avg_seconds == null ? null : Math.round(r.avg_seconds * 10) / 10,
    failRate: r.count > 0 ? Math.round(((r.failed ?? 0) / r.count) * 100) / 100 : 0,
  }));

  const statsWhere = projectWhere(projectId);
  const stats =
    one<{
      attempts: number;
      succeeded: number;
      failed: number;
      stopped: number;
      gpu_seconds: number | null;
      wasted_seconds: number | null;
    }>(
      `SELECT COUNT(*) AS attempts,
              COALESCE(SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END), 0) AS succeeded,
              COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
              COALESCE(SUM(CASE WHEN status = 'stopped' THEN 1 ELSE 0 END), 0) AS stopped,
              COALESCE(SUM(CASE WHEN render_seconds IS NOT NULL THEN render_seconds ELSE 0 END), 0) AS gpu_seconds,
              COALESCE(SUM(CASE WHEN status IN ('failed', 'stopped') AND render_seconds IS NOT NULL THEN render_seconds ELSE 0 END), 0) AS wasted_seconds
       FROM telemetry_render_attempts ${statsWhere.sql}`,
      statsWhere.args,
    ) ?? { attempts: 0, succeeded: 0, failed: 0, stopped: 0, gpu_seconds: 0, wasted_seconds: 0 };

  const prefWhere = projectWhere(projectId);
  const prefCount =
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM telemetry_preferences ${prefWhere.sql}`,
      prefWhere.args,
    )?.n ?? 0;
  const recentPreferences = rows<{
    id: string;
    kind: string;
    project_id: string | null;
    shot_id: string | null;
    artifact_filename: string | null;
    event_json: string;
    created_at: string;
  }>(
    `SELECT id, kind, project_id, shot_id, artifact_filename, event_json, created_at
     FROM telemetry_preferences ${prefWhere.sql}
     ORDER BY created_at DESC LIMIT 20`,
    prefWhere.args,
  ).map((r) => ({
    id: r.id,
    kind: r.kind,
    projectId: r.project_id,
    shotId: r.shot_id,
    artifact: r.artifact_filename,
    event: parseJson(r.event_json, {}),
    at: r.created_at,
  }));

  const payload: TelemetryDashboardPayload = {
    generatedAt: now(),
    schemaVersion: TELEMETRY_SCHEMA_VERSION,
    recovery: {
      ...TELEMETRY_RECOVERY_POLICY,
      quarantinedRecommendationRecords:
        one<{ n: number }>(`SELECT COUNT(*) AS n FROM telemetry_recommendations`)?.n ?? 0,
    },
    renders,
    gate: {
      total: gateRows.length,
      pass: gateRows.filter((g) => g.verdict === "pass").length,
      fail: gateRows.filter((g) => g.verdict === "fail").length,
      retakes: gateRows.filter((g) => Number(g.attempt) > 0).length,
      savedByRetake: gateRows.filter((g) => g.verdict === "pass" && Number(g.attempt) > 0).length,
      recent: gateRecent,
    },
    vlm: {
      scores: vlmRows.map((v) => v.score).filter((s) => Number.isFinite(s)),
      recent: vlmRows.slice(-30).map((r) => ({
        id: r.id,
        score: r.score,
        problems: parseJson(r.problems_json, []),
        note: r.note,
        projectId: r.project_id,
        shotId: r.shot_id,
        keyframe: r.keyframe_filename,
        at: r.created_at,
      })),
    },
    clips: clipRows.slice(-60).map((r) => ({
      id: r.id,
      projectId: r.project_id,
      shotId: r.shot_id,
      clip: r.clip_filename,
      method: r.method,
      engine: r.engine,
      label: r.label,
      frames: r.frames,
      fps: r.fps,
      seconds: r.seconds,
      width: r.width,
      height: r.height,
      motionMean: r.motion_mean,
      faceMotionMean: r.face_motion_mean,
      perSecondMotion: parseJson(r.per_second_motion_json, []),
      deadSeconds: r.dead_seconds,
      maxJumps: parseJson(r.max_jumps_json, []),
      colorSpread: r.color_spread,
      colorJumpMax: r.color_jump_max,
      at: r.created_at,
    })),
    intelligence: {
      attempts: stats.attempts,
      succeeded: stats.succeeded,
      failed: stats.failed,
      stopped: stats.stopped,
      gpuSeconds: Math.round((stats.gpu_seconds ?? 0) * 10) / 10,
      wastedSeconds: Math.round((stats.wasted_seconds ?? 0) * 10) / 10,
      topFailures: [...reasonCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([reason, count]) => ({ reason, count })),
      byEngine,
      preferenceEvents: prefCount,
      recentPreferences,
    },
    forensics: {
      cases,
      watchCount: cases.filter((c) => c.priority !== "info").length,
      criticalCount: cases.filter((c) => c.priority === "critical").length,
    },
    insights: {
      clusters: telemetryInsightClusters(projectId),
      deadLetters: Object.entries(telemetryDeadLetterReport())
        .map(([site, entry]) => ({ site, ...entry }))
        .sort((a, b) => b.count - a.count),
      calibration: telemetryCalibration(projectId),
      hotspots: telemetryHotspots(projectId),
      drift: telemetryDrift(projectId),
      observedNextAttemptOutcomes: telemetryObservedNextAttemptOutcomes(projectId),
    },
  };
  dashboardCache = { key: cacheKey, at: Date.now(), data: payload };
  return payload;
}
