"use client";

import { StoryboardArrowOverlay } from "@/components/storyboard/storyboard-arrow-overlay";
import { viewUrl } from "@/lib/api-client";
import {
  STORYBOARD_PANEL_HEIGHT,
  STORYBOARD_PANEL_WIDTH,
  storyboardBoardDurationSeconds,
  storyboardBoardStyleContract,
  storyboardClock,
  storyboardPanelClocks,
  storyboardSceneCast,
  storyboardSceneSetting,
  type StoryboardBoardV1,
  type StoryboardPanelV1,
} from "@/lib/projects/storyboard-board-types";
import {
  storyboardNextPanel,
  storyboardPanelMotionDisplay,
  type StoryboardPanelMotionDisplay,
} from "@/lib/projects/planning/director-motion";
import type { Project } from "@/lib/projects/types";
import { PANEL_2 } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/**
 * THE SHEET (#110): the board as the page in `public/sample-storypack`.
 *
 * One page per nine panels. Each page repeats the rail -- the title, the
 * synopsis, MOOD, SCENE GOAL, VISUAL STYLE, STORY PROGRESSION, the cast --
 * because a page pinned to a wall is read alone. The panels carry a number,
 * the beat as a title, a clock range from the summed holds, the sketch with
 * its arrows composited by the app (never baked into the art, so an artist can
 * still change them), the visual action as the caption and the motion line
 * under it. The strip under the grid validates the page against the story and
 * hands off to whatever comes next.
 *
 * Static. It reads the board and the project and writes nothing; the words are
 * edited on the board, the panels in their editor. The page it sits on prints
 * one landscape sheet per nine panels through the browser's own dialog.
 */
export const STORYBOARD_SHEET_PANELS_PER_PAGE = 9;

