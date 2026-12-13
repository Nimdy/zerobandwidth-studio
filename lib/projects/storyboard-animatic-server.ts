import "server-only";
import { renderAnimatic, type AnimaticInput, type AnimaticResult } from "@/lib/comfy/ffmpeg";
import { projectSongRef } from "@/lib/projects/project-song";
import { getProject, setStoryboardAnimatic } from "@/lib/projects/store";
import {
  STORYBOARD_PANEL_HEIGHT,
  STORYBOARD_PANEL_WIDTH,
  storyboardPanelHoldSeconds,
  type StoryboardAnimaticV1,
  type StoryboardBoardV1,
} from "@/lib/projects/storyboard-board-types";
import type { Project } from "@/lib/projects/types";

/**
 * THE ANIMATIC AS A FILE (#77's second pass).
 *
 * The player in the browser answers "does this cut work" for the producer at
 * the desk; this answers it for whoever they send the file to. Same holds,
 * same order, same song, rendered once by ffmpeg on the CPU at the panel
 * raster. A panel with no sketch yet is a blank card, counted and reported,
 * because a board is judged for its timing long before every frame is drawn.
 *
 * NOTHING HERE RENDERS A PIXEL OF ART, claims the GPU slot or writes a
 * receipt. The one write is the pointer on the board. The renderer is
 * injectable so the plan can be asserted without ffmpeg.
 */
export type StoryboardAnimaticOutcome =
  | { outcome: "not-found" }
  | { outcome: "empty" }
  | { outcome: "rendered"; board: StoryboardBoardV1; animatic: StoryboardAnimaticV1 };

export function storyboardAnimaticPlan(
  project: Pick<Project, "slug" | "fps" | "song">,
  board: StoryboardBoardV1,
): AnimaticInput {
  const ordered = [...board.panels].sort((a, b) => a.order - b.order);
  return {
    frames: ordered.map((panel) => ({
      ref: panel.art?.ref ?? null,
      seconds: storyboardPanelHoldSeconds(panel),
      width: panel.art?.width,
      height: panel.art?.height,
    })),
    audio: projectSongRef(project),
    width: STORYBOARD_PANEL_WIDTH,
    height: STORYBOARD_PANEL_HEIGHT,
    fps: project.fps,
    slug: project.slug,
  };
}

export async function exportStoryboardAnimatic(
  projectId: string,
  deps: { render: (input: AnimaticInput) => Promise<AnimaticResult>; now: () => string } = {
    render: renderAnimatic,
    now: () => new Date().toISOString(),
  },
): Promise<StoryboardAnimaticOutcome> {
  const project = await getProject(projectId);
  const board = project?.storyboardBoard;
  if (!project || !board) return { outcome: "not-found" };
  if (board.panels.length === 0) return { outcome: "empty" };

  const plan = storyboardAnimaticPlan(project, board);
  const rendered = await deps.render(plan);
  const animatic: StoryboardAnimaticV1 = {
    ref: rendered.ref,
    createdAt: deps.now(),
    seconds: rendered.seconds,
    panelCount: plan.frames.length,
    blankPanels: rendered.blankFrames,
    song: project.song?.name ?? null,
  };
  const saved = await setStoryboardAnimatic(projectId, animatic);
  if (!saved) return { outcome: "not-found" };
  return { outcome: "rendered", board: saved, animatic };
}
