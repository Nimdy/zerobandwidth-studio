"use client";
import { useState } from "react";
import { Button, Select, Spinner } from "@/components/ui/primitives";
import {
  cancelShotMotionPolish,
  motionPolishShotClip,
} from "@/lib/api-client";
import { isReceiptedMotionPolishPreview } from "@/lib/projects/motion-polish-contract";
import type { Project, Shot } from "@/lib/projects/types";

/**
 * Per-shot Motion Polish preview: deterministic interpolation + light
 * sharpening at 32/48/60fps. This does not claim neural restoration or
 * spatial upscaling. CPU-only ffmpeg means cancellation remains local.
 */
export function MotionPolishButton({
  project,
  shot,
  onUpdated,
  onBusyChange,
}: {
  project: Project;
  shot: Shot;
  onUpdated: (shot: Shot) => void;
  /** Fires so the parent can lock actions that would swap the clip mid-pass. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const [fps, setFps] = useState(shot.enhancedClip?.fps ?? 48);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function setBusyBoth(v: boolean) {
    setBusy(v);
    onBusyChange?.(v);
  }

  async function run() {
    setBusyBoth(true);
    setError(null);
    try {
      onUpdated(await motionPolishShotClip(project.id, shot.id, fps));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Motion Polish failed.");
    } finally {
      setBusyBoth(false);
    }
  }

  async function cancel() {
    try {
      await cancelShotMotionPolish(project.id, shot.id);
    } catch {
      /* the POST settles either way */
    }
  }

  if (!shot.clip) return null;
  return (
    <span className="flex items-center gap-1.5">
      <Button
        variant="subtle"
        size="sm"
        onClick={run}
        disabled={busy}
        title={
          shot.enhancedClip
            ? `Motion polished at ${shot.enhancedClip.fps}fps. Run again to replace the preview`
            : "Motion Polish preview: interpolation + light sharpening (CPU, ~30-60s)"
        }
      >
        {busy ? <Spinner /> : "✨"}{" "}
        {busy ? "Polishing…" : shot.enhancedClip ? "Re-polish" : "Motion Polish"}
      </Button>
      {busy ? (
        <button
          type="button"
          onClick={cancel}
          title="Kill the ffmpeg pass. Nothing is saved"
          className="focusable rounded-md border border-danger/40 px-2 py-1 text-meta text-danger hover:bg-danger/10"
        >
          ■ Cancel
        </button>
      ) : (
        // size="sm" inline: bar height (h-8) and its own width, beside the h-8 buttons.
        <Select
          value={String(fps)}
          onChange={(e) => setFps(Number(e.target.value))}
          size="sm" inline
          title="Interpolation target for Motion Polish"
        >
          <option value="32">32 fps</option>
          <option value="48">48 fps</option>
          <option value="60">60 fps</option>
        </Select>
      )}
      {!busy && isReceiptedMotionPolishPreview(shot.enhancedClip) && (
        <a
          href={`/runs/${shot.enhancedClip.runId}`}
          className="focusable text-2xs text-accent hover:underline"
          title="Open the exact Motion Polish Generation Receipt"
        >
          receipt ↗
        </a>
      )}
      {!busy && shot.enhancedClip && !isReceiptedMotionPolishPreview(shot.enhancedClip) && (
        <span
          className="text-2xs text-warm"
          title="This preview predates Motion Polish Generation Receipts"
        >
          legacy · no receipt
        </span>
      )}
      {error && <span className="text-2xs text-danger">{error}</span>}
    </span>
  );
}
