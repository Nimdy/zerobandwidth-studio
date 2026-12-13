"use client";

import { Badge, Button, PANEL_2, Spinner } from "@/components/ui/primitives";
import { LiveDot, shotProductionState } from "@/components/production/production-kit";
import { RenderCostChip } from "@/components/production/render-cost-chip";
import { useRenderVerbs, type RenderVerbPhase, type RenderVerbsController } from "@/components/use-render-verbs";
import type { Project } from "@/lib/projects/types";
import { shotNumberLabel, shotNumbers } from "@/lib/projects/shot-number";
import { renderVerbTargets, shotRenderInFlight, stillQueueReady } from "@/lib/projects/render-queue-order";
import { cn } from "@/lib/utils";

/**
 * GENERATE ALL STILLS and ANIMATE ALL: the two durable verbs (#111).
 *
 * This used to be one button, Render everything, that admitted a shot,
 * waited for it and admitted the next from the browser tab; closing the tab
 * stopped it. The owner: "if they wanted to click generate all it would
 * generate all the keyframes based on the sketches and then if the user
 * wanted to generate all animates it would go and generate all animations."
 *
 * Now each verb is ONE request (`shots/render-all`) that admits every
 * target shot through its own admission and returns what was refused, in
 * the policy's words. The job ledger owns the work from there: the durable
 * workers claim one job at a time, the guardian gates each model load, and
 * the tab can close. What is shown here is a watch on the project, not a
 * loop.
 *
 * STILLS FIRST, THEN MOTION, because the two models cannot share the card:
 * pressing them in that order pays the swap once (#60's measurement
 * stands). `only` shows one verb, which is how the guided face's stills
 * table and motion table each carry theirs.
 */
