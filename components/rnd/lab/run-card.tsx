"use client";

import Link from "next/link";
import { LabPrismLivePreview } from "@/components/rnd/lab/prism-live-preview";
import { hasLabPrismPreview } from "@/lib/lab/lab-prism-preview";
import { cn } from "@/lib/utils";
import { AlignedCard, CardRow } from "@/components/ui/primitives";
import { isLabTerminal, labMediaUrl } from "@/lib/lab/lab-view";
import { LAB_STATUS_TONE } from "@/lib/lab/lab-take-lanes";
import { isResearchLabRun } from "@/lib/lab/lab-research-runs";
import type { LabRunListing } from "@/lib/lab/lab-store";
import { useLabRunActions } from "@/components/rnd/lab/use-lab-run-actions";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";

export type { LabInputView } from "@/components/rnd/lab/use-lab-run-actions";
import type { LabInputView } from "@/components/rnd/lab/use-lab-run-actions";

/**
 * ONE LAB RESULT: the picture, what state its Run is in, and the actions that
 * keep a result reproducible. Every action is an ordinary route
 * (use-lab-run-actions.ts, which the Runs browser's inspector shares):
 *
 *   Star        PATCH  /api/lab/runs/[id]            curation only
 *   Reproduce   POST   /api/lab/runs/[id]/reproduce  the identical recipe, retry-of
 *   New seed    POST   /api/lab/runs                 the same intent, one knob (seed) changed, variant-of
 *   Use as input POST  /api/lab/inputs {fromRunId}   its own output, by digest
 *
 * A refusal is shown verbatim (a retired revision, drifted weights, a
 * guardian refusal in the Run's own error), never softened and never retried.
 *
 * A research take (`isResearchLabRun`: a research capture's text card, a
 * research view) is read here and nothing more: no Reproduce, New seed, Use as
 * input, Animate or tool hand-off, none of which applies to research material
 * (UI review, 2026-12-12). Its star and its receipt stay.
 *
 * A clip is its poster (take-browser/take-poster.tsx), read from the take's
 * own file: its last frame for an i2v take, its middle otherwise. It used to be
 * a `<video preload=metadata>` of the playable view, twelve players and twelve
 * proxy encodes on every tool tab before anything was pressed (2026-09-28).
 */

const STATUS_TONE = LAB_STATUS_TONE;

/** A Run card's rows, the same on every card of the Runs grid (subgrid), so a row of cards shares one baseline per row. */
export const LAB_RUN_CARD_ROWS = ["media", "facts", "prompt", "error", "actions", "message"] as const;
/* The select button spans the first three rows and lays them on the card's own tracks (a nested subgrid). */
const RUN_CARD_BUTTON = "sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:gap-y-0";

