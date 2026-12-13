"use client";

import { Badge, Button, PANEL_2, Spinner } from "@/components/ui/primitives";
import type { StoryboardBoardV1 } from "@/lib/projects/storyboard-board-types";
import { SKETCH_SECONDS_PER_PANEL } from "./storyboard-sketch-run";
import { useStoryboardSketchPass, type StoryboardSketchPassController } from "./use-storyboard-sketch-pass";
import { cn } from "@/lib/utils";

/**
 * SKETCH EVERY PANEL THAT NEEDS ONE: the box on the table.
 *
 * The loop and its rules live in `storyboard-sketch-run`; the state in
 * `use-storyboard-sketch-pass`. This renders a controller. Given one, it is
 * the guided face's pass, started from the conversation as readily as from
 * the button here; given none, it makes its own, which is the workshop.
 */
export function StoryboardSketchPass({
  projectId,
  board,
  staleIds,
  disabled,
  onBoardChanged,
  controller,
  secondsPerPanel = SKETCH_SECONDS_PER_PANEL,
}: {
  projectId: string;
  board: StoryboardBoardV1;
  /** Panels whose art no longer matches their text, from the server. */
  staleIds: readonly string[];
  disabled: boolean;
  onBoardChanged: (board: StoryboardBoardV1) => void;
  /** The pass, when a parent holds it so it can be started from elsewhere. */
  controller?: StoryboardSketchPassController;
  /** How long one panel takes on this board, for the minutes left; the quick sketch's measured 8.1 s unless the board says otherwise. */
  secondsPerPanel?: number;
}) {
  const own = useStoryboardSketchPass({ projectId, board, staleIds, onBoardChanged });
  const pass = controller ?? own;
  const { pending, running, progress, failures, done } = pass;

  if (board.panels.length === 0) return null;

  return (
    <div className={cn(PANEL_2, "space-y-2 px-3 py-2")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
          Sketch pass
        </span>
        {pending.length > 0
          ? <Badge tone="accent">{pending.length} to draw</Badge>
          : <Badge tone="good">all drawn</Badge>}

        <Button
          size="sm"
          variant="primary"
          className="ml-auto"
          disabled={running || disabled || pending.length === 0}
          onClick={() => void pass.start()}
        >
          {running ? <Spinner /> : null} Sketch {pending.length} panels
        </Button>
        {running && (
          <Button size="sm" onClick={() => pass.stop()}>
            Stop
          </Button>
        )}
      </div>

      {progress && (
        <div className="space-y-1">
          <div className="h-1 w-full overflow-hidden rounded bg-panel">
            <div
              className="h-full bg-accent transition-[width]"
              style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }}
            />
          </div>
          <p className="text-2xs text-muted">
            {progress.done} of {progress.total} · drawing {progress.current} · about{" "}
            {Math.max(1, Math.round(((progress.total - progress.done) * secondsPerPanel) / 60))} min left.
            Keep this tab open.
          </p>
        </div>
      )}

      {done !== null && !running && (
        <p className="text-2xs text-muted">
          Drew {done - failures.length} of {done}.
          {failures.length > 0 ? " Some panels were left; press again to retry them." : ""}
        </p>
      )}

      {failures.length > 0 && (
        <ul className="space-y-1">
          {failures.slice(0, 5).map((failure, index) => (
            <li
              key={index}
              className="rounded border border-warm/40 bg-warm/5 px-2 py-1 text-2xs leading-relaxed text-warm"
            >
              {failure}
            </li>
          ))}
          {failures.length > 5 && (
            <li className="text-2xs text-muted">and {failures.length - 5} more.</li>
          )}
        </ul>
      )}
    </div>
  );
}