export function ProjectRenderQueue({
  project,
  onProjectUpdated,
  only,
  controller,
  selectedShotId = null,
  onReview,
  ledByDirector = false,
}: {
  project: Project;
  onProjectUpdated: (project: Project, expectedProject?: Project) => void;
  /** Show one verb only; both when absent (the workshop). */
  only?: RenderVerbPhase;
  /** The verbs' state, when a parent holds it so the conversation can start the same verb. */
  controller?: RenderVerbsController;
  /** The shot open beside the deck, offered first when its still waits on review. */
  selectedShotId?: string | null;
  /** Open a shot's still review. Without it the deck still says what waits, with no press. */
  onReview?: (shotId: string) => void;
  /** The Director's step card leads the page: on Still it carries the review press, on Motion the one press that renders;
   *  the deck keeps only its batch verb, and on Motion that verb is no longer the page's bright press. */
  ledByDirector?: boolean;
}) {
  const own = useRenderVerbs({ project, onProjectUpdated });
  const verbs = controller ?? own;
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  const numbers = shotNumbers(project.shots);
  const missingKeyframe = ordered.filter((shot) => !shot.keyframe);
  const missingClip = ordered.filter((shot) => shot.keyframe && !shot.clip);
  const needKeyframe = renderVerbTargets(project, "keyframes");
  const needClip = renderVerbTargets(project, "clips");
  /* WHAT THE STILLS VERB CAN QUEUE (owner's film, 2026-11-18): only a reviewed still. The rest are sent to their shot's
     review, one press each, instead of a bright button that queues nothing and lists seventeen refusals. */
  const stillsReady = needKeyframe.filter((shot) => stillQueueReady(project, shot));
  const stillsToReview = needKeyframe.filter((shot) => !stillQueueReady(project, shot));
  const reviewNext = stillsToReview.find((shot) => shot.id === selectedShotId) ?? stillsToReview[0] ?? null;
  const active = ordered.filter(shotRenderInFlight);
  const { busy, watch, landed, failed, refused, summary } = verbs;
  const total = watch?.shotIds.length ?? 0;
  const watching = watch !== null && landed + failed.length < total;

  if (project.shots.length === 0) return null;

  const showStills = only !== "clips";
  const showMotion = only !== "keyframes";

  /* LIVE (2026-11-16): what is being drawn or animated right now, by shot, with a light running along the deck's top
     edge while anything is in flight. It reads the same saved status the badges read; it starts and stops nothing. */
  return (
    <div data-render-deck="" data-live={active.length > 0 ? "true" : undefined} className={cn(PANEL_2, "relative space-y-2 overflow-hidden px-3 py-2")}>
      {active.length > 0 && <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden"><span className="zb-prod-scan absolute inset-y-0 -left-1/3 w-1/3 bg-linear-to-r from-transparent via-accent to-transparent" /></span>}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
          {only === "keyframes" ? "The stills" : only === "clips" ? "The motion" : "Render"}
        </span>
        {showStills && needKeyframe.length > 0 && <Badge tone="accent">{needKeyframe.length} without a still</Badge>}
        {showMotion && needClip.length > 0 && <Badge tone="muted">{needClip.length} to animate</Badge>}
        {showStills && missingKeyframe.length === 0 && (only === "keyframes" || missingClip.length === 0) && <Badge tone="good">every shot has its still</Badge>}
        {showMotion && only === "clips" && missingClip.length === 0 && missingKeyframe.length === 0 && active.length === 0 && <Badge tone="good">every shot moves</Badge>}
        {active.length > 0 && <Badge tone="accent"><LiveDot /> {active.length} queued or rendering</Badge>}
        {active.slice(0, 3).map((shot) => (
          <span key={shot.id} data-live-shot={shot.id} className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-2xs text-fg/85">
            <span className="font-mono text-accent">{shotNumberLabel(numbers.get(shot.id)!)}</span>
            <span className="truncate">{shot.label}</span>
            <span className="text-muted">· {shotProductionState(shot).label}</span>
          </span>
        ))}

        <span className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
          {showStills && reviewNext && onReview && !ledByDirector && (
            <Button size="sm" variant={stillsReady.length === 0 ? "primary" : undefined} onClick={() => onReview(reviewNext.id)}>
              {reviewNext.id === selectedShotId ? "Review this still" : `Review shot ${numbers.get(reviewNext.id)}'s still`}
            </Button>
          )}
          {showStills && (
            <Button
              size="sm"
              variant={stillsReady.length > 0 ? "primary" : undefined}
              disabled={busy !== null || watching || stillsReady.length === 0}
              onClick={() => void verbs.run("keyframes", stillsReady.map((shot) => shot.id))}
            >
              {busy === "keyframes" ? <Spinner /> : null} Generate all stills{stillsReady.length > 0 ? ` (${stillsReady.length}${stillsToReview.length > 0 ? " reviewed" : ""})` : ""}
            </Button>
          )}
          {/* What the batch costs, before it is pressed: this machine's measured time for a shot's still, times the count. */}
          {showStills && stillsReady.length > 0 && <RenderCostChip medium="still" count={stillsReady.length} className="hidden sm:inline-flex" />}
          {showMotion && (
            <Button
              size="sm"
              variant={only === "clips" && !ledByDirector ? "primary" : undefined}
              disabled={busy !== null || watching || needClip.length === 0}
              onClick={() => void verbs.run("clips", needClip.map((shot) => shot.id))}
            >
              {busy === "clips" ? <Spinner /> : null} Animate all{needClip.length > 0 ? ` (${needClip.length})` : ""}
            </Button>
          )}
          {showMotion && needClip.length > 0 && <RenderCostChip medium="clip" count={needClip.length} className="hidden sm:inline-flex" />}
        </span>
      </div>

      {showStills && stillsToReview.length > 0 && !ledByDirector && (
        <p data-still-review="" className="text-xs leading-relaxed text-fg/85">
          {stillsToReview.length === needKeyframe.length
            ? "Each still is reviewed once before it renders: open its shot, check the words under The exact instruction, press Accept, then Render it there or come back here."
            : `${stillsToReview.length} of ${needKeyframe.length} stills still wait for that review; Generate all stills draws the ${stillsReady.length} reviewed.`}
        </p>
      )}

      {only === undefined && (
        <p className="text-2xs leading-relaxed text-muted">
          Stills first, then motion: the two models cannot share the card, so that order swaps once.
          Each verb queues its shots and the ledger does the rest; this tab can close.
        </p>
      )}

      {watch && (
        <div className="space-y-1">
          <div className="h-1 w-full overflow-hidden rounded bg-panel">
            <div
              className="h-full bg-accent transition-[width]"
              style={{ width: `${((landed + failed.length) / Math.max(1, total)) * 100}%` }}
            />
          </div>
          <p className="text-2xs text-muted">
            {watch.phase === "keyframes" ? "Stills" : "Clips"} · {landed} of {total} landed
            {failed.length > 0 ? `, ${failed.length} failed` : ""}
            {watching ? ". Queued in the ledger; leave the tab or stay, either way it finishes." : "."}
          </p>
        </div>
      )}

      {summary && !watching && <p className="text-2xs text-muted">{summary}</p>}

      {(refused.length > 0 || failed.length > 0) && (
        <ul className="space-y-1">
          {[...refused, ...failed].slice(0, 6).map((line, index) => (
            <li
              key={index}
              className="rounded border border-warm/40 bg-warm/5 px-2 py-1 text-2xs leading-relaxed text-warm"
            >
              {line}
            </li>
          ))}
          {refused.length + failed.length > 6 && (
            <li className="text-2xs text-muted">and {refused.length + failed.length - 6} more.</li>
          )}
        </ul>
      )}
    </div>
  );
}
