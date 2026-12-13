import "server-only";
import { execCockpitPython } from "@/lib/qa/cockpit-python";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import { promises as fs } from "node:fs";
import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import type { ComfyRef } from "@/lib/projects/types";
import { recordClipMetricsEvent, telemetryDeadLetter } from "@/lib/qa/intelligence";

/**
 * Take-level telemetry: run the clip inspector and append the measurements to
 * the telemetry ledger (data/telemetry.jsonl). Best-effort by design — a
 * telemetry failure must never fail a render. This is the "not lying"
 * ledger: every take's motion profile, dead seconds, jump spikes, and color
 * stability, recorded where the dashboard (and future gates) can read them.
 */

/*
 * THE GUARDED RESOLVER. Migrated 2026-08-23.
 *
 * This inlined the two-variable condition and fell through to the real data
 * directory when only ZB_TEST_PROJECT_DATA_DIR was set. That is the exact
 * failure store-data-dir.ts was written for on 2026-08-18: a probe asked for
 * isolation, did not get it, and wrote into the producer's library without a
 * word. Three stores were fixed then; nine modules, including this one, kept
 * the silent fallback.
 *
 * Same condition, same behaviour in both real cases. The difference is that
 * asking for isolation and not getting it now THROWS.
 */
const DATA_DIR = resolveStoreDataDir();
const LEDGER = path.join(DATA_DIR, "telemetry.jsonl");

export interface ClipMetrics {
  frames: number;
  fps: number;
  seconds: number;
  width: number;
  height: number;
  motionMean: number;
  faceMotionMean: number;
  perSecondMotion: number[];
  deadSeconds: number;
  maxJumps: { frame: number; sec: number; diff: number }[];
  colorSpread: number;
  colorJumpMax: number;
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function finiteNumber(
  value: unknown,
  label: string,
  minimum = Number.NEGATIVE_INFINITY,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum) {
    throw new Error(`Clip motion instrument returned invalid ${label}.`);
  }
  return value;
}

function safeInteger(value: unknown, label: string, minimum = 0): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum) {
    throw new Error(`Clip motion instrument returned invalid ${label}.`);
  }
  return value as number;
}

function parseClipMetrics(value: unknown): ClipMetrics {
  const parsed = objectValue(value);
  if (!parsed) throw new Error("Clip motion instrument returned malformed JSON.");
  if (parsed.ok !== true) {
    throw new Error(
      typeof parsed.error === "string" && parsed.error.trim()
        ? parsed.error
        : "Clip motion instrument failed.",
    );
  }

  const frames = safeInteger(parsed.frames, "frames", 2);
  const fps = finiteNumber(parsed.fps, "fps", Number.EPSILON);
  const seconds = finiteNumber(parsed.seconds, "seconds", Number.EPSILON);
  const width = safeInteger(parsed.width, "width", 1);
  const height = safeInteger(parsed.height, "height", 1);
  const motionMean = finiteNumber(parsed.motionMean, "motionMean", 0);
  const faceMotionMean = finiteNumber(parsed.faceMotionMean, "faceMotionMean", 0);
  const colorSpread = finiteNumber(parsed.colorSpread, "colorSpread", 0);
  const colorJumpMax = finiteNumber(parsed.colorJumpMax, "colorJumpMax", 0);

  if (!Array.isArray(parsed.perSecondMotion) || parsed.perSecondMotion.length === 0) {
    throw new Error("Clip motion instrument returned invalid perSecondMotion.");
  }
  const perSecondMotion = parsed.perSecondMotion.map((entry, index) =>
    finiteNumber(entry, `perSecondMotion[${index}]`, 0)
  );
  const deadSeconds = safeInteger(parsed.deadSeconds, "deadSeconds");
  if (deadSeconds > perSecondMotion.length) {
    throw new Error("Clip motion instrument returned inconsistent deadSeconds.");
  }

  if (!Array.isArray(parsed.maxJumps)) {
    throw new Error("Clip motion instrument returned invalid maxJumps.");
  }
  const maxJumps = parsed.maxJumps.map((entry, index) => {
    const jump = objectValue(entry);
    if (!jump) throw new Error(`Clip motion instrument returned invalid maxJumps[${index}].`);
    const frame = safeInteger(jump.frame, `maxJumps[${index}].frame`, 1);
    if (frame >= frames) {
      throw new Error(`Clip motion instrument returned invalid maxJumps[${index}].frame.`);
    }
    return {
      frame,
      sec: finiteNumber(jump.sec, `maxJumps[${index}].sec`, 0),
      diff: finiteNumber(jump.diff, `maxJumps[${index}].diff`, 0),
    };
  });

  return {
    frames,
    fps,
    seconds,
    width,
    height,
    motionMean,
    faceMotionMean,
    perSecondMotion,
    deadSeconds,
    maxJumps,
    colorSpread,
    colorJumpMax,
  };
}

export async function inspectClip(absPath: string): Promise<ClipMetrics> {
  const script = path.join(process.cwd(), "lib", "qa", "inspect_clip.py");
  const { stdout } = await execCockpitPython([script, absPath], { timeout: 300_000 });
  const line = stdout.trim().split("\n").pop() ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new Error("Clip motion instrument returned malformed JSON.");
  }
  return parseClipMetrics(parsed);
}

export async function appendTelemetry(record: Record<string, unknown>): Promise<void> {
  const enriched = { at: new Date().toISOString(), ...record };
  try {
    await fs.mkdir(path.dirname(LEDGER), { recursive: true });
    await fs.appendFile(LEDGER, `${JSON.stringify(enriched)}\n`, "utf8");
  } catch {
    /* never fail a render for bookkeeping */
  }
  try {
    recordClipMetricsEvent(enriched);
  } catch (error) {
    /* never fail a render for bookkeeping — but count the loss */
    telemetryDeadLetter("telemetry.recordClipMetricsEvent", error);
  }
}

/** Inspect a rendered take and record it. Returns metrics or null (advisory). */
export async function recordClipTelemetry(
  projectId: string,
  shotId: string,
  clip: ComfyRef,
  meta: Record<string, unknown> = {},
): Promise<ClipMetrics | null> {
  try {
    const metrics = await inspectClip(refToPath(clip));
    await appendTelemetry({ kind: "clip-metrics", projectId, shotId, clip: clip.filename, ...meta, ...metrics });
    return metrics;
  } catch (error) {
    await appendTelemetry({
      kind: "clip-metrics-error",
      projectId,
      shotId,
      clip: clip.filename,
      error: error instanceof Error ? error.message : "inspect failed",
    });
    return null;
  }
}