export interface StoryboardSheetCastName {
  readonly id: string;
  readonly name: string;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function firstSentence(text: string): string {
  const trimmed = text.trim();
  const end = trimmed.search(/[.!?](\s|$)/);
  return end > 0 ? trimmed.slice(0, end + 1) : trimmed;
}

export function StoryboardSheet({
  project,
  board,
  characters,
  handEditedPanelIds = [],
}: {
  project: Project;
  board: StoryboardBoardV1;
  /**
   * Names for the scene bands' cast ids; the sheet shows names, never ids.
   * Also the names the build keeps out of clip text, so a Director panel's
   * arrows and motion line show only what its clip keeps.
   */
  characters: readonly StoryboardSheetCastName[];
  /** Planned panels whose words a person edited, by the server's hash: they move by their own fields. */
  handEditedPanelIds?: readonly string[];
}) {
  const ordered = [...board.panels].sort((a, b) => a.order - b.order);
  const names = characters.map((character) => character.name);
  /* The next panel decides whether a planned bridge lands, so the sheet shows the lane the build pins. */
  const motionOf = (panel: StoryboardPanelV1) =>
    storyboardPanelMotionDisplay(panel, { names, handEditedPanelIds, next: storyboardNextPanel(ordered, panel, project.shots) });
  const clocks = new Map(storyboardPanelClocks(board).map((clock) => [clock.panelId, clock]));
  const pages = ordered.length > 0 ? chunk(ordered, STORYBOARD_SHEET_PANELS_PER_PAGE) : [[]];
  const total = storyboardBoardDurationSeconds(board);
  const style = storyboardBoardStyleContract(board);
  const sheet = board.sheet ?? {};
  const mood = sheet.mood?.trim() || project.mood?.trim() || "";
  const styleLines = [style?.world, style?.staging, style?.light, style?.filmLook]
    .map((line) => line?.trim() ?? "")
    .filter((line) => line.length > 0);
  if (styleLines.length === 0) {
    for (const line of [project.colorWorld, project.visualRule]) {
      if (line?.trim()) styleLines.push(line.trim());
    }
  }
  const sceneNumbers = [...new Set(ordered.map((panel) => panel.sceneNumber))].sort((a, b) => a - b);
  const progression = sceneNumbers.map((sceneNumber) => {
    const first = ordered.find((panel) => panel.sceneNumber === sceneNumber);
    const setting = storyboardSceneSetting(board, sceneNumber);
    return { sceneNumber, title: setting || first?.beat || `Scene ${sceneNumber}` };
  });
  const nameOf = (id: string) => characters.find((character) => character.id === id)?.name ?? null;

  return (
    <div className="storyboard-sheet space-y-6 print:space-y-0">
      {pages.map((panels, pageIndex) => {
        const pageScenes = new Set(panels.map((panel) => panel.sceneNumber));
        const cast = [...new Set(
          [...pageScenes].flatMap((sceneNumber) => storyboardSceneCast(board, sceneNumber)),
        )].map(nameOf).filter((name): name is string => name !== null);
        return (
          <section
            key={pageIndex}
            className="sheet-page mx-auto grid w-full max-w-[1600px] grid-cols-[250px_minmax(0,1fr)] gap-5 rounded-lg border border-line bg-[#24222D] p-5 text-fg print:max-w-none print:rounded-none print:border-0"
            style={{ aspectRatio: "297 / 210" }}
          >
            {/* THE RAIL */}
            <aside className="flex min-w-0 flex-col gap-4 border-r border-line/70 pr-5">
              <div>
                <div className="text-2xs font-semibold uppercase tracking-[0.28em] text-muted">
                  {project.songTitle?.trim() || project.name}
                </div>
                <div className="mt-0.5 text-3xs uppercase tracking-[0.22em] text-accent">
                  Music video storyboard
                </div>
              </div>
              <div>
                <div className="text-3xs uppercase tracking-[0.22em] text-muted">
                  Page {pageIndex + 1} of {pages.length} · {storyboardClock(total)}
                </div>
                <h1 className="mt-1 text-[26px] font-semibold uppercase leading-[1.05] tracking-[0.06em] text-fg">
                  {board.title}
                </h1>
              </div>
              {sheet.synopsis && (
                <p className="whitespace-pre-line text-meta italic leading-relaxed text-fg/85">
                  {sheet.synopsis}
                </p>
              )}
              {mood && <RailBlock label="Mood">{mood}</RailBlock>}
              {sheet.sceneGoal && <RailBlock label="Scene goal">{sheet.sceneGoal}</RailBlock>}
              {styleLines.length > 0 && (
                <RailBlock label="Visual style">
                  <ul className="space-y-0.5">
                    {styleLines.map((line, index) => (
                      <li key={index} className="flex gap-1.5"><span className="text-accent">•</span><span>{line}</span></li>
                    ))}
                  </ul>
                </RailBlock>
              )}
              {progression.length > 0 && (
                <RailBlock label="Story progression">
                  <ol className="space-y-0.5">
                    {progression.map(({ sceneNumber, title }) => (
                      <li
                        key={sceneNumber}
                        className={`flex gap-2 uppercase tracking-[0.08em] ${pageScenes.has(sceneNumber) ? "text-accent" : "text-muted"}`}
                      >
                        <span className="w-6 shrink-0 font-mono">{String(sceneNumber).padStart(2, "0")}</span>
                        <span className="truncate">{title}</span>
                      </li>
                    ))}
                  </ol>
                </RailBlock>
              )}
              {cast.length > 0 && (
                <RailBlock label="Cast">
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {cast.map((name) => (
                      <span key={name} className="uppercase tracking-[0.14em] text-fg/90">{name}</span>
                    ))}
                  </div>
                </RailBlock>
              )}
              <div className="mt-auto text-3xs uppercase tracking-[0.2em] text-muted">
                {project.name}
              </div>
            </aside>

            {/* THE PANELS */}
            <div className="flex min-w-0 flex-col gap-3">
              {panels.length === 0 ? (
                <div className="grid flex-1 place-items-center rounded border border-dashed border-line text-meta text-muted">
                  No panels yet. Generate or import the board, then come back to the sheet.
                </div>
              ) : (
                <div className="grid flex-1 grid-cols-3 gap-3">
                  {panels.map((panel) => (
                    <SheetPanel key={panel.id} panel={panel} clock={clocks.get(panel.id) ?? null} motion={motionOf(panel)} />
                  ))}
                </div>
              )}
              {/* THE STRIP */}
              <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 rounded border border-line/70 px-3 py-2">
                <div className="text-3xs font-semibold uppercase tracking-[0.22em] text-accent">
                  Validation against story
                </div>
                <p className="text-2xs italic leading-snug text-fg/85">
                  {sheet.validation?.trim() || "Write on the board what this page establishes, checked against the story."}
                </p>
                {sheet.handoff?.trim() && (
                  <div className="max-w-[260px] text-right text-2xs uppercase tracking-[0.14em] text-accent">
                    → {sheet.handoff}
                  </div>
                )}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function RailBlock({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="text-2xs leading-snug text-fg/85">
      <div className="mb-1 text-3xs font-semibold uppercase tracking-[0.22em] text-accent">{label}</div>
      {children}
    </div>
  );
}

function SheetPanel({
  panel,
  clock,
  motion,
}: {
  panel: StoryboardPanelV1;
  clock: { readonly startSeconds: number; readonly endSeconds: number } | null;
  /** The move the clip is written with: a Director panel's plan, read the way the build reads it. */
  motion: StoryboardPanelMotionDisplay;
}) {
  /* On a Director panel the motion line is the clip's own words, composed from the plan. */
  const motionLine = motion.source === "plan" ? motion.clipText : panel.motion;
  return (
    <article className={cn(PANEL_2, "flex min-w-0 flex-col overflow-hidden")}>
      <header className="flex items-center gap-2 px-2 py-1">
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-sm border border-accent/70 font-mono text-2xs text-accent">
          {panel.order + 1}
        </span>
        <span className="min-w-0 truncate text-2xs font-semibold uppercase tracking-[0.14em] text-fg">
          {panel.beat}
        </span>
        {clock && (
          <span className="ml-auto shrink-0 font-mono text-3xs text-muted">
            {storyboardClock(clock.startSeconds)} – {storyboardClock(clock.endSeconds)}
          </span>
        )}
      </header>
      <div
        className="relative w-full overflow-hidden bg-black"
        style={{ aspectRatio: `${STORYBOARD_PANEL_WIDTH} / ${STORYBOARD_PANEL_HEIGHT}` }}
      >
        {panel.art ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={viewUrl(panel.art.ref)} alt={panel.beat} className="h-full w-full object-cover" />
        ) : (
          <span className="grid h-full place-items-center text-3xs uppercase tracking-[0.2em] text-muted">
            not sketched
          </span>
        )}
        <StoryboardArrowOverlay camera={motion.camera} subjectArrows={motion.subjectArrows} />
      </div>
      <footer className="space-y-0.5 px-2 py-1.5">
        <p className="line-clamp-2 text-[9.5px] italic leading-snug text-fg/85">{firstSentence(panel.sketchPrompt)}</p>
        {motionLine && (
          <p className="line-clamp-1 text-3xs leading-snug text-accent/90" title={motionLine}>⟶ {motionLine}</p>
        )}
      </footer>
    </article>
  );
}
