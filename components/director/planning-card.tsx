"use client";

import type { FilmAnglesV1 } from "@/lib/projects/planning/film-angles";
import { LOCATION_ANGLE } from "@/lib/projects/location-angles";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePlanningTable, type PlanningTableReading } from "@/components/director/use-planning-table";
import { Badge, Button, CONTROL_SURFACE, PANEL_1, PANEL_2, panelSurface, PanelTitle, Select, Spinner, Textarea } from "@/components/ui/primitives";
import { useStoryboardSketchPass } from "@/components/storyboard/use-storyboard-sketch-pass";
import { pendingSketchPanels } from "@/components/storyboard/storyboard-sketch-run";
import { FilmLookBoard } from "@/components/director/film-look-board";
import { FilmBlockingView, FilmNotesView, FilmScenePlanView, FilmShotProposalView } from "@/components/director/film-planning-views";
import type { FilmBlocking } from "@/lib/projects/planning/film-continuity";
import type { FilmLookV1 } from "@/lib/projects/planning/film-look-types";
import type { FilmNotesReadingV1 } from "@/lib/projects/planning/film-notes";
import type { FilmScenePlanV1 } from "@/lib/projects/planning/film-plan";
import type { FilmShotProposalV1 } from "@/lib/projects/planning/film-shot-proposal";
import { PitchLookBoard, PlanningFindingList } from "@/components/director/pitch-look-board";
import type { usePlanningActions } from "@/components/director/use-planning-actions";
import {
  acceptPlanningStage,
  bindDirectorStillsFromBoard,
  carryFilmLibraryForward,
  editCharacter,
  fetchDirectorStillEngines,
  fetchGpuBusy,
  fetchPlanningStage,
  fetchProject,
  lockPlanningStage,
  runAllPlanningStage,
  runPlanningStage,
  stopPlanningJobs,
  savePlanningArtistEdit,
  previewPlanningArtistEdit,
  viewUrl,
  type PlanningStageKeyRow,
  type PlanningStageRow,
  type PlanningVersionView,
} from "@/lib/api-client";
import {
  PLANNING_CARD_FOCUS,
  PLANNING_STATUS_WORDS,
  directorPlanningPlansPiece,
  directorBindCounts,
  directorBindOutcomeLine,
  directorLaneLabel,
  directorPlannedShotIds,
  directorSectionSetPieceLine,
  directorSectionStory,
  directorSetPieceRows,
  directorStillsToBind,
  type DirectorLaneLabel,
  planningCardStageOf,
  planningConfirmation,
  planningDockSummary,
  planningFindingCounts,
  planningFindingPitchIndex,
  planningFindings,
  planningInFlight,
  planningKeyLabel,
  planningMetricsLine,
  planningOpenBlocks,
  planningPlainWords,
  planningRunAll,
  planningRunAllWords,
  planningStopAll,
  planningSectionNumber,
  planningStageFills,
  planningStageName,
  planningStaleReasonWords,
} from "@/lib/projects/planning/planning-card-model";
import { CastFormRow } from "@/components/cast-form-row";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { DirectorStillBindResult, DirectorStillEngineChoices } from "@/lib/projects/planning/director-stills-server";
import type { StillEngine } from "@/lib/projects/still-engine";
import type { DesignStyleV1, PlaceV1, PresenceV1, PropV1, SectionPlanV1 } from "@/lib/projects/planning/director-types";
import type { LookV1 } from "@/lib/projects/planning/look-types";
import type { PlanShotsV1 } from "@/lib/projects/planning/shots-types";
import type { SongNotesV1 } from "@/lib/projects/planning/song-notes-types";
import type { StoryboardBoardV1 } from "@/lib/projects/storyboard-board-types";
import { hasFilmBoardPanels } from "@/lib/projects/film-board-types";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import type { Character, CharacterCastFormV1, Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/** While a pass is queued or running the card re-reads the table this often. */
export { PLANNING_POLL_MS } from "@/components/director/use-planning-table";
/** How often the Board copy asks whether heavy work holds the GPU. */
export const PLANNING_GPU_POLL_MS = 5_000;

const FOCUS_NAME: Readonly<Partial<Record<ArtistStage, string>>> = { brief: "Brief", look: "Look", references: "References", board: "Board" };

/**
 * THE PLANNING CARD (ARTIST_DIRECTOR_DESIGN §3.2, "First slice" 8): the
 * Director's planning stages, in order, with the status the server derives,
 * each stage's artifact readable as what it is, its findings, and the
 * artist's four verbs -- Run, Accept, Edit, Lock.
 *
 * ARTIST MODE ONLY. Every pass starts because a person pressed Run; nothing
 * is accepted for them; an edit is validated by the stage on the server, not
 * here. The existing planner worker owns residency and admission; Run may wait for heavy work. The two GPU
 * and binding steps the board needs -- sketching it, and binding each built
 * shot's still direction from it -- are labelled buttons on the Board copy,
 * and each goes through a route that already exists: the per-panel render
 * route one panel at a time (the same loop as the board's sketch pass), and
 * the Director's bind route, which renders nothing. On the Look copy each
 * pitch's key-frame proofs are drawn from their own labelled button through
 * the concept lane's preview route, one Run at a time (`PitchLookBoard`).
 *
 * WHERE: on the workspace stage each planning stage fills
 * (`PLANNING_CARD_FOCUS`), in Director mode. Every copy lists the whole walk.
 *
 * `onPlanningChanged` is called after every action a stage settles (run,
 * accept, edit, lock), whether or not it wrote onto the board: a stage with no
 * projection (a designed place) moves no project and no board, and a page
 * that shows accepted planning beside the card reads it again on this.
 */
export function PlanningCard({
  project,
  characters = [],
  focus,
  staleSketchPanelIds = [],
  onProjectUpdated,
  onBoardChanged,
  onStaleIdsChanged,
  onNavigate,
  onPlanningChanged,
  planning,
  docked = false,
  proposals = null,
  planningTable,
  guided = false,
}: {
  project: Project;
  /** Film shares the workspace reading; other callers keep their existing standalone subscription. */
  planningTable?: PlanningTableReading;
  characters?: readonly Character[];
  focus: ArtistStage;
  staleSketchPanelIds?: readonly string[];
  onProjectUpdated: (project: Project) => void;
  onBoardChanged: (board: StoryboardBoardV1) => void;
  onStaleIdsChanged?: (staleIds: readonly string[]) => void;
  onNavigate?: (stage: ArtistStage) => void;
  onPlanningChanged?: () => void;
  /** The workspace's planning actions: the look board draws a pitch's proofs through them. Absent, the proofs are shown and not drawn. */
  planning?: ReturnType<typeof usePlanningActions>;
  /**
   * THE DOCK (2026-09-27): one status line above the stage's own work, opened by the artist. On Brief,
   * References and Board the card led the stage and pushed the Creative Brief to y 1340 and the first
   * storyboard panel to y 4230. The card stays mounted while closed, so a pass or a sketch it started
   * carries on. Look is not docked: its three pitches are that stage's content.
   */
  docked?: boolean;
  /**
   * The Director's proposals for this stage that wait on nothing (the treatment card), inside the dock. A
   * decision the artist just asked for (a panel revision) and Look's pitches are shown on the stage itself.
   */
  proposals?: ReactNode;
  /**
   * LED BY THE FILM'S NEXT STEP (2026-11-16). The plain next-step card above says where the film is and what to
   * press, so the card drops its own nine-stage strip and pass explainer and keeps only this stage's work.
   */
  guided?: boolean;
}) {
  const [dockOpen, setDockOpen] = useState(false);
  /* The artist's own choice, per stage, in this browser: a convenience, never state anything else reads. */
  useEffect(() => {
    try { if (typeof window !== "undefined" && window.localStorage.getItem(`zb-planning-dock:${focus}`) === "open") setDockOpen(true); } catch { /* closed by default */ }
  }, [focus]);
  function toggleDock() {
    const next = !dockOpen;
    setDockOpen(next);
    try { if (typeof window !== "undefined") window.localStorage.setItem(`zb-planning-dock:${focus}`, next ? "open" : "closed"); } catch { /* memory only */ }
  }
  const projectId = project.id;
  const plans = directorPlanningPlansPiece(project);
  const ownTable = usePlanningTable(projectId, plans && !planningTable, "");
  const table = planningTable ?? ownTable;
  const stages = table.stages, tableError = table.error;
  const loadRef = useRef(async () => {}); loadRef.current = table.refresh;
  const inFlight = planningInFlight(stages);

  /* A projection wrote the board (the style's contract, a section's panels): the page reads the project again. */
  async function projectChanged() {
    try { onProjectUpdated(await fetchProject(projectId)); } catch { /* the next project read shows it */ }
  }

  const here = PLANNING_CARD_FOCUS[focus] ?? [];
  if (here.length === 0) return null;
  const shown = (stages ?? []).filter((row) => here.includes(row.stage));

  const title = <PanelTitle as="h2">Director planning · {FOCUS_NAME[focus]}</PanelTitle>;
  const explained = !plans || guided ? null : <p className="text-xs text-muted">Each pass runs through the studio planner when you press Run. Nothing is accepted for you; an edit is checked by the stage and locked.</p>;
  const running = inFlight ? <Badge tone="accent"><Spinner /> a pass is running</Badge> : null;

  const body = !plans ? <>
    {focus === "board" && <BoardSteps project={project} staleSketchPanelIds={staleSketchPanelIds} onBoardChanged={onBoardChanged}
      onStaleIdsChanged={onStaleIdsChanged} onProjectChanged={projectChanged} />}
  </> : <>
    {stages && !guided && <ol aria-label="Director planning stages" className="flex flex-wrap gap-1.5">
      {stages.map((row) => {
        const status = stageStatus(row);
        const target = planningCardStageOf(row.stage);
        return <li key={row.stage}>
          <Button variant="chip" size="xs" selected={here.includes(row.stage)} disabled={!target || !onNavigate} aria-current={here.includes(row.stage) ? "step" : undefined}
            title={target ? `${planningStageFills(row.stage)} Shown on ${FOCUS_NAME[target]}.` : undefined}
            onClick={() => { if (target) onNavigate?.(target); }}>
            <span>{planningStageName(row.stage)}</span>
            <span className={TONE_TEXT[PLANNING_STATUS_WORDS[status].tone]}>{PLANNING_STATUS_WORDS[status].label}</span>
          </Button>
        </li>;
      })}
    </ol>}
    {tableError && <p role="alert" className="text-xs text-danger">{tableError}</p>}
    {!stages && !tableError && <p className="text-xs text-muted"><Spinner /> Reading the planning stages…</p>}
    {/* Led by the next step, the look's directions come first and the casting forms follow them. */}
    {focus === "look" && !guided && <CastForms characters={characters} onChanged={() => loadRef.current()} />}
    {shown.map((row) => <PlanningStage key={row.stage} project={project} row={row} characters={characters} planning={planning}
      onChanged={async () => { await loadRef.current(); onPlanningChanged?.(); }} onProjectChanged={projectChanged} />)}
    {focus === "look" && guided && <CastForms characters={characters} onChanged={() => loadRef.current()} />}
    {focus === "board" && <BoardSteps project={project} staleSketchPanelIds={staleSketchPanelIds} onBoardChanged={onBoardChanged}
      onStaleIdsChanged={onStaleIdsChanged} onProjectChanged={projectChanged} />}
  </>;

  if (!docked) return <section aria-label="Director planning" className={cn(PANEL_1, "space-y-4 p-4 sm:p-5")}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div>{title}<div className="mt-1">{explained}</div></div>
      {running}
    </div>
    {proposals}
    {body}
  </section>;

  const summary = planningDockSummary(shown);
  /* On Board the dock also holds the board's own steps, which wait on the artist, not on the planner: its panels to
     draw and its built shots' stills to bind. They are said on the line and counted in its Review, or a board whose
     stills were never bound read "accepted" behind a quiet Open (2026-09-27). */
  /* A Film's sketches are optional (its stills are reviewed on Still from the place's view and the cast, never drawn
     from a sketch), so they never wait on the artist here (owner, 2026-11-18). */
  const toDraw = focus === "board" && !filmBoardOf(project) ? pendingSketchPanels(project.storyboardBoard ?? null, staleSketchPanelIds).length : 0;
  const toBind = focus === "board" ? directorStillsToBind(project, staleSketchPanelIds) : 0;
  const boardWaits = [toDraw > 0 ? `${toDraw} panel${toDraw === 1 ? "" : "s"} to draw` : null, toBind > 0 ? `${toBind} still${toBind === 1 ? "" : "s"} to bind` : null].filter(Boolean).join(", ");
  const needed = summary.attention + toDraw + toBind;
  const bodyId = `planning-dock-${focus}`;
  return <section aria-label="Director planning" data-dock={dockOpen ? "open" : "closed"} className={panelSurface(1, needed > 0 ? "selected" : "default")}>
    {/* ONE STATUS LINE: this stage's passes and what waits on the artist; the whole card opens beneath it. */}
    {/* On a phone the title and the button share the first row and the status takes the row below; from sm it is one line. */}
    <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
      <div className="min-w-0 flex-1 sm:flex-none">{title}</div>
      <ul aria-label="Planning status" className="order-last flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted sm:order-none sm:basis-0 sm:flex-1">
        {!plans ? <li>Planned by the Director&rsquo;s walk, not these passes</li> : null}
        {plans && !stages && !tableError ? <li><Spinner /> reading</li> : null}
        {summary.stages.map((entry) => <li key={entry.stage}>
          <span className="text-fg">{entry.name}</span>{" "}
          {entry.parts.map((part, index) => <span key={part.status} className={TONE_TEXT[part.tone]}>{index > 0 ? ", " : ""}{part.words}</span>)}
        </li>)}
        {boardWaits ? <li><span className="text-fg">From the board</span> <span className="text-warm">{boardWaits}</span></li> : null}
        {tableError && !dockOpen ? <li role="alert" className="text-danger">{tableError}</li> : null}
      </ul>
      {running}
      <Button size="sm" variant={needed > 0 ? "subtle" : "ghost"} aria-expanded={dockOpen} aria-controls={bodyId} onClick={toggleDock}>
        {dockOpen ? "Close" : needed > 0 ? `Review (${needed})` : "Open"}
      </Button>
    </div>
    <div id={bodyId} hidden={!dockOpen} className="space-y-4 border-t border-line p-4">
      {explained}
      {proposals}
      {body}
    </div>
  </section>;
}

const TONE_TEXT: Record<string, string> = {
  neutral: "text-fg", accent: "text-accent", warm: "text-warm", good: "text-good", danger: "text-danger", muted: "text-muted",
};

/** A stage's one status for the strip: its worst key, in the table's own order of precedence. */
function stageStatus(row: PlanningStageRow): PlanningStageKeyRow["status"] {
  const order: PlanningStageKeyRow["status"][] = ["running", "queued", "failed", "stale", "draft", "ready", "waiting-upstream", "accepted"];
  const live = row.keys.filter((entry) => !entry.orphaned);
  if (live.length === 0) return "waiting-upstream";
  return order.find((status) => live.some((entry) => entry.status === status)) ?? "accepted";
}

/* ------------------------------------------------------------------ stage */

export function PlanningStage({ project, row, characters, planning, onChanged, onProjectChanged }: {
  project: Project;
  row: PlanningStageRow;
  characters: readonly Character[];
  planning?: ReturnType<typeof usePlanningActions>;
  onChanged: () => Promise<void>;
  onProjectChanged: () => Promise<void>;
}) {
  const keys = row.keys;
  const [picked, setPicked] = useState<string | null>(null);
  const selected = keys.find((entry) => entry.key === picked) ?? keys.find((entry) => !entry.orphaned) ?? keys[0] ?? null;
  const key = selected?.key ?? "";
  const [versionRead, setVersionRead] = useState<{ scope: string; versions: readonly PlanningVersionView[] } | null>(null);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [editBaseId, setEditBaseId] = useState<string | null>(null);
  const [editPreview, setEditPreview] = useState<FilmShotProposalV1 | null>(null);
  const editGeneration = useRef(0);
  const [replaceHand, setReplaceHand] = useState(false);
  const [acknowledge, setAcknowledge] = useState("");
  const projectId = project.id;
  const stage = row.stage;
  const editScope = `${projectId}:${stage}:${key}`;
  const versionScope = useRef(editScope); versionScope.current = editScope;
  const versionRequest = useRef(0);
  const versions = versionRead?.scope === editScope ? versionRead.versions : null;
  const previousEditScope = useRef(editScope);
  if (previousEditScope.current !== editScope) { previousEditScope.current = editScope; editGeneration.current++; }
  /* The versions are read again whenever what the table says about this key moves. */
  const signature = selected ? [selected.status, selected.acceptedId, selected.draftIds.join(","), selected.locked, selected.jobs[0]?.id, selected.jobs[0]?.status].join("|") : "";
  const readRef = useRef(async () => {});
  readRef.current = async () => {
    const request = ++versionRequest.current;
    if (!selected) { setVersionRead({ scope: editScope, versions: [] }); return; }
    try {
      const result = await fetchPlanningStage(projectId, stage, key);
      if (versionScope.current === editScope && request === versionRequest.current) setVersionRead({ scope: editScope, versions: result.versions });
    } catch (e) {
      if (versionScope.current === editScope && request === versionRequest.current) setError(e instanceof Error ? e.message : "This stage's versions could not be read.");
    }
  };
  useEffect(() => { void readRef.current(); return () => { versionRequest.current++; }; }, [projectId, stage, key, signature]);
  useEffect(() => { setVersionId(null); setEditing(false); setEditPreview(null); setReplaceHand(false); }, [editScope]);

  const drafts = (versions ?? []).filter((version) => version.status === "draft");
  const accepted = (versions ?? []).find((version) => version.id === selected?.acceptedId && version.status === "accepted") ?? null;
  const currentVersionNumber = accepted?.version ?? selected?.acceptedVersion ?? null;
  const shownVersion = (versions ?? []).find((version) => version.id === versionId && (version.status === "draft" || version.status === "accepted"))
    ?? accepted ?? (selected?.acceptedId ? null : drafts[0]);
  const historicalVersion = !!shownVersion && typeof currentVersionNumber === "number" && shownVersion.version < currentVersionNumber;
  const newerDrafts = drafts.filter(version => typeof currentVersionNumber !== "number" || version.version > currentVersionNumber);
  /* What accepting the shown version would replace that a person owns; ticked, the accept names it as `confirm`. */
  const confirmation = shownVersion ? planningConfirmation(stage, key, shownVersion.content, project, selected?.sceneNumber) : null;
  const confirm = confirmation && replaceHand ? [...confirmation.ids] : undefined;
  const inFlight = selected?.status === "running" || selected?.status === "queued";
  const note = acknowledge.trim();

  async function act(label: string, work: () => Promise<string | null>) {
    if (busy || versionScope.current !== editScope) return;
    setBusy(label); setError(null); setNotice(null);
    try { setNotice(await work()); }
    catch (e) { setError(e instanceof Error ? e.message : "That did not work."); }
    finally { setBusy(null); }
    await onChanged();
    await readRef.current();
  }
  function projectionNote(outcome: { projection: { status: string; error?: string }; stale?: boolean; staleSummary?: readonly string[]; droppedKept?: string | null }, done: string): string {
    const parts = [done];
    if (outcome.projection.status === "done") parts.push("Written onto the board.");
    if (outcome.projection.status === "failed") parts.push(`It was NOT written onto the board: ${outcome.projection.error ?? "the projection failed"}.`);
    if (outcome.stale) parts.push(`It was made from inputs that have since changed: ${(outcome.staleSummary ?? []).join("; ")}.`);
    /* A press kept for its picture that this accept dropped, in the Director's own words (fix round 3, part 2 D). */
    if (outcome.droppedKept) parts.push(outcome.droppedKept);
    return parts.join(" ");
  }
  /* A version already written: "Run again" asks for a NEW take rather than linking the answer already there. */
  const hasVersion = !!(selected?.acceptedId || selected?.draftIds.length);
  const run = () => act("run", async () => {
    const answer = await runPlanningStage(projectId, stage, key, { fresh: hasVersion });
    /* Kept until its pictures are listed or read (wave 2 corr-9): said as waiting, never as queued (fix round part 2, finding 8). */
    if (answer.planningJobId === null) return `${answer.waiting?.words ?? "Its pictures are being read first."} The pass is kept and starts by itself once ${answer.waiting?.for === "readings" ? "the readings land" : "the listing lands"}; nothing is queued on the planner yet.`;
    return hasVersion ? "A new take is queued on the planner. The card updates when the pass settles." : "Queued on the planner. The card updates when the pass settles.";
  });
  /* The stage's remaining parts in one press, and the passes in flight stopped in one (2026-12-04, #230). */
  const all = planningRunAll(row), stopAll = planningStopAll(row);
  const runAll = () => act("run-all", async () => planningRunAllWords(stage, await runAllPlanningStage(projectId, stage)));
  const stopPasses = (jobIds: readonly string[]) => act("stop-all", async () => {
    const stopped = await stopPlanningJobs(jobIds);
    return `${stopped} pass${stopped === 1 ? "" : "es"} stopped. What was already written stays; run the rest again when you like.`;
  });
  /* "Update · keeps your choices": the accepted version copied with only the swapped or removed library record replaced, as a draft. */
  const carryForward = () => act("carry", async () => {
    const saved = await carryFilmLibraryForward(projectId, stage);
    setVersionId(saved.artifact.id);
    return `Version ${saved.artifact.version} keeps what you accepted with only that change: ${saved.diff.join(" ")} Accept it to continue.`;
  });
  const accept = (artifactId: string, choice?: string) => act(choice ? `choose-${choice}` : "accept", async () => {
    const outcome = await acceptPlanningStage(projectId, stage, {
      artifactId,
      ...(choice ? { choice } : {}),
      ...(confirm ? { confirm } : {}),
      ...(note ? { acknowledge: note } : {}),
    });
    setVersionId(null); setAcknowledge("");
    if (outcome.projection.status === "done") await onProjectChanged();
    return projectionNote(outcome, choice ? `Pitch ${choice} is the look.` : `Version ${outcome.artifact.version} accepted.`);
  });
  /* The accepted version onto the board again: the retry after a projection was refused (a panel sketching, the board moved). */
  const writeAgain = (artifactId: string) => act("project", async () => {
    const outcome = await acceptPlanningStage(projectId, stage, { artifactId, ...(confirm ? { confirm } : {}) });
    if (outcome.projection.status === "done") await onProjectChanged();
    return projectionNote(outcome, "The accepted version was written again.");
  });
  const lock = (locked: boolean) => act("lock", async () => {
    await lockPlanningStage(projectId, stage, key, locked);
    return locked ? "Locked: no pass replaces it until you unlock it." : "Unlocked.";
  });
  const previewEdit = () => act("preview-edit", async () => {
    if (!editBaseId) throw new Error("Open the exact version to edit first.");
    let content: unknown; try { content = JSON.parse(editText); } catch { throw new Error("That is not valid JSON; nothing was sent."); }
    const generation = editGeneration.current;
    const preview = await previewPlanningArtistEdit(projectId,stage,{key,baseArtifactId:editBaseId,content});
    if (generation !== editGeneration.current) return "The edit changed while its preview was being prepared. Preview the current text before saving.";
    if (preview.baseArtifactId !== editBaseId || preview.key !== key) throw new Error("The edit preview belongs to another version or scene.");
    setEditText(JSON.stringify(preview.content,null,2)); setEditPreview(preview.content as FilmShotProposalV1);
    return "Review the edited instructions below. Nothing has been accepted or written onto the board.";
  });
  const save = () => act("save", async () => {
    let content: unknown;
    try { content = JSON.parse(editText); }
    catch { throw new Error("That is not valid JSON; nothing was sent."); }
    const outcome = await savePlanningArtistEdit(projectId, stage, { key, content, ...(stage.startsWith("film-") && editBaseId ? { baseArtifactId: editBaseId } : {}), ...(confirm ? { confirm } : {}) });
    setEditing(false); setVersionId(null);
    if (outcome.projection.status === "done") await onProjectChanged();
    return projectionNote(outcome, `Your version ${outcome.artifact.version} is accepted and locked.`);
  });

  const status = selected ? PLANNING_STATUS_WORDS[selected.status] : null;
  const lastJob = selected?.jobs[0] ?? null;
  const findings = planningFindings(shownVersion?.findings);
  const counts = planningFindingCounts(findings);
  const look = stage === "look" && shownVersion ? shownVersion.content as unknown as LookV1 : null;
  const filmLook = stage === "film-look" && shownVersion ? shownVersion.content as unknown as FilmLookV1 : null;
  const historyOnly = row.applicable === false || selected?.orphaned === true;
  const runBlocked = historyOnly || !selected || inFlight || selected.status === "waiting-upstream" || selected.locked || selected.orphaned;
  /* The draft's open blocks: a cast block is never accepted; any other needs the artist's note (design §8). */
  const blocks = planningOpenBlocks(findings);
  const needsNote = shownVersion?.status === "draft" && blocks.other > 0 && !note;
  const castBlocked = shownVersion?.status === "draft" && stage !== "look" && stage !== "film-look" && blocks.cast > 0;
  const confirmMissing = !!confirmation && !replaceHand;
  const choosableVersions = (versions ?? []).filter((version) => version.status === "draft" || version.status === "accepted");
  /* What the closed record holds, said on its line: the version shown, how many there are, how many findings. */
  const recordSummary = [shownVersion ? `v${shownVersion.version} ${shownVersion.status}` : null, choosableVersions.length > 1 ? `${choosableVersions.length} versions` : null,
    findings.length > 0 ? `${findings.length} finding${findings.length === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");

  /* A divided section of the planning card, not a box: the card is the one box, and the pitch cards inside are the second level. */
  return <article aria-label={`${planningStageName(stage)} stage`} className="space-y-3 border-t border-line pt-4">
    <header className="flex flex-wrap items-center gap-2">
      <PanelTitle as="h3">{planningStageName(stage)}</PanelTitle>
      {status && <Badge tone={status.tone}>{status.label}</Badge>}
      {selected?.acceptedId && typeof selected.acceptedVersion === "number" && !selected.stale && !selected.inputsError && <Badge tone="good">accepted v{selected.acceptedVersion} · current</Badge>}
      {selected?.locked && <Badge tone="warm">locked</Badge>}
      <span className="basis-full text-xs text-muted">{planningStageFills(stage)}</span>
    </header>
    {row.keyed && <div role="group" aria-label={`${planningStageName(stage)} keys`} className="flex flex-wrap gap-1">
      {keys.length === 0 && <span className="text-xs text-muted">{row.keysError ?? "Nothing to plan yet: accept the stages before this one."}</span>}
      {keys.map((entry) => <Button key={entry.key} variant="chip" size="xs" selected={entry.key === key} onClick={() => { editGeneration.current++; setPicked(entry.key); setVersionId(null); setEditing(false); setEditPreview(null); setReplaceHand(false); }}>
        {entry.label ?? planningKeyLabel(stage, entry.key)} · <span className={TONE_TEXT[PLANNING_STATUS_WORDS[entry.status].tone]}>{entry.orphaned ? "no longer named" : PLANNING_STATUS_WORDS[entry.status].label}</span>
      </Button>)}
    </div>}
    {historyOnly && <p className="text-xs text-muted">Recorded history from an earlier mode or input. Read it here; current planning cannot edit or accept it.</p>}
    {selected?.status === "waiting-upstream" && selected.missingSummary && <p className="text-xs text-muted">Waiting: {selected.missingSummary}{/[.…)]$/.test(selected.missingSummary) ? "" : "."}</p>}
    {selected?.inputsError && <p className="text-xs text-warm">{selected.inputsError}</p>}
    {selected?.stale && <p className="text-xs text-warm">Out of date{selected.staleCause === "library" ? " (you changed something in Your world it uses)" : ""}: {(selected.staleReasons ?? []).length ? selected.staleReasons.map(planningStaleReasonWords).join("; ") : selected.staleSummary.join("; ")}.</p>}
    {lastJob?.status === "failed" && lastJob.error && <p className="text-xs text-danger">The last pass failed: {lastJob.error}</p>}
    {lastJob?.linkedExisting && <p className="text-xs text-muted">The last run found its inputs unchanged and linked the version already written for them.</p>}
    {accepted && newerDrafts.length > 0 && <p className="text-xs text-muted">A newer proposal awaits review. Accepted v{accepted.version} remains selected until you open another version under Versions, findings and edits.</p>}

    <div className="flex flex-wrap items-center gap-2">
      {selected?.stale && selected.update === "carry-forward" && !selected.locked && <Button size="sm" variant="primary" disabled={!!busy || historyOnly} onClick={() => void carryForward()}>
        {busy === "carry" ? <Spinner /> : null} Update · keeps your choices
      </Button>}
      <Button size="sm" variant={(selected?.status === "ready" || selected?.status === "stale" || selected?.status === "failed") && selected?.update !== "carry-forward" ? "primary" : "subtle"} disabled={!!busy || runBlocked} onClick={() => void run()}>
        {busy === "run" || inFlight ? <Spinner /> : null} {selected?.status === "stale" ? "Update with a new take" : hasVersion ? "Run again (a new take)" : "Run"}
      </Button>
      {all && <Button size="sm" variant="subtle" disabled={!!busy || row.applicable === false} onClick={() => void runAll()}>
        {busy === "run-all" ? <Spinner /> : null} {all.label}
      </Button>}
      {stopAll && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void stopPasses(stopAll.jobIds)}>
        {busy === "stop-all" ? <Spinner /> : null} {stopAll.label}
      </Button>}
      {shownVersion?.status === "draft" && stage !== "look" && stage !== "film-look" && <Button size="sm" variant="primary" disabled={!!busy || historyOnly || confirmMissing || needsNote || castBlocked} onClick={() => void accept(shownVersion.id)}>
        {busy === "accept" ? <Spinner /> : null} Accept
      </Button>}
      {row.projects && shownVersion?.status === "accepted" && <Button size="sm" variant="subtle" disabled={!!busy || historyOnly || confirmMissing} onClick={() => void writeAgain(shownVersion.id)}>
        {busy === "project" ? <Spinner /> : null} Write onto the board again
      </Button>}
      {accepted && <Button size="sm" variant="ghost" disabled={!!busy || historyOnly} onClick={() => void lock(!accepted.locked)}>{accepted.locked ? "Unlock" : "Lock"}</Button>}
    </div>
    {all && all.waiting.length > 0 && <p className="text-xs text-muted">Run all leaves {all.waiting.map((entry) => `${entry.label} (${entry.words.replace(/[.…]$/, "")})`).join("; ")} until then.</p>}
    {confirmation && <label className="flex items-start gap-2 text-xs text-warm">
      <input type="checkbox" checked={replaceHand} onChange={(event) => setReplaceHand(event.target.checked)} className="mt-0.5" />
      <span>{confirmation.sentence}</span>
    </label>}
    {castBlocked && <p className="text-xs text-danger">This version breaks cast-follows-the-look, which no note can accept. Edit its cast, or run the pass again.</p>}
    {shownVersion?.status === "draft" && blocks.other > 0 && <label className="block space-y-1 text-xs text-warm">
      <span>This version has {blocks.other} open block{blocks.other === 1 ? "" : "s"}. To accept it anyway, say why they stand; the note is kept with the decision.</span>
      <Textarea aria-label={`${planningStageName(stage)} block acknowledgement`} rows={2} value={acknowledge} onChange={(event) => setAcknowledge(event.target.value)} className="text-meta" />
    </label>}
    {busy === "run" || inFlight ? <p className="text-xs text-muted">The studio planner writes this pass; it can take minutes. You can leave this page; the pass carries on.</p> : null}
    {notice && <p role="status" className="text-xs text-good">{notice}</p>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}

    {shownVersion && <div className="space-y-3">
      {historicalVersion && <p className="text-xs text-warm">Historical v{shownVersion.version}. Accepted v{currentVersionNumber} is the current reading; these findings belong to this older version and are not current blockers.</p>}
      {filmLook ? <FilmLookBoard project={project} look={filmLook} artifactId={shownVersion.id} planning={historyOnly ? undefined : planning} characters={characters}
          draft={shownVersion.status === "draft" && !historyOnly} locked={historyOnly || shownVersion.locked} busy={busy} blocked={(index) => { const open = planningOpenBlocks(findings,index);
            return open.cast > 0 ? "Its cast breaks the look." : open.other > 0 && !note ? "Say why its blocks stand, above." : null; }}
          onChoose={(letter) => void accept(shownVersion.id,letter)} findings={findings} historical={historicalVersion} /> : look
        ? <PitchLookBoard project={project} look={look} artifactId={shownVersion.id} planning={historyOnly ? undefined : planning} characters={characters} draft={shownVersion.status === "draft" && !historyOnly} busy={busy}
          blocked={(index) => {
            const open = planningOpenBlocks(findings, index);
            return open.cast > 0 ? "Its cast breaks the look." : open.other > 0 && !note ? "Say why its blocks stand, above." : null;
          }}
          onChoose={(letter) => void accept(shownVersion.id, letter)} findings={findings} />
        : <ArtifactView stage={stage} content={shownVersion.content} characters={characters} project={project} artifactId={shownVersion.id} />}
    </div>}
    {versions && !shownVersion && selected && selected.status !== "running" && selected.status !== "queued" && <p className="text-xs text-muted">{selected.acceptedId ? "Refreshing the accepted version…" : "Nothing written yet."}</p>}

    {/* THE TECHNICAL RECORD, ONE PRESS AWAY (2026-11-16): every version, how the pass went, its findings and the JSON
        edit stay here, never removed; the stage leads with its work and its Run, Accept and Lock. */}
    {(shownVersion || choosableVersions.length > 1) && <details className="border-t border-line pt-3">
      <summary className="focusable cursor-pointer text-xs text-muted hover:text-fg">Versions, findings and edits{recordSummary ? ` · ${recordSummary}` : ""}</summary>
      <div className="mt-3 space-y-3">
    {choosableVersions.length > 1 && <div role="group" aria-label={`${planningStageName(stage)} versions`} className="flex flex-wrap gap-1">
      {choosableVersions.map((version) =>
        <Button key={version.id} variant="chip" size="xs" selected={version.id === shownVersion?.id} onClick={() => { editGeneration.current++; setVersionId(version.id); setEditing(false); setEditPreview(null); }}>
          v{version.version} {version.status}{version.origin === "artist-edit" ? " · yours" : ""}{accepted && version.version < accepted.version ? " · history" : version.id === selected?.acceptedId ? " · current" : accepted && version.version > accepted.version ? " · new proposal" : ""}
        </Button>)}
    </div>}
    {shownVersion && <p className="text-meta text-muted">
      Version {shownVersion.version} · {shownVersion.status}{shownVersion.origin === "artist-edit" ? " · your edit" : ""}{shownVersion.stale ? " · stale" : ""}
      {planningMetricsLine(shownVersion.metrics) ? ` · ${planningMetricsLine(shownVersion.metrics)}` : ""}
    </p>}
    {shownVersion && <Findings findings={findings} counts={counts} content={shownVersion.content} onPitches={!!look || !!filmLook} historical={historicalVersion} />}
    <div className="flex flex-wrap items-center gap-2">
      {shownVersion && <Button size="sm" variant="ghost" disabled={!!busy || historyOnly} onClick={() => {
        editGeneration.current++;
        if (editing) { setEditing(false); return; }
        setEditText(JSON.stringify(shownVersion.content, null, 2)); setEditBaseId(shownVersion.id); setEditPreview(null); setEditing(true);
      }}>{editing ? "Close the editor" : "Edit"}</Button>}
    </div>
    {editing && <div className="space-y-2">
      <p className="text-xs text-muted">Your version, as JSON. The stage checks it on the server; an accepted edit is locked so no pass replaces it.{stage === "design-presence" ? " Wardrobe composes only with origin \"artist\" (or a quote from the bible): { \"text\": { \"upper\", \"full\", \"hand\", \"back\" }, \"origin\": \"artist\" }." : ""}</p>
      <Textarea aria-label={`${planningStageName(stage)} as JSON`} rows={14} value={editText} onChange={(event) => { editGeneration.current++; setEditText(event.target.value); setEditPreview(null); }} className="font-mono text-meta" />
      {stage === "film-shots" && <Button size="sm" disabled={!!busy || historyOnly} onClick={() => void previewEdit()}>{busy === "preview-edit" ? <Spinner /> : null} Preview my edit</Button>}
      {editPreview && <div aria-label="Edited Film instruction preview" className="rounded border border-line p-3"><FilmShotProposalView proposal={editPreview} characters={characters} /></div>}
      <Button size="sm" variant="primary" disabled={!!busy || historyOnly || stage === "film-shots" && !editPreview} onClick={() => void save()}>{busy === "save" ? <Spinner /> : null} Save my version</Button>
    </div>}
      </div>
    </details>}
  </article>;
}

/* -------------------------------------------------------------- findings */

/**
 * THE VERSION'S FINDINGS, IN WORDS (2026-09-27). Where each one is and what it
 * asks, never the `name[n].field` path (`planningFindingWords`). On the look a
 * finding about one pitch is shown in that pitch's card, beside what it is
 * about; the ones about the three together stay here.
 */
function Findings({ findings, counts, content, onPitches, historical = false }: {
  findings: ReturnType<typeof planningFindings>;
  counts: ReturnType<typeof planningFindingCounts>;
  /** The version the findings were raised on: its names say where each one is. */
  content: unknown;
  /** The findings about one pitch are shown on its card. */
  onPitches: boolean;
  historical?: boolean;
}) {
  if (findings.length === 0) return <p className="text-meta text-good">No findings.</p>;
  const here = onPitches ? findings.filter((finding) => planningFindingPitchIndex(finding) === null) : findings;
  const onCards = findings.length - here.length;
  return <section aria-label="Findings" className="space-y-1">
    <p className="text-meta font-medium">{historical ? "Historical findings (not current blockers)" : "Findings"} · {counts.block} block · {counts.gate} gate · {counts.report} report{onCards > 0 ? ` · ${onCards} shown on ${onCards === 1 ? "its pitch" : "their pitches"}` : ""}</p>
    {here.length > 0 ? <PlanningFindingList findings={here} content={content} /> : null}
  </section>;
}

/* -------------------------------------------------------------- artifacts */

const nameOf = (characters: readonly Character[], id: string) => characters.find((character) => character.id === id)?.name ?? id;
const list = <T,>(value: readonly T[] | undefined | null): readonly T[] => Array.isArray(value) ? value : [];

function ArtifactView({ stage, content, characters, project, artifactId }: {
  stage: string;
  content: unknown;
  characters: readonly Character[];
  project: Pick<Project, "shots" | "storyboardBoard" | "locationDescriptors">;
  /** The version shown: a set piece's renders are the shots built from the panels it was written onto. */
  artifactId: string;
}) {
  if (!content || typeof content !== "object") return <pre className="overflow-x-auto text-meta">{JSON.stringify(content, null, 2)}</pre>;
  switch (stage) {
    case "song-notes": return <SongNotesView notes={content as SongNotesV1} />;
    case "film-notes": return <FilmNotesView reading={content as unknown as FilmNotesReadingV1} />;
    case "film-scenes": return <FilmScenePlanView plan={content as unknown as FilmScenePlanV1} />;
    case "film-blocking": return <FilmBlockingView blocking={content as unknown as FilmBlocking} characters={characters} project={project} />;
    case "film-shots": return <FilmShotProposalView proposal={content as unknown as FilmShotProposalV1} characters={characters} />;
    case "film-design-style":
    case "design-style": return <StyleView style={content as DesignStyleV1} />;
    case "film-design-presence":
    case "design-presence": return <PresenceView presence={content as PresenceV1} characters={characters} />;
    case "film-design-place":
    case "design-place": return <PlaceView place={content as PlaceV1} />;
    case "film-design-props":
    case "design-props": return <PropsView props={list((content as { props?: readonly PropV1[] }).props)} />;
    case "film-design-angles": return <AnglesView plan={content as unknown as FilmAnglesV1} />;
    case "section-plan": return <SectionsView plan={content as SectionPlanV1} />;
    case "shots":
    case "revise-panel": return <ShotsView shots={content as PlanShotsV1} project={project} artifactId={artifactId} />;
    default: return <pre className="max-h-80 overflow-auto text-meta">{JSON.stringify(content, null, 2)}</pre>;
  }
}

function SongNotesView({ notes }: { notes: SongNotesV1 }) {
  return <div className="space-y-2 text-xs">
    <ul className="space-y-0.5">{list(notes.sectionMoods).map((row) => <li key={row.sectionIndex}><span className="font-medium">Section {planningSectionNumber(row.sectionIndex)}</span>: {row.mood} <span className="text-muted">({planningPlainWords(row.evidence)})</span></li>)}</ul>
    {list(notes.imageryQuotes).length > 0 && <div><p className="text-muted">Imagery, verbatim</p><ul>{list(notes.imageryQuotes).map((row, index) => <li key={index}>“{row.quote}” <span className="text-muted">· {row.source}</span></li>)}</ul></div>}
    {list(notes.voiceRoles).length > 0 && <p><span className="text-muted">Voices:</span> {list(notes.voiceRoles).map((row) => `${row.voice}: ${row.role}`).join("; ")}</p>}
    {list(notes.harmonicTurns).length > 0 && <p><span className="text-muted">Turns:</span> {list(notes.harmonicTurns).map((row) => `${row.where}: ${row.turn}`).join("; ")}</p>}
    {list(notes.pieceIsNot).length > 0 && <p><span className="text-muted">The piece is not:</span> {list(notes.pieceIsNot).join("; ")}</p>}
    {list(notes.contradictions).map((row, index) => <p key={index} className="text-warm">{row.about}: your words say “{row.artistWords}”, the file measures {row.measured}.</p>)}
  </div>;
}

function StyleView({ style }: { style: DesignStyleV1 }) {
  return <div className="space-y-2 text-xs">
    {style.styleName && <p className="text-sm font-medium">{style.styleName}</p>}
    <p><span className="text-muted">World:</span> {style.world}</p>
    <p><span className="text-muted">Light law:</span> {style.lightLaw}</p>
    {style.lightArc && <div aria-label="Light arc">
      <p><span className="text-muted">Light arc:</span> {style.lightArc.start}</p>
      <ul className="ml-3 list-disc">{list(style.lightArc.setPieces).map((row, index) => <li key={index}><span className="font-medium">{row.name}</span> adds {row.adds}</li>)}</ul>
      {style.lightArc.turn && <p><span className="text-muted">At the turn:</span> {style.lightArc.turn}</p>}
    </div>}
    <p><span className="text-muted">Grade:</span> {style.grade}</p>
    <p><span className="text-muted">Overall visual finish:</span> {style.formatTags}</p>
    {style.treatment && <p className="whitespace-pre-wrap"><span className="text-muted">Treatment:</span> {style.treatment}</p>}
    <ul className="space-y-1">{list(style.paletteGroups).map((group) => <li key={group.id} className="rounded border border-line p-2">
      <span className="font-medium">{group.id}</span> · {list(group.names).join(", ")}
      {group.groupPhrase && <p className="mt-1">{group.groupPhrase}</p>}
      {group.finishSentence && <p className="mt-1">{group.finishSentence}</p>}
    </li>)}</ul>
    {style.sketch && <p><span className="text-muted">Sketch:</span> {style.sketch.medium} · {style.sketch.engine} · {style.sketch.fidelity} · {style.sketch.figures}</p>}
    {style.pacing && <p><span className="text-muted">Pacing (bars per cut):</span> {Object.entries(style.pacing.byClass).map(([kind, row]) => `${kind} ${row.barsPerCut.join("/")}`).join(" · ")}{style.pieceRules?.source.pacing ? <span className="text-muted"> · set by {style.pieceRules.source.pacing}</span> : null}</p>}
    {style.pieceRules && <PieceRulesView rules={style.pieceRules} />}
  </div>;
}

/** PIECE LAW, with who set each value (D7: the recipe is never a default, so a value the brain proposed says so). */
function PieceRulesView({ rules }: { rules: NonNullable<DesignStyleV1["pieceRules"]> }) {
  const share = (value: number) => `${Math.round(value * 100)}%`;
  const rows: [string, string, string][] = [
    ["figurelessShare", "Panels with nobody in them", rules.figurelessShare ? `${share(rules.figurelessShare.min)}–${share(rules.figurelessShare.max)}` : "not set"],
    ["maxPeoplePerShot", "People per shot, at most", String(rules.maxPeoplePerShot)],
    ["headAngles", "Head angles", list(rules.headAngles).map((row) => `${row.turn} ${row.weight}`).join(", ") || "not set"],
    ["toCameraShare", "Facing the lens", share(rules.toCameraShare)],
    ["placementMix", "Placement", `left ${share(rules.placementMix.left)}, right ${share(rules.placementMix.right)}, centre ${share(rules.placementMix.centre)}`],
    ["sizeMix", "Shot sizes", Object.entries(rules.sizeMix ?? {}).map(([size, value]) => `${size} ${share(value ?? 0)}`).join(", ") || "not set"],
  ];
  return <div>
    <p className="text-muted">Piece rules</p>
    <ul className="mt-0.5 space-y-0.5">{rows.map(([rule, label, value]) => <li key={rule}>{label}: {value}{rules.source[rule] ? <span className="text-muted"> · set by {rules.source[rule]}</span> : null}</li>)}</ul>
  </div>;
}

function PresenceView({ presence, characters }: { presence: PresenceV1; characters: readonly Character[] }) {
  return <div className="space-y-2 text-xs">
    <ul className="space-y-1">{list(presence.people).map((person) => <li key={person.characterId}>
      <span className="font-medium">{nameOf(characters, person.characterId)}</span> is drawn as {person.form} ({person.pronoun}).
      {person.wardrobe
        ? <span> Wardrobe ({person.wardrobe.origin}{person.wardrobe.confirmedBy ? `, confirmed by ${person.wardrobe.confirmedBy}` : ""}): {Object.entries(person.wardrobe.text).filter(([, text]) => text).map(([view, text]) => `${view}: ${text}`).join(" ")}</span>
        : <span className="text-muted"> No wardrobe: nothing about clothes is composed until you write it.</span>}
    </li>)}</ul>
    {list(presence.nonPerson).map((entry, index) => <p key={index}><span className="font-medium">{entry.name}</span> is rendered as {entry.renderedAs}.</p>)}
  </div>;
}

function PlaceView({ place }: { place: PlaceV1 }) {
  return <div className="space-y-2 text-xs">
    <p className="text-sm font-medium">{place.name} <span className="text-xs font-normal text-muted">· {place.kind} · {place.timeOfDay}{place.paletteGroupId ? ` · ${place.paletteGroupId}` : ""} · {list(place.surfaces).join(", ")}</span></p>
    <p className="leading-relaxed">{place.paragraph}</p>
    <p><span className="text-muted">Furniture:</span> {list(place.furniture).join("; ") || "none"} · <span className="text-muted">lights:</span> {list(place.practicalLights).join("; ") || "none"}</p>
    {list(place.facets).map((facet) => <div key={facet.id} className="rounded border border-line p-2"><p className="text-muted">Facet · {facet.subject}</p><p className="leading-relaxed">{facet.paragraph}</p></div>)}
  </div>;
}

function AnglesView({ plan }: { plan: FilmAnglesV1 }) {
  return <ul className="space-y-2 text-xs">{list(plan.places).map((place) => <li key={place.placeId}>
    <span className="font-medium">{place.placeId}</span> · the wide picture{list(place.angles).length ? "" : " only"}
    {list(place.angles).length > 0 && <ul className="mt-1 space-y-0.5 pl-3">{list(place.angles).map((angle) => <li key={angle.id}>
      {LOCATION_ANGLE[angle.kind].label} toward {angle.toward}{angle.from ? ` from the ${angle.from} wall` : ""} · {angle.why}
    </li>)}</ul>}
  </li>)}</ul>;
}

function PropsView({ props }: { props: readonly PropV1[] }) {
  return <ul className="space-y-1 text-xs">{props.map((prop) => <li key={prop.id}>
    <span className="font-medium">{prop.phrase}</span> · {prop.kind} · {prop.sizeAnchor || "no size anchor"} · in {list(prop.allowedPlaceIds).join(", ") || "no place"} · at most {Math.round(prop.maxShare * 100)}% · near a head: {prop.nearHead}{prop.carried === true ? " · carried" : ""}
  </li>)}</ul>;
}

type PlanSection = SectionPlanV1["sections"][number];
/* On a phone short values share a line, two to a card; words take its width. */
const PHONE_WIDE = "max-sm:col-span-2";
/*
 * THE SECTION PLAN'S COLUMNS (2026-09-27). Numbers keep one line ("124.66 s" wrapped under its own value),
 * a place id never breaks at its hyphens ("the-drying-loft" took three lines), the lists of slots take a
 * bounded width, and a column no section fills is left out and named under the table (the Set piece column
 * was empty in every row of the board the owner looked at). Each cell carries its head as `data-label`, so
 * on a phone each section is a card of label and value instead of a 48rem table scrolling sideways.
 *
 * THE WORDS' COLUMNS TAKE A READABLE WIDTH ONLY WHERE THE TABLE HAS IT: a container query on the table's own
 * box (`@min-[72rem]:`), never a viewport breakpoint. Given from sm, those minimums made the table 1,153px wide in
 * the Board's 978px column at 1440 and 818px at 1280, and Intent sat behind a sideways scroll it had not needed.
 * A section's number stays with its dot; where the table is narrow its name wraps under it.
 */
const SECTION_COLUMNS: readonly { head: string; text: (plan: SectionPlanV1, section: PlanSection) => string; cell?: (plan: SectionPlanV1, section: PlanSection) => ReactNode; className: string; optional?: boolean }[] = [
  { head: "Section", text: (_, section) => `${planningSectionNumber(section.sectionIndex)} · ${section.name}`, className: `${PHONE_WIDE} @min-[72rem]:whitespace-nowrap max-sm:text-sm max-sm:font-medium max-sm:before:hidden`,
    cell: (_, section) => <><span className="whitespace-nowrap">{planningSectionNumber(section.sectionIndex)} ·</span> {section.name}</> },
  { head: "Scene", text: (_, section) => String(section.sceneNumber), className: "whitespace-nowrap tabular-nums" },
  { head: "Start", text: (_, section) => `${section.startSeconds.toFixed(2)} s`, className: "whitespace-nowrap tabular-nums" },
  { head: "Bars", text: (_, section) => String(Number(section.bars.toFixed(2))), className: "whitespace-nowrap tabular-nums" },
  { head: "Slots (bars)", text: (_, section) => list(section.slots).map((slot) => Number(slot.bars.toFixed(2))).join(" · "), className: `${PHONE_WIDE} tabular-nums sm:min-w-[7rem] sm:max-w-[13rem]` },
  { head: "Holds (s)", text: (_, section) => list(section.slots).map((slot) => (slot.bars * section.barSeconds).toFixed(2)).join(" · "), className: `${PHONE_WIDE} tabular-nums sm:min-w-[7rem] sm:max-w-[15rem]` },
  { head: "Places", text: (_, section) => list(section.placeIds).join(", "), optional: true, className: PHONE_WIDE,
    cell: (_, section) => list(section.placeIds).map((id, index) => <span key={id}>{index > 0 ? ", " : ""}<span className="whitespace-nowrap">{id}</span></span>) },
  { head: "Energy", text: (_, section) => section.energyRole ?? "", optional: true, className: "whitespace-nowrap" },
  { head: "Lane", text: (_, section) => section.lane ?? "", optional: true, className: "whitespace-nowrap" },
  { head: "Set piece", text: (_, section) => directorSectionSetPieceLine(section), optional: true, className: `${PHONE_WIDE} @min-[72rem]:min-w-[10rem]` },
  { head: "Story", text: (plan, section) => directorSectionStory(plan, section), optional: true, className: `${PHONE_WIDE} @min-[72rem]:min-w-[12rem]` },
  { head: "Intent", text: (_, section) => section.intent ?? "", optional: true, className: `${PHONE_WIDE} @min-[72rem]:min-w-[14rem]` },
];
/* A cell on a phone: its column's head before its value, and gone when it has no value. Short values (scene, start,
   bars, energy, lane) sit two to a line; words take the card's width. */
const SECTION_CELL = "px-1.5 py-1 max-sm:flex max-sm:gap-2 max-sm:px-0 max-sm:py-0.5 max-sm:empty:hidden max-sm:before:w-20 max-sm:before:shrink-0 max-sm:before:text-muted max-sm:before:content-[attr(data-label)]";

/**
 * THE SECTION PLAN AS BARS AND SLOTS, and what happens in each section: its
 * set piece (scale, kind, name, place) and what the story object looks like
 * there (the set-piece design, 2026-09-26).
 */
export function SectionsView({ plan }: { plan: SectionPlanV1 }) {
  const sections = list(plan.sections);
  const total = sections.reduce((sum, section) => sum + section.bars * section.barSeconds, 0);
  const columns = SECTION_COLUMNS.filter((column) => !column.optional || sections.some((section) => column.text(plan, section).trim() !== ""));
  const empty = SECTION_COLUMNS.filter((column) => !columns.includes(column)).map((column) => column.head);
  return <div className="space-y-1 text-xs">
    <div className="@container scroll-fade-x">
    <table className="w-full border-collapse text-left max-sm:block sm:min-w-[48rem]">
      <thead className="text-muted max-sm:hidden"><tr>{columns.map((column) => <th key={column.head} className="border-b border-line px-1.5 py-1 font-medium">{column.head}</th>)}</tr></thead>
      <tbody className="max-sm:block max-sm:space-y-2">{sections.map((section) => <tr key={section.sectionIndex} className="align-top max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-3 max-sm:rounded-lg max-sm:border max-sm:border-line max-sm:bg-panel-2/40 max-sm:p-2">
        {columns.map((column) => <td key={column.head} data-label={column.head} className={cn(SECTION_CELL, column.className)}>{column.cell ? column.cell(plan, section) : column.text(plan, section)}</td>)}
      </tr>)}</tbody>
    </table>
    </div>
    <p className="text-muted">{sections.reduce((sum, section) => sum + list(section.slots).length, 0)} slots · {total.toFixed(2)} s of song{typeof plan.runSeed === "number" ? ` · run seed ${plan.runSeed}` : ""}</p>
    {empty.length > 0 && <p className="text-muted">Empty in every section, so not shown: {empty.join(", ")}.</p>}
  </div>;
}

const LANE_TONE: Readonly<Record<DirectorLaneLabel, "neutral" | "accent" | "warm" | "muted">> = {
  cut: "muted",
  bridge: "accent",
  "slow motion": "warm",
  landing: "accent",
};

/**
 * ONE SECTION'S SHOTS AS THEY WILL BIND (the set-piece design, 2026-09-26):
 * each slot's lane, its panel words, the words its still binds ("Still:"; a
 * landing's is the exact edit of the slot before it) and its clip words, all
 * read from the rows the pass composed with the same functions the bind and
 * the build call. A section's set piece is listed on its own below.
 */
export function ShotsView({ shots, project = null, artifactId = null }: {
  shots: PlanShotsV1;
  project?: Pick<Project, "shots" | "storyboardBoard"> | null;
  artifactId?: string | null;
}) {
  const specs = list(shots.shots);
  /* The composed words when the pass recorded them; a spec's own words otherwise (an artist edit may omit them). */
  const panels: readonly { slot: number; sketchPrompt: string; holdSeconds: number | null; motionPrompt: string; stillPrompt?: string }[] = list(shots.composed).length
    ? [...list(shots.composed)].sort((a, b) => a.slot - b.slot)
    : specs.map((spec) => ({ slot: spec.slot, sketchPrompt: spec.words, holdSeconds: null, motionPrompt: "" }));
  return <div className="space-y-2 text-xs">
    <p className="text-muted">Scene {shots.sceneNumber} · {specs.length} shots · the panel words are composed by code from each shot spec</p>
    <ol className="space-y-1.5">{panels.map((panel) => {
      const spec = specs.find((entry) => entry.slot === panel.slot);
      const lane = spec ? directorLaneLabel(spec) : null;
      return <li key={panel.slot} className="rounded border border-line p-2">
        <p className="flex flex-wrap items-center gap-1.5 text-muted">
          <span>Slot {panel.slot}{spec?.beat ? ` · ${spec.beat}` : ""}{typeof panel.holdSeconds === "number" ? ` · holds ${panel.holdSeconds.toFixed(2)} s` : ""}</span>
          {lane && <Badge tone={LANE_TONE[lane]}>{lane}</Badge>}
        </p>
        <p className="mt-0.5 leading-relaxed">{panel.sketchPrompt}</p>
        {panel.stillPrompt && (lane === "landing"
          ? <p className="mt-0.5"><span className="text-muted">Edit of slot {panel.slot - 1}:</span> {panel.stillPrompt}</p>
          : <p className="mt-0.5"><span className="text-muted">Still:</span> {panel.stillPrompt}</p>)}
        {panel.motionPrompt && <p className="mt-0.5 text-muted">Clip: {panel.motionPrompt}</p>}
      </li>;
    })}</ol>
    <SetPiecesView shots={shots} project={project} artifactId={artifactId} />
    {list(shots.revisions).length > 0 && <ul className="space-y-0.5">{list(shots.revisions).map((revision, index) => <li key={index} className={revision.kept === false ? "text-warm" : "text-muted"}>
      Revision of slot {revision.slot} for {revision.code}: {revision.kept === null ? "pending" : revision.kept ? "kept" : `not kept${revision.reason ? ` (${revision.reason})` : ""}`}
    </li>)}</ul>}
  </div>;
}

/**
 * THE SECTION'S SET PIECE, LISTED (the set-piece design, 2026-09-26): where
 * and when, its kind, the three texts that bind -- the opening's still, the
 * landing's edit, the bridge's clip -- and the holds; once rendered, the
 * opening and landing stills and the bridge clip from the board's shots.
 */
export function SetPiecesView({ shots, project, artifactId }: {
  shots: PlanShotsV1;
  project: Pick<Project, "shots" | "storyboardBoard"> | null;
  artifactId: string | null;
}) {
  const rows = directorSetPieceRows(shots, artifactId, project);
  if (rows.length === 0) return null;
  return <div aria-label="Set pieces" className="space-y-1.5">
    <p className="text-muted">Set pieces</p>
    {rows.map((row) => <div key={row.opening.slot} className="space-y-1 rounded border border-accent/40 p-2">
      <p><span className="font-medium">{row.name}</span> <span className="text-muted">· {row.scale} · {row.kind} · section {planningSectionNumber(row.sectionIndex)} at {row.startSeconds.toFixed(2)} s · in {row.facetId ? `${row.placeId} (${row.facetId})` : row.placeId}</span></p>
      <p><span className="text-muted">Opening still (slot {row.opening.slot}, bridge holds {row.opening.holdSeconds.toFixed(2)} s):</span> {row.opening.still}</p>
      <p><span className="text-muted">Landing (slot {row.landing.slot}, holds {row.landing.holdSeconds.toFixed(2)} s), edit of slot {row.opening.slot}:</span> {row.landing.instruction}</p>
      <p><span className="text-muted">Bridge clip:</span> {row.clip}</p>
      {(row.renders.openingStill || row.renders.landingStill || row.renders.bridgeClip) && <div className="flex flex-wrap items-start gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {row.renders.openingStill && <img src={viewUrl(row.renders.openingStill, { width: 320 })} alt={`${row.name}: the opening's still`} loading="lazy" className="h-20 rounded border border-line object-cover" />}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {row.renders.landingStill && <img src={viewUrl(row.renders.landingStill, { width: 320 })} alt={`${row.name}: the landing's still`} loading="lazy" className="h-20 rounded border border-line object-cover" />}
        {row.renders.bridgeClip && <video src={viewUrl(row.renders.bridgeClip)} controls muted preload="metadata" aria-label={`${row.name}: the bridge clip`} className="h-20 rounded border border-line" />}
      </div>}
    </div>)}
  </div>;
}

/* ------------------------------------------------------------- cast forms */

/**
 * WHAT EACH LIBRARY CHARACTER IS, FOR CASTING. Cast follows the look, and a
 * pitch casts only a character whose form the library records; until this
 * existed no control could record one, so on the live install every pitch
 * could only cast by need (review 2026-09-24). Saved through the character's
 * own PATCH; the planning table then reads the look (and what follows it) as
 * stale, because the library it cast from changed.
 */
function CastForms({ characters, onChanged }: { characters: readonly Character[]; onChanged: () => Promise<void> }) {
  const [saved, setSaved] = useState<Readonly<Record<string, CharacterCastFormV1 | null>>>({});
  if (characters.length === 0) return null;
  return <section aria-label="Cast forms" className={cn(PANEL_2, "space-y-2 p-3")}>
    <PanelTitle as="h3">What each character is, for casting</PanelTitle>
    <p className="text-xs text-muted">A pitch casts only characters whose form is recorded here, and only into a look of that kind: human into a photographic look, drawn into a drawn or painted one, a light being into a photographic or abstract one. The form is what the picture says in place of the name, so it names no clothes.</p>
    <ul className="space-y-2">{characters.map((character) => <CastFormRow key={character.id} character={character}
      recorded={Object.hasOwn(saved, character.id) ? saved[character.id] : character.castForm ?? null}
      onSaved={async (form) => { setSaved((current) => ({ ...current, [character.id]: form })); await onChanged(); }} />)}</ul>
  </section>;
}

/* ------------------------------------------------------------ board steps */

/**
 * THE TWO STEPS AFTER THE PLAN, LABELLED. "Sketch the board" draws every
 * panel that needs it through the per-panel render route, one after another
 * (the board's own sketch pass: `use-storyboard-sketch-pass`), and waits while
 * other heavy work holds the GPU. "Bind stills from the board" writes each
 * built shot's still direction from its planned panel through the Director's
 * bind route; it renders nothing.
 */
/** A Film's board: the project plans as a Film, or its panels carry the Film plan's frames. */
function filmBoardOf(project: Pick<Project, "kind" | "song" | "storyboardBoard">): boolean {
  return filmPlanningApplies(project) || (!!project.storyboardBoard && hasFilmBoardPanels(project.storyboardBoard));
}

function BoardSteps({ project, staleSketchPanelIds, onBoardChanged, onStaleIdsChanged, onProjectChanged }: {
  project: Project;
  staleSketchPanelIds: readonly string[];
  onBoardChanged: (board: StoryboardBoardV1) => void;
  onStaleIdsChanged?: (staleIds: readonly string[]) => void;
  onProjectChanged: () => Promise<void>;
}) {
  const board = project.storyboardBoard ?? null;
  const pass = useStoryboardSketchPass({ projectId: project.id, board, staleIds: staleSketchPanelIds, onBoardChanged, onStaleIdsChanged });
  const [gpuBusy, setGpuBusy] = useState<string | null>(null);
  const [binding, setBinding] = useState(false);
  const [bound, setBound] = useState<DirectorStillBindResult | null>(null);
  const [bindError, setBindError] = useState<string | null>(null);
  /* The still models this machine binds with. The picker shows only when there is a choice to make. */
  const [engineChoices, setEngineChoices] = useState<DirectorStillEngineChoices | null>(null);
  const [stillEngine, setStillEngine] = useState<StillEngine | null>(null);
  const running = pass.running;
  useEffect(() => {
    let live = true;
    void fetchDirectorStillEngines(project.id).then((choices) => {
      if (!live) return;
      setEngineChoices(choices);
      setStillEngine((current) => current ?? choices.defaultEngine ?? choices.engines[0]?.id ?? null);
    }).catch(() => { /* no picker: the bind uses the Director's default, and the route still decides */ });
    return () => { live = false; };
  }, [project.id]);
  const choosingEngine = (engineChoices?.engines.length ?? 0) > 1 && stillEngine !== null;
  useEffect(() => {
    let live = true;
    const read = () => { void fetchGpuBusy().then((busy) => { if (live) setGpuBusy(busy); }).catch(() => { /* unknown reads as free; admission still guards */ }); };
    read();
    const timer = setInterval(read, PLANNING_GPU_POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [running]);
  const planned = directorPlannedShotIds(project);
  const film = project.kind === "visual" && !project.song || project.shots.some((shot) => !!shot.film);

  /*
   * A FILM'S BOARD HAS NO STEPS HERE (owner, 2026-11-18: "Sketch the board · GPU · 17 to draw" read as required). Its
   * stills are never drawn from a sketch (the Director's bind refuses a Film shot: FILM_STILL_REVIEW_REQUIRED); each is
   * reviewed on Still. Its sketches are the board's pictures and the animatic's, drawn on the artist's choice from the
   * timeline's Board tools.
   */
  if (filmBoardOf(project)) return <section aria-label="From the board" className={cn(PANEL_2, "space-y-2 p-3")}>
    <p className="text-xs leading-relaxed text-muted">Film build keeps instruction drafts and exact frame timing. On Still, review and accept each exact instruction with its ordered images. Script lines remain unvoiced and need recordings; board approval and build do not record or voice them.</p>
    <p className="text-xs leading-relaxed text-muted">Sketching the board is optional: it draws the board&apos;s pictures for the animatic (Board tools on the timeline, on the GPU). Your stills are made on Still.</p>
  </section>;

  async function bind(input: { shotIds?: readonly string[]; confirmShotIds?: readonly string[] } = {}) {
    if (binding) return;
    setBinding(true); setBindError(null);
    /* The model shown in the picker is the model named: a bound or already-bound shot draws with it. */
    try { setBound(await bindDirectorStillsFromBoard(project.id, { ...input, ...(choosingEngine && stillEngine ? { stillEngine } : {}) })); await onProjectChanged(); }
    catch (e) { setBindError(e instanceof Error ? e.message : "The still directions could not be bound."); }
    finally { setBinding(false); }
  }

  return <section aria-label="From the board" className={cn(PANEL_2, "space-y-3 p-3")}>
    <div className="flex flex-wrap items-center gap-2">
      <PanelTitle as="h3">Sketch the board</PanelTitle>
      <Badge tone="warm">GPU</Badge>
      {board && <Badge tone={pass.pending.length ? "accent" : "good"}>{pass.pending.length ? `${pass.pending.length} to draw` : "all drawn"}</Badge>}
      <Button size="sm" variant="primary" className="ml-auto" disabled={!board || running || !!gpuBusy || pass.pending.length === 0} onClick={() => void pass.start()}>
        {running ? <Spinner /> : null} Sketch the board
      </Button>
      {running && <Button size="sm" onClick={() => pass.stop()}>Stop sketching</Button>}
    </div>
    <p className="text-xs text-muted">Draws every panel with no drawing, or whose drawing no longer matches its words, one at a time through the panel render route, with the sketch settings the style lock chose. Keep this tab open while it runs.</p>
    {!board && <p className="text-xs text-muted">There is no board yet: accept the style lock and a section&apos;s shots first.</p>}
    {gpuBusy && !running && <p className="text-xs text-warm">The GPU is busy: {gpuBusy}. Sketching waits until it is free.</p>}
    {pass.progress && <p className="text-xs text-muted">{pass.progress.done} of {pass.progress.total} · drawing {pass.progress.current}</p>}
    {pass.done !== null && !running && <p role="status" className="text-xs text-muted">Drew {pass.done - pass.failures.length} of {pass.done}.</p>}
    {pass.failures.length > 0 && <ul className="space-y-0.5">{pass.failures.slice(0, 5).map((failure, index) => <li key={index} className="text-xs text-warm">{failure}</li>)}</ul>}

    {film && <p className="border-t border-line pt-3 text-xs text-muted">Film build keeps instruction drafts and exact frame timing. On Still, review and accept each exact instruction with its ordered images. Script lines remain unvoiced and need recordings; board approval and build do not record or voice them.</p>}
    {(!film || planned.length > 0) && <>
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
      <PanelTitle as="h3">Bind stills from the board</PanelTitle>
      <Button size="sm" variant="subtle" className="ml-auto" disabled={binding || planned.length === 0} onClick={() => void bind()}>
        {binding ? <Spinner /> : null} Bind stills from the board
      </Button>
    </div>
    <p className="text-xs text-muted">{planned.length === 0
      ? "No built shot comes from a planned panel yet: build the shots from the board first."
      : `Writes the still direction of ${planned.length} built shot${planned.length === 1 ? "" : "s"} from its panel: the panel's words by form, never a name, its drawing as the composition. Nothing is rendered; render stills on the Still step. A set piece's landing is an edit of its opening's still: generating its still, after the opening's is drawn, binds and draws it.`}</p>
    {choosingEngine && engineChoices && <div className="space-y-1">
      <label className="flex flex-wrap items-center gap-2 text-xs text-muted">Still model the bound shots draw with
        <Select aria-label="Still model for the bound stills" value={stillEngine ?? ""} disabled={binding} onChange={(event) => setStillEngine(event.target.value as StillEngine)} size="sm" inline>
          {engineChoices.engines.map((engine) => <option key={engine.id} value={engine.id}>{engine.label}{engine.id === engineChoices.defaultEngine ? " (default)" : ""}</option>)}
        </Select>
      </label>
      <p className="text-xs text-muted">{engineChoices.engines.find((engine) => engine.id === stillEngine)?.hint} Binding sets this model on every shot it binds, and on a shot whose direction is already bound; each shot&apos;s own picker can still change it.</p>
    </div>}
    {bindError && <p role="alert" className="text-xs text-danger">{bindError}</p>}
    {bound && <BindResult bound={bound} shots={project.shots} binding={binding} onBindOver={(shotId) => void bind({ shotIds: [shotId], confirmShotIds: [shotId] })} />}
    </>}
  </section>;
}

/** The bind's outcome: a landing waiting for its opening's still reads as waiting, never as a failure (`directorBindOutcomeLine`). */
export function BindResult({ bound, shots, binding, onBindOver }: {
  bound: DirectorStillBindResult;
  shots: readonly { readonly id: string; readonly label: string }[];
  binding: boolean;
  onBindOver: (shotId: string) => void;
}) {
  const counts = directorBindCounts(bound);
  return <div role="status" className="space-y-1 text-xs">
    <p>{counts.bound} bound · {counts.alreadyBound} already bound · {counts.skipped} skipped · {counts.refused} refused{counts.waiting ? ` · ${counts.waiting} waiting for an opening still` : ""}</p>
    <ul className="space-y-0.5">{bound.shots.filter((shot) => (shot.outcome !== "bound" && shot.outcome !== "already-bound") || (shot.notes?.length ?? 0) > 0).map((shot) => {
      const line = directorBindOutcomeLine(shot, shots);
      return <li key={shot.shotId} className={line.tone === "danger" ? "text-danger" : line.tone === "warm" ? "text-warm" : "text-muted"}>
        {line.text}
        {shot.outcome === "skipped" && <Button size="sm" variant="ghost" className="ml-2" disabled={binding} onClick={() => onBindOver(shot.shotId)}>Bind over it</Button>}
      </li>;
    })}</ul>
  </div>;
}
