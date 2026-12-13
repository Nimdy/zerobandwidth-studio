"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, CONTROL_SURFACE, PINNED_1, PanelTitle } from "@/components/ui/primitives";
import { DirectorChat, type DirectorCompanionActions, type DirectorCompose } from "@/components/director-chat";
import { Modal } from "@/components/ui/overlay";
import { DirectorStepCard, type DirectorAccept } from "@/components/director/director-step-card";
import { DirectorLivePanel, latestPlanningJob } from "@/components/director/director-live-panel";
import { DirectorAvatar } from "@/components/director/director-avatar";
import { directorAvatarForStep, type DirectorAvatarState } from "@/lib/director/director-avatar-state";
import type { PlanningTableReading } from "@/components/director/use-planning-table";
import type { usePlanningActions } from "@/components/director/use-planning-actions";
import { directorAffirmation } from "@/lib/director/affirmation";
import { directorFollowTarget, directorUsesFilmPlanning, type DirectorProgram, type DirectorStep } from "@/lib/director/program";
import { useDirectorConversation } from "@/components/director/use-director-conversation";
import { useLocationAngleReadings } from "@/components/director/use-location-angles";
import { filmAngleLocationIds } from "@/lib/director/film-angle-pictures";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { Character, Project, Shot } from "@/lib/projects/types";
import type { CharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-recipe";
import { filmCardStep, filmStepWords, type FilmCardOnPage } from "@/lib/director/film-next-step";
import { publishFilmCardStep } from "@/components/director/use-film-card-step";
import type { DirectorEditSequenceContext } from "@/lib/director/edit-sequence-types";
import { cn } from "@/lib/utils";

const STAGE_NAME: Record<ArtistStage, string> = {
  brief: "Brief", look: "Look", references: "References", board: "Board", still: "Still", motion: "Motion", edit: "Edit",
};

/**
 * THE DIRECTOR SIDEBAR (#152): one place for the Director on every stage.
 * The walk is read from the project each render; the conversation is the
 * project's persisted Director transcript. The sidebar navigates the
 * workspace and never writes a creative field itself.
 */
export function DirectorSidebar({
  project,
  program,
  characters,
  staleSketchPanelIds,
  managedReferenceEngine,
  planning,
  planningTable,
  stage,
  selectedShot,
  collapsed,
  onCollapsedChange,
  onResetWidth,
  onNavigate,
  onSelectShot,
  onClearSelection,
  onProjectUpdated,
  editingSequence,
  getEditorContext,
  onReviewInEditor,
  companionActions,
  filmCard = null,
  compose = null,
}: {
  project: Project;
  /** The workspace's one reading of the walk; the stage tabs show the same one. */
  program: DirectorProgram;
  characters: readonly Character[];
  staleSketchPanelIds: readonly string[];
  /** This machine's managed-view engine, for the turnaround the step card offers (2026-09-28). */
  managedReferenceEngine: CharacterManagedReferenceEngine;
  /** The workspace's planning actions, shared with the proposals shown on the stage. */
  planning: ReturnType<typeof usePlanningActions>;
  planningTable?: PlanningTableReading;
  stage: ArtistStage;
  selectedShot: Shot | null;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onResetWidth?: () => void;
  onNavigate: (stage: ArtistStage) => void;
  onSelectShot?: (shotId: string) => void;
  onClearSelection: () => void;
  onProjectUpdated: (project: Project) => void;
  editingSequence?: boolean;
  getEditorContext?: () => DirectorEditSequenceContext | null;
  onReviewInEditor?: (context: DirectorEditSequenceContext | null) => void;
  companionActions?: DirectorCompanionActions | null;
  /** The film's next-step card is on the stage with this reading: the conversation then never repeats what the card holds. */
  filmCard?: FilmCardOnPage | null;
  /** Words a page action put in the message box ("Revise with Director"); `at` changes for each press. */
  compose?: DirectorCompose | null;
}) {
  const [follow, setFollow] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const [sidebarHeight, setSidebarHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar || collapsed || editingSequence || typeof window === "undefined") return;
    let frame = 0;
    const radio = document.querySelector<HTMLElement>(".fixed.inset-x-0.bottom-0.z-40.select-none");
    const measure = () => {
      frame = 0;
      const top = Math.max(0, sidebar.getBoundingClientRect().top);
      const rootStyle = getComputedStyle(document.documentElement);
      const transport = rootStyle.getPropertyValue("--transport-h").trim();
      const transportSize = Number.parseFloat(transport);
      const fallback = Number.isFinite(transportSize) ? transportSize * (transport.endsWith("rem") ? Number.parseFloat(rootStyle.fontSize) || 16 : 1) : 40;
      const bottom = Math.min(window.innerHeight, radio?.getBoundingClientRect().top ?? window.innerHeight - fallback);
      const height = Math.max(160, Math.floor(bottom - top - 8));
      setSidebarHeight(current => current === height ? current : height);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (sidebar.parentElement) observer?.observe(sidebar.parentElement);
    if (radio) observer?.observe(radio);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule);
      observer?.disconnect();
    };
  }, [project.id, collapsed, editingSequence]);
  const previous = useRef<DirectorProgram | null>(null);
  const stageRef = useRef(stage);
  stageRef.current = stage;
  useEffect(() => {
    const target = directorFollowTarget(previous.current, program, stageRef.current);
    previous.current = program;
    if (target && follow && stepsOpen && program.current) {
      setMoved(`Moved to ${STAGE_NAME[target]} for ${program.current.label}.`);
      onNavigate(target);
    }
  }, [program, follow, stepsOpen, onNavigate]);

  /* The one card action a typed yes may run; the card says which. */
  const acceptRef = useRef<DirectorAccept | null>(null);
  const onAcceptChange = useCallback((accept: DirectorAccept | null) => { acceptRef.current = accept; }, []);
  const beforeSend = useCallback(async (text: string) => {
    if (editingSequence || directorUsesFilmPlanning(project)) return false;
    const accept = acceptRef.current;
    if (!accept || !directorAffirmation(text)) return false;
    setMoved(`Accepted: ${accept.label}.`);
    await accept.run();
    return true;
  }, [project, editingSequence]);
  const navigate = useCallback((target: ArtistStage) => {
    setMoved(null); setStepsOpen(false); setFollow(false); acceptRef.current = null; onNavigate(target);
  }, [onNavigate]);

  function toggleFollow() {
    setFollow(value => !value);
  }

  function closeSteps() {
    setStepsOpen(false);
    setFollow(false);
    acceptRef.current = null;
  }

  /* ONE COUNT (owner's film, 2026-11-19: "1 of 9 steps done" in this header over a card saying "Step 1 of 7"). A Film's
     header says the card's own step, read the one way the card and the panel read it (`filmCardStep`), on every tab;
     while it is the Editor's companion it counts nothing. */
  const film = directorUsesFilmPlanning(project) && !!planningTable && !editingSequence;
  const conversation = useDirectorConversation(project.id, film, { planning: true });
  /* The header reads planning only, so it reads the early reading while the media bytes are read (`Reading.early`). */
  const planningReading = conversation.snapshot ?? conversation.early;
  const angleReadings = useLocationAngleReadings(film ? filmAngleLocationIds(planningReading?.state.artifacts) : []);
  const filmStep = film ? filmCardStep({ project, snapshot: planningReading, stages: planningTable!.stages, program, tab: stage, angleReadings, build: planningTable!.build }) : null;
  const walk = filmStep
    ? { words: filmStepWords(filmStep), short: `${filmStep.step.number}/${filmStep.step.of}`, share: (filmStep.step.number - 1) / filmStep.step.of }
    : { words: `${program.done} of ${program.total} steps done`, short: `${program.done}/${program.total}`, share: program.done / Math.max(1, program.total) };
  /* The header's own step, published for the Operations Glass Box's NEXT MOVE (FR6): the same words, never a second
     reading. Withdrawn when this panel stops showing it. */
  const publishedWords = filmStep ? filmStepWords(filmStep) : null, publishedTitle = filmStep?.title ?? null, publishedPress = filmStep?.primary?.label ?? null;
  const publishedStep = useRef(filmStep); publishedStep.current = filmStep;
  useEffect(() => {
    publishFilmCardStep(project.id, publishedStep.current);
    return () => publishFilmCardStep(project.id, null);
  }, [project.id, publishedWords, publishedTitle, publishedPress]);

  const planningJob = latestPlanningJob(planningTable?.stages ?? null);
  const historicalPlanning = editingSequence && !!planningTable && !planningTable.error
    && !!planningJob && ["done", "failed", "cancelled"].includes(planningJob.status);
  const [progress, setProgress] = useState<string | null>(null);
  const activity = <DirectorLivePanel project={project} planningTable={planningTable} fixLoop={conversation.snapshot?.state.fixLoop ?? null} onNavigate={navigate} {...(film ? { onProgress: setProgress } : {})} />;
  /* A Film's panel says what is happening in its one Now strip, above the message box; the planner's own panel is under its Details. */
  /* The pass's live block for the Now strip: the same record, without a second Stop or Details (owner, 2026-12-06). */
  const live = film ? <DirectorLivePanel project={project} planningTable={planningTable} fixLoop={conversation.snapshot?.state.fixLoop ?? null} variant="block" compact bare /> : null;
  const filmPanel = film ? { reading: { stages: planningTable!.stages, program, tab: stage, build: planningTable!.build }, activity, progress, live,
    refresh: planningTable!.refresh, navigate: (target: ArtistStage) => { setExpanded(false); navigate(target); }, leave: () => setExpanded(false) } : null;
  const planningActivity = historicalPlanning ? <details className="shrink-0 border-b border-line px-3 py-2">
    <summary className="focusable cursor-pointer text-xs text-muted">Earlier planning activity</summary>
    {activity}
  </details> : activity;

  const jobs = planningTable?.stages?.flatMap(row => row.keys.flatMap(key => key.jobs)) ?? [];
  const active = jobs.find(job => job.status === "running") ?? jobs.find(job => job.status === "queued");
  const working = !!active;
  /* The Director's face (owner, 2026-12-06): at work while a pass runs, else the card's step (waiting on the artist, a problem, or at rest). */
  const face: DirectorAvatarState = active ? active.status === "queued" ? "reading" : "thinking" : directorAvatarForStep(filmStep?.phase);
  if (collapsed && !editingSequence) {
    const activity = active?.status === "queued" ? "Queued" : active ? "Working" : null;
    return <aside id="director" aria-label="Director" className="xl:sticky xl:top-[calc(var(--header-h)_+_0.75rem)] xl:self-start">
      <button type="button" onClick={() => onCollapsedChange(false)} aria-expanded={false}
        aria-label={`Expand Director${active ? `. Planner ${active.status}: ${planningStageName(active.stage)}` : ""}`}
        className={cn(CONTROL_SURFACE, "focusable flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:border-accent/50 xl:h-44 xl:w-12 xl:flex-col xl:justify-center xl:px-0")}>
        <span className="font-medium xl:[writing-mode:vertical-rl]">Director</span>
        <DirectorAvatar state={face} size={28} className="order-first" />
        <span className="text-xs text-muted">{walk.short}</span>
        {activity && <span role="status" className="text-xs text-accent">{activity}</span>}
      </button>
    </aside>;
  }

  const current = program.current;
  /* Sticky UNDER the app header (it hid beneath it at top-4), and never taller than the space above the radio bar. */
  return <aside ref={sidebarRef} id="director" aria-label="Director" style={editingSequence || sidebarHeight === null ? undefined : { height: sidebarHeight }}
    className={cn(PINNED_1, editingSequence ? "flex h-full min-h-0 flex-col overflow-hidden" : "flex min-h-0 flex-col overflow-hidden h-[calc(100dvh_-_var(--header-h)_-_var(--transport-h)_-_1.5rem)] xl:sticky xl:top-[calc(var(--header-h)_+_0.75rem)] xl:self-start")}>
    {editingSequence && collapsed && <button type="button" aria-label="Expand Director" aria-expanded={false} onClick={() => onCollapsedChange(false)}
      className={cn(CONTROL_SURFACE, "focusable flex h-full w-10 items-center justify-center py-3 text-xs font-medium [writing-mode:vertical-rl]")}>Director</button>}
    <div className="flex min-h-0 flex-1 flex-col" style={editingSequence && collapsed ? { display: "none" } : undefined}>
    {/* THE DIRECTOR'S HEADER (2026-11-16): who this is, where the walk is, and the four view controls kept to one quiet
        row. The mark breathes while a planning pass works; the line under the header fills as the steps are done. */}
    <div className="shrink-0 border-b border-line">
      <div className="flex h-12 items-center gap-2.5 px-3">
        <DirectorAvatar state={face} size={32} title={working ? "The Director is working" : undefined} />
        <div className="min-w-0 leading-tight">
          <PanelTitle as="h2">Director</PanelTitle>
          <p data-director-walk="" className="truncate text-2xs text-muted">{editingSequence ? "Editing companion" : working ? `Working · ${walk.words}` : walk.words}</p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {!editingSequence && <Button variant="ghost" size="xs" aria-expanded={stepsOpen} onClick={() => setStepsOpen(true)}>Steps</Button>}
          {onResetWidth && <Button variant="ghost" size="xs" className="hidden xl:inline-flex" aria-label="Reset Director width" title="Reset Director width to normal" onClick={onResetWidth}><span aria-hidden>↺</span></Button>}
          {!editingSequence && <Button variant="ghost" size="xs" aria-label="Expand conversation" onClick={() => setExpanded(true)}>Expand</Button>}
          <Button variant="ghost" size="xs" aria-expanded onClick={() => onCollapsedChange(true)}>Hide</Button>
        </div>
      </div>
      {!editingSequence && <div aria-hidden className="h-0.5 bg-line/60"><div className="h-full bg-linear-to-r from-accent via-brand-violet to-brand-magenta transition-[width] duration-500" style={{ width: `${Math.round(walk.share * 100)}%` }} /></div>}
    </div>

    {!film && (!expanded || editingSequence) && planningActivity}

    <div className="flex min-h-0 flex-1 flex-col">
      {(!expanded || editingSequence) && <DirectorChat showHeader={false} onBeforeSend={beforeSend} project={project} selectedShot={selectedShot} onSelectShot={onSelectShot} onClearSelection={onClearSelection} onProjectUpdated={onProjectUpdated}
        editingSequence={editingSequence} conversationVisible={!editingSequence || !collapsed} getEditorContext={getEditorContext} onReviewInEditor={onReviewInEditor} companionActions={companionActions} filmCard={filmCard} compose={compose} filmPanel={filmPanel} />}
    </div>
    {!editingSequence && stepsOpen && <Modal open onClose={closeSteps} className="max-w-xl!" labelledBy="director-steps-title">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <PanelTitle as="h2" id="director-steps-title">Director steps</PanelTitle><Button size="xs" onClick={closeSteps}>Close steps</Button>
      </header>
      <div className="max-h-[70dvh] space-y-4 overflow-y-auto p-4">
        <section aria-label="Next step" className="space-y-2">
          <DirectorStepCard project={project} program={program} characters={characters} staleSketchPanelIds={staleSketchPanelIds} managedReferenceEngine={managedReferenceEngine}
            stage={stage} planning={planning} onNavigate={navigate} onAcceptChange={onAcceptChange} />
          {moved && <p role="status" className="text-xs text-muted">{moved}</p>}
        </section>
        <Button variant="ghost" size="xs" aria-pressed={follow} onClick={toggleFollow}
          title="Follow stage completion only while these steps are open. Reading the conversation never changes the stage.">{follow ? "Following" : "Follow"}</Button>
        <ol aria-label="All Director steps" className="space-y-1">
          {program.steps.map(step => <StepRow key={step.id} step={step} current={step.id === current?.id} here={step.stage === stage}
            onOpen={() => { navigate(step.stage); closeSteps(); }} />)}
        </ol>
      </div>
    </Modal>}
    {!editingSequence && expanded && <Modal open onClose={() => setExpanded(false)} className="max-w-5xl!" labelledBy="expanded-director-title">
      <div className="flex h-[80dvh] min-h-0 flex-col"><header className="flex items-center justify-between border-b border-line p-4">
        <PanelTitle as="h2" id="expanded-director-title">Director · {project.name}</PanelTitle><Button size="sm" onClick={() => setExpanded(false)}>Return to workspace</Button>
      </header>{!film && planningActivity}
      <div className="min-h-0 flex-1"><DirectorChat showHeader={false} onBeforeSend={beforeSend} project={project} selectedShot={selectedShot} onSelectShot={onSelectShot} onClearSelection={onClearSelection} onProjectUpdated={onProjectUpdated}
        editingSequence={editingSequence} getEditorContext={getEditorContext} onReviewInEditor={onReviewInEditor} companionActions={companionActions} filmCard={filmCard} compose={compose} filmPanel={filmPanel} /></div></div>
    </Modal>}
    </div>
  </aside>;
}

function StepRow({ step, current, here, onOpen }: { step: DirectorStep; current: boolean; here: boolean; onOpen: () => void }) {
  const mark = step.done ? "✓" : current ? "●" : "○";
  return <li>
    <button type="button" onClick={onOpen} aria-current={current ? "step" : undefined}
      className={`focusable flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs ${current ? "bg-accent/10 text-fg" : "text-muted hover:bg-panel-2 hover:text-fg"}`}>
      <span aria-hidden className={step.done ? "text-good" : current ? "text-accent" : ""}>{mark}</span>
      <span className="flex-1">{step.label}{step.of ? ` · ${step.of.done}/${step.of.total}` : ""}</span>
      <span className={here ? "text-accent" : ""}>{STAGE_NAME[step.stage]}</span>
    </button>
  </li>;
}
