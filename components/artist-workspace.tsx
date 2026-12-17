"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { Button, CONTROL_SURFACE, Field, Heading, OVERLAY, PAGE_TITLE, Panel, PANEL_1, panelSurface, PanelTitle, SectionLabel, Segmented, Select, Spinner } from "@/components/ui/primitives";
import { ProjectBrief } from "@/components/project-brief";
import { ProjectSoundCard } from "@/components/project-sound-card";
import { StoryboardBoard } from "@/components/storyboard/storyboard-board";
import { TimelineView } from "@/components/timeline-view";
import { EditSequenceEditor } from "@/components/editor/edit-sequence-editor";
import { EditorModeLayer } from "@/components/editor/editor-mode-layer";
import { SHORTCUTS, shortcutFor, shortcutScopes, shortcutTyping, type ShortcutAction, type ShortcutGroup } from "@/lib/projects/workspace-shortcuts";
import { filmEditorLensView, type FilmEditorView, type FilmTimelineLens } from "@/lib/projects/film-timeline";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import type { DirectorEditSequenceContext } from "@/lib/director/edit-sequence-types";
import { ExportPanel } from "@/components/export-panel";
import { ProjectModelWeightsField } from "@/components/project-model-weights";
import type { DirectorCompanionActions, DirectorCompose } from "@/components/director-chat";
import { DirectorSidebar } from "@/components/director/director-sidebar";
import { DirectorProposals } from "@/components/director/director-proposals";
import { PlanningCard } from "@/components/director/planning-card";
import { FilmNextStep } from "@/components/director/film-next-step";
import type { FilmBoardVerb } from "@/lib/director/film-next-step";
import { FilmStillStep } from "@/components/director/film-still-step";
import { FilmMotionStep } from "@/components/director/film-motion-step";
import { ByHandFold } from "@/components/director/by-hand-fold";
import { FilmReferencesBoard } from "@/components/director/film-references-board";
import { FilmTimeline } from "@/components/timeline/film-timeline";
import { WorkspaceHero } from "@/components/workspace/workspace-hero";
import { HeadToggleIcon, WorkspaceBar } from "@/components/workspace/workspace-bar";
import { useWorkspaceHead } from "@/components/workspace/use-workspace-head";
import { StagePath, type StagePathStep } from "@/components/workspace/stage-path";
import { StageCanvas } from "@/components/workspace/stage-canvas";
import { WorldTray } from "@/components/workspace/world-tray";
import { LookStudio } from "@/components/workspace/look-studio";
import { useFilmLibrary } from "@/components/workspace/use-film-library";
import { usePlanningTable } from "@/components/director/use-planning-table";
import { CastDesign } from "@/components/storyboard/cast-design";
import { usePlanningActions } from "@/components/director/use-planning-actions";
import { DirectionOptions } from "@/components/storyboard/direction-options";
import { ShotOverview } from "@/components/advanced/shot-overview";
import { ShotInspector } from "@/components/advanced/shot-inspector";
import { ActivityLog } from "@/components/activity-log";
import { ProjectRoster } from "@/components/references/project-roster";
import { CastStrip } from "@/components/cast/cast-strip";
import { ShotCreativeEditor } from "@/components/shot-creative-editor";
import { ShotCard } from "@/components/shot-card";
import { ProjectRenderQueue } from "@/components/project-render-queue";
import { ProductionFilmstrip } from "@/components/production/production-filmstrip";
import { FilmTallyBar } from "@/components/production/production-kit";
import { StoryboardStyleContractEditor } from "@/components/storyboard/storyboard-style-contract-editor";
import { SceneBuilder } from "@/components/scene-builder";
import { StoryboardImport } from "@/components/storyboard-import";
import { CanvasValidationBuilder } from "@/components/canvas-validation-builder";
import { addShot, approveShot, fetchProject, fetchStoryboardBoard, getProjectActiveWork, openStoryboardBoard, patchProject, readFilmStillPeople } from "@/lib/api-client";
import type { FilmStillPeopleCheck } from "@/lib/projects/film-still-people";
import { directorProgram, directorUsesFilmPlanning, type DirectorProgram } from "@/lib/director/program";
import { PLANNING_CARD_FOCUS, directorPlanningPlansPiece, planningStageNeedsAttention } from "@/lib/projects/planning/planning-card-model";
import { ARTIST_STAGES, STAGE_TIPS, artistResumeStage, parseArtistStage, type ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { isLtxRenderBudgetId, LTX_DEFAULT_RENDER_BUDGET_ID, LTX_OFFERED_RENDER_BUDGET_IDS, LTX_RENDER_BUDGETS, ltxRenderSizeChoice, ltxRenderSizeRefusal } from "@/lib/projects/ltx-render-budget";
import { LTX_PACKAGE_LABELS, ltxMotionConfigurationForPackage, ltxPackageRetirementReason, ltxPackageUsesReferenceOnly, resolveLtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { planEditedTimeline } from "@/lib/projects/timeline-edit";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { cn, formatClock } from "@/lib/utils";
import type { Character, Location, Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import type { LtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-configuration";
import type { LtxModelWeights, LtxMotionCapability } from "@/lib/comfy/ltx-package-selection";
import type { CharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-recipe";

const DIRECTOR_DEFAULT_WIDTH = 420;
const DIRECTOR_MIN_WIDTH = DIRECTOR_DEFAULT_WIDTH;
const DIRECTOR_WIDTH_STORAGE = "zb-director-sidebar-width";
const EDIT_DIRECTOR_DEFAULT_WIDTH = 340;
type CompanionActions = DirectorCompanionActions;

export function ArtistWorkspace({ initialProject, characters = [], locations = [], ltxWorkflowPackages, ltxMotionCapabilities, developerFixturesEnabled = false, managedReferenceEngine }: {
  initialProject: Project;
  characters?: readonly Character[];
  locations?: readonly Location[];
  ltxWorkflowPackages: LtxShotWorkflowPackages;
  /** The motion methods this machine renders; absent means only the methods every machine renders. */
  ltxMotionCapabilities?: readonly LtxMotionCapability[];
  developerFixturesEnabled?: boolean;
  /** The engine this machine draws managed character views with (2026-09-28): the Director offers only the turnaround it can make here. */
  managedReferenceEngine: CharacterManagedReferenceEngine;
}) {
  const [project, setProject] = useState(initialProject);
  const [stage, setStage] = useState<ArtistStage>(() => artistResumeStage(initialProject));
  const [shotId, setShotId] = useState<string | null>(initialProject.shots[0]?.id ?? null);
  const [stillPeople, setStillPeople] = useState<Record<string, FilmStillPeopleCheck>>({});
  /* ONE EDIT SURFACE (P5): the cut is the sequence editor. The Shot timeline stays only as the reader of a project whose
     cut was frame-edited shot by shot (`timelineEditMode`), behind its own tab. */
  const [editSurface, setEditSurface] = useState<"shots" | "sequence">(initialProject.editor || !initialProject.timelineEditMode ? "sequence" : "shots");
  const shotTimeline = !!project.timelineEditMode && editSurface === "shots";
  /* EDITOR MODE (spec §6.3): the film full screen over the stage, with its lens; null while closed. What it shows, the
     whole film or the lens itself, is held here with the lens, so the chips, the keys, the lanes and the address agree. */
  const [layer, setLayer] = useState<FilmTimelineLens | null>(null);
  const [layerView, setLayerView] = useState<FilmEditorView>("film");
  const layerViewRef = useRef<FilmEditorView>("film");
  const editorContextReader = useRef<(() => DirectorEditSequenceContext | null) | null>(null);
  const registerEditorContext = useCallback((reader: (() => DirectorEditSequenceContext | null) | null) => { editorContextReader.current = reader; }, []);
  const [editorReviewTarget, setEditorReviewTarget] = useState<{ id: number; context: DirectorEditSequenceContext | null } | null>(null);
  const editingSequence = !!project.editor && (layer !== null || (stage === "edit" && !shotTimeline));
  const getEditorContext = useCallback(() => editingSequence ? editorContextReader.current?.() ?? null : null, [editingSequence]);
  /* The Director docks at Editor mode's edge (40 px folded, spec §6.3) whether or not a cut exists yet, as it does on Edit. */
  const docked = editingSequence || layer !== null;
  const [directorHidden, setDirectorHidden] = useState(false);
  const [editDirectorHidden, setEditDirectorHidden] = useState(true);
  const [editDirectorWidth, setEditDirectorWidth] = useState(EDIT_DIRECTOR_DEFAULT_WIDTH);
  const [editorActions, setEditorActions] = useState<CompanionActions | null>(null);
  const registerCompanionActions = useCallback((actions: CompanionActions | null) => setEditorActions(actions), []);
  const [directorWidth, setDirectorWidth] = useState(DIRECTOR_DEFAULT_WIDTH);
  const [directorMaxWidth, setDirectorMaxWidth] = useState(900);
  const [directorResizing, setDirectorResizing] = useState(false);
  const workspaceGridRef = useRef<HTMLDivElement | null>(null);
  const directorWidthRef = useRef(DIRECTOR_DEFAULT_WIDTH);
  const editDirectorWidthRef = useRef(EDIT_DIRECTOR_DEFAULT_WIDTH);
  const directorIsHidden = docked ? editDirectorHidden : directorHidden;
  const visibleDirectorWidth = docked ? editDirectorWidth : directorWidth;
  const directorMinWidth = docked ? 300 : DIRECTOR_MIN_WIDTH;
  const directorDefaultWidth = docked ? EDIT_DIRECTOR_DEFAULT_WIDTH : DIRECTOR_DEFAULT_WIDTH;
  const visibleDirectorMaxWidth = docked ? 420 : directorMaxWidth;
  const directorResizeStart = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  /** Director: the sidebar walks the piece. Advanced: every Shot and every hand control, no Director. */
  const [mode, setMode] = useState<"director" | "advanced">("director");
  /* The server owns both complete planning paths; Film uses its source-specific stages. */
  const plannerPlans = directorPlanningPlansPiece(project);
  const filmPlanning = directorUsesFilmPlanning(project);
  const filmDirector = filmPlanning && mode === "director";
  /* ADVANCED SHOWS THE SAME FILM (owner, 2026-12-05: "all the advance tabs are basically looking like they where never updated"). It
     drew the older non-Film screens for a Film, which read none of its records: its places "had no picture", its look was
     "Direction A, B or C", its board a blank "Start the board". Both modes show the Film's own screens; Advanced opens their hand
     controls and has no Director panel. */
  const filmScreens = filmPlanning && !editingSequence;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const renamePending = useRef(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /* On a phone the header's actions open from one More button, so they no longer wrap onto a row of their own. */
  const [actionsOpen, setActionsOpen] = useState(false);
  /* THE HEADER FOLDS (owner, 2026-11-22: "we should be able to collapse this section anytime yeah? gives back more real
     estate if needed"): the hero and the reel become one slim bar, by the artist's one choice, the same on every stage. */
  const head = useWorkspaceHead();
  const projectRef = useRef(project);
  projectRef.current = project;
  const shotsRef = useRef(project.shots);
  shotsRef.current = project.shots;
  const shot = project.shots.find(s => s.id === shotId) ?? project.shots[0] ?? null;
  const shotNo = shot ? shotNumber(shot, project.shots) : null;
  const referenceOnly = !!shot && ltxPackageUsesReferenceOnly(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId }));
  const updateShot = (next: Shot) => setProject(current => ({ ...current, shots: current.shots.map(s => s.id === next.id ? next : s) }));
  const updateProject = (next: Project, expectedProject?: Project) => {
    // A delayed observation must not replace a newer take, edit or canonical completion.
    // Compare inside the state update as another update may already be queued by React.
    setProject(current => (!expectedProject || current === expectedProject) && current.id === next.id ? next : current);
  };
  let runtime: number | null = project.shots.reduce((sum, s) => sum + s.durationSeconds, 0);
  if (project.timelineEditMode) {
    try { runtime = (planEditedTimeline(project.shots, project.timelineEditMode).at(-1)?.endFrame ?? 0) / project.timelineEditMode.fps; }
    catch { runtime = null; }
  }
  if (editingSequence) {
    const sequence = currentEditSequence(project.editor);
    try { runtime = sequence ? planEditSequence(sequence).durationFrames / sequence.fps : null; }
    catch { runtime = null; }
  }
  const targetSeconds = projectTargetDurationSeconds(project);
  /* Which sketches no longer match their panel: the server's set, re-read when the board moves. */
  const [staleSketchIds, setStaleSketchIds] = useState<readonly string[]>([]);
  /* Moves on every action the planning card settles, so the roster reads accepted places again when no board moved. */
  const [planningStamp, setPlanningStamp] = useState(0);
  const boardUpdatedAt = project.storyboardBoard?.updatedAt ?? null;
  useEffect(() => {
    if (!boardUpdatedAt) { setStaleSketchIds([]); return; }
    let live = true;
    void fetchStoryboardBoard(project.id)
      .then(({ staleSketchPanelIds }) => { if (live) setStaleSketchIds(staleSketchPanelIds); })
      .catch(() => { /* a stale sketch then counts as drawn until the next board read */ });
    return () => { live = false; };
  }, [project.id, boardUpdatedAt]);
  const filmTable = usePlanningTable(project.id, plannerPlans && (mode === "director" || editingSequence || filmPlanning), JSON.stringify([project.updatedAt, planningStamp]), filmPlanning && !!project.storyboardBoard);
  const program = useMemo(() => directorProgram(project, characters, { staleSketchPanelIds: staleSketchIds, managedReferenceEngine,
    planningStages: filmTable.current ? filmTable.stages : null, planningError: filmTable.error, planningBuild: filmTable.build }), [project, characters, staleSketchIds, managedReferenceEngine, filmTable.current, filmTable.stages, filmTable.error, filmTable.build]);
  /* The film's own library (the places and people it uses), read where it is shown: Look, and Brief once a story is adopted. */
  const filmLibrary = useFilmLibrary(project, locations, characters, filmScreens && (stage === "look" || (stage === "brief" && !!project.directorStoryAdoption)));
  /* One owner for planning (#156): the sidebar's step card and the stage's proposals share it. */
  const planning = usePlanningActions({ project, onProjectUpdated: setProject });
  /* THE FILM CARD'S APPROVE OR BUILD (2026-11-18): pressed from any stage, carried to Board, where the board's build
     panel opens and presses its own button. Each press is a new request; nothing here approves or builds. */
  const [boardRequest, setBoardRequest] = useState<{ id: number; verb: FilmBoardVerb } | null>(null);
  useEffect(() => {
    try {
      if (window.localStorage.getItem("zb-director-sidebar") === "hidden") setDirectorHidden(true);
      const storedWidth = Number(window.localStorage.getItem(DIRECTOR_WIDTH_STORAGE));
      if (Number.isFinite(storedWidth) && storedWidth >= DIRECTOR_MIN_WIDTH) {
        directorWidthRef.current = Math.min(900, storedWidth);
        setDirectorWidth(directorWidthRef.current);
      }
    } catch { /* shown at the normal width by default */ }
  }, []);
  useEffect(() => {
    try {
      setEditDirectorHidden(window.localStorage.getItem(`zb-edit-director:${project.id}`) !== "shown");
      const width = Number(window.localStorage.getItem(`zb-edit-director-width:${project.id}`));
      editDirectorWidthRef.current = Number.isFinite(width) && width >= 300 ? Math.min(420, width) : EDIT_DIRECTOR_DEFAULT_WIDTH;
      setEditDirectorWidth(editDirectorWidthRef.current);
    } catch { /* a new Edit companion starts collapsed */ }
  }, [project.id]);
  useEffect(() => {
    const grid = workspaceGridRef.current;
    if (!grid) return;
    const measure = () => {
      if (!window.matchMedia("(min-width: 1280px)").matches) return;
      // The desktop split leaves at least 640px for the production workspace and its 16px gap.
      const maximum = Math.max(DIRECTOR_MIN_WIDTH, Math.min(900, Math.floor(grid.clientWidth - 656)));
      setDirectorMaxWidth(maximum);
      directorWidthRef.current = Math.min(directorWidthRef.current, maximum);
      setDirectorWidth(directorWidthRef.current);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(grid);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  function changeDirectorWidth(next: number, persist = true) {
    const width = Math.round(Math.min(visibleDirectorMaxWidth, Math.max(directorMinWidth, next)));
    if (docked) { editDirectorWidthRef.current = width; setEditDirectorWidth(width); }
    else { directorWidthRef.current = width; setDirectorWidth(width); }
    if (persist) {
      try { window.localStorage.setItem(docked ? `zb-edit-director-width:${project.id}` : DIRECTOR_WIDTH_STORAGE, String(width)); } catch { /* memory only */ }
    }
  }
  function finishDirectorResize() {
    if (!directorResizeStart.current) return;
    directorResizeStart.current = null;
    setDirectorResizing(false);
    changeDirectorWidth(docked ? editDirectorWidthRef.current : directorWidthRef.current);
  }
  function setDirectorVisibility(hidden: boolean) {
    if (docked) setEditDirectorHidden(hidden); else setDirectorHidden(hidden);
    try { window.localStorage.setItem(docked ? `zb-edit-director:${project.id}` : "zb-director-sidebar", hidden ? "hidden" : "shown"); } catch { /* memory only */ }
  }
  /* "Revise with Director" beside a shot's media (2026-12-01): the start of a request in the Director's box, never sent. */
  const [directorCompose, setDirectorCompose] = useState<DirectorCompose | null>(null);
  function askDirector(text: string) {
    setDirectorCompose({ text, at: Date.now() });
    openDirector();
  }
  /* Below xl the Director follows the whole stage: open it (if hidden) and bring it into view. */
  function openDirector() {
    setDirectorVisibility(false);
    setTimeout(() => { if (typeof document !== "undefined") document.getElementById("director")?.scrollIntoView({ block: "start", behavior: "smooth" }); }, 0);
  }
  useEffect(() => {
    try { setMode(window.localStorage.getItem(`zb-workspace-mode:${initialProject.id}`) === "advanced" ? "advanced" : "director"); } catch { /* Director by default */ }
  }, [initialProject.id]);
  function chooseMode(next: "director" | "advanced") {
    setMode(next);
    try { window.localStorage.setItem(`zb-workspace-mode:${project.id}`, next); } catch { /* memory only */ }
  }
  function navigateStage(next: ArtistStage, selectedId: string | null = shotId) {
    setStage(next);
    if (typeof window !== "undefined" && window.history?.replaceState) {
      const query = new URLSearchParams(window.location.search);
      query.set("stage", next);
      if (selectedId) query.set("shot", selectedId); else query.delete("shot");
      window.history.replaceState(window.history.state, "", `/projects/${encodeURIComponent(project.id)}?${query}`);
    }
  }
  /* Editor mode lives in the address too (`?editor=1&lens=motion`, and `&view=lens` while the lens itself is shown), so a
     reload or a shared link opens it again as it was. A lens change that names no view keeps the view on screen. */
  function changeLayer(next: FilmTimelineLens | null, view?: FilmEditorView) {
    const shown: FilmEditorView = next === null ? "film" : view ?? layerViewRef.current;
    layerViewRef.current = shown;
    setLayer(next); setLayerView(shown);
    if (typeof window !== "undefined" && window.history?.replaceState) {
      const query = new URLSearchParams(window.location.search);
      if (next) { query.set("editor", "1"); query.set("lens", next); if (shown === "lens") query.set("view", "lens"); else query.delete("view"); }
      else { query.delete("editor"); query.delete("lens"); query.delete("view"); }
      window.history.replaceState(window.history.state, "", `/projects/${encodeURIComponent(project.id)}?${query}`);
    }
  }
  /* EDITOR MODE OPENS FROM STILL, MOTION AND EDIT (spec §6.3), on the whole film at the stage's lens. */
  const editorModeRefusal = stage === "still" || stage === "motion" || stage === "edit" ? null
    : "Editor mode opens from Still, Motion and Edit, where the film has shots, takes and a cut to show: choose one of those stages first (5, 6 or 7).";
  function openEditorMode() {
    if (stage === "still" || stage === "motion" || stage === "edit") changeLayer(stage, "film");
  }
  /* Fold the header into the bar, or open it again (the bar's chevron, the hero's, or H). Pressed with a chevron, focus
     follows to the other chevron, since the one pressed leaves the page. Opened with the page scrolled, the page returns
     to its top, so the header the artist asked for is on screen and not under the app header. */
  const headFocus = useRef(false);
  useEffect(() => {
    if (!headFocus.current || typeof document === "undefined") return;
    headFocus.current = false;
    document.querySelector<HTMLElement>(head.collapsed ? "[data-workspace-bar] [data-head-toggle]" : "[data-workspace-hero] [data-head-toggle]")?.focus({ preventScroll: true });
  }, [head.collapsed]);
  function foldHeader(collapsed: boolean, pressed = false) {
    setEditingName(false); setActionsOpen(false);
    headFocus.current = pressed;
    head.set(collapsed);
    if (collapsed || typeof window === "undefined" || typeof window.scrollTo !== "function" || !(window.scrollY > 0)) return;
    let still = false;
    try { still = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { /* animated */ }
    window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
  }
  /* The Director moves the workspace to a stage: from inside Editor mode that closes the layer, so the stage is on screen. */
  function navigateFromDirector(next: ArtistStage) {
    if (layer !== null) changeLayer(null);
    navigateStage(next);
  }
  function requestBoard(verb: FilmBoardVerb) {
    setBoardRequest(current => ({ id: (current?.id ?? 0) + 1, verb }));
    if (stage !== "board") navigateStage("board");
  }
  function reviewInEditor(context: DirectorEditSequenceContext | null) {
    /* Inside Editor mode the review lands where the cut's own editor is: its Edit lens. */
    if (layer !== null) changeLayer("edit", "lens");
    setEditSurface("sequence"); navigateStage("edit");
    setEditorReviewTarget(value => ({ id: (value?.id ?? 0) + 1, context }));
  }
  function selectShot(selectedId: string) {
    if (!project.shots.some(item => item.id === selectedId)) return;
    setShotId(selectedId);
    navigateStage(stage, selectedId);
  }
  useEffect(() => {
    function readLocation() {
      const query = new URLSearchParams(window.location.search);
      const selected = query.get("shot");
      const next = parseArtistStage(query.get("stage"));
      if (selected && shotsRef.current.some(item => item.id === selected)) { setShotId(selected); setStage(next ?? "still"); }
      else if (next) setStage(next);
      const lens = query.get("lens"), open = query.get("editor") === "1";
      const view: FilmEditorView = open && query.get("view") === "lens" ? "lens" : "film";
      layerViewRef.current = view; setLayerView(view);
      setLayer(open ? lens === "board" || lens === "still" || lens === "motion" || lens === "edit" ? lens : "edit" : null);
    }
    readLocation(); window.addEventListener("popstate", readLocation);
    return () => window.removeEventListener("popstate", readLocation);
  }, [project.id]);
  const shortcutRefs = useRef({ navigateStage, chooseMode, setDirectorVisibility, mode, directorHidden: directorIsHidden, layer, shortcutsOpen, openEditorMode, changeLayer, foldHeader, headCollapsed: head.collapsed });
  shortcutRefs.current = { navigateStage, chooseMode, setDirectorVisibility, mode, directorHidden: directorIsHidden, layer, shortcutsOpen, openEditorMode, changeLayer, foldHeader, headCollapsed: head.collapsed };
  useEffect(() => {
    // THE WORKSPACE'S KEYS, from the one table (spec §5.1): stages (or Editor mode's lenses while it is open), the
    // Director, the header's fold, this list, Editor mode and Esc. Never while typing. The cut's own keys are answered by the cut.
    const STAGE: Partial<Record<ShortcutAction, ArtistStage>> = { "stage-brief": "brief", "stage-look": "look", "stage-references": "references", "stage-board": "board", "stage-still": "still", "stage-motion": "motion", "stage-edit": "edit" };
    const LENS: Partial<Record<ShortcutAction, FilmTimelineLens>> = { "lens-board": "board", "lens-still": "still", "lens-motion": "motion", "lens-edit": "edit" };
    function onKey(event: KeyboardEvent) {
      if (shortcutTyping(event.target)) return;
      const refs = shortcutRefs.current;
      const hit = shortcutFor(event, shortcutScopes({ layer: refs.layer !== null, cut: false }));
      if (!hit) return;
      const stageKey = STAGE[hit.action], lensKey = LENS[hit.action];
      if (stageKey) refs.navigateStage(stageKey);
      else if (lensKey) refs.changeLayer(lensKey, filmEditorLensView(lensKey));
      else if (hit.action === "director") { if (refs.mode === "advanced") { refs.chooseMode("director"); refs.setDirectorVisibility(false); } else refs.setDirectorVisibility(!refs.directorHidden); }
      else if (hit.action === "header") refs.foldHeader(!refs.headCollapsed);
      else if (hit.action === "help") setShortcutsOpen(open => !open);
      else if (hit.action === "editor-open") refs.openEditorMode();
      else if (hit.action === "escape") { if (refs.shortcutsOpen) setShortcutsOpen(false); else if (refs.layer !== null) refs.changeLayer(null); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    let alive = true;
    let checking = false;
    const tick = async () => {
      if (checking) return;
      checking = true;
      try {
        const { shots: active } = await getProjectActiveWork(project.id);
        if (!alive) return;
        const known = new Set(shotsRef.current.filter(s => s.promptId && (s.status === "queued" || s.status === "rendering")).map(s => s.id));
        const ledger = new Set(active.map(entry => entry.shotId));
        const unseen = active.some(entry => !known.has(entry.shotId));
        const stale = [...known].some(id => !ledger.has(id));
        if (unseen || stale || active.length > 0) {
          const expectedProject = projectRef.current;
          const next = await fetchProject(project.id);
          if (alive) updateProject(next, expectedProject);
        }
      } catch { /* The next ledger tick retries; no optimistic completion. */ }
      finally { checking = false; }
    };
    const interval = setInterval(tick, 4000); void tick();
    return () => { alive = false; clearInterval(interval); };
  }, [project.id]);
  const defaultBudget = isLtxRenderBudgetId(project.ltxRenderBudgetId) && LTX_OFFERED_RENDER_BUDGET_IDS.includes(project.ltxRenderBudgetId) ? project.ltxRenderBudgetId : LTX_DEFAULT_RENDER_BUDGET_ID;
  /* Each size against the lane it would render on and this project's canvas: one that cannot render is shown disabled
   * with its reason, and one that moves the project lane says so in its own label (deploy 212, 2026-11-27). */
  const renderSizeChoices = LTX_OFFERED_RENDER_BUDGET_IDS.map(id => ({ id, choice: ltxRenderSizeChoice({ budgetId: id, resolvedPackageId: resolveLtxPackageId({ projectPackageId: project.ltxPackageId }), canvas: { width: project.width, height: project.height } }) }));
  const unavailableSizes = renderSizeChoices.flatMap(c => c.choice.ok ? [] : [{ id: c.id, reason: c.choice.reason }]);
  /* A saved pair that cannot render (a size written without its lane) is said here, not discovered at Animate all. */
  const savedSizeRefusal = ltxRenderSizeRefusal({ packageId: resolveLtxPackageId({ projectPackageId: project.ltxPackageId }), canvas: { width: project.width, height: project.height }, targetPixels: LTX_RENDER_BUDGETS[defaultBudget].targetPixels });
  async function changeRenderBudget(value: string) {
    if (busy || !isLtxRenderBudgetId(value)) return;
    setBusy("format"); setError(null);
    try {
      const retirementReason = ltxPackageRetirementReason(project.ltxPackageId);
      if (retirementReason) throw new Error(retirementReason);
      if (!ltxMotionConfigurationForPackage(project.ltxPackageId ?? resolveLtxPackageId({}))) {
        throw new Error("The saved project motion package is not recognized. Project defaults were left unchanged. Set a supported method and output size for the shot in Motion.");
      }
      const choice = renderSizeChoices.find(c => c.id === value)!.choice;
      if (!choice.ok) throw new Error(choice.reason);
      setProject(await patchProject(project.id, { ltxRenderBudgetId: value, ...(choice.switchesTo ? { ltxPackageId: choice.switchesTo } : {}) }));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not change the render format."); }
    finally { setBusy(null); }
  }
  async function changeModelWeights(value: LtxModelWeights) {
    if (busy) return;
    setBusy("weights"); setError(null);
    try { setProject(await patchProject(project.id, { ltxModelWeights: value })); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not change the model weights."); }
    finally { setBusy(null); }
  }
  async function approveAll() {
    if (busy) return;
    setBusy("approve"); setError(null);
    try { for (const displayed of project.shots.filter(s => s.clip && s.status !== "approved")) updateShot(await approveShot(project.id, displayed)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not approve these takes."); }
    finally { setBusy(null); }
  }
  async function addOneShot() {
    if (busy) return;
    setBusy("shot"); setError(null);
    try {
      const created = await addShot(project.id, {});
      setProject(current => ({ ...current, shots: [...current.shots, created] }));
      setShotId(created.id); navigateStage(artistResumeStage({ ...project, shots: [created] }), created.id);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add the shot."); }
    finally { setBusy(null); }
  }
  async function openLook() {
    if (busy) return;
    setBusy("look"); setError(null);
    try { const board = await openStoryboardBoard(project.id); setProject(current => ({ ...current, storyboardBoard: board })); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not open the look."); }
    finally { setBusy(null); }
  }

  const renderDefaults = <Panel className="max-w-xl space-y-3 p-5"><PanelTitle as="h2">Video size and weights</PanelTitle><Field label="Every shot is made at" htmlFor="project-render-budget" hint="1920 x 1088 is sharper and slower; 960 x 544 is faster and softer. A shot can choose another size of its own."><Select id="project-render-budget" value={defaultBudget} disabled={!!busy} onChange={event => void changeRenderBudget(event.target.value)}>{renderSizeChoices.map(({ id, choice }) => <option key={id} value={id} disabled={!choice.ok && id !== defaultBudget}>{LTX_RENDER_BUDGETS[id].label} · {LTX_RENDER_BUDGETS[id].example}{!choice.ok ? " · unavailable on this lane" : choice.switchesTo ? ` · switches to ${LTX_PACKAGE_LABELS[choice.switchesTo]}` : ""}</option>)}</Select></Field><details className="text-xs text-muted"><summary className="focusable cursor-pointer hover:text-fg">How this size is made</summary><p className="mt-1.5 leading-relaxed">{LTX_RENDER_BUDGETS[defaultBudget].blurb}</p></details>{unavailableSizes.map(u => <p key={u.id} role="note" className="text-xs text-warm">{LTX_RENDER_BUDGETS[u.id].label}: {u.reason}</p>)}{savedSizeRefusal && <p role="alert" className="text-xs text-warm">The saved size cannot render on the project's lane: {savedSizeRefusal}</p>}<ProjectModelWeightsField project={project} disabled={!!busy} onChange={value => void changeModelWeights(value)} /></Panel>;

  /* Still and Motion before any Shot exists, in Director Film: the film's next step leads there too. */
  const filmStepOnStage = filmDirector && (stage === "still" || stage === "motion") && project.shots.length === 0;
  /* Once the film has shots, the Director's still step leads Still (`FilmStillStep`); the deck below keeps the batch. */
  const stillLed = filmDirector && mode === "director" && stage === "still" && project.shots.length > 0 && !referenceOnly;
  /* And Motion (`FilmMotionStep`): the shot's still, the exact words its clip binds, one press; the deck keeps Animate all. */
  const motionLed = filmDirector && mode === "director" && stage === "motion" && project.shots.length > 0;
  /* THE DIRECTOR'S EDIT STEP (owner, 2026-12-07): Make my cut, then watch, change a shot, export. Advanced keeps today's page. */
  const editGuided = filmDirector && stage === "edit";
  const takesWithClip = project.shots.filter(s => s.clip), takesKept = takesWithClip.filter(s => s.status === "approved").length;
  const editKeepLine = takesWithClip.length > 0 ? <p data-edit-keep="" className="flex flex-wrap items-center gap-2 text-xs text-muted">
    <span>Kept {takesKept} of {takesWithClip.length} take{takesWithClip.length === 1 ? "" : "s"}. Keeping a take marks it as your choice for its shot; the cut plays each shot&apos;s current take either way.</span>
    {takesKept < takesWithClip.length && <Button size="xs" disabled={!!busy} onClick={approveAll}>{busy === "approve" ? <Spinner /> : null} Keep all {takesWithClip.length - takesKept}</Button>}
  </p> : null;
  const shotOrderCut = <section aria-label="The shots in order" data-shot-order-cut="" className="space-y-3">
    <SectionLabel as="h3">The shots in board order · the film&apos;s cut until you start one above</SectionLabel>
    <TimelineView project={project} selectedShotId={shot?.id ?? null} onSelectShot={s => setShotId(s.id)} onProjectUpdated={setProject} onOpenShot={id => { setShotId(id); navigateStage("still", id); }} /><ExportPanel project={project} onUpdated={setProject} />
  </section>;
  /* WHAT THE PICTURE READER COUNTED in each drawn still (owner, 2026-12-07), for both steps: read when a still changes,
     and again every 20 s while one is still being counted. Advisory; a failed read leaves the steps quiet. */
  const peopleKey = stillLed || motionLed ? project.shots.map(row => `${row.id}:${row.keyframeRunId ?? ""}`).join(",") : "";
  useEffect(() => {
    if (!peopleKey) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const checks = await readFilmStillPeople(project.id);
      if (!live) return;
      if (checks) setStillPeople(checks);
      if (!checks || Object.values(checks).some(check => check.state === "waiting")) timer = setTimeout(() => void read(), 20_000);
    };
    void read();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [project.id, peopleKey]);
  const directorCompanion = <div className={docked ? "edit-companion relative h-full min-h-0 min-w-0" : "relative min-w-0 xl:sticky xl:top-[calc(var(--header-h)_+_0.75rem)] xl:self-start"}
    style={docked ? { width: directorIsHidden ? 40 : visibleDirectorWidth } : undefined}>
      {!directorIsHidden && <div role="separator" aria-label="Resize Director width" aria-orientation="vertical" aria-controls="director"
        aria-valuemin={directorMinWidth} aria-valuemax={visibleDirectorMaxWidth} aria-valuenow={visibleDirectorWidth} aria-valuetext={`${visibleDirectorWidth} pixels wide`}
        tabIndex={0} title="Drag to resize Director. Arrow keys adjust width; double-click resets."
        className={cn("focusable group absolute -left-3 top-0 bottom-0 z-40 hidden w-2 touch-none cursor-col-resize select-none items-center justify-center rounded xl:flex", directorResizing && "bg-accent/10")}
        onPointerDown={event => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          directorResizeStart.current = { pointerId: event.pointerId, x: event.clientX, width: visibleDirectorWidth };
          setDirectorResizing(true);
        }}
        onPointerMove={event => {
          const start = directorResizeStart.current;
          if (start?.pointerId === event.pointerId) changeDirectorWidth(start.width + start.x - event.clientX, false);
        }}
        onPointerUp={finishDirectorResize} onPointerCancel={finishDirectorResize} onLostPointerCapture={finishDirectorResize}
        onDoubleClick={() => changeDirectorWidth(directorDefaultWidth)}
        onKeyDown={event => {
          const step = event.shiftKey ? 64 : 24;
          const next = event.key === "ArrowLeft" ? visibleDirectorWidth + step : event.key === "ArrowRight" ? visibleDirectorWidth - step
            : event.key === "Home" ? directorMinWidth : event.key === "End" ? visibleDirectorMaxWidth : null;
          if (next !== null) { event.preventDefault(); changeDirectorWidth(next); }
        }}>
        <span aria-hidden className={cn("absolute inset-y-3 left-1/2 w-px -translate-x-1/2 bg-line group-hover:bg-accent group-focus-visible:bg-accent", directorResizing && "bg-accent")} />
        <span aria-hidden className="z-10 h-9 w-1 rounded-full bg-muted group-hover:bg-accent group-focus-visible:bg-accent" />
      </div>}
      <DirectorSidebar project={project} program={program} characters={characters} staleSketchPanelIds={staleSketchIds} managedReferenceEngine={managedReferenceEngine} planning={planning} planningTable={filmTable} stage={stage} selectedShot={shot} collapsed={directorIsHidden} onCollapsedChange={setDirectorVisibility}
        editingSequence={editingSequence} getEditorContext={getEditorContext} onReviewInEditor={reviewInEditor} companionActions={editorActions}
        onResetWidth={() => changeDirectorWidth(directorDefaultWidth)} filmCard={filmDirector && (PLANNING_CARD_FOCUS[stage] || filmStepOnStage || stillLed || motionLed) ? { stages: filmTable.stages, program, tab: stage, build: filmTable.build } : null}
        onNavigate={navigateFromDirector} onSelectShot={selectShot} onClearSelection={() => setShotId(null)} onProjectUpdated={setProject} compose={directorCompose} />
    </div>;

  /* THE REEL'S FRAMES: each stage's status read from the one Director program the sidebar reads (done when every step
     on it is done, next where its current step is), and a Film stage whose current planning is stale says so. */
  const stagePathSteps: StagePathStep[] = ARTIST_STAGES.map(label => {
    const id = label.toLowerCase() as ArtistStage;
    const steps = program.steps.filter(step => step.stage === id);
    const status = program.current?.stage === id ? "next" : steps.length > 0 && steps.every(step => step.done) ? "done" : null;
    const attention = status === "next" && filmPlanning && filmTable.current && planningStageNeedsAttention(filmTable.stages ?? [], id);
    return { id, label, status, attention: !!attention,
      title: `${STAGE_TIPS[id]}${status === "next" ? ` Your next step is here.${attention ? ` ${program.current?.say.join(" ")}` : ""}` : status === "done" ? " Done." : ""}` };
  });
  /* ONE REEL ON EVERY STAGE, EDIT INCLUDED (owner, 2026-11-22: "it should all match"). Opened from the folded bar, it
     fades in where the bar was. */
  const productionStages = <StagePath steps={stagePathSteps} stage={stage} onOpen={id => navigateStage(id)} className={head.pressed ? "zb-ws-swap-in" : undefined} />;
  /* EDITOR MODE IS IN THE HEADER ON EVERY STAGE, IN ONE PLACE: it opens from Still, Motion and Edit (the button and E); on
     the planning stages it is shown disabled with its reason, never hidden, so the header's actions never shift. In the
     folded bar it is the same button, its words shown where the bar has room. */
  const editorModeButton = (bar: boolean) => <>
    <Button variant="subtle" size={bar ? "sm" : "md"} aria-label="Open Editor mode" disabled={!!editorModeRefusal} aria-describedby={editorModeRefusal ? bar ? "editor-mode-why-bar" : "editor-mode-why" : undefined} title={editorModeRefusal ?? "The film full screen: the cut, its tracks and each shot's takes (E)"} onClick={openEditorMode}>
      <span aria-hidden>⤢</span> {bar ? <span className="sr-only @min-[52rem]:not-sr-only">Editor mode</span> : "Editor mode"} <kbd className={cn("font-mono text-3xs text-muted", bar && "hidden @min-[52rem]:inline")}>E</kbd></Button>
    {editorModeRefusal && <span id={bar ? "editor-mode-why-bar" : "editor-mode-why"} className="sr-only">{editorModeRefusal}</span>}</>;
  /* THE HEADER'S ACTIONS, ONE SET: the hero and the folded bar draw the same controls (the bar a size smaller, to fit its
     row), so each keeps one owner and one meaning whichever form is on screen. */
  const modeSwitch = (bar: boolean) => <Segmented semantics="pressed" size={bar ? "xs" : "md"} className={bar ? "h-8" : undefined} label="Workspace mode" value={mode} onChange={chooseMode} options={[
    { id: "director", label: "Director", title: "The Director walks the piece with you, step by step." },
    { id: "advanced", label: "Advanced", title: "Every Shot and every hand control. The same Director stays available in Edit." },
  ]} />;
  const addShotButton = (bar: boolean) => <Button variant="subtle" size={bar ? "sm" : "md"} disabled={!!busy} onClick={() => void addOneShot()}>{busy === "shot" ? <Spinner /> : null} Add shot</Button>;
  const settingsButton = (bar: boolean) => mode === "director" && <Button variant="subtle" size={bar ? "sm" : "md"} onClick={() => setSettingsOpen(value => !value)}>{settingsOpen ? "Close settings" : "Project settings"}</Button>;
  const shortcutsButton = <Button variant="ghost" size="sm" aria-label="Keyboard shortcuts" onClick={() => setShortcutsOpen(open => !open)}>?</Button>;
  /* The project's name: the page's <h1>, pressed to rename in place, in the hero at the page title's size and in the bar
     on one line (its whole name on hover). */
  const projectHeading = (bar: boolean) => editingName ? <input autoFocus defaultValue={project.name} disabled={renaming} maxLength={120} aria-label="Project name"
    className={cn(CONTROL_SURFACE, "focusable", bar ? "h-8 w-full min-w-0 px-2 text-base font-semibold tracking-tight" : cn("px-3 py-1", PAGE_TITLE))}
    onKeyDown={async event => {
      if (renamePending.current) return;
      if (event.key === "Escape") setEditingName(false);
      if (event.key === "Enter") {
        const name = event.currentTarget.value.trim(); setRenameError(null);
        if (!name || name === project.name) { setEditingName(false); return; }
        renamePending.current = true; setRenaming(true);
        try { setProject(await patchProject(project.id, { name })); setEditingName(false); }
        catch (e) { setRenameError(e instanceof Error ? e.message : "Could not rename the project."); }
        finally { renamePending.current = false; setRenaming(false); }
      }
    }} onBlur={() => { if (!renamePending.current) setEditingName(false); }} />
    : <h1 className={cn(bar ? "min-w-0 truncate text-base font-semibold tracking-tight" : PAGE_TITLE, "cursor-text")} title={bar ? `${project.name} · click to rename the project` : "Click to rename the project"} onClick={() => setEditingName(true)}>{project.name}</h1>;
  /* THE FOLDED HEADER: the title, the seven stages, the same actions and the way back, on one pinned row. */
  const workspaceBar = <WorkspaceBar heading={projectHeading(true)} animate={head.pressed} onExpand={() => foldHeader(false, true)}
    stepper={<StagePath compact steps={stagePathSteps} stage={stage} onOpen={id => navigateStage(id)} />}
    progress={stagePathSteps.filter(step => step.status === "done").length / Math.max(1, stagePathSteps.length)}
    mode={modeSwitch(true)} more={<>{addShotButton(true)}{settingsButton(true)}</>} trailing={<>{editorModeButton(true)}{shortcutsButton}</>} />;
  /* While it folds the hero is still drawn, closing, under the bar; it can be neither read nor pressed. */
  const heroLeaving = head.collapsed && head.moving;
  const selectShotQuietly = useCallback((id: string) => { if (shotsRef.current.some(item => item.id === id)) setShotId(id); }, []);
  const editSurfaceSelector = <Segmented label="Edit workspace" semantics="tabs" size="xs" value={editSurface} onChange={setEditSurface} options={[{ id: "shots", label: "Shot timeline" }, { id: "sequence", label: "Sequence editor" }]} />;

  /* This stage's Director planning card: the dock on Brief, References and Board, the card itself on Look. */
  const stagePlanningCard = (mode === "director" || filmScreens) && PLANNING_CARD_FOCUS[stage] && (stage !== "look" || plannerPlans) && !(filmScreens && stage === "brief") ? <PlanningCard project={project} characters={characters} focus={stage} staleSketchPanelIds={staleSketchIds} planningTable={filmTable}
        onProjectUpdated={setProject} onBoardChanged={board => setProject(current => ({ ...current, storyboardBoard: board }))} onStaleIdsChanged={setStaleSketchIds} onNavigate={next => navigateStage(next)}
        onPlanningChanged={() => setPlanningStamp(stamp => stamp + 1)} planning={planning} docked={stage !== "look"} guided={filmScreens}
        proposals={filmScreens || stage === "look" || (stage === "board" && planning.revision) ? null : <DirectorProposals project={project} characters={characters} locations={locations} staleSketchPanelIds={staleSketchIds} managedReferenceEngine={managedReferenceEngine} planning={planning} stage={stage} />} /> : null;
  /* Film Look is its own screen in Director mode; it has something to show once a look is written or being written. */
  const lookStudio = filmScreens && stage === "look";
  /* THE FILM'S TIMELINE IS BOARD'S STAGE in Director Film (owner, 2026-11-18: "a scene and shot timeline at the top
     that is the film"); the stage's own header is one line so the film starts under the next step. */
  const boardTimeline = filmScreens && stage === "board" && !project.validationSuite;
  /* References in Director Film: the card, the board, and every hand control under one fold. */
  const filmReferences = filmScreens && stage === "references";
  const referencesHandWork = <div className="space-y-5"><Panel className="p-5"><CastDesign project={project} planning={planning} allowProposals={!filmDirector} locations={locations} /></Panel><ProjectRoster project={project} characters={characters} locations={locations} planningStamp={planningStamp} onProjectUpdated={setProject} />
        <Panel className="space-y-4 p-5"><Heading as="h2">{shot ? `Cast of ${shot.label}` : "Each Shot's cast"}</Heading><p className="text-sm text-muted">Library selections are frozen into this project. Choose the exact image used by a still in its creative editor.</p>
        {shot ? <CastStrip project={project} shot={shot} onShotChange={updateShot} onProjectChange={setProject} /> : <p className="text-sm text-muted">Shots appear here once the board is built or a shot is added; each can cast anyone in the roster.</p>}
      </Panel></div>;
  const lookRow = filmTable.stages?.find(row => row.stage === "film-look" && row.applicable !== false);
  const lookWritten = !!lookRow?.keys.some(key => !key.orphaned && ((key.draftIds?.length ?? 0) > 0 || !!key.acceptedId || !!key.jobs?.some(job => job.status === "running" || job.status === "queued")));
  const runtimeWords = runtime === null ? editingSequence ? "Sequence needs verification" : "Cut needs verification" : editingSequence ? `${runtime.toFixed(3)}s sequence` : project.timelineEditMode ? `${runtime.toFixed(3)}s cut` : `${formatClock(runtime)} runtime`;

  /* From md the reel pins under the app header at its own height (--stage-nav-h), so from xl media kept in view
     (STICKY_MEDIA) sits below both. THE HEADER AND THE REEL ARE ONE LAYOUT ON EVERY STAGE (owner, 2026-11-22: "the nav
     bar is completely off from all the other pages... it should all match"): Edit's cut opens under the same hero, the
     same actions in the same places and the same reel, not a compact line of its own.
     FOLDED, by the artist's one choice (useWorkspaceHead), the hero's slot closes and the slim bar takes the reel's place
     and pins where the reel pins, --stage-nav-h shrinking to the bar's 3rem with it; that too is the same on every stage.
     The slot keeps the hero's own 20px under it, so expanded is today's layout, and folded it closes with the hero.
     Before this browser's choice is read the page is the server's (data-ws-head-pending, app/globals.css). */
  return <main data-workspace-header={head.collapsed ? "collapsed" : "expanded"} data-ws-head-pending={head.ready ? undefined : ""}
    className={cn("space-y-5 xl:[--sticky-top:calc(var(--header-h)_+_var(--stage-nav-h)_+_0.75rem)]", head.collapsed ? "[--stage-nav-h:3rem]" : "[--stage-nav-h:4rem]", head.pressed && "zb-ws-head")} aria-label="Artist workspace">
    <div data-workspace-head-slot="" className={cn("mb-0 grid grid-cols-1", head.collapsed ? "grid-rows-[0fr]" : "grid-rows-[1fr]", head.pressed && "transition-[grid-template-rows] duration-300 ease-(--ease-emphasized) motion-reduce:transition-none")}>
      <div inert={heroLeaving || undefined} aria-hidden={heroLeaving || undefined}
        className={cn("min-h-0 min-w-0", (head.collapsed || head.moving) && "overflow-hidden", head.collapsed && "opacity-0", head.pressed && "transition-opacity duration-300 ease-(--ease-emphasized) motion-reduce:transition-none")}>
      {(!head.collapsed || head.moving) && <div className="space-y-2 pb-5">
      <WorkspaceHero project={project} runtimeWords={runtimeWords} runtimeSeconds={runtime} targetSeconds={targetSeconds}
        heading={projectHeading(false)}
        actions={<>
        {modeSwitch(false)}
        <div className="relative flex items-center">
        <Button variant="subtle" className="sm:hidden" aria-expanded={actionsOpen} aria-controls="project-actions" onClick={() => setActionsOpen(open => !open)}>More <span aria-hidden>▾</span></Button>
        {/* Inline from sm; below it a menu under More, closed again by the action chosen in it. */}
        <div id="project-actions" className={cn(actionsOpen ? cn(OVERLAY, "absolute right-0 top-full z-30 mt-1 flex w-52 flex-col items-stretch gap-1 p-1.5") : "hidden", "sm:static sm:z-auto sm:mt-0 sm:flex sm:w-auto sm:flex-row sm:items-center sm:gap-2 sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none")}
          onClick={event => { if ((event.target as HTMLElement).closest("button")) setActionsOpen(false); }}>
        {addShotButton(false)}
        {settingsButton(false)}
        </div>
        </div>
        {editorModeButton(false)}
        {shortcutsButton}
        <Button variant="ghost" size="sm" data-head-toggle="" aria-label="Collapse the project header" aria-expanded title="Fold the header and the stages into one slim bar (H)" onClick={() => foldHeader(true, true)}><HeadToggleIcon fold /></Button></>} />
      {renameError && <p role="alert" className="text-xs text-danger">{renameError}</p>}
      </div>}
      </div>
    </div>
    {shortcutsOpen && <ShortcutsOverlay layerOpen={layer !== null} cutOnScreen={layer !== null || (stage === "edit" && !shotTimeline)} onClose={() => setShortcutsOpen(false)} />}
    <div ref={workspaceGridRef} style={{ "--director-width": `${directorWidth}px` } as CSSProperties}
      className={`grid items-start gap-4 ${editingSequence ? "grid-cols-1" : mode === "advanced" ? "xl:grid-cols-[21rem_minmax(0,1fr)]" : directorHidden ? "xl:grid-cols-[minmax(0,1fr)_3rem]" : "xl:grid-cols-[minmax(0,1fr)_var(--director-width)]"}`}>
    {mode === "advanced" && !editingSequence && <aside aria-label="Production rail" className="space-y-3 xl:sticky xl:top-[calc(var(--header-h)_+_0.75rem)] xl:max-h-[calc(100dvh_-_var(--header-h)_-_var(--transport-h)_-_1.5rem)] xl:self-start xl:overflow-y-auto xl:pr-1">
      <ActivityLog projectId={project.id} />
      <ProjectRenderQueue project={project} onProjectUpdated={updateProject} />
      {renderDefaults}
      {shot && <ShotInspector project={project} shot={shot} />}
    </aside>}
    <div className="min-w-0 space-y-5">
    {/* Folded, the bar heads the stage column and pins where the reel pins. */}
    {head.collapsed && workspaceBar}
    {head.collapsed && renameError && <p role="alert" className="text-xs text-danger">{renameError}</p>}
    {/* Below xl the Director's step leads the stage, except where the Film's next-step card already does: one next step, never two. */}
    {mode === "director" && !editingSequence && !(filmDirector && (PLANNING_CARD_FOCUS[stage] || filmStepOnStage)) && <DirectorNextBar program={program} stage={stage} onOpenStage={next => navigateStage(next)} onOpenDirector={openDirector} />}
    {/* On a phone the reel scrolls sideways and keeps the current frame in view; from md it pins under the app header. */}
    {!head.collapsed && productionStages}
    {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger">{error}</p>}
    {mode === "director" && settingsOpen && renderDefaults}
    {mode === "advanced" && !editingSequence && ["references", "still", "motion", "edit"].includes(stage) && <ShotOverview project={project} selectedShotId={shot?.id ?? null} onSelect={id => { setShotId(id); navigateStage(stage, id); }} onProjectUpdated={setProject} emptyNote={!(filmPlanning && (stage === "still" || stage === "motion" || stage === "edit"))} />}
    {/* THE FILM AS A STRIP OF FRAMES (2026-11-16): every shot's picture, state and length, and the way between them; on
        Edit the cut's own timeline is the strip. What is rendering now sits under it on Still and Motion. */}
    {mode === "director" && !editingSequence && project.shots.length > 0 && ["references", "still", "motion"].includes(stage) && <div className="space-y-3">
      {/* THE DIRECTOR LEADS STILLS (owner, 2026-11-18: "a NEW USER looking at this will be confused"): which shot is next,
          its exact pictures and words, and the one press that draws it, above the strip and the shot's own editor. */}
      {stillLed && shot && <FilmStillStep project={project} characters={characters} selectedShotId={shot.id} stillPeople={stillPeople} onProjectUpdated={updateProject}
        onSelectShot={id => { setShotId(id); navigateStage(stage, id); }} onOpenStage={(next, id) => { if (id) setShotId(id); navigateStage(next, id ?? shot.id); }} />}
      {/* THE DIRECTOR LEADS MOTION TOO: the shot's still and the exact words its clip binds, with what is marked in them,
          and the one press that renders it, above the strip and the shot's own Motion room. */}
      {motionLed && shot && <FilmMotionStep project={project} selectedShotId={shot.id} stillPeople={stillPeople} onProjectUpdated={updateProject}
        onSelectShot={id => { setShotId(id); navigateStage(stage, id); }} onOpenStage={(next, id) => { if (id) setShotId(id); navigateStage(next, id ?? shot.id); }} />}
      {/* THE FILM, DOCKED (P4): the Board's strip at this stage's lens, under the step card; a frame opens its shot. */}
      {/* On Still the Director's sheet of frames IS the film, large (owner, 2026-12-06): no second, smaller strip under it. */}
      {!stillLed && !motionLed && <ProductionFilmstrip project={project} lens={stage === "motion" ? "motion" : "still"} selectedShotId={shot?.id ?? null} onSelect={id => { setShotId(id); navigateStage(stage, id); }} />}
      {stage === "still" && shot && !referenceOnly && <ProjectRenderQueue project={project} onProjectUpdated={updateProject} only="keyframes" selectedShotId={shot.id} ledByDirector={stillLed}
        onReview={id => { setShotId(id); navigateStage(stage, id);
          /* The shot's own review opens beside the deck; bring its first step into view. */
          window.setTimeout(() => { const fold = document.querySelector<HTMLDetailsElement>("details[data-still-hand-controls]"); if (fold) fold.open = true;
            document.querySelector("[aria-label='Next still direction']")?.scrollIntoView({ behavior: "smooth", block: "start" }); }, 80); }} />}
      {stage === "motion" && shot && <ProjectRenderQueue project={project} onProjectUpdated={updateProject} only="clips" ledByDirector={motionLed} />}
    </div>}
    <section data-stage={stage} className={editingSequence ? "min-h-0" : "min-h-96 space-y-5"}>
      {/* BEFORE ANY SHOT EXISTS, STILL AND MOTION SAY WHAT IS LEFT (owner, 2026-11-18: "[what] am I waiting for"): the film's
          next step with its one press, then the stage's own empty frame naming what comes first. */}
      {filmStepOnStage && <FilmNextStep project={project} table={filmTable} program={program} tab={stage} onNavigate={next => navigateStage(next)} onOpenDirector={openDirector} onBoardAction={requestBoard} />}
      {/* ONE COMPOSED SURFACE PER PLANNING STAGE (owner, 2026-11-16): Brief, Look, References and Board open on the
          stage's frame of the reel and what it is for, the next step first where the Director leads. */}
      {PLANNING_CARD_FOCUS[stage] && <StageCanvas stage={stage} compact={lookStudio || boardTimeline}>
      {/* THE PLANNING DOCK (2026-09-27): on Brief, References and Board the Director's planning is one status
          line above the stage's own work, opened by the artist, with the proposals that wait on nothing (the
          treatment card) inside it; it led each stage and pushed the Creative Brief to y 1340 and the first
          storyboard panel to y 4230. A decision the artist just asked for from the sidebar (the DP's or a
          reviser's panel revision) is shown on the stage, open, as before. Look is unchanged: its three
          pitches are the stage. */}
      {mode === "director" && !filmDirector && (stage === "look" || (stage === "board" && planning.revision)) && <DirectorProposals project={project} characters={characters} locations={locations} staleSketchPanelIds={staleSketchIds} managedReferenceEngine={managedReferenceEngine} planning={planning} stage={stage} />}
      {/* THE FILM'S NEXT STEP (owner, 2026-11-16: "this is all confusing for new users"): one plain card leads the
          planning stages in Director Film. On Brief the whole planning card moves under its "Show the details". */}
      {filmScreens && <FilmNextStep project={project} table={filmTable} program={program} tab={stage} onNavigate={next => navigateStage(next)} onOpenDirector={openDirector} onBoardAction={requestBoard} slim={lookStudio && lookWritten} slimWhenQuiet={boardTimeline}
        details={stage === "brief" ? <PlanningCard project={project} characters={characters} focus="brief" staleSketchPanelIds={staleSketchIds} planningTable={filmTable}
          onProjectUpdated={setProject} onBoardChanged={board => setProject(current => ({ ...current, storyboardBoard: board }))} onStaleIdsChanged={setStaleSketchIds} onNavigate={next => navigateStage(next)}
          onPlanningChanged={() => setPlanningStamp(stamp => stamp + 1)} planning={planning} guided /> : undefined} />}
      {/* FILM LOOK, ONE SCREEN (owner, 2026-11-16: "show the three placeholders and load them as they complete ... too
          much scrolling ... if people already have locations like I do... I should be able to add them"): the film's
          own library places and people (under the looks once they are written), the three looks side by side, then the planning card's runs,
          versions, checks, style lock and casting forms under one closed disclosure. */}
      {lookStudio && !lookWritten && <WorldTray project={project} library={filmLibrary.reading} picks={filmLibrary.picks} locations={locations} characters={characters} onProjectUpdated={setProject} error={filmLibrary.error} />}
      {lookStudio && <LookStudio project={project} table={filmTable} library={filmLibrary.reading} characters={characters} locations={locations} onProjectUpdated={setProject} onPlanningChanged={() => setPlanningStamp(stamp => stamp + 1)} />}
      {lookStudio && lookWritten && <WorldTray project={project} library={filmLibrary.reading} picks={filmLibrary.picks} locations={locations} characters={characters} onProjectUpdated={setProject} error={filmLibrary.error} />}
      {lookStudio ? <details data-look-planning="" open={mode === "advanced"} className={cn(PANEL_1, "px-4 py-3")}>
        <summary className="focusable cursor-pointer text-sm text-muted hover:text-fg">The Director&apos;s planning for Look: runs, versions, checks, the style lock and casting forms</summary>
        <div className="mt-3">{stagePlanningCard}</div>
      </details> : filmReferences ? null : stagePlanningCard}
      {/* The story beside its length and sound wherever the stage column holds both (a container query: beside the
          Director at 1280 the column is far narrower than the window). */}
      {stage === "brief" && <div className="@container"><div className="grid gap-5 @4xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] @4xl:items-start">
        <ProjectBrief project={project} onUpdated={setProject} showLegacyReading={!filmDirector} />
        <ProjectSoundCard project={project} onChanged={setProject} />
      </div></div>}
      {stage === "brief" && filmScreens && !!project.directorStoryAdoption && <WorldTray project={project} library={filmLibrary.reading} picks={filmLibrary.picks} locations={locations} characters={characters} onProjectUpdated={setProject} error={filmLibrary.error} />}
      {/* In Director mode the look is the planning card's three pitches; the older Direction A, B or C card shows only on a board that already holds a set of directions. Advanced keeps it.
          Film uses its own three pitches; its previously recorded manual directions stay available in Advanced without becoming current Film acceptance. */}
      {stage === "look" && !filmScreens && (mode === "advanced" || project.storyboardBoard?.directions || !plannerPlans) && <Panel className="p-5"><DirectionOptions project={project} planning={planning} /></Panel>}
      {stage === "look" && !filmScreens && <Panel className="space-y-5 p-5"><div><Heading as="h2">The project's look</Heading><p className="mt-2 text-sm text-muted">Describe a visual language for this project. Each still uses only the treatment you explicitly copy and review in its creative editor.</p></div>
        {project.storyboardBoard ? <StoryboardStyleContractEditor projectId={project.id} board={project.storyboardBoard} disabled={!!busy} onSaved={board => setProject(current => ({ ...current, storyboardBoard: board }))} /> : <Button variant="primary" disabled={!!busy} onClick={() => void openLook()}>{busy === "look" ? <Spinner /> : null} Start the project look</Button>}
      </Panel>}
      {/* A Film in Advanced: its look is the Look studio above; the older hand owners stay one press away, never in its place. */}
      {stage === "look" && filmScreens && mode === "advanced" && <details data-look-by-hand="" className={cn(PANEL_1, "px-4 py-3")}>
        <summary className="focusable cursor-pointer text-sm text-muted hover:text-fg">By hand: earlier directions, and the board&apos;s own style</summary>
        <div className="mt-3 space-y-5"><DirectionOptions project={project} planning={planning} />
          {project.storyboardBoard && <StoryboardStyleContractEditor projectId={project.id} board={project.storyboardBoard} disabled={!!busy} onSaved={board => setProject(current => ({ ...current, storyboardBoard: board }))} />}</div>
      </details>}
      {stage === "references" && !filmReferences && referencesHandWork}
      {/* REFERENCES AS ONE SURFACE (owner, 2026-11-17: "the whole flow for References is very confusing for NEW users...
          its feel all over the place"). In Director Film the card says the one next step and the board under it shows
          the film's people and places and where each part is; the Director's planning card, the design words and
          drawings, the project roster and each Shot's cast are the same controls, together under one closed fold. */}
      {filmReferences && <FilmReferencesBoard project={project} table={filmTable} characters={characters} locations={locations} onNavigate={next => navigateStage(next)} />}
      {filmReferences && <details data-references-hand-controls="" open={mode === "advanced"} className={cn(PANEL_1, "px-4 py-3")}>
        <summary className="focusable cursor-pointer text-sm text-muted hover:text-fg">Hand controls: the Director&apos;s runs and versions, the design words and earlier drawings, the project roster and each Shot&apos;s cast</summary>
        <div className="mt-3 space-y-5">{stagePlanningCard}{referencesHandWork}</div>
      </details>}
      {stage === "board" && (project.validationSuite ? <Panel tone="good" className="space-y-3 p-5"><PanelTitle as="h2">Auto-built validation batch</PanelTitle><p className="text-sm text-muted">{project.validationSuite.batchId} · These shots already have a recorded validation plan. Inspect their stills, motion and edit without rebuilding the board.</p><Link href={`/projects/${project.validationSuite.sourceProjectId}`} className="text-sm text-accent">Back to validation suite source</Link></Panel> : <div className="space-y-5">{boardTimeline ? <FilmTimeline project={project} locations={locations} characters={characters} staleSketchPanelIds={staleSketchIds}
        selectedShotId={shot?.id ?? null} onSelectShot={selectShot} buildRequest={boardRequest} onNavigate={next => navigateStage(next)}
        onBoardChanged={board => setProject(current => ({ ...current, storyboardBoard: board }))} onProjectChanged={setProject} />
        : <StoryboardBoard project={project} showStyleEditor={false} onBoardChanged={board => setProject(current => ({ ...current, storyboardBoard: board }))} onProjectChanged={setProject} />}
        <details open={mode === "advanced" && !filmScreens} className={cn(PANEL_1, "p-4")}><summary className="focusable cursor-pointer text-sm font-medium">{filmScreens ? "By hand: the panels, the sheet and other ways to plan shots, without the Director" : "Import and advanced planning"}</summary><div className="mt-4 space-y-5">{filmScreens && mode === "advanced" && <StoryboardBoard project={project} showStyleEditor={false} onBoardChanged={board => setProject(current => ({ ...current, storyboardBoard: board }))} onProjectChanged={setProject} />}{developerFixturesEnabled && <CanvasValidationBuilder project={project} />}<StoryboardImport project={project} onUpdated={setProject} /><SceneBuilder project={project} onUpdated={setProject} /></div></details>
      </div>)}
      </StageCanvas>}
      {/* THE PRODUCTION ROOM (2026-11-16): Still and Motion are one room, the picture or the take large on its screen
          beside the direction's numbered steps; Edit is the cut, played like a film, then exported. */}
      {/* While the Director leads Still (`FilmStillStep`), the shot's own editor (its pictures, words, model and render, the
          same accept and draw the card's one press sends) waits under one closed fold (owner, 2026-12-06: "this whole
          process right now is painful... still not knowing if I am supposed to do something"). Advanced keeps it open. */}
      {stage === "still" && (shot ? referenceOnly ? <Panel className="space-y-3 p-5"><Heading as="h2">Retired reference-only experiment</Heading><p className="text-sm text-muted">Review the preserved sheet and instruction in Motion, or explicitly choose another motion method there before preparing a new still.</p><Button onClick={() => navigateStage("motion")}>Open Motion</Button></Panel>
        : stillLed ? <ByHandFold marker="data-still-hand-controls" summary={`Shot ${shotNo}'s pictures, words, model and render, without the Director`}>
          <ShotCreativeEditor key={shot.id} project={project} shot={shot} onProjectUpdated={setProject} onShotUpdated={updateShot} onAskDirector={askDirector} />
        </ByHandFold>
        : <ShotCreativeEditor key={shot.id} project={project} shot={shot} onProjectUpdated={setProject} onShotUpdated={updateShot} onAskDirector={askDirector} /> : filmPlanning ? <FilmNoShotsYet project={project} stage="still" onOpenBoard={() => navigateStage("board")} /> : <Panel tone="dashed" className="grid min-h-72 place-items-center p-8 text-center"><div><Heading as="h2">Still direction</Heading><p className="mt-2 text-sm text-muted">Build the board or add a shot to begin.</p></div></Panel>)}
      {/* While the Director leads Motion (`FilmMotionStep`), the shot's own Motion room (how it moves, its length, its words
          and every setting) waits under one closed fold, as Still's editor does (owner, 2026-12-07: "scrolling for days ... I do
          not see a by hand option"). Advanced keeps it open. */}
      {stage === "motion" && (shot ? motionLed ? <ByHandFold marker="data-motion-hand-controls" summary={`Shot ${shotNo}'s motion: how it moves, its length, its words and every setting, without the Director`}>
          <ShotCard key={shot.id} artistMotionOnly project={project} shot={shot} ltxWorkflowPackages={ltxWorkflowPackages} ltxMotionCapabilities={ltxMotionCapabilities} onUpdated={updateShot} onAskDirector={askDirector} onProjectUpdated={setProject} onDeleted={id => setProject(current => ({ ...current, shots: current.shots.filter(s => s.id !== id) }))} />
        </ByHandFold>
        : <ShotCard key={shot.id} artistMotionOnly project={project} shot={shot} ltxWorkflowPackages={ltxWorkflowPackages} ltxMotionCapabilities={ltxMotionCapabilities} onUpdated={updateShot} onAskDirector={askDirector} onProjectUpdated={setProject} onDeleted={id => setProject(current => ({ ...current, shots: current.shots.filter(s => s.id !== id) }))} /> : filmPlanning ? <FilmNoShotsYet project={project} stage="motion" onOpenBoard={() => navigateStage("board")} /> : <Panel tone="dashed" className="grid min-h-72 place-items-center p-8 text-center text-sm text-muted">Build the board or add a shot before creating motion.</Panel>)}
      {/* ONE EDIT SURFACE (spec §6.2, P5): the cut, Tracks density, the whole stage. A frame-edited Shot timeline keeps its
          reader behind its tab. The cut's own exports (preview, master, interchange, aspect, archive) are its Export ▸ (P8);
          the shot-order export stays under the cut because the Director's Edit step and the film's approval read
          `project.finalCut`, which only it writes; P8 did not change what they read. */}
      {stage === "edit" && (filmPlanning && project.shots.length === 0 && !project.editor && layer === null
        /* A film with no shots has nothing to cut: one card says where shots come from, not an empty player, timeline and trim tools (owner, 2026-12-05). */
        ? <FilmNoShotsYet project={project} stage="edit" onOpenBoard={() => navigateStage("board")} />
        : <div className={editingSequence ? "space-y-2" : "space-y-4"}>
        {/* The Edit workspace switch (a frame-edited project's Shot timeline | Sequence editor) heads the stage on both of
            its surfaces, under the reel as every stage's own controls are. */}
        {(!editingSequence || project.timelineEditMode) && <div data-edit-head="" className="flex min-w-0 flex-wrap items-center gap-3">
          {project.timelineEditMode && editSurfaceSelector}
          {(shotTimeline || !project.editor) && <FilmTallyBar shots={project.shots} />}
          {!editingSequence && !editGuided && <div className="ml-auto flex items-center gap-2">
          {project.shots.some(s => s.clip && s.status !== "approved") && <Button variant="subtle" disabled={!!busy} onClick={approveAll}>{busy === "approve" ? <Spinner /> : null} Approve all displayed takes</Button>}
          </div>}
        </div>}
        {shotTimeline ? <>
          <TimelineView project={project} selectedShotId={shot?.id ?? null} onSelectShot={s => setShotId(s.id)} onProjectUpdated={setProject} onOpenShot={id => { setShotId(id); navigateStage("still", id); }} /><ExportPanel project={project} onUpdated={setProject} />
        </> : layer !== null ? <Panel tone="dashed" data-cut-in-editor-mode="" className="grid min-h-48 place-items-center p-8 text-center"><div className="space-y-3">
          <p className="text-sm text-muted">The cut is open in Editor mode, full screen.</p><Button onClick={() => changeLayer(null)}>Close Editor mode</Button></div></Panel>
        : <EditSequenceEditor key={project.id} project={project} onProjectUpdated={setProject} onContextReader={registerEditorContext} reviewTarget={editorReviewTarget} directorCompanion={editingSequence ? directorCompanion : undefined} directorCollapsed={directorIsHidden} onCompanionActions={registerCompanionActions}
          onSelectShot={selectShotQuietly} guided={editGuided ? { keep: editKeepLine, onOpenMotion: id => navigateStage("motion", id ?? shotId), onOpenEditor: openEditorMode } : undefined} />}
        {/* UNTIL THE CUT IS STARTED the shots in board order are still the film's cut: its take review, play-through and
            export (the master the Director's Edit step reads) stay here, under the press that starts the cut. On the
            Director's Edit step they fold under By hand: its one press is Make my cut (owner, 2026-12-07). */}
        {!shotTimeline && layer === null && !project.editor && (editGuided
          ? <ByHandFold marker="data-edit-hand-controls" summary="Each shot's take on its own: retakes, start points, dissolves, a song and the shot-order export, without the cut">{shotOrderCut}</ByHandFold>
          : shotOrderCut)}
        {!shotTimeline && !!project.editor && editGuided && layer === null && <ByHandFold marker="data-edit-hand-controls" summary="Each shot's take end to end in board order, without your cut's trims and overlaps, as its own video">
          <ExportPanel project={project} onUpdated={setProject} /></ByHandFold>}
        {!shotTimeline && !!project.editor && !editGuided && <details data-shot-order-export="" className={cn(PANEL_1, "px-4 py-3")}>
          <summary className="focusable cursor-pointer text-sm text-muted hover:text-fg">{project.finalCut ? "The film's master: each shot's take in board order, played and kept here" : "Export each shot's take in board order (the Director's Edit step reads this export)"}</summary>
          <div className="mt-3"><ExportPanel project={project} onUpdated={setProject} /></div>
        </details>}
      </div>)}
    </section>
    </div>
    {!docked && mode === "director" && directorCompanion}
    </div>
    {layer !== null && <EditorModeLayer project={project} characters={characters} locations={locations} lens={layer} view={layerView} shot={shot} onLens={changeLayer} onClose={() => changeLayer(null)} onSelectShot={selectShotQuietly}
      onShotUpdated={updateShot} onProjectUpdated={setProject} onOpenHelp={() => setShortcutsOpen(true)} staleSketchPanelIds={staleSketchIds}
      onOpenStage={(next, id) => { changeLayer(null); setShotId(id); navigateStage(next, id); }}
      directorCompanion={directorCompanion} directorCollapsed={directorIsHidden} onContextReader={registerEditorContext} reviewTarget={editorReviewTarget} onCompanionActions={registerCompanionActions} />}
  </main>;
}

const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ["Stages and panels", "Editor mode", "Playback", "Marks", "Tools", "Edits", "View"];
/**
 * EVERY KEY, FROM THE ONE TABLE (spec §5.1). The keys live where the artist is now are bright; the rest are dimmed with
 * where they work. Nothing here is a second list: it reads `SHORTCUTS`, the table the workspace and the cut act on.
 */
function ShortcutsOverlay({ layerOpen, cutOnScreen, onClose }: { layerOpen: boolean; cutOnScreen: boolean; onClose: () => void }) {
  const live = shortcutScopes({ layer: layerOpen, cut: cutOnScreen });
  return <section role="dialog" aria-label="Keyboard shortcuts" data-shortcuts-overlay="" className={cn(OVERLAY, "zb-ft-pop fixed right-6 top-20 z-[70] max-h-[calc(100dvh-7rem)] w-[min(54rem,calc(100vw-3rem))] space-y-4 overflow-y-auto p-5 text-sm")}>
    <div className="flex items-start justify-between gap-4"><div><PanelTitle as="h2">Keyboard shortcuts</PanelTitle>
      <p className="mt-1 text-xs text-muted">One key, one meaning. {layerOpen ? "In Editor mode 4–6 open that stage's lens and 7 the whole film, as the stage chips do." : "Bright keys work here; dimmed ones work where the cut is on screen or in Editor mode."}</p></div>
      <Button variant="ghost" size="sm" onClick={onClose}>Close</Button></div>
    <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
      {SHORTCUT_GROUPS.map(group => <div key={group} className="min-w-0 space-y-1.5"><SectionLabel as="h3" className="text-accent">{group}</SectionLabel>
        <ul className="space-y-1">{SHORTCUTS.filter(row => row.group === group).map(row => <li key={row.action} data-shortcut={row.action} data-live={live.includes(row.scope) ? "" : undefined}
          className={cn("flex min-w-0 items-baseline gap-2", live.includes(row.scope) ? "text-fg" : "text-muted opacity-55")}>
          <kbd className="min-w-7 shrink-0 rounded border border-line px-1.5 text-center font-mono text-2xs text-fg">{row.keys}</kbd> {row.label}</li>)}</ul></div>)}
    </div>
    <p className="text-xs text-muted">Shortcuts never act while you are typing. No key starts GPU work: at most a key opens a choice whose labelled button is the press.</p>
  </section>;
}

/**
 * NO SHOTS YET, ON STILL OR MOTION, IN A FILM (owner, 2026-11-18: "the Still stage is a dead end"). What is left before
 * this stage has anything to work on, read from the board's own record (its panels and whether it is approved), and the
 * way to the Board where both presses are. It approves and builds nothing itself.
 */
function FilmNoShotsYet({ project, stage, onOpenBoard }: { project: Project; stage: "still" | "motion" | "edit"; onOpenBoard: () => void }) {
  const board = project.storyboardBoard ?? null;
  const panels = board?.panels.length ?? 0;
  const approved = !!(board?.approvedAt || board?.approval);
  const what = stage === "still" ? "its still" : stage === "motion" ? "its motion" : "the cut, once its clip is made";
  return <Panel tone="dashed" data-film-no-shots={stage} className="grid min-h-72 place-items-center p-8 text-center"><div className="max-w-xl space-y-3">
    <Heading as="h2">{stage === "still" ? "No shots to make stills for yet" : stage === "motion" ? "No shots to bring to life yet" : "Nothing to cut yet"}</Heading>
    <p className="text-sm leading-relaxed text-muted">{panels > 0
      ? `Your shot list has ${panels} planned shot${panels === 1 ? "" : "s"}. ${approved ? "It is approved; build them on Board" : "Approve it on Board, then build them"} (planning only, no GPU). Each shot then waits here for ${what}.`
      : `Your shots come from the Board. Accept the Director's shot list there, and each shot waits here for ${what}.`}</p>
    <Button variant="subtle" onClick={onOpenBoard}>Open Board <span aria-hidden>→</span></Button>
  </div></Panel>;
}

/**
 * THE DIRECTOR'S NEXT STEP, ABOVE THE STAGES, BELOW xl (2026-09-27). From xl the Director sits beside the stage;
 * below it the sidebar follows the whole stage, and on a phone its "Next" was ~5,000px down the page. This says the
 * step and what it asks, reads the same program the sidebar and the stage tabs read, and offers the way to its stage
 * and to the whole Director. It runs nothing itself: every action of the step stays on the Director's card.
 */
function DirectorNextBar({ program, stage, onOpenStage, onOpenDirector }: {
  program: DirectorProgram;
  stage: ArtistStage;
  onOpenStage: (stage: ArtistStage) => void;
  onOpenDirector: () => void;
}) {
  const step = program.current;
  const stageLabel = step ? ARTIST_STAGES.find(label => label.toLowerCase() === step.stage) ?? step.stage : null;
  return <section aria-label="Director's next step" data-director-next="" className={cn(panelSurface(2, "selected"), "flex min-w-0 items-center gap-3 px-3 py-2.5 xl:hidden")}>
    <span aria-hidden className="zb-ws-breathe inline-block size-2 shrink-0 self-start rounded-full bg-accent [margin-top:0.3rem]" />
    <div className="min-w-0 flex-1">
      <p className="truncate text-2xs font-semibold uppercase tracking-wider text-accent">{step ? `Next · ${step.label}${step.of ? ` · ${step.of.done}/${step.of.total}` : ""}` : `Director · ${program.done} of ${program.total} steps`}</p>
      <p className="line-clamp-2 text-sm leading-snug">{step ? step.ask : "Every step is done. Watch the cut, or go back to any Shot."}</p>
    </div>
    <div className="flex shrink-0 flex-col items-stretch gap-1 sm:flex-row sm:items-center">
      {step && step.stage !== stage && <Button size="sm" onClick={() => onOpenStage(step.stage)}>Open {stageLabel}</Button>}
      <Button size="sm" variant="ghost" onClick={onOpenDirector}>Director <span aria-hidden>↓</span></Button>
    </div>
  </section>;
}
