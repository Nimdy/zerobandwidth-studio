"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ExportPanel } from "@/components/export-panel";
import { ProjectBrief } from "@/components/project-brief";
import { ProjectRenderQueue } from "@/components/project-render-queue";
import { ProjectSong } from "@/components/project-song";
import { ShotReadinessDot } from "@/components/shot-readiness-dot";
import { StoryboardBuildPanel } from "@/components/storyboard/storyboard-build-panel";
import { StoryboardSheet } from "@/components/storyboard/storyboard-sheet";
import { StoryboardSketchPass } from "@/components/storyboard/storyboard-sketch-pass";
import type { StoryboardSketchPassController } from "@/components/storyboard/use-storyboard-sketch-pass";
import { renderVerbInFlight } from "@/components/render-verbs-watch";
import type { RenderVerbsController } from "@/components/use-render-verbs";
import { TimelineView } from "@/components/timeline-view";
import { Badge, Button, CONTROL_SURFACE, Panel, PANEL_2, panelSurface, Select, Spinner } from "@/components/ui/primitives";
import {
  approveShot,
  fetchProject,
  fetchStoryboardBoard,
  fetchStoryboardPanelSketch,
  renderStoryboardPanel,
  openStoryboardBoard,
  patchProject,
  patchShot,
  refreshStoryboardShots,
  styleAssetUrl,
  updateStoryboardPanel,
  viewUrl,
} from "@/lib/api-client";
import { cn, randomSeed } from "@/lib/utils";
import { characterBaselineReadiness } from "@/lib/projects/character-source";
import type { GuidedStage } from "@/lib/projects/guided-script";
import { shotKeyframeLane } from "@/lib/projects/render-queue-order";
import { STORYBOARD_CAMERA_MOVES, STORYBOARD_SKETCH_ENGINES, storyboardSketchEngineIsHostScoped, storyboardBoardSketchAnchor, storyboardBoardSketchEngine, storyboardBoardStyleContract, storyboardConceptIsWorld, storyboardSourceReadIsPartial, storyboardSourceReadNote, type StoryboardBoardV1, type StoryboardCameraMoveId, type StoryboardPanelV1, type StoryboardSketchEngine, type StoryboardSourceReadV1 } from "@/lib/projects/storyboard-board-types";
import { storyboardNextPanel, storyboardPanelMotionDisplay, storyboardPlannedMoveWords } from "@/lib/projects/planning/director-motion";
import type { StylePick, StylePickSource } from "@/lib/projects/style-picks";
import type { StoryboardCastingCardV1, StoryboardConceptV1, StoryboardTreatmentCardV1 } from "@/lib/projects/storyboard-board-types";
import { castingCardDisplayRef, castingCardPlaceholder } from "@/lib/projects/casting-card-display";
import type { Character, ComfyRef, Location, Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";

/** Library cards the Director put on the table; the worlds it designed live on the board itself. */
export interface StyleCards {
  readonly picks: readonly StylePick[];
  readonly matched: boolean;
  readonly source: StylePickSource;
  readonly all: boolean;
}

/**
 * THE TABLE (#118): the one thing being decided now, and nothing else.
 *
 * Every stage mounts the SAME component the workshop mounts for that job,
 * so there is one implementation of each control and one route behind it.
 * What the table adds is selection: only the stage's piece is on it, with an
 * "open in the workshop" door for the dials it deliberately does not show.
 */
export type WorkshopView = "storyboard" | "shots" | "timeline" | "brief";

export function GuidedTable({
  stage,
  project,
  characters,
  locations,
  busy,
  styleCards,
  drawing,
  castingPending,
  onProjectUpdated,
  onOpenWorkshop,
  onLockStyle,
  onLockConcept,
  onDrawConcepts,
  onDrawProof,
  onCreateOfficial,
  onSaveConcept,
  onSetSketchEngine,
  onUploadSketchAnchor,
  onClearSketchAnchor,
  sketchPass,
  renderVerbs,
}: {
  stage: GuidedStage;
  project: Project;
  characters: readonly Character[];
  /** Places ride with the people so a from-library location card has a picture. */
  locations: readonly Location[];
  /** The face is mid-action; the table's own buttons wait. */
  busy: boolean;
  /** The style cards the Director put on the table (the face owns them; null before any were asked for). */
  styleCards: StyleCards | null;
  onProjectUpdated: (project: Project) => void;
  onOpenWorkshop: (view: WorkshopView, shotId?: string) => void;
  /** A library card on the table becomes the board's look; the face does the writing. */
  onLockStyle: (pick: StylePick) => Promise<void>;
  /** A designed world becomes the board's look; the face does the writing. Never a library entry by itself. */
  onLockConcept: (concept: StoryboardConceptV1) => Promise<void>;
  /** The worlds without a picture get drawn, one receipted Run each, through the concept lane. GPU. */
  onDrawConcepts: () => Promise<void>;
  /** A casting card's proof (#130): one receipted Run on the concept lane; asked again, a fresh seed. GPU. */
  onDrawProof: (cardId: string) => Promise<void>;
  /** Official on the artist's word (#130): the proof becomes a character's headshot source or a location's view. */
  onCreateOfficial: (cardId: string) => Promise<void>;
  /** The artist chooses to keep a world in the style library, later, as its own act. */
  onSaveConcept: (concept: StoryboardConceptV1) => Promise<void>;
  /** HOW THE PANELS ARE DRAWN (2026-09-04): the engine, and the anchor the reference engine draws from. */
  onSetSketchEngine: (engine: StoryboardSketchEngine) => Promise<void>;
  onUploadSketchAnchor: (file: File) => Promise<void>;
  onClearSketchAnchor: () => Promise<void>;
  /** Which concepts are being drawn right now, by id. */
  drawing: readonly string[];
  /** Casting cards with a click in flight: greyed out from the click, before the server answers. */
  castingPending: readonly string[];
  /** The face's sketch pass: the box on the board table renders it, and "sketch them" in the conversation starts it. */
  sketchPass: StoryboardSketchPassController;
  /** The two durable verbs' state (#111), held by the face so a chip and the table's button are one verb. */
  renderVerbs: RenderVerbsController;
}) {
  const board = project.storyboardBoard ?? null;
  const [cutShotId, setCutShotId] = useState<string | null>(null);
  const setBoard = useCallback(
    (next: StoryboardBoardV1) => onProjectUpdated({ ...project, storyboardBoard: next }),
    [onProjectUpdated, project],
  );

  switch (stage.table) {
    case "song":
      return (
        <Panel className="p-4">
          <div className="mb-2 text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The song, and the length</div>
          <ProjectSong project={project} onChanged={onProjectUpdated} />
          <TargetMinutes project={project} onProjectUpdated={onProjectUpdated} />
        </Panel>
      );
    case "style":
      return (
        <StyleTable
          board={board}
          cards={styleCards}
          busy={busy}
          drawing={drawing}
          onSetSketchEngine={onSetSketchEngine}
          onUploadSketchAnchor={onUploadSketchAnchor}
          onClearSketchAnchor={onClearSketchAnchor}
          onLockStyle={onLockStyle}
          onLockConcept={onLockConcept}
          onDrawConcepts={onDrawConcepts}
          onSaveConcept={onSaveConcept}
          onOpenWorkshop={onOpenWorkshop}
        />
      );
    case "brief":
      return <ProjectBrief project={project} onUpdated={onProjectUpdated} />;
    case "refs":
      return (
        <div className="space-y-4">
          {board?.casting && board.casting.length > 0 && (
            <CastingCards cards={board.casting} concepts={board.concepts ?? []} characters={characters} locations={locations} thinking={board.castingThinking ?? null} read={board.castingRead ?? null} busy={busy} drawing={drawing} pending={castingPending} onDrawProof={onDrawProof} onCreateOfficial={onCreateOfficial} />
          )}
          <CastTable project={project} characters={characters} onProjectUpdated={onProjectUpdated} />
        </div>
      );
    case "board":
      if (!board) return <OpenBoard project={project} onProjectUpdated={onProjectUpdated} why="The panels live on the board." />;
      return <BoardTable project={project} board={board} characters={characters} sketchPass={sketchPass} onBoardChanged={setBoard} onOpenWorkshop={onOpenWorkshop} />;
    case "approve":
      if (!board) return <OpenBoard project={project} onProjectUpdated={onProjectUpdated} why="There is no board to approve yet." />;
      return (
        <div className="space-y-4">
          <StoryboardBuildPanel
            projectId={project.id}
            board={board}
            disabled={false}
            onBoardChanged={setBoard}
            onBuilt={() => { /* the spine moves to the images on the next project read */ }}
          />
          <SheetOnTheTable project={project} board={board} characters={characters} onOpenWorkshop={onOpenWorkshop} />
        </div>
      );
    case "keyframes":
      return <StillsTable project={project} verbs={renderVerbs} onProjectUpdated={onProjectUpdated} onOpenWorkshop={onOpenWorkshop} />;
    case "animate":
      return <MotionTable project={project} characters={characters} verbs={renderVerbs} onProjectUpdated={onProjectUpdated} onOpenWorkshop={onOpenWorkshop} />;
    case "cut":
      return (
        <div className="space-y-4">
          <div className="flex justify-end">
            <WorkshopDoor
              view="timeline"
              label="Open cut in Workshop"
              onOpenWorkshop={(view) => onOpenWorkshop(view, cutShotId ?? undefined)}
            />
          </div>
          <TimelineView
            project={project}
            selectedShotId={cutShotId}
            onSelectShot={(shot: Shot) => setCutShotId(shot.id)}
            onProjectUpdated={onProjectUpdated}
            onOpenShot={(shotId) => onOpenWorkshop("shots", shotId)}
          />
          <ExportPanel project={project} onUpdated={onProjectUpdated} />
        </div>
      );
  }
}

/** Proposal results only. The workspace keeps the manual editors and navigation. */
export function GuidedPlanningResults({
  stage, project, characters, locations, busy, styleCards, drawing, castingPending,
  onLockStyle, onLockConcept, onDrawConcepts, onDrawProof, onCreateOfficial, onSaveConcept,
}: Pick<Parameters<typeof GuidedTable>[0],
  "stage" | "project" | "characters" | "locations" | "busy" | "styleCards" | "drawing" | "castingPending"
  | "onLockStyle" | "onLockConcept" | "onDrawConcepts" | "onDrawProof" | "onCreateOfficial" | "onSaveConcept">) {
  const board = project.storyboardBoard;
  if (stage.table === "style") return <div className="space-y-3">
    {board?.treatmentCard && <TreatmentCardOnTheTable card={board.treatmentCard} />}
    <StyleTable board={board ?? null} cards={styleCards} busy={busy} drawing={drawing}
      planningOnly onLockStyle={onLockStyle} onLockConcept={onLockConcept}
      onDrawConcepts={onDrawConcepts} onSaveConcept={onSaveConcept} />
  </div>;
  if (stage.table === "refs" && board?.casting?.length) return <CastingCards
    cards={board.casting} concepts={board.concepts ?? []} characters={characters} locations={locations}
    thinking={board.castingThinking ?? null} read={board.castingRead ?? null} busy={busy} drawing={drawing} pending={castingPending}
    onDrawProof={onDrawProof} onCreateOfficial={onCreateOfficial} />;
  if (stage.table === "board" && board?.treatmentCard) return <TreatmentCardOnTheTable card={board.treatmentCard} />;
  return null;
}

/**
 * THE STYLE CARDS, IN ONE ROW (#118). The owner's correction: the style stage
 * chooses the KIND of picture -- anime, cinema, gouache, a visualisation --
 * and the reference product offers it as cards with pictures, free to pick.
 * The cards are the artist's own style library with their proof pictures;
 * the Director chooses a spread for the piece, or for the words the artist
 * typed, and "show the whole library" lays every card out small. Nothing
 * here renders. Lock it writes the card's tags into the board's look.
 */
function StyleTable({
  board,
  cards,
  busy,
  drawing,
  onLockStyle,
  onLockConcept,
  onDrawConcepts,
  onSaveConcept,
  onSetSketchEngine,
  onUploadSketchAnchor,
  onClearSketchAnchor,
  onOpenWorkshop,
  planningOnly = false,
}: {
  board: StoryboardBoardV1 | null;
  cards: StyleCards | null;
  busy: boolean;
  drawing: readonly string[];
  onLockStyle: (pick: StylePick) => Promise<void>;
  onLockConcept: (concept: StoryboardConceptV1) => Promise<void>;
  onDrawConcepts: () => Promise<void>;
  onSaveConcept: (concept: StoryboardConceptV1) => Promise<void>;
  onOpenWorkshop?: (view: WorkshopView) => void;
  planningOnly?: boolean;
  onSetSketchEngine?: (engine: StoryboardSketchEngine) => Promise<void>;
  onUploadSketchAnchor?: (file: File) => Promise<void>;
  onClearSketchAnchor?: () => Promise<void>;
}) {
  const locked = board?.styleConfirmedCandidate ?? null;
  /* The worlds only: a casting proof (#130) shares the list and belongs on its card, not among the three worlds. */
  const concepts = (board?.concepts ?? []).filter((concept) => storyboardConceptIsWorld(concept));
  if (!cards && concepts.length > 0) {
    return (
      <ConceptsTable
        concepts={concepts}
        locked={locked}
        busy={busy}
        drawing={drawing}
        onLockConcept={onLockConcept}
        onDrawConcepts={onDrawConcepts}
        onSaveConcept={onSaveConcept}
        onOpenWorkshop={onOpenWorkshop}
        planningOnly={planningOnly}
      />
    );
  }
  if (!cards && locked && board) {
    /*
     * THE LOOK THE DIRECTOR ALREADY HAS (2026-09-02). When the piece was set up
     * from a pasted treatment the look is designed before the artist reaches
     * this stage, and a table that said "describe the style you want" here
     * read as the Director having no idea what was going on. So the locked
     * look is shown block by block, the way a designed world is shown.
     */
    const contract = storyboardBoardStyleContract(board);
    const blocks: [string, string][] = contract
      ? [["World", contract.world], ["Staging", contract.staging], ["Light", contract.light], ["Film look", contract.filmLook], ["Tags", contract.tags]]
      : [];
    return (
      <Panel className="p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The look</span>
          <Badge tone="good">{locked}</Badge>
          <span className="ml-auto text-2xs text-muted">in use; describe another and the Director designs three</span>
        </div>
        <dl className="grid gap-2 text-xs">
          {blocks.filter(([, text]) => text.trim().length > 0).map(([label, text]) => (
            <div key={label} className="grid grid-cols-[84px_1fr] gap-2">
              <dt className="text-2xs font-semibold uppercase tracking-wider text-muted">{label}</dt>
              <dd className="m-0 leading-relaxed text-fg">{text}</dd>
            </div>
          ))}
        </dl>
        {!planningOnly && onSetSketchEngine && onUploadSketchAnchor && onClearSketchAnchor && <SketchEngineCard board={board} busy={busy} onSetSketchEngine={onSetSketchEngine} onUploadSketchAnchor={onUploadSketchAnchor} onClearSketchAnchor={onClearSketchAnchor} />}
      </Panel>
    );
  }
  if (!cards || cards.picks.length === 0) {
    return (
      <Panel className="p-4">
        <p className="text-xs text-muted">
          {cards
            ? "Your library has no style with a picture yet. The style playground makes one."
            : "Describe the style you want, or ask the Director to pick from the brief, and the cards land here side by side with their pictures."}
        </p>
      </Panel>
    );
  }
  const small = cards.all;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">
          {cards.all ? `The whole library, ${cards.picks.length} cards` : "Three styles"}
        </span>
        {!cards.all && !cards.matched && <Badge tone="warm">not matched to the piece; ask again or describe one</Badge>}
        {locked && <Badge tone="good">locked: {locked}</Badge>}
        {!planningOnly && onOpenWorkshop && <span className="ml-auto"><WorkshopDoor view="storyboard" label="Every style dial, in the workshop" onOpenWorkshop={onOpenWorkshop} /></span>}
      </div>
      <div className={`grid gap-3 ${small ? "grid-cols-3 md:grid-cols-4 xl:grid-cols-6" : "md:grid-cols-3"}`}>
        {cards.picks.map((pick) => {
          const isLocked = locked === pick.name;
          return (
            <article key={pick.id} className={cn(panelSurface(2, isLocked ? "good" : "default"), "flex min-w-0 flex-col overflow-hidden")}>
              <div className="relative aspect-video w-full bg-black">
                {pick.proof ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={styleAssetUrl(pick.proof)} alt={pick.name} className="h-full w-full object-cover" />
                ) : (
                  <span className="grid h-full place-items-center text-3xs uppercase tracking-[0.2em] text-muted">no picture yet</span>
                )}
                <span className="absolute left-1 top-1 rounded bg-panel/90 px-1 py-0.5 text-3xs uppercase tracking-wider text-muted">{pick.kind}</span>
              </div>
              <div className={`flex flex-1 flex-col gap-1 ${small ? "px-2 py-1.5" : "px-3 py-2"}`}>
                <div className="flex items-center gap-2">
                  <span className={`truncate font-semibold text-fg ${small ? "text-meta" : "text-sm"}`}>{pick.name}</span>
                  {isLocked && <Badge tone="good">locked</Badge>}
                </div>
                {!small && (
                  <>
                    <p className="line-clamp-2 text-meta leading-relaxed text-muted">{pick.tags.slice(0, 5).join(" · ")}</p>
                    <p className="line-clamp-2 text-2xs leading-relaxed text-fg/75">{pick.styleTags.slice(0, 4).join(" · ")}</p>
                  </>
                )}
                <div className="mt-auto flex justify-end pt-1">
                  <Button
                    variant={isLocked ? "subtle" : "primary"}
                    size="sm"
                    disabled={busy || isLocked}
                    onClick={() => void onLockStyle(pick)}
                    title="Use these words as the project look for planning. Still instructions remain explicitly reviewed in Still."
                  >
                    {isLocked ? "Locked" : "Lock it"}
                  </Button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

/**
 * THREE WORLDS, DESIGNED FOR THIS PIECE (#118), in one row and readable.
 *
 * The Director's creative thinking, on the board, in the four blocks the
 * image lane composes -- Tags, Target, Design, Style -- with its reasoning
 * shown, so the artist can argue with it. Draw the three draws each world
 * from its own blocks through the concept lane, one receipted Run each, on
 * the artist's word. Use it makes a world the board's look. Save to library
 * is the separate, later act the owner asked for: a world is never a style
 * entry until the artist says so.
 */
function ConceptsTable({
  concepts,
  locked,
  busy,
  drawing,
  onLockConcept,
  onDrawConcepts,
  onSaveConcept,
  onOpenWorkshop,
  planningOnly = false,
}: {
  concepts: readonly StoryboardConceptV1[];
  locked: string | null;
  busy: boolean;
  drawing: readonly string[];
  onLockConcept: (concept: StoryboardConceptV1) => Promise<void>;
  onDrawConcepts: () => Promise<void>;
  onSaveConcept: (concept: StoryboardConceptV1) => Promise<void>;
  onOpenWorkshop?: (view: WorkshopView) => void;
  planningOnly?: boolean;
}) {
  const undrawn = concepts.filter((concept) => !concept.art && !drawing.includes(concept.id)).length;
  const words = concepts[0]?.words ?? "";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Three worlds, designed for this piece</span>
        {words && <Badge tone="neutral">from: {words.slice(0, 60)}{words.length > 60 ? "…" : ""}</Badge>}
        <SourceReadBadge read={concepts[0]?.sourceRead ?? null} what="the source" />
        {locked && <Badge tone="good">locked: {locked}</Badge>}
        <span className="ml-auto flex items-center gap-2">
          {undrawn > 0 && (
            <Button
              variant="primary"
              size="sm"
              disabled={busy || drawing.length > 0}
              onClick={() => void onDrawConcepts()}
              title="Each world is drawn once from its own four blocks, a receipted Run each; about eight seconds a picture warm, the first pays the load"
            >
              {drawing.length > 0 ? <Spinner /> : null} Draw the {undrawn === 3 ? "three" : undrawn === 1 ? "last one" : String(undrawn)}
            </Button>
          )}
          {!planningOnly && onOpenWorkshop && <WorkshopDoor view="storyboard" label="Every style dial, in the workshop" onOpenWorkshop={onOpenWorkshop} />}
        </span>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {concepts.map((concept) => {
          const isLocked = locked === concept.title;
          const isDrawing = drawing.includes(concept.id) || concept.artRunId !== null;
          return (
            <article key={concept.id} className={cn(panelSurface(2, isLocked ? "good" : "default"), "flex min-w-0 flex-col overflow-hidden")}>
              <div className="relative aspect-video w-full bg-black">
                {concept.art ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={viewUrl(concept.art.ref)} alt={concept.title} className="h-full w-full object-cover" />
                ) : (
                  <span className="grid h-full place-items-center px-4 text-center text-3xs uppercase tracking-[0.2em] text-muted">
                    {isDrawing ? "drawing…" : concept.renderError ? concept.renderError : "not drawn yet"}
                  </span>
                )}
                <span className="absolute left-1 top-1 rounded bg-panel/90 px-1 py-0.5 text-3xs uppercase tracking-wider text-muted">
                  {concept.angle.split(",")[0].slice(0, 28)}
                </span>
              </div>
              <div className="flex flex-1 flex-col gap-1.5 px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-fg">{concept.title}</span>
                  {isLocked && <Badge tone="good">in use</Badge>}
                </div>
                {concept.thinking && (
                  <p className="line-clamp-2 text-2xs italic leading-relaxed text-muted" title={concept.thinking}>{concept.thinking}</p>
                )}
                <ConceptBlock label="Tags" text={concept.tags.join(", ")} />
                <ConceptBlock label="Target" text={concept.target.join(", ")} />
                <ConceptBlock label="Design" text={concept.design} lines={4} />
                <ConceptBlock label="Style" text={concept.style.join(", ")} lines={2} />
                <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onSaveConcept(concept)}
                    className="focusable rounded-md border border-line px-2 py-1 text-2xs text-muted hover:border-accent/50 hover:text-fg disabled:opacity-40"
                    title="Keep this world in your style library, with its picture as the proof. Your choice, never automatic."
                  >
                    Save to library
                  </button>
                  <Button
                    variant={isLocked ? "subtle" : "primary"}
                    size="sm"
                    disabled={busy || isLocked}
                    onClick={() => void onLockConcept(concept)}
                    title="Use this world as the project look for planning. Still instructions remain explicitly reviewed in Still."
                  >
                    {isLocked ? "In use" : "Use it"}
                  </Button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

function ConceptBlock({ label, text, lines = 2 }: { label: string; text: string; lines?: number }) {
  const clamp = lines >= 7 ? "line-clamp-[7]" : lines >= 4 ? "line-clamp-4" : "line-clamp-2";
  return (
    <div className="text-2xs leading-relaxed">
      <span className="font-mono text-3xs uppercase tracking-wider text-accent">[{label}] </span>
      <span className={`${clamp} text-fg/85`} title={text}>{text}</span>
    </div>
  );
}

function WorkshopDoor({ view, label, onOpenWorkshop }: { view: WorkshopView; label: string; onOpenWorkshop: (view: WorkshopView) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpenWorkshop(view)}
      className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:border-accent/50 hover:text-fg"
      title="Every dial, on the workshop's tabs"
    >
      {label} ↗
    </button>
  );
}

function OpenBoard({ project, onProjectUpdated, why }: { project: Project; onProjectUpdated: (project: Project) => void; why: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Panel className="space-y-2 p-4">
      <p className="text-xs text-muted">{why} Open it and we carry on.</p>
      {error && <p className="text-meta text-danger">{error}</p>}
      <Button
        variant="primary"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const board = await openStoryboardBoard(project.id, project.songTitle?.trim() || project.name);
            onProjectUpdated({ ...project, storyboardBoard: board });
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : "The board did not open.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Spinner /> : null} Open the board
      </Button>
    </Panel>
  );
}

/**
 * THE CASTING CARDS (#130): the people the piece names and the places it
 * needs, as the Director proposed them under the locked look. Read-only
 * here; proofs and official records are chips in the conversation, on the
 * artist's word.
 */
function CastingCards({
  cards,
  concepts,
  characters,
  locations,
  thinking,
  read,
  busy,
  drawing,
  pending,
  onDrawProof,
  onCreateOfficial,
}: {
  cards: readonly StoryboardCastingCardV1[];
  concepts: readonly StoryboardConceptV1[];
  characters: readonly Character[];
  locations: readonly Location[];
  thinking: string | null;
  /** How much of the treatment the cards were read from (#151); null before it was recorded. */
  read: StoryboardSourceReadV1 | null;
  busy: boolean;
  drawing: readonly string[];
  /** Cards whose click is in flight: greyed out from the click itself, not from the answer. */
  pending: readonly string[];
  onDrawProof: (cardId: string) => Promise<void>;
  onCreateOfficial: (cardId: string) => Promise<void>;
}) {
  const live = cards.filter((card) => card.status !== "dropped");
  const people = live.filter((card) => card.kind === "character");
  const places = live.filter((card) => card.kind === "place");
  const proofOf = (card: StoryboardCastingCardV1) => (card.proofConceptId ? concepts.find((concept) => concept.id === card.proofConceptId) ?? null : null);
  const group = (label: string, list: readonly StoryboardCastingCardV1[]) => list.length === 0 ? null : (
    <div className="space-y-2">
      <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">{label}</span>
      <div className="grid gap-2 sm:grid-cols-2">
        {list.map((card) => {
          const proof = proofOf(card);
          const isDrawing = pending.includes(card.id) || (proof !== null && (drawing.includes(proof.id) || proof.artRunId !== null));
          const display = castingCardDisplayRef(card, { concepts, characters, locations });
          return (
            <div key={card.id} className="flex flex-col gap-1 overflow-hidden rounded-md border border-line">
              <div className="relative aspect-video w-full bg-black">
                {display ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={viewUrl(display)} alt={card.name} className="h-full w-full object-cover" />
                ) : (
                  <span className="grid h-full place-items-center px-4 text-center text-3xs uppercase tracking-[0.2em] text-muted">
                    {castingCardPlaceholder(card, { drawing: isDrawing, proofError: proof?.renderError ?? null })}
                  </span>
                )}
              </div>
              <div className="space-y-1 p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-fg">{card.name}</span>
                  {card.officialId ? <Badge tone="good">official</Badge> : proof?.art ? <Badge tone="warm">proof drawn</Badge> : <Badge tone="neutral">proposed</Badge>}
                  <span className="ml-auto flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant={proof?.art ? "subtle" : "primary"}
                      disabled={busy || isDrawing || card.officialId !== null}
                      onClick={() => void onDrawProof(card.id)}
                      title="One picture of this card on the concept lane, in the locked look; a receipted Run through the guardian. Again draws it with a fresh seed."
                    >
                      {isDrawing ? <Spinner /> : null} {proof?.art ? "Draw again" : "Draw a proof"}
                    </Button>
                    {proof?.art && card.officialId === null && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy || isDrawing}
                        onClick={() => void onCreateOfficial(card.id)}
                        title={card.kind === "character"
                          ? "Creates the character in the canvas with this proof as its headshot, selected and hashed as its source. Choose the reference explicitly in Still. Your word; never automatic."
                          : "Creates the location with this proof as its establishing view. Your word; never automatic."}
                      >
                        Create it officially
                      </Button>
                    )}
                  </span>
                </div>
                <p className="text-meta leading-snug text-fg/90">{card.role}</p>
                <p className="text-meta leading-snug text-muted">{card.description}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
  return (
    <Panel className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The Director's cast and places</span>
        <Badge tone="good">under the locked look</Badge>
        <SourceReadBadge read={read} what="the treatment" />
      </div>
      {group("People", people)}
      {group("Places", places)}
      {thinking && <p className="text-meta italic leading-snug text-muted">{thinking}</p>}
    </Panel>
  );
}

function CastTable({ project, characters, onProjectUpdated }: { project: Project; characters: readonly Character[]; onProjectUpdated: (project: Project) => void }) {
  const ready = characters.filter((character) => characterBaselineReadiness(character).ready);
  const notReady = characters.filter((character) => !characterBaselineReadiness(character).ready);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uncast = project.castPolicy === "none";
  async function setPolicy(policy: "none" | "single") {
    setBusy(true);
    setError(null);
    try {
      onProjectUpdated(await patchProject(project.id, { castPolicy: policy }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not save.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Who is in it</span>
        {uncast ? <Badge tone="neutral">nobody appears</Badge> : <Badge tone={ready.length > 0 ? "good" : "warm"}>{ready.length} ready</Badge>}
        <Link href="/characters" className="focusable ml-auto rounded-md border border-line px-2.5 py-1 text-meta text-fg hover:border-accent/50" title="Make or finish a character">
          Character studio ↗
        </Link>
      </div>
      {ready.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {ready.map((character) => (
            <li key={character.id} className={cn(PANEL_2, "flex items-center gap-2 px-2 py-1 text-xs")}>
              {character.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={viewUrl(character.image)} alt="" className="h-8 w-8 rounded object-cover" />
              )}
              {character.name}
            </li>
          ))}
        </ul>
      )}
      {notReady.length > 0 && (
        <p className="text-meta text-muted">
          Not ready yet: {notReady.map((character) => character.name).join(", ")}. A confirmed source image makes them castable.
        </p>
      )}
      {error && <p className="text-meta text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {uncast ? (
          <Button size="sm" disabled={busy} onClick={() => void setPolicy("single")}>
            {busy ? <Spinner /> : null} Someone does appear
          </Button>
        ) : (
          <Button size="sm" disabled={busy} onClick={() => void setPolicy("none")} title="No person in any shot; the piece is places, weather and light">
            {busy ? <Spinner /> : null} Nobody appears in this piece
          </Button>
        )}
      </div>
    </Panel>
  );
}

function TargetMinutes({ project, onProjectUpdated }: { project: Project; onProjectUpdated: (project: Project) => void }) {
  const [minutes, setMinutes] = useState(project.targetDurationSeconds ? String(Math.round(project.targetDurationSeconds / 60)) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (project.song) return null;
  async function save() {
    const value = Number(minutes);
    if (!Number.isFinite(value) || value <= 0) return;
    setBusy(true);
    setError(null);
    try {
      onProjectUpdated(await patchProject(project.id, { targetDurationSeconds: Math.round(value * 60) }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not save.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
      <span>Or, without a song, how many minutes?</span>
      <input
        type="number"
        min={1}
        max={20}
        step={1}
        value={minutes}
        aria-label="Target length in minutes"
        onChange={(event) => setMinutes(event.target.value)}
        className={cn(CONTROL_SURFACE, "focusable w-20 px-2 py-1 text-xs text-fg")}
      />
      <Button size="sm" disabled={busy || !minutes} onClick={() => void save()}>{busy ? <Spinner /> : null} Set the length</Button>
      {error && <span className="text-danger">{error}</span>}
    </div>
  );
}

function BoardTable({
  project,
  board,
  characters,
  sketchPass,
  onBoardChanged,
  onOpenWorkshop,
}: {
  project: Project;
  board: StoryboardBoardV1;
  characters: readonly Character[];
  /** Held by the face, which reads the stale set and starts the pass from the conversation too. */
  sketchPass: StoryboardSketchPassController;
  onBoardChanged: (board: StoryboardBoardV1) => void;
  onOpenWorkshop: (view: WorkshopView) => void;
}) {
  return (
    <div className="space-y-4">
      {board.treatmentCard && <TreatmentCardOnTheTable card={board.treatmentCard} />}
      {board.panels.length === 0 ? (
        <p className="rounded-md border border-dashed border-line px-3 py-6 text-center text-xs text-muted">
          {board.treatmentCard
            ? "No panels yet. Pick a size in the conversation and the Director writes the scenes from the card."
            : "No panels yet. Pick a size in the conversation and the Director writes the board from the brief."}
        </p>
      ) : (
        <StoryboardSketchPass projectId={project.id} board={board} staleIds={[]} disabled={false} onBoardChanged={onBoardChanged} controller={sketchPass} />
      )}
      <SheetOnTheTable project={project} board={board} characters={characters} onOpenWorkshop={onOpenWorkshop} />
    </div>
  );
}

/**
 * THE TREATMENT CARD (2026-09-02): the treatment read back as a logline, the
 * four frames the piece hangs on, the arc by movement and the palette with
 * roles. Read-only here; the conversation writes it and the workshop edits
 * the panels it becomes.
 */
/**
 * HOW MUCH THE PASS READ (#151). A treatment can be longer than a planning
 * pass reads, and a card, a world or a casting set drawn from its first 6,000
 * characters has to say so wherever it is shown -- in warm when the pass
 * stopped short, so the artist knows the rest never reached the Director.
 */
function SourceReadBadge({ read, what }: { read: StoryboardSourceReadV1 | null; what: string }) {
  const note = storyboardSourceReadNote(read);
  if (!note) return null;
  return storyboardSourceReadIsPartial(read)
    ? <span title={`The Director read only the start of ${what}, cut at a sentence. Shorten it, or put what matters most first, and ask again to have the rest read.`}><Badge tone="warm">{note} of {what}</Badge></span>
    : <Badge tone="neutral">{note} of {what}</Badge>;
}

function TreatmentCardOnTheTable({ card }: { card: StoryboardTreatmentCardV1 }) {
  const clock = (seconds: number | null) => {
    if (seconds === null) return null;
    const whole = Math.round(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  };
  return (
    <Panel className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The card</span>
        <Badge tone="good">read from the treatment</Badge>
        <SourceReadBadge read={card.sourceRead ?? null} what="the treatment" />
      </div>
      <p className="text-sm leading-snug text-fg">{card.logline}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {card.frames.map((frame, index) => (
          <div key={`${index}-${frame.title}`} className="rounded-md border border-line p-2">
            <div className="text-2xs font-semibold uppercase tracking-[0.12em] text-muted">Frame {index + 1} · {frame.title}</div>
            <p className="mt-1 text-meta leading-snug text-fg/90">{frame.picture}</p>
          </div>
        ))}
      </div>
      <ol className="flex flex-wrap gap-x-3 gap-y-1 text-meta text-fg/90">
        {card.arc.map((beat, index) => (
          <li key={`${index}-${beat.movement}`} className="flex items-baseline gap-1">
            <span className="font-semibold">{index + 1}. {beat.movement}</span>
            {clock(beat.seconds) && <span className="tabular-nums text-muted">{clock(beat.seconds)}</span>}
            <span className="text-muted">— {beat.emotion}</span>
          </li>
        ))}
      </ol>
      <ul className="flex flex-wrap gap-2 text-meta">
        {card.palette.map((entry) => (
          <li key={entry.hex} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1">
            <span aria-hidden className="inline-block h-3.5 w-3.5 rounded-sm border border-line" style={{ backgroundColor: entry.hex }} />
            <span className="tabular-nums text-muted">{entry.hex}</span>
            <span className="text-fg/90">{entry.role}</span>
          </li>
        ))}
      </ul>
      {card.thinking && <p className="text-meta italic leading-snug text-muted">{card.thinking}</p>}
    </Panel>
  );
}

function SheetOnTheTable({
  project,
  board,
  characters,
  onOpenWorkshop,
}: {
  project: Project;
  board: StoryboardBoardV1;
  characters: readonly Character[];
  onOpenWorkshop: (view: WorkshopView) => void;
}) {
  if (board.panels.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The sheet</span>
        <a
          href={`/projects/${encodeURIComponent(project.id)}/storyboard-sheet`}
          target="_blank"
          rel="noreferrer"
          className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-fg hover:border-accent/50"
        >
          Print it ↗
        </a>
        <span className="ml-auto"><WorkshopDoor view="storyboard" label="Edit the panels in the workshop" onOpenWorkshop={onOpenWorkshop} /></span>
      </div>
      <StoryboardSheet
        project={project}
        board={board}
        characters={characters.map((character) => ({ id: character.id, name: character.name }))}
      />
    </div>
  );
}

function shotName(shot: Shot, shots: readonly Shot[]): string {
  return shot.label || `Shot ${shotNumber(shot, shots)}`;
}

/**
 * THE STILLS (#111, #108): every shot's real image, at final resolution.
 *
 * One verb for all of them and one per shot. The picture opens full size in
 * the lightbox every library surface uses (the `data-zoom` door in the root
 * layout), with the arrows stepping through every still on the page, which
 * is how a set is judged. Regenerate re-rolls the shot's seed and uses the
 * shared current still picker: the same seed on the same source and words is the same
 * picture, so a regenerate that kept it would be a button that did nothing.
 * A shot without a still shows its sketch, greyed, and says so.
 */
/**
 * WHERE A STILL CAME FROM (2026-09-03). The owner: "when we render the official
 * keyframe also keep the sketch to compare them so the user is reminded what
 * was used and, if needed to redo the animate, they can choose to redo the
 * sketch and then the official keyframe." The shot's `keyframeSketch` is the
 * sketch the still was made from, server-set by the sketch lane. Against the
 * panel's current art it reads one of four ways.
 */
type StillLineage =
  | { kind: "from-sketch"; sketch: ComfyRef }
  | { kind: "sketch-changed"; sketch: ComfyRef; current: ComfyRef }
  | { kind: "other"; sketch: ComfyRef | null }
  | { kind: "none"; sketch: ComfyRef | null };

function stillLineage(shot: Shot, panel: StoryboardPanelV1 | null): StillLineage {
  const current = panel?.art?.ref ?? null;
  if (!shot.keyframe) return { kind: "none", sketch: current };
  const made = shot.keyframeSketch ?? null;
  // A missing drawing link does not tell us whether the still was uploaded,
  // text-generated or conditioned on a character image. Its Run carries that.
  if (!made) return { kind: "other", sketch: current };
  if (panel?.art && (panel.art.runId ?? null) !== made.runId) return { kind: "sketch-changed", sketch: made.ref, current: panel.art.ref };
  return { kind: "from-sketch", sketch: made.ref };
}

function StillsTable({
  project,
  verbs,
  onProjectUpdated,
  onOpenWorkshop,
}: {
  project: Project;
  verbs: RenderVerbsController;
  onProjectUpdated: (project: Project) => void;
  onOpenWorkshop: (view: WorkshopView, shotId?: string) => void;
}) {
  const shots = [...project.shots].sort((a, b) => a.index - b.index);
  const panels = new Map((project.storyboardBoard?.panels ?? []).map((panel) => [panel.id, panel]));
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [staleStillIds, setStaleStillIds] = useState<readonly string[]>([]);
  const boardUpdatedAt = project.storyboardBoard?.updatedAt ?? null;
  useEffect(() => {
    let live = true;
    void fetchStoryboardBoard(project.id)
      .then(({ staleStillShotIds }) => { if (live) setStaleStillIds(staleStillShotIds); })
      .catch(() => { /* a stale badge is advisory */ });
    return () => { live = false; };
  }, [project.id, project.updatedAt, boardUpdatedAt]);
  /**
   * REDO THE SKETCH: a new seed on the panel, the sketch lane once, and the
   * board re-read so the still's lineage reads "sketch changed" until the
   * still is remade from it. One panel, one Run, the same route the sketch
   * pass uses.
   */
  async function redoSketch(shot: Shot, panel: StoryboardPanelV1) {
    setWorking(shot.id);
    setError(null);
    try {
      await updateStoryboardPanel(project.id, panel.id, { seed: randomSeed() });
      const admitted = await renderStoryboardPanel(project.id, panel.id);
      const runId = admitted.runId ?? null;
      const deadline = Date.now() + 240_000;
      while (runId && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        const projection = await fetchStoryboardPanelSketch(project.id, panel.id).catch(() => null);
        if (!projection) continue;
        if (projection.phase === "failed") throw new Error(projection.error ?? "the sketch failed");
        if (projection.panel?.art?.runId === runId) break;
      }
      onProjectUpdated(await fetchProject(project.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work.");
    } finally {
      setWorking(null);
    }
  }
  if (shots.length === 0) {
    return <p className="rounded-md border border-dashed border-line px-3 py-6 text-center text-xs text-muted">No shots yet. Approve and build the board first.</p>;
  }
  async function makeStill(shot: Shot) {
    setWorking(shot.id);
    setError(null);
    try {
      if (shot.keyframe) {
        const { project: next } = await patchShot(project.id, shot.id, { seed: randomSeed() });
        if (next) onProjectUpdated(next);
      }
      const result = await verbs.run("keyframes", [shot.id]);
      if (result && result.refused.length > 0) setError(result.refused.join(" "));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work.");
    } finally {
      setWorking(null);
    }
  }
  return (
    <div className="space-y-3">
      <ProjectRenderQueue project={project} onProjectUpdated={onProjectUpdated} only="keyframes" controller={verbs} />
      <div className="flex items-center gap-2">
        <span className="text-2xs text-muted">Click a still to see it full size; arrows step through them.</span>
        <span className="ml-auto"><WorkshopDoor view="shots" label="Every dial, in the workshop" onOpenWorkshop={onOpenWorkshop} /></span>
      </div>
      {error && <p className="text-meta text-danger">{error}</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {shots.map((shot) => {
          const panel = shot.storyboardPanelId ? panels.get(shot.storyboardPanelId) ?? null : null;
          const lineage = stillLineage(shot, panel);
          const sketch = lineage.sketch;
          const nextStillLane = shotKeyframeLane(project, shot);
          const inFlight = renderVerbInFlight(project, verbs.watch, shot.id);
          const busy = verbs.busy !== null || working === shot.id || inFlight;
          return (
            <div key={shot.id} className={cn(PANEL_2, "overflow-hidden")}>
              <div className="relative aspect-video w-full bg-black">
                {shot.keyframe ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={viewUrl(shot.keyframe)} alt={`${shotNumber(shot, project.shots)} · ${shotName(shot, project.shots)}`} data-zoom className="h-full w-full cursor-zoom-in object-cover" />
                ) : sketch ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={viewUrl(sketch)} alt={`sketch of ${shotName(shot, project.shots)}`} className="h-full w-full object-cover opacity-60 grayscale" />
                ) : (
                  <span className="grid h-full place-items-center text-3xs uppercase tracking-[0.2em] text-muted">no image</span>
                )}
                {!shot.keyframe && sketch && !inFlight && <span className="absolute left-1 top-1 rounded bg-panel/90 px-1 text-3xs uppercase tracking-wider text-muted">sketch</span>}
                {inFlight && <span className="absolute left-1 top-1 flex items-center gap-1 rounded bg-panel/90 px-1 text-3xs uppercase tracking-wider text-accent"><Spinner /> drawing</span>}
              </div>
              {/* THE SKETCH BESIDE THE STILL: what was used, and whether it has moved since. */}
              {shot.keyframe && sketch && (
                <div className="flex items-center gap-2 border-t border-line/60 px-1.5 py-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={viewUrl(sketch)} alt={`${lineage.kind === "other" ? "panel drawing for" : "sketch used for"} ${shotName(shot, project.shots)}`} data-zoom className="h-8 w-14 cursor-zoom-in rounded-sm object-cover opacity-80" />
                  {lineage.kind === "from-sketch" && <span className="text-3xs uppercase tracking-wider text-muted">from this sketch</span>}
                  {lineage.kind === "sketch-changed" && <Badge tone="warm">sketch changed since; remake the still</Badge>}
                  {staleStillIds.includes(shot.id) && lineage.kind !== "sketch-changed" && (
                    <Badge tone="warm">still words moved; remake the still</Badge>
                  )}
                  {lineage.kind === "other" && <span className="text-3xs uppercase tracking-wider text-muted">Current still</span>}
                </div>
              )}
              <div className="flex items-center gap-1.5 px-1.5 py-1">
                <span className="truncate text-2xs text-fg">{shotNumber(shot, project.shots)} · {shotName(shot, project.shots)}</span>
                <span className="ml-auto"><ShotReadinessDot project={project} shot={shot} withLabel={false} /></span>
              </div>
              <div className="flex flex-wrap items-center gap-1 px-1.5 pb-1.5">
                <Button size="sm" disabled={busy} onClick={() => void makeStill(shot)}>
                  {working === shot.id ? <Spinner /> : null} {shot.keyframe ? "Remake reviewed still" : "Make reviewed still"}
                </Button>
                {panel && (
                  <Button size="sm" variant="ghost" disabled={busy} title="A new seed on the panel and the sketch drawn again; then remake the still from it" onClick={() => void redoSketch(shot, panel)}>
                    Redo sketch
                  </Button>
                )}
                <button type="button" className="focusable ml-auto text-2xs text-muted hover:text-fg" onClick={() => onOpenWorkshop("shots", shot.id)}>
                  workshop
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * THE MOTION (#111, #108): every shot's clip, from its still and its camera.
 *
 * The owner: "there is no way to change the motion camera if needed." The
 * camera is the PANEL's (one owner per concept, #49), and a shot's clip text
 * derives from it at build time. So the camera select and the motion line
 * here write the panel through its own route, then refresh THAT shot from
 * the board -- the same refresh the Director offers for a look locked after
 * the build -- and the clip that is made next carries the new move. The
 * kept still does not change: a camera is motion, not composition.
 *
 * EXCEPT ON A DIRECTOR PANEL whose words are still the Director's: its clip
 * is written from the plan, so a camera or motion line written to the panel
 * reaches nothing. There the select shows the planned move and the motion
 * line shows the plan's clip words, both read-only (2026-09-25).
 */
function MotionTable({
  project,
  characters = [],
  verbs,
  onProjectUpdated,
  onOpenWorkshop,
}: {
  project: Project;
  /** The library, whose names the build keeps out of clip text. */
  characters?: readonly Pick<Character, "name">[];
  verbs: RenderVerbsController;
  onProjectUpdated: (project: Project) => void;
  onOpenWorkshop: (view: WorkshopView, shotId?: string) => void;
}) {
  const shots = [...project.shots].sort((a, b) => a.index - b.index);
  const panels = new Map((project.storyboardBoard?.panels ?? []).map((panel) => [panel.id, panel]));
  const motionNames = characters.map((character) => character.name);
  const [working, setWorking] = useState<string | null>(null);
  const [motionDraft, setMotionDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  if (shots.length === 0) {
    return <p className="rounded-md border border-dashed border-line px-3 py-6 text-center text-xs text-muted">No shots yet. Approve and build the board first.</p>;
  }
  async function guarded(shotId: string, work: () => Promise<void>) {
    setWorking(shotId);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work.");
    } finally {
      setWorking(null);
    }
  }
  /** The panel is the owner of the camera and the motion line; the shot follows it through the board refresh. */
  async function writePanel(shot: Shot, panelId: string, patch: { camera?: StoryboardCameraMoveId; motion?: string }) {
    await updateStoryboardPanel(project.id, panelId, patch);
    const refreshed = await refreshStoryboardShots(project.id, [shot.id]);
    onProjectUpdated(await fetchProject(project.id));
    if (refreshed.refused.length > 0) setError(refreshed.refused.map((entry) => `${entry.label}: ${entry.reason}`).join(" "));
  }
  return (
    <div className="space-y-3">
      <ProjectRenderQueue project={project} onProjectUpdated={onProjectUpdated} only="clips" controller={verbs} />
      <div className="flex items-center gap-2">
        <span className="text-2xs text-muted">Change a camera and the shot follows before it moves. Keep the take you like.</span>
        <span className="ml-auto"><WorkshopDoor view="shots" label="Every dial, in the workshop" onOpenWorkshop={onOpenWorkshop} /></span>
      </div>
      {error && <p className="text-meta text-danger">{error}</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {shots.map((shot) => {
          const panel = shot.storyboardPanelId ? panels.get(shot.storyboardPanelId) ?? null : null;
          const inFlight = renderVerbInFlight(project, verbs.watch, shot.id);
          const busy = verbs.busy !== null || working === shot.id;
          const motion = motionDraft[shot.id] ?? panel?.motion ?? "";
          /* A Director panel whose words are still the Director's: the plan writes this clip. */
          const planned = panel
            ? storyboardPanelMotionDisplay(panel, { names: motionNames, next: storyboardNextPanel([...panels.values()], panel, project.shots) })
            : null;
          const filmPlan = !!(shot.film || panel?.film || panel?.plan?.timing === "frames");
          const planOwnsClip = filmPlan || planned?.source === "plan";
          const plannedTitle = filmPlan ? "Recorded Film motion draft. Edit its Film shot proposal on Board, preview the changed instructions, then accept and refresh the shot." : planned && planOwnsClip
            ? `Planned by the Director: ${storyboardPlannedMoveWords(planned) ?? "no camera move"}. The clip is written from the plan while the panel's words are the Director's; edit the panel's words in the workshop to change it.`
            : null;
          return (
            <div key={shot.id} className={cn(PANEL_2, "overflow-hidden")}>
              <div className="relative aspect-video w-full bg-black">
                {shot.clip ? (
                  <video src={viewUrl(shot.clip)} poster={shot.keyframe ? viewUrl(shot.keyframe) : undefined} controls muted playsInline preload="metadata" className="h-full w-full object-cover" />
                ) : shot.keyframe ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={viewUrl(shot.keyframe)} alt={`still of ${shotName(shot, project.shots)}`} data-zoom className="h-full w-full cursor-zoom-in object-cover opacity-80" />
                ) : (
                  <span className="grid h-full place-items-center text-3xs uppercase tracking-[0.2em] text-muted">needs its still</span>
                )}
                {inFlight && <span className="absolute left-1 top-1 flex items-center gap-1 rounded bg-panel/90 px-1 text-3xs uppercase tracking-wider text-accent"><Spinner /> animating</span>}
                {!shot.clip && shot.keyframe && !inFlight && <span className="absolute left-1 top-1 rounded bg-panel/90 px-1 text-3xs uppercase tracking-wider text-muted">not animated</span>}
                {shot.status === "approved" && <span className="absolute right-1 top-1 rounded bg-good/90 px-1 text-3xs uppercase tracking-wider text-panel">kept</span>}
              </div>
              {/* sketch → still, so a redo can start at either. */}
              {(shot.keyframeSketch || shot.keyframe) && (
                <div className="flex items-center gap-1.5 border-t border-line/60 px-1.5 py-1 text-3xs uppercase tracking-wider text-muted">
                  {shot.keyframeSketch && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={viewUrl(shot.keyframeSketch.ref)} alt="the sketch" data-zoom className="h-6 w-11 cursor-zoom-in rounded-sm object-cover opacity-80" />
                  )}
                  {shot.keyframeSketch && <span>→</span>}
                  {shot.keyframe && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={viewUrl(shot.keyframe)} alt="the still" data-zoom className="h-6 w-11 cursor-zoom-in rounded-sm object-cover" />
                  )}
                  <span>{shot.keyframeSketch ? "sketch → still → take" : "Current still → take"}</span>
                </div>
              )}
              <div className="flex items-center gap-1.5 px-1.5 py-1">
                <span className="truncate text-2xs text-fg">{shotNumber(shot, project.shots)} · {shotName(shot, project.shots)}</span>
                <span className="font-mono text-3xs text-muted">{shot.durationSeconds}s</span>
                <span className="ml-auto"><ShotReadinessDot project={project} shot={shot} withLabel={false} /></span>
              </div>
              <div className="space-y-1 px-1.5 pb-1.5">
                {filmPlan && <p className="text-xs text-muted">Edit the Film shot proposal on Board to change its recorded motion. Preview and accept it before refreshing this shot.</p>}
                <div className="flex items-center gap-1">
                  <label className="text-3xs uppercase tracking-wider text-muted" htmlFor={`camera-${shot.id}`}>camera</label>
                  <Select
                    id={`camera-${shot.id}`}
                    size="xs" inline className="min-w-0 flex-1"
                    value={planned?.camera ?? "static"}
                    disabled={!panel || busy || inFlight || planOwnsClip}
                    title={plannedTitle ?? (panel ? "The panel's camera; the shot's clip text follows it" : "This shot came from no panel; set its camera in the workshop")}
                    onChange={(event) => {
                      if (!panel) return;
                      const camera = event.target.value as StoryboardCameraMoveId;
                      void guarded(shot.id, () => writePanel(shot, panel.id, { camera }));
                    }}
                  >
                    {STORYBOARD_CAMERA_MOVES.map((move) => (
                      <option key={move.id} value={move.id}>{move.label}</option>
                    ))}
                  </Select>
                </div>
                <input
                  className={cn(CONTROL_SURFACE, "focusable w-full px-1 py-0.5 text-2xs text-fg placeholder:text-muted")}
                  value={filmPlan ? shot.film?.draftInstructions?.motion ?? panel?.film?.draftInstructions?.motion ?? "" : planOwnsClip ? planned?.clipText ?? "" : motion}
                  title={planOwnsClip ? planned?.clipText || undefined : undefined}
                  placeholder={planOwnsClip ? "the plan has no words for this clip" : panel ? "what moves in the frame, one line" : "no panel behind this shot"}
                  disabled={!panel || busy || inFlight || planOwnsClip}
                  onChange={(event) => setMotionDraft((current) => ({ ...current, [shot.id]: event.target.value }))}
                  onBlur={() => {
                    if (!panel) return;
                    const next = motionDraft[shot.id];
                    if (next === undefined || next === (panel.motion ?? "")) return;
                    void guarded(shot.id, () => writePanel(shot, panel.id, { motion: next }));
                  }}
                />
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    disabled={busy || inFlight || !shot.keyframe}
                    title={shot.keyframe ? undefined : "Make its still first"}
                    onClick={() => void guarded(shot.id, async () => {
                      const result = await verbs.run("clips", [shot.id]);
                      if (result && result.refused.length > 0) setError(result.refused.join(" "));
                    })}
                  >
                    {working === shot.id ? <Spinner /> : null} {shot.clip ? "Re-animate" : "Animate"}
                  </Button>
                  {shot.clip && shot.status !== "approved" && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy || inFlight}
                      onClick={() => void guarded(shot.id, async () => {
                        await approveShot(project.id, shot);
                        onProjectUpdated(await fetchProject(project.id));
                      })}
                    >
                      Keep
                    </Button>
                  )}
                  {shot.clip && (
                    <a href={viewUrl(shot.clip)} target="_blank" rel="noreferrer" className="focusable text-2xs text-muted hover:text-fg">full size ↗</a>
                  )}
                  <button type="button" className="focusable ml-auto text-2xs text-muted hover:text-fg" onClick={() => onOpenWorkshop("shots", shot.id)}>
                    workshop
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}


/**
 * HOW THE PANELS ARE DRAWN (owner, 2026-09-04: "two options, quick sketch and
 * qwen sketch, cause some people might not want detailed"). The quick sketch
 * is z-image in the medium clause; the sketch from the reference sheet is
 * Qwen-Image-Edit with one panel of the artist's own sheet as Image 1, the
 * whole style, and the official character as Image 2. Both are inside every
 * sketch's source token, so a change stales the drawn panels, and the
 * routes refuse it while a panel is sketching.
 */
function SketchEngineCard({
  board,
  busy,
  onSetSketchEngine,
  onUploadSketchAnchor,
  onClearSketchAnchor,
}: {
  board: StoryboardBoardV1;
  busy: boolean;
  onSetSketchEngine: (engine: StoryboardSketchEngine) => Promise<void>;
  onUploadSketchAnchor: (file: File) => Promise<void>;
  onClearSketchAnchor: () => Promise<void>;
}) {
  const engine = storyboardBoardSketchEngine(board);
  const anchor = storyboardBoardSketchAnchor(board);
  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">How the panels are drawn</span>
        {STORYBOARD_SKETCH_ENGINES.filter((entry) => !storyboardSketchEngineIsHostScoped(entry.id) || entry.id === engine).map((entry) => (
          <Button
            key={entry.id}
            size="sm"
            variant={engine === entry.id ? "primary" : "subtle"}
            disabled={busy || engine === entry.id}
            onClick={() => void onSetSketchEngine(entry.id)}
            title={entry.hint}
          >
            {entry.label}
          </Button>
        ))}
      </div>
      {engine === "reference" && (
        <div className="flex flex-wrap items-center gap-3">
          {anchor ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={viewUrl(anchor.ref)} alt={anchor.label} className="h-16 w-auto rounded border border-line bg-black object-contain" />
          ) : (
            <span className="text-meta text-muted">No anchor yet. Upload one panel of your own sheet; it becomes Image 1 for every sketch.</span>
          )}
          {anchor && <span className="text-meta text-muted">{anchor.label} · {anchor.width}×{anchor.height}</span>}
          <label className="text-meta">
            <span className="cursor-pointer rounded border border-line px-2 py-1 text-fg hover:bg-panel-2">{anchor ? "Replace the anchor" : "Upload the anchor panel"}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              disabled={busy}
              onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void onUploadSketchAnchor(file); }}
            />
          </label>
          {anchor && (
            <Button size="sm" variant="subtle" disabled={busy} onClick={() => void onClearSketchAnchor()} title="Clears the anchor; the reference engine then refuses to draw until another is uploaded.">
              Clear the anchor
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
