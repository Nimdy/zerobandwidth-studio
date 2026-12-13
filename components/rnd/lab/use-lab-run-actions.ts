"use client";

import { useState } from "react";
import { parseEarlyFaceObservationPolicy } from "@/lib/lab/lab-early-face-policy";
import { isLabTerminal, randomLabSeed } from "@/lib/lab/lab-view";
import type { LabRunListing } from "@/lib/lab/lab-store";

/**
 * A LAB RUN'S ACTIONS, ONE IMPLEMENTATION (moved out of run-card.tsx unchanged,
 * 2026-09-28, so the card, the Runs browser's inspector and its tray send the
 * same bodies). Every action is an ordinary route, and a refusal is shown
 * verbatim, never softened and never retried:
 *
 *   Star         PATCH  /api/lab/runs/[id]            curation only
 *   Reproduce    POST   /api/lab/runs/[id]/reproduce  the identical recipe, retry-of
 *   New seed     POST   /api/lab/runs                 the same intent, one knob (seed) changed, variant-of
 *   Use as input POST   /api/lab/inputs {fromRunId}   its own output, by digest
 *
 * These are buttons only: no key of the Runs browser reaches them
 * (tests/lab-take-keys.test.mjs).
 */

export interface LabInputView {
  readonly sha256: string;
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string };
  readonly width: number | null;
  readonly height: number | null;
}

export async function readLabError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

/** The New seed request: the Run's own closed intent with one knob, the seed, changed (variant-of it). */
export function labNewSeedBody(intent: Readonly<Record<string, unknown>>, parentRunId: string, seed: number): Record<string, unknown> {
  return {
    ...(Object.hasOwn(intent, "earlyFaceObservation") ? { earlyFaceObservation: parseEarlyFaceObservationPolicy(intent.earlyFaceObservation) } : {}),
    mode: intent.mode,
    packageId: intent.packageId,
    expectedRevision: intent.expectedRevision,
    prompt: intent.prompt,
    negativePrompt: intent.negativePrompt ?? null,
    inputs: intent.inputs,
    slotValues: intent.slotValues,
    seeds: [seed],
    parentRunId,
    variedKnob: "seed",
  };
}

/**
 * PATCH a Run's curation, the Lab's one curation write (the star, the tags and the note, from the card, the
 * Runs browser's bulk actions, its inspector and Quick look): resolves with the Run the route answers with (null
 * when the answer carries none), or throws the route's own words.
 */
export async function patchLabRunCuration(runId: string, patch: { readonly starred?: boolean; readonly tags?: readonly string[]; readonly note?: string }): Promise<LabRunListing | null> {
  const response = await fetch(`/api/lab/runs/${runId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readLabError(response));
  const body = (await response.json().catch(() => null)) as { run?: LabRunListing } | null;
  return body?.run && typeof body.run === "object" ? body.run : null;
}

export interface LabRunActionsRun {
  readonly runId: string;
  readonly starred: boolean;
  readonly status?: string;
}

export interface LabRunActionsHandlers {
  readonly onChanged?: () => void;
  readonly onAdmitted?: (runIds: readonly string[]) => void;
  readonly onUseAsInput?: (input: LabInputView) => void;
  readonly onSendToVideo?: (input: LabInputView) => void;
}

export function useLabRunActions(run: LabRunActionsRun, handlers: LabRunActionsHandlers) {
  const [stopAcknowledged, setStopAcknowledged] = useState<string | null>(null);
  const stopRequested = stopAcknowledged === run.runId && !isLabTerminal(run.status);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const act = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const star = () => act("star", async () => {
    await patchLabRunCuration(run.runId, { starred: !run.starred });
    handlers.onChanged?.();
  });

  const stop = () => stopRequested ? Promise.resolve() : act("stop", async () => {
    const response = await fetch("/api/queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "kill", jobId: run.runId }) });
    if (!response.ok) throw new Error(await readLabError(response));
    const result = await response.json().catch(() => null);
    if (result?.killed !== true) throw new Error("No active queue item accepted Stop for this Run.");
    setStopAcknowledged(run.runId);
    handlers.onChanged?.();
  });

  const reproduce = () => act("reproduce", async () => {
    const response = await fetch(`/api/lab/runs/${run.runId}/reproduce`, { method: "POST" });
    if (!response.ok) throw new Error(await readLabError(response));
    const body = (await response.json()) as { runs: { runId: string }[] };
    handlers.onAdmitted?.(body.runs.map((entry) => entry.runId));
  });

  const newSeed = () => act("seed", async () => {
    const detail = await fetch(`/api/lab/runs/${run.runId}`, { cache: "no-store" });
    if (!detail.ok) throw new Error(await readLabError(detail));
    const { intent } = (await detail.json()) as { intent: Record<string, unknown> | null };
    if (!intent) throw new Error("This Run's intent could not be read.");
    const response = await fetch("/api/lab/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(labNewSeedBody(intent, run.runId, randomLabSeed())),
    });
    if (!response.ok) throw new Error(await readLabError(response));
    const body = (await response.json()) as { runs: { runId: string }[] };
    handlers.onAdmitted?.(body.runs.map((entry) => entry.runId));
  });

  const copyOutput = async (): Promise<LabInputView> => {
    const response = await fetch("/api/lab/inputs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromRunId: run.runId }),
    });
    if (!response.ok) throw new Error(await readLabError(response));
    return ((await response.json()) as { input: LabInputView }).input;
  };

  const useAsInput = () => act("input", async () => {
    const input = await copyOutput();
    handlers.onUseAsInput?.(input);
  });

  const sendToVideo = () => act("video", async () => {
    const input = await copyOutput();
    handlers.onSendToVideo?.(input);
  });

  return { busy, message, setMessage, star, reproduce, newSeed, useAsInput, sendToVideo, stop, stopRequested };
}