export function LabRunCard({
  run,
  selected = false,
  onSelect,
  onChanged,
  onAdmitted,
  onUseAsInput,
  onSendToVideo,
  onSendClip,
  onVisualize,
}: {
  run: LabRunListing;
  selected?: boolean;
  onSelect?: (runId: string) => void;
  onChanged?: () => void;
  onAdmitted?: (runIds: readonly string[]) => void;
  onUseAsInput?: (input: LabInputView) => void;
  /** A still's output handed to Image → Video as its start picture, by digest like "Use as input". */
  onSendToVideo?: (input: LabInputView) => void;
  /** A clip result handed to the Upscale or Video → Video tab as its source (by Run id; the tool copies its bytes). */
  onSendClip?: (tool: "upscale" | "v2v", runId: string) => void;
  /** A finished take opened in the Visualize tab (a read: it changes nothing). */
  onVisualize?: (runId: string) => void;
}) {
  const { busy, message, star, reproduce, newSeed, useAsInput, sendToVideo, stop, stopRequested } = useLabRunActions(run, { onChanged, onAdmitted, onUseAsInput, onSendToVideo });

  const terminal = isLabTerminal(run.status);
  /* A research take is read, never rendered from or handed on: every action below but the star and the receipt is off. */
  const research = isResearchLabRun(run);
  const renders = terminal && !research;
  const succeeded = run.status === "succeeded" && !research;
  return (
    <AlignedCard as="article" from="sm" flush tone={selected ? "selected" : "default"} className="overflow-hidden">
      {/* The take, its facts and its words are one button spanning three of the card's rows (a subgrid inside the
          card's subgrid), so the prompt, a failure and the actions line up across a row of cards. */}
      <button type="button" onClick={() => onSelect?.(run.runId)} disabled={!onSelect} className={cn("focusable block w-full text-left disabled:cursor-default", RUN_CARD_BUTTON)}>
        <CardRow from="sm" flush name="media" className="flex aspect-video w-full items-center justify-center bg-bg/70">
          {run.output && run.output.mediaKind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={labMediaUrl(run.output.ref, 640)} alt={`Lab result ${run.runId.slice(0, 8)}`} className="h-full w-full object-contain" />
          ) : run.output && run.output.mediaKind === "video" ? (
            /* The take's poster, read from its own file (its last frame for an i2v take); the take plays in its result pane. */
            <LabTakePoster runId={run.runId} mode={run.mode} alt={`Lab clip ${run.runId.slice(0, 8)}`} className="pointer-events-none h-full w-full bg-black" />
          ) : ["running", "stopping"].includes(run.status) && hasLabPrismPreview(run.packageId) ? (
            <LabPrismLivePreview key={run.runId} runId={run.runId} observationRevision={run.earlyFaceObservation?.revision} />
          ) : (
            <span className={cn("text-meta uppercase tracking-wider", STATUS_TONE[run.status] ?? "text-muted")}>
              {run.status === "failed" ? "failed" : terminal ? "no picture" : `${run.status}…`}
            </span>
          )}
        </CardRow>
        <CardRow from="sm" flush name="facts" className="px-2.5 pt-2">
          <p className="flex flex-wrap items-baseline gap-x-2 text-2xs text-muted">
            <span className={cn("uppercase tracking-wider", STATUS_TONE[run.status] ?? "text-muted")}>{run.status}</span>
            <span className="font-mono">{run.packageId}</span>
            <span>seed {run.seed}</span>
            {run.earlyFaceObservation?.requested && <span>early face measurements requested</span>}
            {run.relation && (
              <span className="text-accent">{run.relation === "retry-of" ? "reproduction" : `varied ${run.variedKnob}`}</span>
            )}
          </p>
        </CardRow>
        <CardRow from="sm" flush name="prompt" className="px-2.5 pb-2 pt-0.5">
          <p className="line-clamp-2 whitespace-pre-wrap break-words text-meta leading-snug text-fg/90">{run.prompt}</p>
        </CardRow>
      </button>
      <CardRow from="sm" flush name="error" className="border-line/60 px-2.5 text-2xs leading-relaxed text-danger [&:not(:empty)]:border-t [&:not(:empty)]:py-1.5">{run.status === "failed" && run.lastError ? run.lastError : null}</CardRow>
      <CardRow from="sm" flush name="actions" className="flex flex-wrap items-center gap-1 border-t border-line/60 px-2 py-1.5">
        <button type="button" onClick={star} disabled={busy !== null} aria-pressed={run.starred} className={cn("focusable rounded px-1.5 py-0.5 text-meta", run.starred ? "text-warm" : "text-muted hover:text-fg")}>
          {run.starred ? "★ starred" : "☆ star"}
        </button>
        {!terminal && hasLabPrismPreview(run.packageId) && (
          <button type="button" onClick={stop} disabled={busy !== null || stopRequested || run.status === "stopping"} className="focusable rounded px-1.5 py-0.5 text-meta text-danger">
            {stopRequested ? "Stop requested" : busy === "stop" || run.status === "stopping" ? "Stopping…" : "Stop"}
          </button>
        )}
        {renders && (
          <button type="button" onClick={reproduce} disabled={busy !== null} title="Render this exact recipe again (same words, pictures, settings and seed) as a new take." className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">
            {busy === "reproduce" ? "Reproducing…" : "Reproduce"}
          </button>
        )}
        {renders && (
          <button type="button" onClick={newSeed} disabled={busy !== null} title="Render this recipe again with only the seed changed: the same words, a different take." className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">
            {busy === "seed" ? "Admitting…" : "New seed"}
          </button>
        )}
        {onUseAsInput && succeeded && run.output?.mediaKind === "image" && (
          <button type="button" onClick={useAsInput} disabled={busy !== null} className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">
            Use as input
          </button>
        )}
        {onSendToVideo && succeeded && run.output?.mediaKind === "image" && (
          <button type="button" onClick={sendToVideo} disabled={busy !== null} className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">
            {busy === "video" ? "Sending…" : "Animate →"}
          </button>
        )}
        {onSendClip && succeeded && run.output?.mediaKind === "video" && (
          <button type="button" onClick={() => onSendClip("upscale", run.runId)} disabled={busy !== null} className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">
            Upscale this
          </button>
        )}
        {onSendClip && succeeded && run.output?.mediaKind === "video" && (
          <button type="button" onClick={() => onSendClip("v2v", run.runId)} disabled={busy !== null} className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">
            Video → Video
          </button>
        )}
        {onVisualize && succeeded && run.output?.mediaKind === "video" && (
          <button type="button" onClick={() => onVisualize(run.runId)} className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">
            Visualize
          </button>
        )}
        {research && terminal && (
          <span data-research-take className="px-1.5 text-2xs text-muted" title="Research material: it is read here, never rendered from, used as an input or handed to a tool">research take · read only</span>
        )}
        <Link href={`/runs/${run.runId}`} className="focusable ml-auto rounded px-1.5 py-0.5 text-meta text-accent hover:underline">
          receipt
        </Link>
      </CardRow>
      <CardRow from="sm" flush name="message" className="border-line/60 px-2.5 text-2xs leading-relaxed text-danger [&:not(:empty)]:border-t [&:not(:empty)]:py-1.5">{message ? message : null}</CardRow>
    </AlignedCard>
  );
}
