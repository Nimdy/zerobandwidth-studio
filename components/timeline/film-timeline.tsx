"use client";

import { useEffect, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Badge, Button, OVERLAY, PANEL_1, PINNED_1, PanelTitle, SectionLabel, Segmented, Spinner } from "@/components/ui/primitives";
import { useDirectorConversation } from "@/components/director/use-director-conversation";
import { FilmPlanNotes, filmPlanPictures, PlaceholderArt, SceneRow, ShotPlaceholder, type FilmPlanPictures, type ShotPlaceholderArt } from "@/components/director/film-plan-board";
import { StoryboardBuildPanel } from "@/components/storyboard/storyboard-build-panel";
import type { FilmBoardVerb } from "@/lib/director/film-next-step";
import { StoryboardPanelEditor } from "@/components/storyboard/storyboard-panel-editor";
import { StoryboardSceneCast } from "@/components/storyboard/storyboard-scene-cast";
import { StoryboardSceneSetting } from "@/components/storyboard/storyboard-scene-setting";
import { StoryboardSheetEditor } from "@/components/storyboard/storyboard-sheet-editor";
import { FilmSketchStyle, StoryboardSketchEnginePicker } from "@/components/storyboard/storyboard-sketch-engine-picker";
import { StoryboardSketchPass } from "@/components/storyboard/storyboard-sketch-pass";
import { FilmPanelSketch } from "@/components/storyboard/film-panel-sketch";
import { FILM_PLACE_SKETCH_SECONDS_PER_PANEL, FILM_SKETCH_PLAN_LINE } from "@/lib/projects/film-board-sketch";
import { SKETCH_SECONDS_PER_PANEL } from "@/components/storyboard/storyboard-sketch-run";
import { useStoryboardSketchPass } from "@/components/storyboard/use-storyboard-sketch-pass";
import { useAnimaticPlayback } from "@/components/storyboard/use-animatic-playback";
import { exportStoryboardAnimatic, fetchProject, fetchStoryboardBoard, viewUrl } from "@/lib/api-client";
import { filmPlanClock, filmPlanPreview, filmPlanSeconds } from "@/lib/director/film-plan-preview";
import { projectCastPolicy } from "@/lib/projects/cast-policy";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { FILM_SLOT_STEPS, filmSlotPicture, filmTimeline, filmTimelineRuler, filmTimelineSlotAt, type FilmSlotMark, type FilmSlotSteps, type FilmTimelineRibbon, type FilmTimelineSlot } from "@/lib/projects/film-timeline";
import { filmDraftKeyAt, filmPlanPreviewWithDraft } from "@/lib/projects/film-plan-draft";
import { FilmDraftReviewPanel, FilmDraftTray, FilmSlotPlanTools, draftDropScene, draftDropShot, draftMoveScene, draftMoveShot, draftMoveShotToScene, useFilmPlanDraft, type FilmPlanDraftController } from "@/components/timeline/film-plan-draft";
import { FilmFollowPlanOffer, OutOfFilmBin, ShotOrderProposalPanel, useShotOrderProposal } from "@/components/timeline/shot-order";
import { storyboardNextPanel } from "@/lib/projects/planning/director-motion";
import { projectAudioBed, projectTargetDurationSeconds } from "@/lib/projects/project-song";
import {
  storyboardBoardSketchFidelity,
  storyboardBoardSketchFigures,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  storyboardSceneSetting,
  type StoryboardBoardV1,
  type StoryboardPanelV1,
  type StoryboardSketchEngine,
} from "@/lib/projects/storyboard-board-types";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { Character, Location, Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

type Slot = FilmTimelineSlot<StoryboardPanelV1, Shot>;
type Ribbon = FilmTimelineRibbon<StoryboardPanelV1, Shot>;

/* The strip never draws a second narrower than this: a long film scrolls sideways rather than crushing its frames. */
const MIN_PX_PER_SECOND = 5;
/* Each scene's colour on the strip, a categorical set of five (none of them the playhead's cyan or motion's magenta). */
const sceneColor = (index: number): CSSProperties => ({ "--sc": `var(--zb-ft-scene-${(index % 5) + 1})` }) as CSSProperties;
const STEP_WORDS: Readonly<Record<keyof FilmSlotSteps, string>> = { sketch: "Sketch", still: "Still", clip: "Clip", cut: "In the cut" };
const MARK_WORDS: Readonly<Record<FilmSlotMark, string>> = { done: "done", redraw: "redraw", working: "on the GPU", failed: "failed", none: "not yet" };

/**
 * WHAT EACH FRAME SHOWS (owner, 2026-11-19, a built Film's Board: "i thought we had sketches as well that showed how
 * the char was to move and camera... [where] did they go?"). Pictures: each card and slot shows the furthest picture its
 * shot has reached, so once a still exists the Director's plan frame is gone. The plan: every card, slot and the
 * monitor draw the plan frame again (where everyone stands, the camera's arrows, what moves) whatever has been made.
 * Remembered for this viewer only; Pictures until they choose.
 */
type BoardFrames = "pictures" | "plan";
const BOARD_FRAMES_STORAGE = "zb-board-frames";
const BOARD_FRAMES: readonly { readonly id: BoardFrames; readonly label: string; readonly title: string }[] = [
  { id: "pictures", label: "Pictures", title: "Each shot's furthest picture: its sketch, still or clip" },
  { id: "plan", label: "The plan", title: "Every shot drawn as the Director planned it: who stands where, the camera's move and what moves" },
];

/** "00:01:01:04": hours, minutes, seconds and frames at the film's clock, as the playhead reads in an editor. */
function timecode(seconds: number, fps: number): string {
  const frames = Math.round(Math.max(0, seconds) * fps), whole = Math.floor(frames / fps);
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60, frames % fps].map((part) => String(part).padStart(2, "0")).join(":");
}

/** "0:12.4": tenths, because a cut is judged in tenths. */
function tenths(seconds: number): string {
  const safe = Math.max(0, seconds), minutes = Math.floor(safe / 60);
  return `${minutes}:${(safe - minutes * 60).toFixed(1).padStart(4, "0")}`;
}

/**
 * THE FILM, AS ONE TIMELINE, ON BOARD (owner, 2026-11-18: "a scene and shot timeline at the top that is the film"; spec
 * §1, P0). The Strip: the plan's scenes as ribbons over a time ruler, each shot a slot as wide as it runs with a picture
 * in it (the Director's placeholder until a sketch exists, then the sketch, the still, the clip's poster), how far it
 * has come under it (sketch ▸ still ▸ clip ▸ in the cut), and a playhead. Play holds each slot's picture for its length
 * against the project's song, the animatic's own clock (`useAnimaticPlayback`). Under the strip, the Cards of the
 * selected scene, the Director's placeholders (`SceneRow`); choosing a slot chooses its card.
 *
 * What the old "Storyboard board" block held lives here now (spec §1.4): the animatic is Play, its MP4 and the sheet are
 * in the timeline's menu, the sketch pass, its engine and the sheet's words are Board tools, the arrow key is a chip,
 * each scene's cast and setting open from its header, and the board's Approve and Build stay in the build panel, which
 * the next-step card presses. A Film board offers no hand reorder: Film approval refuses a board reordered by hand.
 *
 * It reads the plan (`filmPlanPreview`), the board and the Shots through one projection (`filmTimeline`) and writes
 * only through the board's existing controls it hosts; nothing here accepts a plan, a still or a take.
 *
 * THE PLAN STAYS ON THE BOARD (owner, 2026-11-19, a built Film: "i thought we had sketches as well that showed how the
 * char was to move and camera... [where] did they go?"). Two causes, both answered here. Once a shot had a still, its card
 * and slot showed the still, so the plan frame was nowhere: "The plan" (BOARD_FRAMES) draws it again on every card,
 * slot and the monitor. And the plan arrives only with the Director's reading, which on that film took 31 s per read
 * (it identifies every still and clip); until it came the strip was read from the board alone and the cards fell back
 * to a bare picture and title. A Film panel keeps the plan it was built from, so those cards are now its plan's cards.
 */
