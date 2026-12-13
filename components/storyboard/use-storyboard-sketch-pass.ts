"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { fetchStoryboardBoard } from "@/lib/api-client";
import type { StoryboardBoardV1, StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import {
  pendingSketchPanels,
  runStoryboardSketchPass,
  type SketchPassOutcome,
  type SketchPassProgress,
} from "./storyboard-sketch-run";

/**
 * THE SKETCH PASS'S STATE, as one controller.
 *
 * The pass has one loop (`storyboard-sketch-run`) and one screen (the
 * `StoryboardSketchPass` box), and the guided face needs to START that same
 * pass from the conversation -- "sketch them", typed to the Director -- while
 * the box on the table shows the progress. So the state lives in this hook,
 * the box renders whatever controller it is given, and a caller that wants
 * to start the pass from somewhere else holds the controller itself. The
 * workshop, which has only the box, lets the box make its own.
 */
export interface StoryboardSketchPassController {
  readonly pending: readonly StoryboardPanelV1[];
  readonly running: boolean;
  readonly progress: SketchPassProgress | null;
  readonly failures: readonly string[];
  /** Panels settled or failed in the last pass; null before any pass. */
  readonly done: number | null;
  /**
   * Re-reads the board and the server's stale set, tells the caller both,
   * and returns what the pass would draw NOW. The pass spends the GPU, so it
   * decides on the server's truth rather than on whatever the page had when
   * the button was pressed: a stale sketch the page had not yet been told
   * about is still redrawn.
   */
  readonly refreshPending: () => Promise<readonly StoryboardPanelV1[]>;
  /** Starts the pass over the freshly read pending set; a call while one is running does nothing. */
  readonly start: () => Promise<SketchPassOutcome | null>;
  /** Leaves the rest for later; the Run in flight finishes and its art is kept. */
  readonly stop: () => void;
}

export function useStoryboardSketchPass(input: {
  readonly projectId: string;
  readonly board: StoryboardBoardV1 | null;
  /** Panels whose art no longer matches their text, from the server. */
  readonly staleIds: readonly string[];
  readonly onBoardChanged: (board: StoryboardBoardV1) => void;
  /** The server's stale set, whenever the pass reads it; the face keeps its spine in step with it. */
  readonly onStaleIdsChanged?: (staleIds: readonly string[]) => void;
  /**
   * Re-read the board after EVERY panel rather than once at the end. The face
   * wants the artist to watch the sheet fill in; the workshop's box, sized
   * for a 108-panel board, reads once so a pass is not tripled in requests.
   */
  readonly refreshEachPanel?: boolean;
  readonly onFinished?: (outcome: SketchPassOutcome & { readonly total: number }) => void;
}): StoryboardSketchPassController {
  const { projectId, board, staleIds, onBoardChanged, onStaleIdsChanged, refreshEachPanel = false, onFinished } = input;
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SketchPassProgress | null>(null);
  const [failures, setFailures] = useState<readonly string[]>([]);
  const [done, setDone] = useState<number | null>(null);
  const stopRef = useRef(false);
  const runningRef = useRef(false);

  const pending = useMemo(() => pendingSketchPanels(board, staleIds), [board, staleIds]);

  const refresh = useCallback(async () => {
    const refreshed = await fetchStoryboardBoard(projectId).catch(() => null);
    if (refreshed?.board) onBoardChanged(refreshed.board);
  }, [projectId, onBoardChanged]);

  const refreshPending = useCallback(async (): Promise<readonly StoryboardPanelV1[]> => {
    const fresh = await fetchStoryboardBoard(projectId).catch(() => null);
    if (!fresh?.board) return pending;
    onBoardChanged(fresh.board);
    onStaleIdsChanged?.(fresh.staleSketchPanelIds);
    return pendingSketchPanels(fresh.board, fresh.staleSketchPanelIds);
  }, [projectId, pending, onBoardChanged, onStaleIdsChanged]);

  const start = useCallback(async (): Promise<SketchPassOutcome | null> => {
    if (runningRef.current) return null;
    runningRef.current = true;
    const panels = await refreshPending();
    if (panels.length === 0) { runningRef.current = false; return null; }
    stopRef.current = false;
    setRunning(true);
    setFailures([]);
    setDone(null);
    let outcome: SketchPassOutcome = { completed: 0, failures: [], stopped: false };
    try {
      outcome = await runStoryboardSketchPass({
        projectId,
        panels,
        stopped: () => stopRef.current,
        onProgress: setProgress,
        onPanelDone: refreshEachPanel ? () => refresh() : undefined,
      });
    } finally {
      if (!refreshEachPanel) await refresh();
      setFailures(outcome.failures);
      setDone(outcome.completed);
      setProgress(null);
      setRunning(false);
      runningRef.current = false;
    }
    onFinished?.({ ...outcome, total: panels.length });
    return outcome;
  }, [projectId, refreshPending, refreshEachPanel, refresh, onFinished]);

  const stop = useCallback(() => { stopRef.current = true; }, []);

  return { pending, running, progress, failures, done, refreshPending, start, stop };
}
