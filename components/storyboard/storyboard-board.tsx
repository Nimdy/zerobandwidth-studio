"use client";

import { projectCastPolicy } from "@/lib/projects/cast-policy";
import { useCallback, useEffect, useState, useRef } from "react";
import { Badge, Button, CONTROL_SURFACE, Panel, PANEL_2, SectionLabel, Spinner, TextInput } from "@/components/ui/primitives";
import { confirmDialog } from "@/components/confirm";
import { StoryboardArrowOverlay } from "@/components/storyboard/storyboard-arrow-overlay";
import { StoryboardPanelEditor } from "@/components/storyboard/storyboard-panel-editor";
import { StoryboardStyleContractEditor } from "@/components/storyboard/storyboard-style-contract-editor";
import { StoryboardBuildPanel } from "@/components/storyboard/storyboard-build-panel";
import { StoryboardAnimatic } from "@/components/storyboard/storyboard-animatic";
import { StoryboardGeneratePanel } from "@/components/storyboard/storyboard-generate-panel";
import { StoryboardSketchPass } from "@/components/storyboard/storyboard-sketch-pass";
import { StoryboardSketchEnginePicker } from "@/components/storyboard/storyboard-sketch-engine-picker";
import { StoryboardStyleBakeoff } from "@/components/storyboard/storyboard-style-bakeoff";
import { StoryboardSceneCast } from "@/components/storyboard/storyboard-scene-cast";
import { StoryboardSceneSetting } from "@/components/storyboard/storyboard-scene-setting";
import { StoryboardSheetEditor } from "@/components/storyboard/storyboard-sheet-editor";
import { projectAudioBed, projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { hasFilmBoardPanels } from "@/lib/projects/film-board-types";
import {
  addStoryboardPanel,
  deleteStoryboardPanel,
  fetchStoryboardBoard,
  fetchProject,
  openStoryboardBoard,
  renameStoryboardBoard,
  reorderStoryboardPanels,
  viewUrl,
} from "@/lib/api-client";
import {
  STORYBOARD_MAX_PANELS,
  STORYBOARD_MAX_TITLE_CHARS,
  STORYBOARD_PANEL_HEIGHT,
  STORYBOARD_PANEL_WIDTH,
  storyboardBoardDurationSeconds,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
  storyboardBoardSketchFigures,
  storyboardClock,
  storyboardLandingPreview,
  storyboardPanelClocks,
  storyboardSceneSetting,
  storyboardBoardStyleContract,
  type StoryboardBoardV1,
  type StoryboardPanelV1,
  type StoryboardSketchEngine,
} from "@/lib/projects/storyboard-board-types";
import {
  storyboardNextPanel,
  storyboardPanelMotionCaption,
  storyboardPanelMotionDisplay,
} from "@/lib/projects/planning/director-motion";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * The sketch board: panels in order, each with its art, its derived caption and
 * its arrows.
 *
 * PLANNING ONLY, and the header says so. Nothing here writes to a Shot, and in
 * particular a camera move drawn on a panel never reaches `Shot.cameraMove` --
 * that field blocks BOTH keyframe policies, so a board that wrote to it would
 * silently disable keyframe rendering on every directed shot. See
 * `docs/STORYBOARD_CAMERA_MOVE_TRAP.md`.
 *
 * The board is read from `project.storyboardBoard` for its first paint and then
 * owned here. Board changes notify the workspace; Build also refreshes the
 * project so Scenes / Shots sees the newly written Shots.
 */
export function StoryboardBoard({
  project,
  onBoardChanged,
  onProjectChanged,
  showStyleEditor = true,
  showPlanningWriters = true,
  emptyNote,
}: {
  project: Project;
  /** What an empty board says, where panels come from somewhere other than Add panel (the Director's shot list). */
  emptyNote?: string;
  /** The artist workspace owns Look in its own stage. Legacy callers retain the editor. */
  showStyleEditor?: boolean;
  /** Director Film creates plans/style through accepted Film artifacts; Advanced retains manual writers. */
  showPlanningWriters?: boolean;
  /** Carries project writes from the song control and the board processor to the workspace. */
  onProjectChanged: (project: Project) => void;
  /**
   * ONE-WAY, OUT. The board stays locally owned -- see the refresh comment
   * below, where that ownership exists so a poll cannot clobber an edit the
   * producer just made -- but the SHOT CARD reads `project.storyboardBoard` to
   * show each Shot its originating sketch, and had no way to learn that a panel
   * re-rendered.
   *
   * The cost of not having this was visible and confusing: a producer re-drew a
   * panel, opened Shots, and saw the OLD sketch beside the NEW keyframe, which
   * reads as the two lanes disagreeing when they do not. The keyframe updated
   * because the card polls its own projection; the sketch did not, because
   * nothing propagated the board.
   *
   * `project-workspace.tsx` carried a comment saying nothing else in the
   * workspace read `project.storyboardBoard`. True when written, and false from
   * the moment the shot card started reading it -- a second reader appearing
   * with no scanner able to notice, which is AGENTS.md 8a.
   */
  onBoardChanged?: (board: StoryboardBoardV1) => void;
}) {
  const [localBoard, setLocalBoard] = useState<StoryboardBoardV1 | null>(project.storyboardBoard ?? null);
  const board = localBoard;
  /*
   * The latest board, readable synchronously. `setBoard` resolves a functional
   * update against THIS rather than inside React's updater, because React runs
   * updater functions during the next render -- and a parent `setState`
   * (`onBoardChanged` -> the workspace's `updateProject`) fired from inside one
   * is "Cannot update a component while rendering a different component",
   * which is exactly what the previous version of this did (2026-09-02).
   * Every caller of `setBoard` is an event handler or an effect, where a
   * parent update is legal.
   */
  const boardRef = useRef<StoryboardBoardV1 | null>(localBoard);
  boardRef.current = localBoard;
  /*
   * Every write goes through here so the notification cannot be forgotten at
   * one of thirteen call sites. A plain `setBoard` that skipped the callback is
   * exactly the drift this exists to close.
   */
  const setBoard = useCallback(
    (next: StoryboardBoardV1 | null | ((current: StoryboardBoardV1 | null) => StoryboardBoardV1 | null)) => {
      const resolved = typeof next === "function" ? next(boardRef.current) : next;
      boardRef.current = resolved;
      setLocalBoard(resolved);
      if (resolved) onBoardChanged?.(resolved);
    },
    [onBoardChanged],
  );
  const [busy, setBusy] = useState<"open" | "add" | "rename" | "reorder" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingPanelId, setEditingPanelId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState(project.storyboardBoard?.title ?? "Storyboard");
  /*
   * WHICH PANELS NO LONGER MATCH WHAT THEY WOULD RENDER.
   *
   * Derived on the server, because the comparison needs `node:crypto`, and read
   * here because until now NOTHING read it: `staleSketchPanelIds` was computed
   * by the GET route and had zero callers, so the board painted from
   * `project.storyboardBoard` and never asked. That was harmless while only a
   * panel's own prompt could change it. The board style contract composes into
   * EVERY panel, so without this a single save would silently orphan every
   * sketch on the board with nothing on screen to say so.
   */
  const [staleIds, setStaleIds] = useState<readonly string[]>([]);
  /* The sketch engines this machine draws with, read with the stale set (#165). */
  const [sketchEngines, setSketchEngines] = useState<readonly StoryboardSketchEngine[] | null>(null);
  /*
   * WHAT THE BUILD READS A PLANNED PANEL'S CLIP FROM, read with the stale set:
   * the panels whose words a person edited (the server's hash) and the names
   * the build keeps out of clip text. Until it arrives, the store's own edit
   * marks and the project's cast names decide, which is the common case.
   */
  const [handEditedPanelIds, setHandEditedPanelIds] = useState<readonly string[]>([]);
  const [libraryNames, setLibraryNames] = useState<readonly string[]>([]);
  const motionNames = [...new Set([
    ...libraryNames,
    ...Object.values(project.castDescriptors ?? {}).map((descriptor) => descriptor.name),
  ])];
  /* The next panel decides whether a planned bridge lands, so the board shows the lane the build pins. */
  const motionOf = (panel: StoryboardPanelV1) =>
    storyboardPanelMotionDisplay(panel, {
      names: motionNames,
      handEditedPanelIds,
      next: storyboardNextPanel(board?.panels ?? [], panel, project.shots),
    });

  const editingPanel = board?.panels.find((panel) => panel.id === editingPanelId) ?? null;
  /*
   * A FILM BOARD IS ITS PLAN'S, IN ITS ORDER (spec §9.2, 2026-11-18). Its panels carry their exact frames in the plan
   * (`FilmPanelMetadataV1`), and approval refuses a Film board whose panels were moved, added or removed by hand ("a
   * frame gap, overlap, or reordered source timeline"), so the raw earlier, later, delete and Add panel are not offered
   * on one. A hand board keeps all four.
   */
  const filmBoard = board ? hasFilmBoardPanels(board) : false;

  /*
   * Only the stale set (and what the build reads a planned clip from) is taken
   * from the response. The board itself stays locally owned, as its header
   * describes, so a refresh cannot clobber an edit the producer just made.
   */
  const refreshStale = useCallback(async () => {
    if (!board) return;
    try {
      const { staleSketchPanelIds, sketchEngines: engines, handEditedPanelIds: edited, libraryNames: names } =
        await fetchStoryboardBoard(project.id);
      setStaleIds(staleSketchPanelIds);
      setSketchEngines(engines);
      setHandEditedPanelIds(edited);
      setLibraryNames(names);
    } catch {
      /* A stale badge is advisory; failing to fetch it must not break the board. */
    }
  }, [board, project.id]);

  useEffect(() => { void refreshStale(); }, [refreshStale, board?.updatedAt]);

  /*
   * GROUPED BY SCENE, the way the Scenes/Shots view groups shots. A flat grid is
   * fine at two panels and unmanageable at a hundred, and the owner's own film
   * is 108 across 15 scenes. `sceneNumber` was already on the record and simply
   * had no surface.
   *
   * Panels keep their board-wide order INSIDE each band, so the caption number a
   * producer reads is still the position in the finished piece, not a position
   * within its scene.
   */
  const scenes = new Map<number, StoryboardPanelV1[]>();
  for (const panel of board?.panels ?? []) {
    const bucket = scenes.get(panel.sceneNumber);
    if (bucket) bucket.push(panel);
    else scenes.set(panel.sceneNumber, [panel]);
  }
  const sceneNumbers = [...scenes.keys()].sort((a, b) => a - b);
  const sceneCount = sceneNumbers.length;
  /* Each panel's place in time, from the summed holds (#110): what the sheet prints. */
  const clocks = new Map((board ? storyboardPanelClocks(board) : []).map((clock) => [clock.panelId, clock]));
  /* What each panel's arrows, caption and motion line show: the clip's move, read the way the build reads it. */
  const displays = new Map((board?.panels ?? []).map((panel) => [panel.id, motionOf(panel)]));
  const anyPlannedMark = [...displays.values()].some((display) => display.plannedMark.length > 0);

  /*
   * Every handler is the same shape: clear the error, do the work, SURFACE THE
   * SERVER'S OWN MESSAGE on failure. Not "something went wrong" -- a refusal
   * from this board names the panel that is rendering, or the cap that was hit,
   * and the producer needs to read it to know what to do next.
   */
  async function run<T>(verb: NonNullable<typeof busy>, work: () => Promise<T>): Promise<T | null> {
    setBusy(verb);
    setError(null);
    try {
      return await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function openBoard() {
    const next = await run("open", () => openStoryboardBoard(project.id, titleDraft));
    if (next) setBoard(next);
  }

  async function saveTitle() {
    const next = await run("rename", () => renameStoryboardBoard(project.id, titleDraft));
    if (next) setBoard(next);
  }

  async function addPanel() {
    const next = await run("add", () => addStoryboardPanel(project.id, {
      beat: "new beat",
      sketchPrompt: "describe what this panel shows",
    }));
    if (next?.board) {
      setBoard(next.board);
      // Open the new panel straight away: an untouched placeholder is not the
      // thing the producer wanted, it is the thing they have to go and fix.
      setEditingPanelId(next.panel.id);
    }
  }

  async function movePanel(index: number, delta: number) {
    if (!board) return;
    const target = index + delta;
    if (target < 0 || target >= board.panels.length) return;
    const ids = board.panels.map((panel) => panel.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    const next = await run("reorder", () => reorderStoryboardPanels(project.id, ids));
    if (next) setBoard(next);
  }

  async function removePanel(panelId: string, caption: string) {
    const confirmed = await confirmDialog({
      title: "Delete this panel?",
      body: `${caption} goes from the board. Any sketch already rendered for it stays on disk.`,
      confirmLabel: "Delete panel",
      cancelLabel: "Keep it",
    });
    if (!confirmed) return;
    const next = await run("delete", () => deleteStoryboardPanel(project.id, panelId));
    if (next) {
      setBoard(next);
      if (editingPanelId === panelId) setEditingPanelId(null);
    }
  }

  return (
    <Panel className="p-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <SectionLabel as="h4">
            Storyboard board
          </SectionLabel>
          <span className="text-2xs text-muted">
            Edits stay on the board until you build or refresh Shots to carry these settings across.
          </span>
          {board && (
            /*
              "2 of 60 panels" read as though 58 more existed somewhere. It was
              a CAP, not a count, and the producer asked where the others were.
              Show what is on the board; mention the ceiling only when it is
              close enough to matter.
            */
            <Badge tone="muted">
              {board.panels.length === 1 ? "1 panel" : `${board.panels.length} panels`}
              {sceneCount > 1 ? ` across ${sceneCount} scenes` : ""}
            </Badge>
          )}
          {/* The board's clock, from the summed holds (#110): what the sheet and the animatic run to. */}
          {board && board.panels.length > 0 && (
            <Badge tone="muted">{storyboardClock(storyboardBoardDurationSeconds(board))}</Badge>
          )}
          {board && board.panels.length >= STORYBOARD_MAX_PANELS - 20 && (
            <Badge tone="warm">
              {STORYBOARD_MAX_PANELS - board.panels.length} left of {STORYBOARD_MAX_PANELS}
            </Badge>
          )}
        </div>

        {!board ? (
          <div className="space-y-2">
            <p className="text-meta leading-relaxed text-muted">
              Sketch the piece panel by panel: a beat, a camera move, and the arrows that draw
              it. Blue arrows are the camera, red arrows are something moving inside the frame.
            </p>
            <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => void openBoard()}>
              {busy === "open" ? <Spinner /> : null} Open the board
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <TextInput
                aria-label="Board title"
                className="max-w-xs"
                value={titleDraft}
                maxLength={STORYBOARD_MAX_TITLE_CHARS}
                onChange={(event) => setTitleDraft(event.target.value)}
              />
              <Button
                size="sm"
                disabled={busy !== null || titleDraft.trim() === board.title || titleDraft.trim().length === 0}
                onClick={() => void saveTitle()}
              >
                {busy === "rename" ? <Spinner /> : null} Rename
              </Button>
              {/*
                THE SHEET, from the top of the board (#110). It sat only on the
                sheet card further down and the owner typed the URL by hand:
                a link an artist has to scroll to is a link that is not there.
              */}
              <a
                href={`/projects/${encodeURIComponent(project.id)}/storyboard-sheet`}
                target="_blank"
                rel="noreferrer"
                className={cn(CONTROL_SURFACE, "focusable ml-auto px-3 py-1.5 text-xs font-medium text-fg hover:border-accent/50")}
                title="The board as a printed page: rail, nine panels a page, the validation strip. Opens in a new tab; print from there."
              >
                📄 Open the sheet ↗
              </a>
              {!filmBoard && <Button
                size="sm"
                variant="primary"
                disabled={busy !== null || board.panels.length >= STORYBOARD_MAX_PANELS}
                onClick={() => void addPanel()}
              >
                {busy === "add" ? <Spinner /> : null} Add panel
              </Button>}
            </div>

            {showStyleEditor && <StoryboardStyleContractEditor
              projectId={project.id}
              board={board}
              disabled={busy !== null}
              onSaved={(saved) => setBoard(saved)}
            />}

            {showPlanningWriters && <StoryboardGeneratePanel
              projectId={project.id}
              brief={project.brief ?? ""}
              board={board}
              disabled={busy !== null}
              onGenerated={(next) => setBoard(next)}
            />}

            {showPlanningWriters && <StoryboardStyleBakeoff
              projectId={project.id}
              board={board}
              disabled={busy !== null}
              onBoardChanged={setBoard}
            />}
            {board.panels.length > 0 && <StoryboardSketchEnginePicker
              projectId={project.id}
              board={board}
              engines={sketchEngines}
              disabled={busy !== null}
              onBoardChanged={(next) => { setBoard(next); void refreshStale(); }}
            />}
            <StoryboardSketchPass
              projectId={project.id}
              board={board}
              staleIds={staleIds}
              disabled={busy !== null}
              onBoardChanged={(next) => { setBoard(next); void refreshStale(); }}
            />

            <StoryboardAnimatic
              projectId={project.id}
              project={project}
              board={board}
              motionNames={motionNames}
              handEditedPanelIds={handEditedPanelIds}
              onSelectPanel={(panelId) => setEditingPanelId(panelId)}
              onBoardChanged={(next) => setBoard(next)}
              onProjectChanged={onProjectChanged}
            />

            <StoryboardSheetEditor
              projectId={project.id}
              board={board}
              targetSeconds={projectTargetDurationSeconds(project)}
              targetSource={projectAudioBed(project)?.slot ?? "target"}
              disabled={busy !== null}
              onSaved={(next) => setBoard(next)}
            />

            <StoryboardBuildPanel
              projectId={project.id}
              board={board}
              disabled={busy !== null}
              onBoardChanged={(next) => setBoard(next)}
              onBuilt={async () => onProjectChanged(await fetchProject(project.id))}
            />

            {/*
              THE KEY. The producer asked for it by name: the arrows mean two
              different things and nothing on screen said which. Blue is the
              CAMERA, red is something moving inside the frame, and no arrows at
              all is a locked-off shot -- that is their own grammar, not a
              palette choice.
            */}
            <div className={cn(PANEL_2, "flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-2xs text-muted")}>
              <span className="font-semibold uppercase tracking-wider">Arrow key</span>
              <span className="flex items-center gap-1.5">
                <svg width="26" height="8" aria-hidden>
                  <line x1="1" y1="4" x2="18" y2="4" stroke="rgba(34,204,255,0.92)" strokeWidth="2" strokeLinecap="round" />
                  <polygon points="25,4 17,1 17,7" fill="rgba(34,204,255,0.92)" />
                </svg>
                the camera moves
              </span>
              <span className="flex items-center gap-1.5">
                <svg width="26" height="8" aria-hidden>
                  <line x1="1" y1="4" x2="18" y2="4" stroke="rgba(255,79,139,0.94)" strokeWidth="2" strokeLinecap="round" />
                  <polygon points="25,4 17,1 17,7" fill="rgba(255,79,139,0.94)" />
                </svg>
                something in the shot moves
              </span>
              {/*
                THE DIRECTOR'S MARK, keyed only when one is on the board. It
                says THAT the subject moves where it stands; the plan says how
                in words, not as a direction in the frame, so the mark points
                both ways and the words under the panel carry the rest.
              */}
              {anyPlannedMark && (
                <span className="flex items-center gap-1.5">
                  <svg width="26" height="8" aria-hidden>
                    <line x1="8" y1="4" x2="18" y2="4" stroke="rgba(255,79,139,0.94)" strokeWidth="2" strokeLinecap="round" />
                    <polygon points="25,4 17,1 17,7" fill="rgba(255,79,139,0.94)" />
                    <polygon points="1,4 9,1 9,7" fill="rgba(255,79,139,0.94)" />
                  </svg>
                  the Director planned a movement here; the words under the panel say what
                </span>
              )}
              <span>no arrows means a locked-off frame</span>
            </div>

            {board.panels.length === 0 ? (
              <p className="rounded-md border border-dashed border-line px-3 py-6 text-center text-meta text-muted">
                {emptyNote ?? "No panels yet. Add one to start sketching."}
              </p>
            ) : (
              sceneNumbers.map((sceneNumber) => (
                <div key={sceneNumber} className="space-y-2">
                  <div className="flex items-baseline gap-2 border-b border-line pb-1">
                    <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-fg">
                      Scene {sceneNumber}
                    </span>
                    <span className="text-2xs text-muted">
                      {scenes.get(sceneNumber)!.length === 1
                        ? "1 panel"
                        : `${scenes.get(sceneNumber)!.length} panels`}
                    </span>
                    {/*
                      WHO IS IN THIS SCENE, set once for the band. Not hashed:
                      it changes no sketch, only the cast and keyframe prompt of
                      the Shots this band becomes.
                    */}
                    <StoryboardSceneCast
                      projectId={project.id}
                      board={board}
                      sceneNumber={sceneNumber}
                      onBoardChanged={(next) => setBoard(next)}
                    />
                  </div>
                  {/*
                    WHERE THIS SCENE IS, set once for the band (#58). Hashed,
                    unlike the cast: it composes into every panel's sketch and
                    keyframe prompt, so saving it marks the band's sketches
                    stale and is refused while one of them is rendering.
                  */}
                  <StoryboardSceneSetting
                    projectId={project.id}
                    board={board}
                    sceneNumber={sceneNumber}
                    onBoardChanged={(next) => setBoard(next)}
                  />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {scenes.get(sceneNumber)!.map((panel) => {
                      const index = board.panels.indexOf(panel);
                      /*
                       * THE MOVE THE CLIP IS WRITTEN WITH. A Director panel
                       * keeps camera "static" and plans its travel in its plan;
                       * this reads the plan the way the build does, so the
                       * arrows and the caption show the clip's move. A hand
                       * panel reads exactly as before.
                       */
                      const motion = displays.get(panel.id) ?? motionOf(panel);
                      const caption = storyboardPanelMotionCaption(panel, motion);
                      const motionLine = motion.source === "plan" ? motion.clipText : panel.motion;
                      /*
                       * A SET PIECE'S LANDING IS NEVER SKETCHED: its still is
                       * an edit of its opening's still (§8bw). It shows the
                       * opening's drawing and the one change instead.
                       */
                      const landing = storyboardLandingPreview(board, panel, handEditedPanelIds);
                      return (
                  <div key={panel.id} className="group relative min-w-0">
                    <button
                      type="button"
                      title={`Edit ${caption}`}
                      onClick={() => setEditingPanelId(panel.id)}
                      className={cn(CONTROL_SURFACE, "focusable relative block w-full overflow-hidden")}
                      /*
                       * The aspect comes from the raster constants, never a
                       * hard-coded ratio: the panel is 1184x880, which is near
                       * 4:3 and NOT 16:9. Matching it exactly means the arrow
                       * overlay's viewBox fits with no letterboxing.
                       */
                      style={{ aspectRatio: `${STORYBOARD_PANEL_WIDTH} / ${STORYBOARD_PANEL_HEIGHT}` }}
                    >
                      {landing ? (
                        <>
                          {landing.opening.art ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={viewUrl(landing.opening.art.ref)}
                              alt={`The opening's drawing, then: ${landing.change}`}
                              className="h-full w-full object-cover opacity-60"
                            />
                          ) : (
                            <span className="grid h-full place-items-center text-2xs text-muted">the opening has no sketch yet</span>
                          )}
                          <span className="absolute inset-x-0 top-0 bg-panel/90 px-1 py-0.5 text-left text-3xs leading-snug text-fg">
                            Edit of the opening: {landing.change}
                          </span>
                        </>
                      ) : panel.art ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={viewUrl(panel.art.ref)}
                          alt={caption}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="grid h-full place-items-center text-2xs text-muted">
                          no sketch yet
                        </span>
                      )}
                      <StoryboardArrowOverlay camera={motion.camera} subjectArrows={motion.subjectArrows} />
                      {panel.renderError && (
                        <span className="absolute inset-x-0 bottom-0 bg-danger/85 px-1 py-0.5 text-center text-3xs text-black">
                          sketch failed
                        </span>
                      )}
                      {/*
                        The sketch on screen is not what this panel would draw
                        now. Shown rather than auto-cleared: the old art is
                        still the best picture of the beat until a new one
                        exists, and it keeps its own recorded SHA.
                      */}
                      {!landing && !panel.renderError && panel.art && staleIds.includes(panel.id) && (
                        <span className="absolute inset-x-0 bottom-0 bg-warm/85 px-1 py-0.5 text-center text-3xs text-black">
                          style changed, redraw
                        </span>
                      )}
                    </button>

                    {/* Derived from the panel, never authored twice. */}
                    <div className="mt-1 truncate text-center text-2xs text-muted" title={caption}>
                      {caption}
                    </div>
                    {/*
                      The clock range and the motion line (#110), as the sheet
                      prints them. On a Director panel the line is the clip's
                      own words, composed from the plan.
                    */}
                    {/* The clock never wraps ("0:08 –/0:19" on one panel and not its neighbour moved the motion line):
                        it keeps its width and the motion line gives way. */}
                    <div className="flex min-w-0 items-center justify-center gap-2 text-3xs text-muted">
                      {clocks.get(panel.id) && (
                        <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">
                          {storyboardClock(clocks.get(panel.id)!.startSeconds)} – {storyboardClock(clocks.get(panel.id)!.endSeconds)}
                        </span>
                      )}
                      {motionLine && (
                        <span className="min-w-0 truncate text-accent/80" title={motionLine}>⟶ {motionLine}</span>
                      )}
                    </div>

                    {!filmBoard && <div className="absolute right-1 top-1 hidden gap-1 group-hover:flex group-focus-within:flex">
                      <button
                        type="button"
                        title="Move this panel earlier"
                        disabled={busy !== null || index === 0}
                        onClick={() => void movePanel(index, -1)}
                        className={cn(CONTROL_SURFACE, "focusable px-1.5 py-0.5 text-2xs text-fg disabled:opacity-40")}
                      >
                        &larr;
                      </button>
                      <button
                        type="button"
                        title="Move this panel later"
                        disabled={busy !== null || index === board.panels.length - 1}
                        onClick={() => void movePanel(index, 1)}
                        className={cn(CONTROL_SURFACE, "focusable px-1.5 py-0.5 text-2xs text-fg disabled:opacity-40")}
                      >
                        &rarr;
                      </button>
                      <button
                        type="button"
                        title="Delete this panel"
                        disabled={busy !== null}
                        onClick={() => void removePanel(panel.id, caption)}
                        className="focusable rounded border border-danger/40 bg-panel/90 px-1.5 py-0.5 text-2xs text-danger disabled:opacity-40"
                      >
                        &times;
                      </button>
                    </div>}
                  </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </>
        )}

        {error && (
          <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-meta text-danger">
            {error}
          </p>
        )}
      </div>

      {editingPanel && board && (
        <StoryboardPanelEditor
          projectId={project.id}
          panel={editingPanel}
          nextPanel={storyboardNextPanel(board.panels, editingPanel, project.shots)}
          motionNames={motionNames}
          handEditedPanelIds={handEditedPanelIds}
          sceneSetting={storyboardSceneSetting(board, editingPanel.sceneNumber)}
          nobody={projectCastPolicy(project) === "none"}
          styleContract={storyboardBoardStyleContract(board)}
          /*
           * THE BOARD'S FIDELITY, because the panel editor discloses the exact
           * prompt that gets submitted and was composing that disclosure with
           * the DEFAULT. On a `loose` or `rendered` board it hid a sentence
           * that is submitted and is inside the hashed source token, beside a
           * caption promising the composition in full.
           */
          sketchFidelity={storyboardBoardSketchFidelity(board)}
          /*
           * AND THE MEDIUM, missed when the fidelity above was fixed.
           * `filmLook` reaches the sketch on every medium that is not
           * graphite, so without this the disclosure showed the graphite
           * clause and dropped the palette sentence that IS submitted --
           * the same defect the comment above describes, one prop over.
           */
          sketchMedium={storyboardBoardSketchMedium(board)}
          sketchFigures={storyboardBoardSketchFigures(board)}
          onClose={() => setEditingPanelId(null)}
          onBoardChanged={(next) => setBoard(next)}
          onPanelSettled={(settled) =>
            setBoard((current) =>
              current
                ? {
                    ...current,
                    panels: current.panels.map((entry) => (entry.id === settled.id ? settled : entry)),
                  }
                : current,
            )
          }
        />
      )}
    </Panel>
  );
}