export function FilmTimeline({ project, locations, characters, staleSketchPanelIds = [], selectedShotId = null, onSelectShot, buildRequest = null, onNavigate, onBoardChanged, onProjectChanged }: {
  project: Project;
  locations: readonly Location[];
  characters: readonly Character[];
  /** The workspace's read of the board's stale sketches, until this timeline's own read arrives. */
  staleSketchPanelIds?: readonly string[];
  /** The Shot chosen elsewhere (Still, Motion), whose slot opens selected. */
  selectedShotId?: string | null;
  /** Choosing a built slot chooses its Shot for the whole workspace. */
  onSelectShot?: (shotId: string) => void;
  /** The film next-step card's Approve or Build, for the build panel to press. */
  buildRequest?: { readonly id: number; readonly verb: FilmBoardVerb } | null;
  onNavigate?: (stage: ArtistStage) => void;
  onBoardChanged: (board: StoryboardBoardV1) => void;
  onProjectChanged: (project: Project) => void;
}) {
  const conversation = useDirectorConversation(project.id);
  const state = conversation.snapshot?.state;
  const story = state?.story?.adoptedProposal?.content;
  const castNames: Record<string, string> = Object.fromEntries((story?.characters ?? []).flatMap((person) => person.libraryId ? [[person.libraryId, person.name]] : []));
  const preview = filmPlanPreview({ artifacts: state?.artifacts, placeNames: story?.locations.map((place) => place.name), castNames });
  /* The Director's reading is the plan's only source; on a built film it takes half a minute, and it can fail. */
  const planReading = !conversation.snapshot && !conversation.error;
  const pictures = filmPlanPictures({ story, locations, characters });
  const board = project.storyboardBoard ?? null;
  const boardRef = useRef(board);
  boardRef.current = board;

  /* What the board's GET says beside the board: its stale sketches, this machine's sketch engines, the planned panels a
     person edited and the names the build keeps out of clip text. Read again whenever the board moves. */
  const [reading, setReading] = useState<{ stale: readonly string[]; engines: readonly StoryboardSketchEngine[] | null; edited: readonly string[]; names: readonly string[] } | null>(null);
  const boardStamp = board?.updatedAt ?? null, hasBoard = !!board;
  useEffect(() => {
    if (!hasBoard) return;
    let live = true;
    void fetchStoryboardBoard(project.id)
      .then((fresh) => { if (live) setReading({ stale: fresh.staleSketchPanelIds, engines: fresh.sketchEngines, edited: fresh.handEditedPanelIds, names: fresh.libraryNames }); })
      .catch(() => { /* a stale mark is advisory; the board shows without it */ });
    return () => { live = false; };
  }, [project.id, hasBoard, boardStamp]);
  const staleIds = reading?.stale ?? staleSketchPanelIds;
  const handEdited = reading?.edited ?? [];
  const motionNames = [...new Set([...(reading?.names ?? []), ...Object.values(project.castDescriptors ?? {}).map((descriptor) => descriptor.name)])];

  /* THE PLAN DRAFT (spec §2.2, P2): the artist's rearrangement, drawn as its "after" until Review's accept writes it. */
  const draft = useFilmPlanDraft({ projectId: project.id, artifacts: state?.artifacts, panels: board?.panels ?? [], shots: project.shots,
    onAccepted: async () => { await conversation.refresh(); onProjectChanged(await fetchProject(project.id)); } });
  /* THE BUILT SHOTS FOLLOW (P3): after a plan change, one reviewed Shot order proposal gives each built Shot its plan
     place and address and takes out of the film (into the bin, media kept) a Shot whose plan shot left the plan. */
  const order = useShotOrderProposal({ projectId: project.id, onProjectChanged, loadPending: true });
  const drafting = !!preview && draft.ops.length > 0 && !!draft.before && !!draft.after;
  const shownPreview = drafting ? filmPlanPreviewWithDraft(preview!, draft.before!, draft.after!, draft.ops) : preview;
  /* Without the plan in hand, a Film panel's card is its own recorded plan, its cast named by the library until the story arrives. */
  const timeline = filmTimeline({ preview: shownPreview, panels: board?.panels ?? [], shots: project.shots, staleSketchPanelIds: staleIds, sequence: currentEditSequence(project.editor),
    panelPlans: { placeNames: story?.locations.map((place) => place.name), castNames: { ...Object.fromEntries(characters.map((person) => [person.id, person.name])), ...castNames }, handEditedPanelIds: handEdited } });
  const editable = draft.foundation.editable && timeline?.source === "plan" && preview?.status === "accepted";
  /* A slot's draft key: the plan shot it shows (or its address, before the shot list is written). */
  const keyOf = (slot: Slot | null): string | null => !slot || !editable ? null
    : slot.placeholder?.draft?.key ?? (draft.before && slot.placeholder ? filmDraftKeyAt(draft.before, slot.placeholder.sceneId, slot.placeholder.slot) : null);
  /*
   * NO "FIT HOLDS TO THE SONG" HERE (spec §1.4, P2): a Film plan is planned only for a piece with no song
   * (`filmPlanningApplies`), so an editable plan never has bars to fit; a button for it could never be pressed. The
   * draft operation it would make exists (`filmDraftFitToBars`, set-hold per hold) for the day a Film carries a song.
   */
  const [dragging, setDragging] = useState<{ readonly kind: "shot" | "scene"; readonly key: string } | null>(null);
  const [dropAt, setDropAt] = useState<{ readonly key: string; readonly side: "before" | "after" } | null>(null);
  const slots: readonly Slot[] = timeline?.slots ?? [];
  const total = timeline?.totalSeconds ?? 0;
  const target = timeline?.targetSeconds ?? projectTargetDurationSeconds(project);

  /* THE BED IS THE CLOCK (the animatic's rule): the song, else the voiceover; with a song the voiceover plays along. */
  const bed = projectAudioBed(project);
  const audioSrc = bed ? viewUrl(bed.track.ref) : null;
  const voice = bed?.slot === "song" ? project.voiceover ?? null : null;
  const voiceSrc = voice ? viewUrl(voice.ref) : null;
  const player = useAnimaticPlayback({ total, audioSrc, voiceSrc });
  const at = filmTimelineSlotAt(slots, player.clock);

  const sketchPass = useStoryboardSketchPass({ projectId: project.id, board, staleIds, onBoardChanged, refreshEachPanel: true });
  /* The Film card's "Draw N sketches" (owner, 2026-12-08: sketches before approval): this board's own pass, once per press. */
  const sketchAsked = useRef<number | null>(null);
  useEffect(() => {
    if (!buildRequest || buildRequest.verb !== "sketch" || sketchAsked.current === buildRequest.id) return;
    sketchAsked.current = buildRequest.id;
    void sketchPass.start();
  }, [buildRequest, sketchPass]);
  /* Approve and Build stay the build panel's own presses. */
  const panelRequest = buildRequest && buildRequest.verb !== "sketch" ? { id: buildRequest.id, verb: buildRequest.verb } : null;
  /*
   * HOW LONG A SKETCH TAKES HERE. A Film panel is drawn over its place's picture with the klein edit graph wherever this
   * machine runs klein (the DGX Spark, whose engines include klein base), about 80 s each; elsewhere on the board's
   * engine, the quick sketch's 8.1 s. The estimate follows the machine rather than promising a tenth of the time.
   */
  const sketchSeconds = reading?.engines?.includes("flux2-klein-base") ? FILM_PLACE_SKETCH_SECONDS_PER_PANEL : SKETCH_SECONDS_PER_PANEL;
  /* Under the chosen card: its sketch's own press where it is not drawn yet, and what the sketch is (issue #255). */
  const sketchFor = (slot: Slot): ReactNode => slot.panel
    ? <FilmPanelSketch projectId={project.id} panel={slot.panel} stale={staleIds.includes(slot.panel.id)} picture={false} onBoardChanged={onBoardChanged} />
    : null;
  const [chosen, setChosen] = useState<string | null>(null);
  const [editingPanelId, setEditingPanelId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  /* Pictures or the plan (BOARD_FRAMES): this viewer's last choice, read after mount; storage that throws leaves Pictures. */
  const [frames, setFrames] = useState<BoardFrames>("pictures");
  useEffect(() => {
    try { if (window.localStorage.getItem(BOARD_FRAMES_STORAGE) === "plan") setFrames("plan"); } catch { /* Pictures by default */ }
  }, []);
  function chooseFrames(next: BoardFrames) {
    setFrames(next);
    try { window.localStorage.setItem(BOARD_FRAMES_STORAGE, next); } catch { /* remembered for this visit only */ }
  }
  /* Which part of the film the strip shows, as fractions of it (all of it until a long film scrolls), for the overview. */
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState({ from: 0, to: 1 });

  const chosenIndex = slots.findIndex((slot) => slot.key === chosen);
  const fromShot = selectedShotId ? slots.findIndex((slot) => slot.shot?.id === selectedShotId) : -1;
  const selectedIndex = player.playing ? at : chosenIndex >= 0 ? chosenIndex : fromShot >= 0 ? fromShot : Math.max(0, at);
  const selected = slots[selectedIndex] ?? null;
  const shown = player.playing ? slots[at] ?? null : selected;
  const ribbon = timeline && selected ? timeline.ribbons[selected.ribbon] ?? null : timeline?.ribbons[0] ?? null;
  const editingPanel = board?.panels.find((panel) => panel.id === editingPanelId) ?? null;

  function choose(slot: Slot) {
    setChosen(slot.key);
    player.seek(slot.startSeconds);
    if (slot.shot) onSelectShot?.(slot.shot.id);
  }

  /* SPACE PLAYS (spec §5.1), never while typing, never inside a dialog, and never stealing Space from a focused control
     outside the strip. THE DRAFT'S KEYS on the same listener: Ctrl/⌘+Z undoes the draft's last change and Shift with it
     redoes it, while a draft is open; Ctrl/⌘+Enter accepts a change of order alone from the tray. No key queues GPU work. */
  const toggleRef = useRef(player.toggle);
  toggleRef.current = player.toggle;
  const draftRef = useRef<FilmPlanDraftController>(draft);
  draftRef.current = draft;
  useEffect(() => {
    if (typeof window === "undefined") return;
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null, typing = !!target?.isContentEditable || !!target?.closest?.("input, textarea, select, [role='dialog']");
      const current = draftRef.current;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && (current.ops.length || current.undone.length) && !typing) {
        if (event.key.toLowerCase() === "z") { event.preventDefault(); if (event.shiftKey) current.redo(); else current.undo(); }
        else if (event.key === "Enter" && current.orderOnly && !current.review) { event.preventDefault(); void current.accept("draft"); }
        return;
      }
      if (event.key !== " " || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (typing) return;
      if (target?.closest?.("button, a, summary") && !target.closest("[data-film-strip]")) return;
      event.preventDefault();
      toggleRef.current();
    }
    const host = window;
    host.addEventListener("keydown", onKey);
    return () => host.removeEventListener("keydown", onKey);
  }, []);

  const spanOf = timeline ? Math.max(total, target ?? 0, bed?.track.durationSeconds ?? 0) || 1 : 1;
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const measure = () => { if (strip.scrollWidth > 0) setView({ from: strip.scrollLeft / strip.scrollWidth, to: Math.min(1, (strip.scrollLeft + strip.clientWidth) / strip.scrollWidth) }); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [spanOf]);
  /* THE PLAYHEAD STAYS IN VIEW: a seek or a play past the part the strip shows scrolls the strip to it. */
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    const x = (Math.min(player.clock, spanOf) / spanOf) * strip.scrollWidth;
    if (x < strip.scrollLeft + 8 || x > strip.scrollLeft + strip.clientWidth - 8) strip.scrollLeft = Math.max(0, x - strip.clientWidth / 3);
  }, [player.clock, spanOf]);

  async function exportMp4() {
    setExporting(true);
    setExportNote(null);
    try {
      const result = await exportStoryboardAnimatic(project.id);
      onBoardChanged(result.board);
      const blanks = result.animatic.blankPanels;
      setExportNote(`Rendered ${tenths(result.animatic.seconds)}${blanks > 0 ? `; ${blanks} unsketched panel${blanks === 1 ? "" : "s"} shown as a blank card` : ""}.`);
    } catch (cause) {
      setExportNote(cause instanceof Error ? cause.message : "Could not render the animatic.");
    } finally {
      setExporting(false);
    }
  }

  if (!timeline) {
    const loading = !conversation.snapshot && !conversation.error;
    return <section aria-label="The film timeline" data-film-timeline={loading ? "reading" : "empty"} className={cn(PANEL_1, "space-y-2 p-5")}>
      <SectionLabel as="h3" className="text-accent">The film</SectionLabel>
      {loading
        ? <div aria-hidden className="flex h-16 gap-1">{[5, 3, 4, 6, 3].map((grow, index) => <span key={index} className="zb-ft-shimmer rounded-md bg-line/40" style={{ flexGrow: grow }} />)}</div>
        : <p className="text-sm leading-relaxed text-muted">Your scenes and shots appear here once you accept the timing: each scene a ribbon, each shot a frame as long as it runs.</p>}
    </section>;
  }

  const span = spanOf;
  const fps = timeline.fps ?? project.fps ?? 24;
  const pct = (seconds: number) => `${(Math.max(0, Math.min(span, seconds)) / span) * 100}%`;
  const unbuilt = board ? board.panels.filter((panel) => !project.shots.some((shot) => shot.storyboardPanelId === panel.id)).length : 0;
  const ribbonOf = (slot: Slot | null) => (slot ? timeline.ribbons[slot.ribbon] : null) ?? null;
  const offTarget = target !== null && Math.abs(total - target) >= 0.5;
  /* The switch is offered where there is a plan to draw; "The plan" draws it on every slot that has one. */
  const planned = slots.some((slot) => !!slot.placeholder);
  const planView = planned && frames === "plan";

  return <section aria-labelledby="film-timeline-heading" data-film-timeline={timeline.source} data-board-frames={planView ? "plan" : undefined} className="space-y-4">
    {/* The deck stays in view from xl while the cards scroll under it (spec §1.3: the Strip is pinned), on an opaque
        ground (PINNED_1), so the cards scrolling under it never show through. */}
    <div data-film-deck="" className={cn(PINNED_1, "zb-ft-deck relative isolate min-w-0 space-y-3 p-3 sm:p-4 xl:sticky xl:top-(--sticky-top) xl:z-20")}>
      <header className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-3">
        <button type="button" aria-label={player.playing ? "Pause the film" : "Play the film"} title="Play or pause · Space"
          className="focusable grid size-10 shrink-0 place-items-center rounded-full bg-accent text-bg shadow-[0_0_22px_-4px_var(--color-accent)] transition hover:brightness-110"
          onClick={player.toggle}>
          <span aria-hidden className="text-sm leading-none">{player.playing ? "❚❚" : "▶"}</span> <span className="sr-only">{player.playing ? "Pause" : "Play"}</span>
        </button>
        <div className="min-w-0">
          <p className="font-mono text-lg font-semibold leading-none tabular-nums text-fg" title={`${tenths(player.clock)} of ${filmPlanClock(total)}`}>{timecode(player.clock, fps)}</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 font-mono text-2xs text-muted">
            <SectionLabel as="h3" id="film-timeline-heading" className="font-sans text-accent">The film</SectionLabel>
            <span>{`${timeline.ribbons.length} scene${timeline.ribbons.length === 1 ? "" : "s"} · ${slots.length} shot${slots.length === 1 ? "" : "s"} · ${filmPlanClock(total)} · ${fps} fps`}</span>
          </div>
        </div>
        </div>
        {timeline.status && <Badge tone={timeline.status === "accepted" ? "good" : "accent"}>{timeline.status === "accepted" ? `Plan v${timeline.version} · accepted` : `Draft plan v${timeline.version} · waiting for you`}</Badge>}
        {target !== null && <span className={cn("text-xs tabular-nums", offTarget ? "font-semibold text-warm" : "text-muted")}>{filmPlanClock(total)} of your {filmPlanClock(target)}</span>}        <span className="text-xs text-muted" title={bed ? `Plays against ${bed.track.name}` : "Attach a song or a voiceover on Brief to play against it"}>
          {bed ? <>♪ {bed.track.name}</> : "silent · no song"}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-auto">
          {sketchPass.running && sketchPass.progress && <Badge tone="accent"><Spinner /> sketching {sketchPass.progress.done + 1} of {sketchPass.progress.total}</Badge>}
          {/* DRAW SKETCHES, on the Board itself (issue #255): the board's own sketch pass, one panel at a time through the
              worker, rather than an optional box inside Board tools. Nothing draws until it is pressed. */}
          {/* Its style beside it, in sight (owner, 2026-12-06): the same setting as Board tools' Sketch style. */}
          {board && board.panels.length > 0 && <FilmSketchStyle projectId={project.id} board={board} disabled={sketchPass.running} onBoardChanged={onBoardChanged} />}
          {board && !sketchPass.running && sketchPass.pending.length > 0 && <Button size="sm" variant="primary" data-draw-sketches={sketchPass.pending.length}
            title={`Each shot's sketch is its plan, one picture on the GPU each, queued like any other: about ${Math.max(1, Math.round((sketchPass.pending.length * sketchSeconds) / 60))} min. ${FILM_SKETCH_PLAN_LINE}`}
            onClick={() => void sketchPass.start()}>
            {`Draw ${sketchPass.pending.length} sketch${sketchPass.pending.length === 1 ? "" : "es"} · GPU`}
          </Button>}
          {sketchPass.running && <Button size="sm" onClick={() => sketchPass.stop()}>Stop sketching</Button>}
          {planned && <Segmented label="What each frame shows" value={frames} options={BOARD_FRAMES} onChange={chooseFrames} />}
          {board && board.panels.length > 0 && <TimelinePopover label="Board tools" summary={<>Board tools <span aria-hidden>▾</span></>} wide>
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2"><PanelTitle as="h4">Sketch the board</PanelTitle><span className="rounded-full px-2 text-3xs font-semibold uppercase leading-5 tracking-wider text-brand-magenta ring-1 ring-brand-magenta/50">GPU</span>
                  {sketchPass.pending.length > 0 && <span className="text-2xs text-muted">{sketchPass.pending.length} not drawn · about {Math.max(1, Math.round((sketchPass.pending.length * sketchSeconds) / 60))} min</span>}</div>
                <p className="text-xs leading-relaxed text-muted">Each shot&apos;s sketch is its plan, drawn in the board&apos;s medium over its place&apos;s picture where the place has one. {FILM_SKETCH_PLAN_LINE} Each sketch is one picture on the GPU, queued like any other.</p>
              </div>
              <StoryboardSketchPass projectId={project.id} board={board} staleIds={staleIds} disabled={false} onBoardChanged={onBoardChanged} controller={sketchPass} secondsPerPanel={sketchSeconds} />
              <StoryboardSketchEnginePicker projectId={project.id} board={board} engines={reading?.engines ?? null} disabled={sketchPass.running} onBoardChanged={onBoardChanged} />
              <StoryboardSheetEditor projectId={project.id} board={board} targetSeconds={projectTargetDurationSeconds(project)} targetSource={bed?.slot ?? "target"} disabled={false} onSaved={onBoardChanged} />
            </div>
          </TimelinePopover>}
          <TimelinePopover label="What the marks mean" summary={<span aria-hidden>ⓘ</span>}>
            <TimelineKey />
          </TimelinePopover>
          <TimelinePopover label="More" summary={<span aria-hidden>⋯</span>}>
            <div className="flex min-w-56 flex-col gap-1 text-xs">
              <a href={`/projects/${encodeURIComponent(project.id)}/storyboard-sheet`} target="_blank" rel="noreferrer" className="focusable rounded-md px-2.5 py-1.5 text-fg hover:bg-panel-2"
                title="The board as a printed page: rail, nine panels a page, the validation strip. Opens in a new tab; print from there.">Print the sheet ↗</a>
              {board && <button type="button" disabled={exporting} className="focusable rounded-md px-2.5 py-1.5 text-left text-fg hover:bg-panel-2 disabled:opacity-50"
                onClick={() => void exportMp4()}>
                {exporting ? <Spinner /> : null} Render the animatic as an MP4 · CPU
              </button>}
              {board?.animatic && <a href={viewUrl(board.animatic.ref)} target="_blank" rel="noreferrer" className="focusable rounded-md px-2.5 py-1.5 text-fg hover:bg-panel-2">
                Open the last animatic · {tenths(board.animatic.seconds)}{board.animatic.song ? ` · ${board.animatic.song}` : " · silent"} ↗</a>}
              {exportNote && <p role="status" className="px-2.5 py-1 text-muted">{exportNote}</p>}
            </div>
          </TimelinePopover>
        </div>
      </header>

      <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(12rem,15rem)_minmax(0,1fr)]">
        <figure data-film-monitor="" className="relative aspect-video min-w-0 overflow-hidden rounded-lg bg-black ring-1 ring-line">
          {shown ? <SlotArt slot={shown} pictures={pictures} plan={planView} /> : null}
          <span aria-hidden className="zb-prod-sprockets pointer-events-none absolute inset-x-0 top-0 h-3 bg-black/55" />
          {player.playing && <span className="absolute right-2 top-4 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wider text-brand-magenta">
            <span aria-hidden className="zb-prod-pulse inline-block size-1.5 rounded-full bg-brand-magenta" /> playing</span>}
          {shown && <figcaption className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/90 via-black/60 to-transparent px-2.5 pb-2 pt-6 text-xs leading-snug">
            <span className="font-mono font-semibold text-accent">{String(shown.number).padStart(2, "0")}</span>{" "}
            <span className="text-fg">{shown.title || `Shot ${shown.number}`}</span>
            <span className="block text-2xs text-fg/70">{ribbonOf(shown)?.title ?? `Scene ${ribbonOf(shown)?.number ?? ""}`} · {filmPlanSeconds(shown.seconds)} · {pictureWords(shown, planView)}</span>
          </figcaption>}
        </figure>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-3 md:grid-cols-[4.5rem_minmax(0,1fr)]">
        <div aria-hidden className="hidden text-3xs font-semibold uppercase tracking-[0.18em] text-muted md:block">
          <p className="mb-2 flex h-8 items-center leading-tight">Whole film</p>
          <p className="flex h-6 items-center gap-1.5"><span className="rounded-sm px-0.5 font-mono tracking-normal ring-1 ring-line">TC</span>Time</p>
          {bed && <p className="mb-1 flex h-4 items-center">Music</p>}
          <p className="flex h-8 items-center">Scenes</p>
          <p className="mt-1.5 flex h-[5.5rem] flex-col justify-center gap-1"><span>Shots</span><span className="font-sans font-normal normal-case tracking-normal">{slots.length} shot{slots.length === 1 ? "" : "s"}</span></p>
        </div>
        <div className="min-w-0">
        <div data-film-overview="" className="relative mb-2 h-8 overflow-hidden rounded-md bg-black ring-1 ring-line">
          {slots.map((slot) => <span key={slot.key} className="absolute inset-y-0 border-r border-black/80 border-t-2 border-t-(--sc)" style={{ left: pct(slot.startSeconds), width: pct(slot.seconds), ...sceneColor(slot.ribbon) }}>
            <OverviewFrame slot={slot} pictures={pictures} />
          </span>)}
          {view.to - view.from < 0.995 && <span aria-hidden className="pointer-events-none absolute inset-y-0 rounded-sm bg-fg/10 ring-1 ring-fg/80" style={{ left: `${view.from * 100}%`, width: `${(view.to - view.from) * 100}%` }} />}
          <span aria-hidden className="zb-ft-playhead pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent" style={{ left: pct(player.clock) }} />
          <input
            type="range"
            aria-label="The whole film: move the playhead"
            min={0}
            max={Math.max(total, 0.01)}
            step={0.1}
            value={Math.min(player.clock, total)}
            className="absolute inset-y-0 left-0 z-10 h-full cursor-pointer opacity-0"
            style={{ width: pct(total) }}
            onChange={(event) => { setChosen(null); player.seek(Number(event.target.value)); }}
          />
        </div>
        <div ref={stripRef} data-film-strip="" className="zb-ft-strip min-w-0 overflow-x-auto pb-1"
          onScroll={(event) => { const strip = event.currentTarget; setView({ from: strip.scrollLeft / strip.scrollWidth, to: Math.min(1, (strip.scrollLeft + strip.clientWidth) / strip.scrollWidth) }); }}>
          <div className="relative" style={{ width: `max(100%, ${Math.ceil(span * MIN_PX_PER_SECOND)}px)` }}>
            <div className="relative h-6">
              {filmTimelineRuler(span).filter((mark) => mark === 0 || (span - mark) / span > 0.03).map((mark) => <span key={mark} aria-hidden className="absolute inset-y-0 border-l border-line-strong/60 pl-1 font-mono text-2xs leading-6 text-muted" style={{ left: pct(mark) }}>{filmPlanClock(mark)}</span>)}
              <input
                type="range"
                aria-label="Playhead"
                min={0}
                max={Math.max(total, 0.01)}
                step={0.1}
                value={Math.min(player.clock, total)}
                className="zb-ft-scrub absolute inset-y-0 left-0 z-20 h-full cursor-pointer opacity-0"
                style={{ width: pct(total) }}
                onChange={(event) => { setChosen(null); player.seek(Number(event.target.value)); }}
              />
            </div>
            {bed && <div className="relative mb-1 h-4">
              <span className="zb-ft-wave absolute inset-y-0 left-0 overflow-hidden rounded-sm px-1.5 text-3xs leading-4 text-fg/80" style={{ width: pct(bed.track.durationSeconds) }}>♪ {bed.track.name}</span>
            </div>}
            <div className="relative h-8">
              {timeline.ribbons.map((entry) => {
                const on = entry.index === ribbon?.index;
                return <button key={entry.id ?? `band-${entry.index}`} type="button" data-film-ribbon={entry.number} data-film-scene-id={entry.id ?? undefined} aria-pressed={on}
                  title={`Scene ${entry.number}${entry.title ? ` · ${entry.title}` : ""} · ${filmPlanClock(entry.seconds)} · ${entry.slots.length} shot${entry.slots.length === 1 ? "" : "s"}`}
                  className={cn("focusable zb-ft-ribbon @container absolute inset-y-0 flex min-w-0 items-center gap-2 overflow-hidden rounded-lg pl-3 pr-2 text-left text-xs font-semibold", on ? "text-fg ring-2 ring-accent" : "text-fg/85 hover:text-fg")}
                  data-on={on || undefined} style={{ left: pct(entry.startSeconds), width: `calc(${pct(entry.seconds)} - 3px)`, ...sceneColor(entry.index) }}
                  draggable={editable && !!entry.id ? true : undefined} data-draft-drop={dragging?.kind === "scene" && dragging.key !== entry.id ? "" : undefined}
                  onDragStart={(event) => { if (!editable || !entry.id) return; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", entry.id); setDragging({ kind: "scene", key: entry.id }); }} onDragOver={(event) => { if (dragging?.kind === "scene") event.preventDefault(); }} onDrop={(event) => { if (dragging?.kind !== "scene" || !entry.id) return; event.preventDefault(); draftDropScene(draft, dragging.key, entry.id); setDragging(null); }} onDragEnd={() => setDragging(null)}
                  onClick={() => { if (entry.slots[0]) choose(entry.slots[0]); }}>
                  <span className="shrink-0 font-mono text-2xs text-(--sc)">{String(entry.number).padStart(2, "0")}</span>
                  <span className="hidden min-w-0 truncate @min-[4.5rem]:inline">{entry.title ?? `Scene ${entry.number}`}</span>
                  <span className="ml-auto hidden shrink-0 font-mono text-2xs font-normal tabular-nums text-muted @min-[9rem]:inline">{filmPlanClock(entry.seconds)}<span className="hidden @min-[14rem]:inline">{` · ${entry.slots.length} shot${entry.slots.length === 1 ? "" : "s"}`}</span></span>
                </button>;
              })}
            </div>
            <ol aria-label="Shots in film order" className="relative mt-1.5 h-[5.5rem]">
              {slots.map((slot) => {
                const key = keyOf(slot), dropping = dropAt && dropAt.key === key ? dropAt.side : null;
                return <li key={slot.key} data-draft-changed={slot.placeholder?.draft?.changed ? "" : undefined} className="absolute inset-y-0 pr-[3px]" style={{ left: pct(slot.startSeconds), width: pct(slot.seconds), ...sceneColor(slot.ribbon) }}
                  onDragOver={(event) => { if (dragging?.kind !== "shot" || !key) return; event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); setDropAt({ key, side: event.clientX < box.left + box.width / 2 ? "before" : "after" }); }} onDragLeave={() => setDropAt(null)} onDrop={(event) => { if (dragging?.kind !== "shot" || !key || !dropAt) return; event.preventDefault(); draftDropShot(draft, dragging.key, key, dropAt.side); setDragging(null); setDropAt(null); }}>
                  <StripSlot slot={slot} pictures={pictures} plan={planView} selected={!player.playing && slot.key === selected?.key} live={player.playing && slot.key === shown?.key} draftKey={key}
                    onChoose={() => choose(slot)}
                    onDragStart={(event) => { if (!key) return; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", key); setDragging({ kind: "shot", key }); }} onDragEnd={() => { setDragging(null); setDropAt(null); }}
                    onKeyDown={(event) => { if (!key || !event.altKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return; event.preventDefault(); const by = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1; if (event.key === "ArrowUp" || event.key === "ArrowDown") { if (slot.sceneId) draftMoveScene(draft, slot.sceneId, by); } else if (event.shiftKey) draftMoveShotToScene(draft, key, by); else draftMoveShot(draft, key, by); }} />
                  {/* The striped draft edge (spec §2.2): this shot moved, re-timed or is new in the draft. */}
                  {slot.placeholder?.draft?.changed && <span aria-hidden title="Changed in the draft" className="zb-draft-band pointer-events-none absolute inset-x-0.5 -top-1.5 z-[2] h-1.5 rounded-full" />}
                  {dropping && <span aria-hidden className={cn("zb-draft-drop pointer-events-none absolute inset-y-0 w-1 rounded-full", dropping === "before" ? "-left-0.5" : "right-0")} />}
                </li>;
              })}
            </ol>
            {timeline.ribbons.filter((entry) => entry.unitStart).map((entry) => <span key={`unit-${entry.index}`} aria-hidden title="A new scene of your story starts here"
              className="pointer-events-none absolute bottom-0 top-6 w-1 -translate-x-1/2 rounded-full bg-fg/70" style={{ left: pct(entry.startSeconds) }} />)}
            {target !== null && total < target && <span aria-hidden className="pointer-events-none absolute bottom-0 top-6 bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--color-warm)_6px_7px)] opacity-25"
              style={{ left: pct(total), width: pct(target - total) }} />}
            {target !== null && <span aria-hidden title={`Your target, ${filmPlanClock(target)}`} className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-fg/60" style={{ left: `min(calc(${pct(target)} - 1px), calc(100% - 2px))` }} />}
            <span aria-hidden data-film-playhead="" className="zb-ft-playhead pointer-events-none absolute bottom-0 top-0 z-10 w-0.5 -translate-x-1/2 bg-accent" style={{ left: `min(${pct(player.clock)}, calc(100% - 1px))` }}>
              <svg viewBox="0 0 18 20" className="absolute -top-0.5 left-1/2 h-4 w-3.5 -translate-x-1/2 text-accent"><path d="M1 1h16v11l-8 7-8-7z" fill="currentColor" /></svg>
            </span>
          </div>
        </div>
        </div>
        </div>
      </div>
      {/* The draft's tray is pinned with the strip it describes (spec §2.2); its Review opens under the deck. */}
      <FilmDraftTray draft={draft} />
    </div>

    <FilmDraftReviewPanel draft={draft} />
    {draft.ops.length === 0 && <FilmFollowPlanOffer project={project} order={order} />}
    <ShotOrderProposalPanel order={order} />
    <OutOfFilmBin project={project} order={order} />

    {(preview && timeline.source === "plan") || timeline.unplacedPanels > 0 || timeline.unplacedShots > 0 ? <div className="space-y-1.5">
      {preview && timeline.source === "plan" && <FilmPlanNotes preview={preview} />}
      {timeline.unplacedPanels > 0 && <p className="text-xs leading-relaxed text-muted">{timeline.unplacedPanels} panel{timeline.unplacedPanels === 1 ? " on the board was" : "s on the board were"} drawn for another version of the plan, so {timeline.unplacedPanels === 1 ? "it is" : "they are"} not on this timeline. Advanced shows the whole board.</p>}
      {timeline.unplacedShots > 0 && <p className="text-xs leading-relaxed text-muted">{timeline.unplacedShots} built Shot{timeline.unplacedShots === 1 ? " is" : "s are"} not in this plan; {timeline.unplacedShots === 1 ? "it stays" : "they stay"} on Still, Motion and Edit.</p>}
    </div> : null}

    {board && board.panels.length > 0 && <StoryboardBuildPanel projectId={project.id} board={board} disabled={false} request={panelRequest}
      onBoardChanged={onBoardChanged} onBuilt={async () => onProjectChanged(await fetchProject(project.id))} />}
    {board && board.panels.length > 0 && unbuilt === 0 && <p className="text-xs text-muted">Every shot on the board is built. Each waits for its still on Still.</p>}

    {ribbon && <section aria-label={`Scene ${ribbon.number}'s cards`} data-film-cards={ribbon.number} className="space-y-3">
      {ribbon.scene
        ? <SceneRow as="div" scene={ribbon.scene} picture={pictures.picture} face={pictures.face} grid="sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
          aside={board && ribbon.boardScene !== null ? <SceneTools ribbon={ribbon} ribbons={timeline.ribbons} board={board} projectId={project.id} onBoardChanged={onBoardChanged} /> : null}
          shotProps={(shot) => {
            const slot = ribbon.slots.find((entry) => entry.placeholder === shot);
            if (!slot) return {};
            const on = slot.key === selected?.key;
            return { number: slot.number, title: slot.title, art: planView ? null : cardArt(slot), selected: on, onSelect: () => choose(slot),
              footer: <SlotFooter slot={slot} open={on} tools={on && keyOf(slot) ? <FilmSlotPlanTools draft={draft} shotKey={keyOf(slot)!} /> : null} sketch={on ? sketchFor(slot) : null} onOpenPanel={slot.panel ? () => setEditingPanelId(slot.panel!.id) : undefined}
                onOpenStill={slot.shot && onNavigate ? () => { onSelectShot?.(slot.shot!.id); onNavigate("still"); } : undefined} /> };
          }} />
        : <BoardCards ribbon={ribbon} selectedKey={selected?.key ?? null} pictures={pictures} onChoose={choose} onOpenPanel={(id) => setEditingPanelId(id)} sketchFor={sketchFor}
          planView={planView} note={ribbon.slots.some((slot) => !!slot.placeholder) ? <PanelPlanNote reading={planReading} error={conversation.error} /> : null} />}
    </section>}

    {editingPanel && board && <StoryboardPanelEditor
      projectId={project.id}
      panel={editingPanel}
      nextPanel={storyboardNextPanel(board.panels, editingPanel, project.shots)}
      motionNames={motionNames}
      handEditedPanelIds={handEdited}
      sceneSetting={storyboardSceneSetting(board, editingPanel.sceneNumber)}
      nobody={projectCastPolicy(project) === "none"}
      styleContract={storyboardBoardStyleContract(board)}
      sketchFidelity={storyboardBoardSketchFidelity(board)}
      sketchMedium={storyboardBoardSketchMedium(board)}
      sketchFigures={storyboardBoardSketchFigures(board)}
      onClose={() => setEditingPanelId(null)}
      onBoardChanged={onBoardChanged}
      onPanelSettled={(settled) => {
        const current = boardRef.current;
        if (current) onBoardChanged({ ...current, panels: current.panels.map((entry) => (entry.id === settled.id ? settled : entry)) });
      }}
    />}

    {audioSrc && <audio key={audioSrc} ref={player.audioRef} src={audioSrc} preload="metadata" />}
    {voiceSrc && <audio key={voiceSrc} ref={player.voiceRef} src={voiceSrc} preload="metadata" />}
  </section>;
}

/** "sketch", "still", "clip", or what stands in before any of them; with "The plan" chosen, the plan wherever there is one. */
function pictureWords(slot: Slot, plan = false): string {
  if (plan && slot.placeholder) return "the Director's plan";
  const kind = filmSlotPicture(slot).kind;
  return kind === "placeholder" ? (slot.placeholder ? "the Director's placeholder" : "no picture yet") : kind === "clip" ? "clip" : kind;
}

/** A card's own picture once one exists; until then the Director's placeholder art stands (`PlaceholderArt`). */
function cardArt(slot: Slot): ShotPlaceholderArt | null {
  const picture = filmSlotPicture(slot);
  if (!picture.ref || picture.kind === "placeholder") return null;
  return { ref: picture.ref, kind: picture.kind, note: slot.steps.sketch === "redraw" && picture.kind === "sketch" ? "redraw" : null };
}

/** The picture a slot holds: its sketch, still or clip poster, else the place and the Director's marks; with `plan`, always the marks. */
function SlotArt({ slot, pictures, plan = false }: { slot: Slot; pictures: FilmPlanPictures; plan?: boolean }) {
  const picture = filmSlotPicture(slot);
  if (picture.ref && !(plan && slot.placeholder)) return <>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={viewUrl(picture.ref, { width: 640 })} alt="" data-film-picture={picture.kind} className="absolute inset-0 h-full w-full object-cover" />
    {picture.kind === "clip" && <span aria-hidden className="absolute bottom-2 right-2 grid size-6 place-items-center rounded-full bg-black/70 text-3xs text-fg ring-1 ring-brand-magenta/70">▶</span>}
  </>;
  if (slot.placeholder) return <span data-film-picture="placeholder" className="absolute inset-0 block bg-radial from-brand-violet/20 via-bg to-bg">
    <PlaceholderArt plan={slot.placeholder.plan} place={pictures.picture(slot.placeholder)} face={pictures.face} />
  </span>;
  return <span data-film-picture="none" className="absolute inset-0 grid place-items-center bg-linear-to-br from-panel-2 to-bg text-2xs uppercase tracking-wider text-muted">no picture yet</span>;
}

/* Colour roles (the approved prototype): cyan is time and selection, magenta motion and the GPU, warm a still and what is
   out of date; a sketch is the board's own neutral ink and the cut is done. */
const STEP_TONE: Readonly<Record<keyof FilmSlotSteps, string>> = { sketch: "bg-fg/75", still: "bg-warm", clip: "bg-brand-magenta", cut: "bg-good" };
function StepTicks({ steps, className }: { steps: FilmSlotSteps; className?: string }) {
  return <span aria-hidden className={cn("flex gap-px", className)}>
    {FILM_SLOT_STEPS.map((step) => <span key={step} data-step={step} data-mark={steps[step]}
      className={cn("h-1 flex-1 rounded-full", steps[step] === "done" ? STEP_TONE[step] : steps[step] === "redraw" ? "bg-warm/60" : steps[step] === "working" ? cn(STEP_TONE[step], "zb-prod-pulse") : steps[step] === "failed" ? "bg-danger" : "bg-white/15")} />)}
  </span>;
}
const stepsSentence = (steps: FilmSlotSteps) => FILM_SLOT_STEPS.map((step) => `${STEP_WORDS[step]} ${MARK_WORDS[steps[step]]}`).join(" · ");

/** One frame of the strip: its picture, its number, and its way to the cut. Choosing it chooses its card. */
function StripSlot({ slot, pictures, plan = false, selected, live, onChoose, draftKey = null, onDragStart, onDragEnd, onKeyDown }: {
  slot: Slot; pictures: FilmPlanPictures; selected: boolean; live: boolean; onChoose: () => void;
  /** "The plan" is chosen: the slot draws its plan frame whatever picture it has reached. */
  plan?: boolean;
  /** Set when the plan can be rearranged: the slot drags, and Alt with the arrows moves it (spec §5.1). */
  draftKey?: string | null;
  onDragStart?: (event: ReactDragEvent<HTMLButtonElement>) => void;
  onDragEnd?: () => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
}) {
  return <button type="button" aria-pressed={selected} data-film-slot={slot.number} data-draft-key={draftKey ?? undefined} draggable={draftKey ? true : undefined}
    aria-label={`Shot ${slot.number}${slot.title ? `, ${slot.title}` : ""}, ${filmPlanSeconds(slot.seconds)}. ${stepsSentence(slot.steps)}${draftKey ? ". Drag, or Alt with the arrow keys, to rearrange" : ""}`}
    title={`${String(slot.number).padStart(2, "0")} · ${slot.title || `Shot ${slot.number}`} · ${filmPlanSeconds(slot.seconds)}\n${stepsSentence(slot.steps)}${draftKey ? "\nDrag to rearrange (a draft: nothing changes until you accept)" : ""}`}
    onDragStart={draftKey ? onDragStart : undefined} onDragEnd={draftKey ? onDragEnd : undefined} onKeyDown={draftKey ? onKeyDown : undefined}
    className={cn("focusable group @container relative block h-full w-full overflow-hidden rounded-lg bg-black transition",
      selected ? "z-[1] ring-2 ring-accent shadow-[0_0_22px_-4px_var(--color-accent)]" : live ? "ring-2 ring-accent/70" : "ring-1 ring-white/10 hover:ring-line-strong")}
    onClick={onChoose}>
    <SlotFilm slot={slot} pictures={pictures} plan={plan} />
    <span aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/45 via-transparent to-black/75" />
    <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-2.5 bg-black/60 zb-prod-sprockets" />
    <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-(--sc) shadow-[0_0_8px_var(--sc)]" />
    <span className="absolute left-1.5 top-3.5 rounded bg-black/70 px-1 font-mono text-3xs font-bold leading-4 text-accent">{String(slot.number).padStart(2, "0")}</span>
    <SlotState slot={slot} />
    <span className="absolute bottom-2.5 right-1.5 hidden rounded bg-black/70 px-1 font-mono text-3xs leading-4 text-fg @min-[4rem]:block">{filmPlanSeconds(slot.seconds).replace(" s", "s")}</span>
    <StepTicks steps={slot.steps} className="absolute inset-x-1.5 bottom-1" />
  </button>;
}

/** The strip's picture: the slot's frame repeated along it, as a film runs; the Director's placeholder before one exists, or with `plan`. */
function SlotFilm({ slot, pictures, plan = false }: { slot: Slot; pictures: FilmPlanPictures; plan?: boolean }) {
  const picture = filmSlotPicture(slot);
  if (!picture.ref || (plan && slot.placeholder)) return <SlotArt slot={slot} pictures={pictures} plan={plan} />;
  return <span data-film-picture={picture.kind} className="absolute inset-0 block bg-repeat-x"
    style={{ backgroundImage: `url(${viewUrl(picture.ref, { width: 320 })})`, backgroundSize: "auto 100%" }} />;
}

/** One shot in the whole-film overview: its picture repeated along it, or its place dimmed before anything is drawn. */
function OverviewFrame({ slot, pictures }: { slot: Slot; pictures: FilmPlanPictures }) {
  const picture = filmSlotPicture(slot);
  const place = picture.ref ? null : slot.placeholder ? pictures.picture(slot.placeholder) : null;
  const ref = picture.ref ?? place;
  if (!ref) return <span className="absolute inset-0 block bg-linear-to-b from-panel-2 to-bg" />;
  return <span className={cn("absolute inset-0 block bg-repeat-x", picture.ref ? null : "opacity-45 grayscale")}
    style={{ backgroundImage: `url(${viewUrl(ref, { width: 320 })})`, backgroundSize: "auto 100%" }} />;
}

/* The furthest step a slot has reached, as a word and a dot (never colour alone), where the slot is wide enough. */
const STATE_WORDS: Readonly<Record<ReturnType<typeof filmSlotPicture>["kind"], { readonly word: string; readonly dot: string }>> = {
  clip: { word: "clip", dot: "bg-brand-magenta" }, still: { word: "still", dot: "bg-warm" }, sketch: { word: "sketch", dot: "bg-fg/75" }, placeholder: { word: "plan", dot: "bg-muted" },
};
function SlotState({ slot }: { slot: Slot }) {
  const kind = filmSlotPicture(slot).kind;
  const redraw = kind === "sketch" && slot.steps.sketch === "redraw";
  const state = redraw ? { word: "redraw", dot: "bg-warm" } : STATE_WORDS[kind];
  return <span className={cn("absolute right-1.5 top-3.5 hidden items-center gap-1 rounded-full bg-black/70 px-1.5 text-3xs font-semibold uppercase leading-4 tracking-wider ring-1 @min-[5.5rem]:flex",
    redraw ? "text-warm ring-warm/60" : "text-fg ring-white/20")}>
    <span aria-hidden className={cn("size-1.5 rounded-full", state.dot)} />{state.word}
  </span>;
}

/** Under each card: its way to the cut; under the chosen one, its panel and, once built, the way to its still. */
function SlotFooter({ slot, open, tools = null, sketch = null, onOpenPanel, onOpenStill }: { slot: Slot; open: boolean; tools?: ReactNode;
  /** Under the chosen card: the press that draws its sketch where it is not drawn yet, and what the sketch is (issue #255). */
  sketch?: ReactNode; onOpenPanel?: () => void; onOpenStill?: () => void }) {
  return <div className="space-y-1.5">
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
      <StepTicks steps={slot.steps} className="w-16" />
      <span className={open ? undefined : "sr-only"}>{stepsSentence(slot.steps)}</span>
      {slot.placeholder?.draft?.changed && <span className="font-semibold uppercase tracking-wider text-warm">{slot.placeholder.draft.copy ? "new · draft" : "draft"}</span>}
    </p>
    {open && sketch}
    {open && tools}
    {open && (onOpenPanel || onOpenStill) && <div className="flex flex-wrap gap-2">
      {onOpenPanel && <Button size="xs" variant="subtle" onClick={onOpenPanel}>Open the panel</Button>}
      {onOpenStill && <Button size="xs" variant="subtle" onClick={onOpenStill}>Its still, on Still <span aria-hidden>→</span></Button>}
    </div>}
  </div>;
}

/**
 * A scene read from the board alone, with no plan in hand. A Film panel carries the plan it was built from
 * (`filmPanelShotPlan`), so its card is the plan's card (`ShotPlaceholder`): its framing, figure, camera arrows and what
 * moves, until the Director's reading brings the scene's title, its places and the blocking. A hand panel (no plan
 * behind it): its picture, number and beat.
 */
function BoardCards({ ribbon, selectedKey, pictures, onChoose, onOpenPanel, sketchFor = () => null, planView = false, note = null }: {
  ribbon: Ribbon; selectedKey: string | null; pictures: FilmPlanPictures; onChoose: (slot: Slot) => void; onOpenPanel: (panelId: string) => void;
  /** Under the chosen card: its sketch's press and line (`FilmPanelSketch`). */
  sketchFor?: (slot: Slot) => ReactNode;
  /** "The plan" is chosen: a Film panel's card draws its plan frame whatever picture it has reached. */
  planView?: boolean;
  /** Over the cards: where their plan comes from while it is the panels' own. */
  note?: ReactNode;
}) {
  if (ribbon.slots.some((slot) => !!slot.placeholder)) return <div className="space-y-3">
    <p className="flex flex-wrap items-baseline gap-x-3"><SectionLabel>Scene {ribbon.number}</SectionLabel>
      <span className="text-sm font-semibold tabular-nums">{filmPlanClock(ribbon.seconds)} · {ribbon.slots.length} shot{ribbon.slots.length === 1 ? "" : "s"}</span></p>
    {note}
    <ol aria-label={`Scene ${ribbon.number}'s shots`} className="grid gap-x-4 gap-y-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {ribbon.slots.map((slot) => {
        const on = slot.key === selectedKey, open = slot.panel ? () => onOpenPanel(slot.panel!.id) : undefined;
        if (slot.placeholder) return <ShotPlaceholder key={slot.key} shot={slot.placeholder} picture={pictures.picture(slot.placeholder)} face={pictures.face} number={slot.number} title={slot.title}
          art={planView ? null : cardArt(slot)} selected={on} onSelect={() => onChoose(slot)} footer={<SlotFooter slot={slot} open={on} sketch={on ? sketchFor(slot) : null} onOpenPanel={open} />} />;
        return <BoardCard key={slot.key} slot={slot} selectedKey={selectedKey} pictures={pictures} onChoose={onChoose} onOpenPanel={onOpenPanel} sketchFor={sketchFor} />;
      })}
    </ol>
  </div>;
  return <div className="space-y-3">
    <p className="flex flex-wrap items-baseline gap-x-3"><SectionLabel>Scene {ribbon.number}</SectionLabel>
      <span className="text-sm font-semibold tabular-nums">{filmPlanClock(ribbon.seconds)} · {ribbon.slots.length} panel{ribbon.slots.length === 1 ? "" : "s"}</span></p>
    <ol aria-label={`Scene ${ribbon.number}'s panels`} className="grid gap-x-4 gap-y-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {ribbon.slots.map((slot) => <BoardCard key={slot.key} slot={slot} selectedKey={selectedKey} pictures={pictures} onChoose={onChoose} onOpenPanel={onOpenPanel} sketchFor={sketchFor} />)}
    </ol>
  </div>;
}

/** Where a Film panel's card reads its plan from while the Director's own is not in hand, and why. */
function PanelPlanNote({ reading, error }: { reading: boolean; error: string | null }) {
  return <p role="status" data-panel-plan-note={reading ? "reading" : error ? "unread" : "panels"} className="max-w-4xl text-xs leading-relaxed text-muted">
    {reading ? "Each card shows the plan its panel was built from while the Director's plan is read; the scene's title, its places and where everyone moves come with it."
      : error ? `The Director's plan could not be read (${error}). Each card shows the plan its panel was built from.`
      : "Each card shows the plan its panel was built from: the Director's plan in hand has no timing for these shots."}
  </p>;
}

/** One board panel with no plan behind it: its picture, number and beat. */
function BoardCard({ slot, selectedKey, pictures, onChoose, onOpenPanel, sketchFor = () => null }: { slot: Slot; selectedKey: string | null; pictures: FilmPlanPictures; onChoose: (slot: Slot) => void; onOpenPanel: (panelId: string) => void;
  sketchFor?: (slot: Slot) => ReactNode }) {
  return <li className="min-w-0 space-y-2">
        <button type="button" aria-pressed={slot.key === selectedKey} aria-label={`Panel ${slot.number}${slot.title ? `, ${slot.title}` : ""}`} onClick={() => onChoose(slot)}
          className={cn("focusable relative block aspect-video w-full overflow-hidden rounded-lg bg-black", slot.key === selectedKey ? "ring-2 ring-accent" : "ring-1 ring-line")}>
          <SlotArt slot={slot} pictures={pictures} />
          <span className="absolute left-2 top-2 rounded bg-bg/85 px-1.5 py-0.5 font-mono text-2xs text-fg">{String(slot.number).padStart(2, "0")}</span>
        </button>
        <p className="text-sm font-medium leading-snug">{slot.title || `Panel ${slot.number}`}</p>
        <SlotFooter slot={slot} open={slot.key === selectedKey} sketch={slot.key === selectedKey ? sketchFor(slot) : null} onOpenPanel={slot.panel ? () => onOpenPanel(slot.panel!.id) : undefined} />
      </li>;
}

/**
 * THE SCENE'S CAST AND SETTING, FROM ITS HEADER (spec §1.4). Both are kept on the board's scene band, which is one scene
 * of the story: where the Director set several scenes up inside it, the popover says the change reaches all of them.
 */
function SceneTools({ ribbon, ribbons, board, projectId, onBoardChanged }: { ribbon: Ribbon; ribbons: readonly Ribbon[]; board: StoryboardBoardV1; projectId: string; onBoardChanged: (board: StoryboardBoardV1) => void }) {
  const band = ribbon.boardScene!;
  const sharing = ribbons.filter((entry) => entry.boardScene === band).map((entry) => entry.number);
  const reach = sharing.length > 1 ? `Kept for the whole scene of your story this belongs to: scenes ${sharing[0]}–${sharing[sharing.length - 1]} here.` : null;
  const sketched = board.panels.filter((panel) => panel.sceneNumber === band && panel.art).length;
  return <span className="flex flex-wrap items-center gap-2">
    <TimelinePopover label={`Scene ${ribbon.number}'s cast`} summary={<>Cast <span aria-hidden>▾</span></>} align="left">
      <div className="space-y-2 text-xs">
        {reach && <p className="text-muted">{reach}</p>}
        <StoryboardSceneCast projectId={projectId} board={board} sceneNumber={band} onBoardChanged={onBoardChanged} />
      </div>
    </TimelinePopover>
    <TimelinePopover label={`Scene ${ribbon.number}'s setting`} summary={<>Setting <span aria-hidden>▾</span></>} align="left" wide>
      <div className="space-y-2 text-xs">
        {reach && <p className="text-muted">{reach}</p>}
        {sketched > 0 && <p className="text-warm">Changing the setting marks {sketched} sketch{sketched === 1 ? "" : "es"} for redrawing; nothing redraws until you ask.</p>}
        <StoryboardSceneSetting projectId={projectId} board={board} sceneNumber={band} onBoardChanged={onBoardChanged} />
      </div>
    </TimelinePopover>
  </span>;
}

/**
 * A SMALL FLOATING PANEL FROM A HEADER (a native disclosure: it opens and closes by keyboard with no script, and its
 * contents stay mounted while closed, so a sketch pass started inside it keeps running). From sm it hangs under its
 * button; on a phone it is a sheet across the screen.
 */
function TimelinePopover({ label, summary, children, wide = false, align = "right" }: { label: string; summary: ReactNode; children: ReactNode; wide?: boolean; align?: "left" | "right" }) {
  return <details className="group/pop relative">
    <summary aria-label={label} title={label} className="focusable flex h-8 cursor-pointer list-none items-center gap-1 rounded-md px-2.5 text-xs font-medium text-muted ring-1 ring-line hover:text-fg hover:ring-line-strong group-open/pop:text-fg group-open/pop:ring-accent/60 [&::-webkit-details-marker]:hidden">
      {summary}
    </summary>
    <div role="group" aria-label={label} className={cn(OVERLAY, "zb-ft-pop fixed inset-x-3 top-24 z-40 max-h-[75vh] overflow-y-auto p-3 sm:absolute sm:inset-x-auto sm:top-full sm:mt-2",
      align === "right" ? "sm:right-0" : "sm:left-0", wide ? "sm:w-[34rem]" : "sm:w-80")}>
      {children}
    </div>
  </details>;
}

/** The marks, said once: the board's arrows (the old Arrow key) and each slot's four steps. */
function TimelineKey() {
  const arrow = (color: string, both = false) => <svg width="26" height="8" aria-hidden>
    <line x1={both ? 8 : 1} y1="4" x2="18" y2="4" stroke={color} strokeWidth="2" strokeLinecap="round" />
    <polygon points="25,4 17,1 17,7" fill={color} />
    {both && <polygon points="1,4 9,1 9,7" fill={color} />}
  </svg>;
  return <div className="space-y-3 text-xs text-muted">
    <div className="space-y-1.5">
      <SectionLabel>Arrows on a picture</SectionLabel>
      <p className="flex items-center gap-2">{arrow("rgba(34,204,255,0.92)")} the camera moves</p>
      <p className="flex items-center gap-2">{arrow("rgba(255,79,139,0.94)")} something in the shot moves</p>
      <p className="flex items-center gap-2">{arrow("rgba(255,79,139,0.94)", true)} the Director planned a movement; the words under it say what</p>
      <p className="flex items-center gap-2"><svg width="26" height="8" aria-hidden><circle cx="3" cy="4" r="2" fill="rgba(255,79,139,0.94)" />
        <line x1="5" y1="4" x2="18" y2="4" stroke="rgba(255,79,139,0.94)" strokeWidth="2" strokeLinecap="round" /><polygon points="25,4 17,1 17,7" fill="rgba(255,79,139,0.94)" /></svg>
        where the blocking moves someone across the frame, from where they start to where they end</p>
      <p className="flex items-center gap-2"><svg width="26" height="14" aria-hidden><polygon points="12.4,1 13.6,1 15.2,8 17.8,8 13,13 8.2,8 10.8,8" fill="rgba(255,79,139,0.94)" /></svg>
        widening down toward you, they come toward the camera; pointing up and narrowing, they go away from it</p>
      <p>No arrows means the frame holds still.</p>
      <p>Pictures shows each shot&apos;s furthest picture. The plan draws every shot as the Director planned it, whatever has been made.</p>
    </div>
    <div className="space-y-1.5">
      <SectionLabel>Under each shot</SectionLabel>
      <p className="flex items-center gap-2"><StepTicks steps={{ sketch: "done", still: "done", clip: "done", cut: "done" }} className="w-16" /> sketch ▸ still ▸ clip ▸ in the cut</p>
      <p>Lit is done; amber on a sketch is a redraw; a pulse is on the GPU; red failed. The picture is the furthest one reached.</p>
    </div>
    <p>Space plays the film from the playhead, holding each picture for its length.</p>
    <p>To rearrange, drag a shot or a scene&apos;s title on the strip, press Alt with the arrow keys, or use a chosen card&apos;s Plan row. Each change is a draft in the tray: nothing is written until you review and accept it.</p>
  </div>;
}
