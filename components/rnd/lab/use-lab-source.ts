"use client";

import { useEffect, useRef, useState } from "react";
import type { LabSourceDescriptor } from "@/lib/lab/lab-chain-contract";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";

/**
 * A LAB TOOL'S SOURCE AS A VALUE: the choice a tool's clip bin (source-picker.tsx) makes, its identity, the Lab take
 * and Run forms of it, and the clip Video → Video's panes share. No markup: the bin, the panes and a take's stage all
 * call these, so a choice made anywhere is the same choice.
 */

export interface LabSourceChoice {
  readonly descriptor: LabSourceDescriptor;
  readonly label: string;
  readonly mediaKind: "image" | "video";
  readonly preview: { readonly filename: string; readonly subfolder: string; readonly type: string } | null;
}

/** A choice's identity, as the dropdown's option value was; a tile carries it as `data-source-choice`. */
export function labSourceKey(descriptor: LabSourceDescriptor): string {
  return descriptor.kind === "shot-clip" ? `shot-clip:${descriptor.projectId}:${descriptor.shotId}`
    : descriptor.kind === "export" ? `export:${descriptor.projectId}`
      : descriptor.kind === "lab-run" ? `lab-run:${descriptor.runId}`
        : `upload:${descriptor.sha256}`;
}

export function isVideoName(filename: string): boolean {
  return /\.(mp4|mov|mkv|webm|m4v)$/i.test(filename);
}

/** A Lab take as a source: the same choice the take picker's pick (and the old optgroup) made. */
export function labTakeSourceChoice(row: Pick<LabTakeRow, "runId" | "mode" | "promptPreview" | "output">): LabSourceChoice {
  return {
    descriptor: { kind: "lab-run", runId: row.runId },
    label: `Lab ${row.mode} · ${row.runId.slice(0, 8)} · ${row.promptPreview.slice(0, 48) || "no words"}`,
    mediaKind: row.output?.mediaKind === "video" || (row.output && isVideoName(row.output.ref.filename)) ? "video" : "image",
    preview: row.output ? row.output.ref : null,
  };
}

/** A finished Lab Run (a tool's own result, "Use as the clip") as a source: the same choice as a pick of that take. */
export function labRunSourceChoice(run: Pick<LabRunListing, "runId" | "mode" | "prompt" | "output">): LabSourceChoice {
  return labTakeSourceChoice({ runId: run.runId, mode: run.mode, promptPreview: run.prompt, output: run.output });
}

/**
 * THE CLIP ACROSS VIDEO → VIDEO'S PANES (owner, 2026-12-10): a clip chosen in Apply an effect, Retake or Extend is the
 * clip of all three. The tab holds the last choice and which pane made it (`n` counts choices, so the same clip chosen
 * twice still counts); each pane takes it when it is the pane on screen, so a pane out of sight starts no copy and no
 * read of its own. A pane that cannot take the kind of clip chosen (Retake and Extend take an upload or a Lab take, not
 * a shot's clip or an export) keeps its own and says why.
 */
export interface LabSharedSource {
  readonly choice: LabSourceChoice;
  readonly from: string;
  readonly n: number;
}

export function useLabSharedSource({ shared, active, self, current, accepts, apply, refusal }: {
  shared: LabSharedSource | null | undefined;
  active: boolean;
  self: string;
  current: LabSourceChoice | null;
  accepts: (choice: LabSourceChoice) => boolean;
  apply: (choice: LabSourceChoice) => void;
  /** What the pane says when it cannot take the kind of clip chosen elsewhere. */
  refusal: (choice: LabSourceChoice) => string;
}): readonly [string | null, () => void] {
  const applied = useRef(0);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !shared || shared.n === applied.current) return;
    applied.current = shared.n;
    if (shared.from === self) return;
    if (current && labSourceKey(current.descriptor) === labSourceKey(shared.choice.descriptor)) { setNote(null); return; }
    if (!accepts(shared.choice)) { setNote(refusal(shared.choice)); return; }
    setNote(null);
    apply(shared.choice);
  }, [active, shared]);
  return [note, () => setNote(null)] as const;
}

/** The kind of a source, in words ("a shot's clip"). */
export function labSourceKindWords(choice: LabSourceChoice): string {
  return choice.descriptor.kind === "shot-clip" ? "a shot's clip" : choice.descriptor.kind === "export" ? "a project's export" : choice.descriptor.kind === "lab-run" ? "a Lab take" : "an upload";
}
