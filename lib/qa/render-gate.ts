import "server-only";
import { execCockpitPython } from "@/lib/qa/cockpit-python";
import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import type { ComfyRef, ShotMethod, ShotQa } from "@/lib/projects/types";

/**
 * The render QA gate: measures every keyframe (sharpness, contrast, frontal
 * faces, rendered-text regions, perceptual hash) through an isolated-venv
 * OpenCV/easyocr bridge, and judges it against calibrated floors. The batch
 * uses the verdict to auto-retake with a fresh seed instead of shipping slop.
 */

export interface KeyframeMeasure {
  width: number;
  height: number;
  sharpness: number;
  contrast: number;
  faces: { x: number; y: number; w: number; h: number; heightRatio: number }[];
  faceHeightRatio: number;
  textRegions: { text: string; conf: number; areaRatio: number }[];
  textAreaRatio: number;
  phash: string;
}

export type GateVerdict = Omit<ShotQa, "retries" | "at"> & { phash: string };

/**
 * Bumped for the clean evidence epoch. Director gate state accepts only a
 * ShotQa bound to this version and the exact current keyframe filename; legacy
 * telemetry rows cannot advance the recovered pipeline.
 */
export const GATE_VERSION = "2026-07-13-clean-evidence-v1";

/**
 * Floors calibrated against the flagship batch receipts (2026-07-04), five
 * rejected keyframes vs the accepted close-up. What the numbers taught us:
 * text area (bad: 2.8-16.7%, good: 0%) and frontal-face height (bad: ≤0.08,
 * good: 0.545) separate PERFECTLY — but Laplacian sharpness and gray std-dev
 * do NOT: the good bokeh close-up measured sharp=39 (lowest of all six) and
 * the milkiest haze frame measured contrast=59 (highest). So sharpness and
 * contrast only catch degenerate frames; "murk" is the VLM critic's job.
 */
export const GATE = {
  /** Degenerate blur only — good shallow-DOF close-ups measure ~39. */
  minSharpness: 20,
  /**
   * Near-flat frames only. Receipts (2026-07-05): 22 rejected an entire
   * midnight-beach batch — intended low-key night grades legitimately sit at
   * gray-std 15-22, and best-of-retakes then biased toward the BRIGHTEST
   * attempt (fighting the brief). 12 catches only true degenerates.
   */
  minContrast: 12,
  /** Any confident OCR region bigger than this share of the frame = caption leak. */
  maxTextArea: 0.003,
  /** Lip-sync needs a frontal face at least this tall relative to the frame. */
  lipsyncMinFace: 0.18,
} as const;

export async function inspectKeyframe(absPath: string): Promise<KeyframeMeasure> {
  const script = path.join(process.cwd(), "lib", "qa", "inspect_keyframe.py");
  const { stdout } = await execCockpitPython([script, absPath], { timeout: 180_000 });
  const parsed = JSON.parse(stdout.trim().split("\n").pop() ?? "{}") as
    | ({ ok: true } & KeyframeMeasure)
    | { ok: false; error: string };
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed;
}

/** Pure policy — testable without a filesystem. */
export function judgeKeyframe(m: KeyframeMeasure, method: ShotMethod): GateVerdict {
  const reasons: string[] = [];
  let score = 1;

  const leak = m.textRegions.filter((r) => r.areaRatio > GATE.maxTextArea);
  if (leak.length > 0) {
    reasons.push(`rendered text in frame (${leak.map((r) => `"${r.text}"`).slice(0, 2).join(", ")})`);
    score -= 0.5;
  }
  if (m.contrast < GATE.minContrast) {
    reasons.push(`near-flat frame (contrast ${m.contrast.toFixed(0)} < ${GATE.minContrast})`);
    score -= 0.2;
  }
  if (m.sharpness < GATE.minSharpness) {
    reasons.push(`degenerate blur (sharpness ${m.sharpness.toFixed(0)} < ${GATE.minSharpness})`);
    score -= 0.15;
  }
  if (method === "lipsync" && m.faceHeightRatio < GATE.lipsyncMinFace) {
    reasons.push(
      m.faceHeightRatio === 0
        ? "no frontal face, nothing to lip-sync"
        : `face too small for lip-sync (${(m.faceHeightRatio * 100).toFixed(0)}% of frame < ${GATE.lipsyncMinFace * 100}%)`,
    );
    score -= 0.35;
  }

  return {
    verdict: reasons.length === 0 ? "pass" : "fail",
    score: Math.max(0, Math.round(score * 100) / 100),
    reasons,
    measured: {
      sharpness: m.sharpness,
      contrast: m.contrast,
      faceHeightRatio: m.faceHeightRatio,
      textAreaRatio: m.textAreaRatio,
    },
    phash: m.phash,
  };
}

export async function gateKeyframe(ref: ComfyRef, method: ShotMethod): Promise<GateVerdict> {
  return judgeKeyframe(await inspectKeyframe(refToPath(ref)), method);
}
