"use client";

import { useMemo, useState } from "react";
import { ProjectSong } from "@/components/project-song";
import { Badge, Button, PANEL_2, Spinner } from "@/components/ui/primitives";
import { StoryboardArrowOverlay } from "@/components/storyboard/storyboard-arrow-overlay";
import { useAnimaticPlayback } from "@/components/storyboard/use-animatic-playback";
import { exportStoryboardAnimatic, updateStoryboardPanel, viewUrl } from "@/lib/api-client";
import {
  scaleStoryboardHolds,
  STORYBOARD_PANEL_HEIGHT,
  STORYBOARD_PANEL_WIDTH,
  storyboardBoardDurationSeconds,
  storyboardPanelHoldSeconds,
  type StoryboardBoardV1,
  type StoryboardPanelV1,
} from "@/lib/projects/storyboard-board-types";
import {
  storyboardNextPanel,
  storyboardPanelMotionCaption,
  storyboardPanelMotionDisplay,
} from "@/lib/projects/planning/director-motion";
import { projectAudioBed } from "@/lib/projects/project-song";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * THE ANIMATIC: the board played as a cut, before anything renders.
 *
 * The oldest tool in the trade and the cheapest. Static panels held for their
 * durations against an audio bed answers "does this cut work" for the price of a
 * wav file, hours before a GPU is involved.
 *
 * THE AUDIO IS THE PROJECT SONG. Until 2026-09-02 the track was picked from the
 * browser into an object URL -- immediate, stored nowhere, gone on reload --
 * because #18 had not settled the project's track model and a second storage
 * shape would have been the thing to undo. The model is settled now, and it is
 * small: `Project.song`, one measured file, attached with the `ProjectSong`
 * control below and shared with the timeline and the export. The duration the
 * fit uses is the one ffmpeg measured at attach time, not the browser's guess.
 *
 * NOTHING HERE RENDERS. The one write is the fit, which re-times holds.
 */
export function StoryboardAnimatic({
  projectId,
  project,
  board,
  motionNames = [],
  handEditedPanelIds = [],
  onSelectPanel,
  onBoardChanged,
  onProjectChanged,
}: {
  projectId: string;
  /** For the song. The board itself still arrives separately, because it is locally owned. */
  project: Project;
  board: StoryboardBoardV1;
  /** The names the build keeps out of clip text, so a planned panel shows the move its clip is written with. */
  motionNames?: readonly string[];
  /** Planned panels whose words a person edited, by the server's hash: they move by their own fields. */
  handEditedPanelIds?: readonly string[];
  /** Clicking the strip opens that panel, so a re-time is one click from a watch. */
  onSelectPanel: (panelId: string) => void;
  onBoardChanged: (board: StoryboardBoardV1) => void;
  /** Attaching or detaching the song writes the PROJECT; this carries the result out. */
  onProjectChanged: (project: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  /*
   * THE BED IS THE CLOCK: the song, else the voiceover (a narrated film is cut
   * to its narration -- stage 9's "durations come from the voiceover"). One
   * rule with the timeline and the target length, `projectAudioBed`. When the
   * bed is the song and a voiceover exists too, the voice plays along on a
   * second element, mirrored to the clock, so the cut is judged against both.
   */
  const bed = projectAudioBed(project);
  const song = bed?.track ?? null;
  const audioSrc = song ? viewUrl(song.ref) : null;
  const voice = bed?.slot === "song" ? project.voiceover ?? null : null;
  const voiceSrc = voice ? viewUrl(voice.ref) : null;
  /* Measured by ffmpeg when the track was attached; the browser's estimate is not consulted. */
  const audioDuration = song ? song.durationSeconds : null;
  const [fitting, setFitting] = useState(false);
  const [fitNote, setFitNote] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const ordered = useMemo(
    () => [...board.panels].sort((a, b) => a.order - b.order),
    [board.panels],
  );
  const total = storyboardBoardDurationSeconds(board);
  /* The clock, the audio as its master when there is audio, and seeking: one owner shared with the Board's film timeline. */
  const { playing, setPlaying, clock, seek, audioRef, voiceRef } = useAnimaticPlayback({ total, audioSrc, voiceSrc });

  /*
   * Cumulative start time per panel, computed once per board change. The
   * animatic, the strip widths and the playhead all read this one array, so
   * they cannot disagree about where a panel begins.
   */
  const timeline = useMemo(() => {
    let at = 0;
    return ordered.map((panel) => {
      const hold = storyboardPanelHoldSeconds(panel);
      const entry = { panel, start: at, end: at + hold, hold };
      at += hold;
      return entry;
    });
  }, [ordered]);

  const current = timeline.find((entry) => clock >= entry.start && clock < entry.end)
    ?? timeline[timeline.length - 1]
    ?? null;
  /* The move the held panel's clip is written with: a Director panel's plan, read the way the build reads it. */
  const currentMotion = current
    ? storyboardPanelMotionDisplay(current.panel, {
      names: motionNames,
      handEditedPanelIds,
      next: storyboardNextPanel(ordered, current.panel, project.shots),
    })
    : null;
  const currentCaption = current && currentMotion ? storyboardPanelMotionCaption(current.panel, currentMotion) : "";

  /**
   * Re-time the whole board to the track by SCALING every hold.
   *
   * Not flattening: the producer's relative timing is the work, and an
   * establishing frame earning four times a quick cut should keep earning it.
   * Exact fit is not always reachable, because every hold is clamped to what a
   * take can render -- so the residual is reported rather than hidden.
   */
  async function fitToTrack() {
    if (audioDuration === null) return;
    setFitting(true);
    setFitNote(null);
    try {
      const plan = scaleStoryboardHolds(board, audioDuration);
      let latest: StoryboardBoardV1 | null = null;
      for (const hold of plan.holds) {
        const result = await updateStoryboardPanel(projectId, hold.panelId, {
          holdSeconds: hold.holdSeconds,
        });
        if (result.board) latest = result.board;
      }
      if (latest) onBoardChanged(latest);
      setFitNote(
        Math.abs(plan.residualSeconds) < 0.25
          ? `Fitted to ${formatClock(plan.totalSeconds)}.`
          : `Closest fit is ${formatClock(plan.totalSeconds)}, `
            + `${formatClock(Math.abs(plan.residualSeconds))} `
            + `${plan.residualSeconds < 0 ? "over" : "under"} the track. `
            + "Holds cannot go past what a take can render, so add or remove panels.",
      );
    } catch (cause) {
      setFitNote(cause instanceof Error ? cause.message : "Could not re-time the board.");
    } finally {
      setFitting(false);
    }
  }

  const delta = audioDuration === null ? null : total - audioDuration;

  /*
   * The mp4 pass: sketches held for their holds, the song underneath, cut to the
   * holds' total so an over- or under-run stays visible. CPU only, ffmpeg.
   */
  async function exportMp4() {
    setExporting(true);
    setExportNote(null);
    try {
      const result = await exportStoryboardAnimatic(projectId);
      onBoardChanged(result.board);
      const blanks = result.animatic.blankPanels;
      setExportNote(
        blanks > 0
          ? `Rendered ${formatClock(result.animatic.seconds)}; ${blanks} unsketched panel${blanks === 1 ? "" : "s"} shown as a blank card.`
          : `Rendered ${formatClock(result.animatic.seconds)}.`,
      );
    } catch (cause) {
      setExportNote(cause instanceof Error ? cause.message : "Could not render the animatic.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className={cn(PANEL_2)}>
      <button
        type="button"
        className="focusable flex w-full items-center gap-2 px-3 py-2 text-left"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
          Animatic
        </span>
        <Badge tone="muted">{formatClock(total)}</Badge>
        <span className="ml-auto text-2xs text-muted">{open ? "Hide" : "Watch"}</span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          {timeline.length === 0 ? (
            <p className="text-meta text-muted">Add panels first. There is nothing to play.</p>
          ) : (
            <>
              {/* The held frame. Arrows ride along, because they are the direction. */}
              <div
                className={cn(PANEL_2, "relative mx-auto w-full max-w-xl overflow-hidden")}
                style={{ aspectRatio: `${STORYBOARD_PANEL_WIDTH} / ${STORYBOARD_PANEL_HEIGHT}` }}
              >
                {current?.panel.art ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={viewUrl(current.panel.art.ref)}
                    alt={currentCaption}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="grid h-full place-items-center px-6 text-center text-meta leading-relaxed text-muted">
                    {current ? current.panel.beat || "no sketch yet" : "no sketch yet"}
                  </span>
                )}
                {currentMotion && (
                  <StoryboardArrowOverlay
                    camera={currentMotion.camera}
                    subjectArrows={currentMotion.subjectArrows}
                  />
                )}
              </div>

              <div className="text-center text-2xs text-muted">
                {currentCaption}
              </div>

              {/* The strip. Width is proportional to hold, so the CUT is visible. */}
              <div className="flex h-10 w-full gap-px overflow-hidden rounded border border-line">
                {timeline.map((entry) => {
                  const active = current?.panel.id === entry.panel.id;
                  return (
                    <button
                      key={entry.panel.id}
                      type="button"
                      title={`${entry.panel.beat || "panel"} · ${entry.hold}s`}
                      style={{ flexGrow: entry.hold, flexBasis: 0 }}
                      className={`focusable relative min-w-[3px] ${active ? "bg-accent/70" : "bg-panel"} hover:bg-accent/40`}
                      onClick={() => { seek(entry.start); onSelectPanel(entry.panel.id); }}
                    >
                      <span className="sr-only">{entry.panel.beat}</span>
                    </button>
                  );
                })}
              </div>

              <input
                type="range"
                aria-label="Scrub the animatic"
                min={0}
                max={Math.max(total, 0.01)}
                step={0.01}
                value={clock}
                className="w-full"
                onChange={(event) => seek(Number(event.target.value))}
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" onClick={() => setPlaying((value) => !value)}>
                  {playing ? "Pause" : "Play"}
                </Button>
                <Button size="sm" onClick={() => seek(0)}>Back to start</Button>
                <span className="font-mono text-2xs tabular-nums text-muted">
                  {formatClock(clock)} / {formatClock(total)}
                </span>
                <Button
                  size="sm"
                  className="ml-auto"
                  disabled={exporting}
                  title="Render the board as an mp4: sketches held for their holds, the song underneath"
                  onClick={() => void exportMp4()}
                >
                  {exporting ? <Spinner /> : null} Export MP4
                </Button>
              </div>

              {(exportNote || board.animatic) && (
                <p className="text-2xs leading-relaxed text-muted">
                  {exportNote && <span>{exportNote} </span>}
                  {board.animatic && (
                    <a
                      href={viewUrl(board.animatic.ref)}
                      target="_blank"
                      rel="noreferrer"
                      className="focusable underline decoration-dotted underline-offset-2 hover:text-fg"
                    >
                      Open the last animatic · {formatClock(board.animatic.seconds)}
                      {board.animatic.song ? ` · ${board.animatic.song}` : " · silent"}
                    </a>
                  )}
                </p>
              )}

              {/* The project song and the voiceover: the bed this cut is judged against, and the audio the master carries. */}
              <ProjectSong project={project} onChanged={onProjectChanged} />
              <ProjectSong project={project} slot="voiceover" onChanged={onProjectChanged} />

              {fitNote && (
                <p className="text-2xs leading-relaxed text-muted">{fitNote}</p>
              )}

              {song && (
                <div className="flex flex-wrap items-center gap-2 text-2xs text-muted">
                  {delta !== null && Math.abs(delta) >= 0.05 && (
                    /*
                     * The whole reason a producer wants the track here: how far
                     * the cut is from the music, updating as holds change.
                     */
                    <Badge tone={Math.abs(delta) < 1 ? "muted" : "warm"}>
                      {delta > 0 ? "over by " : "under by "}{formatClock(Math.abs(delta))}
                    </Badge>
                  )}
                  <button
                    type="button"
                    disabled={fitting || audioDuration === null}
                    onClick={() => void fitToTrack()}
                    className="focusable rounded border border-line px-2 py-0.5 text-2xs text-fg disabled:opacity-50"
                  >
                    {fitting ? <Spinner /> : null} Fit the board to {bed?.slot === "voiceover" ? "the narration" : "this track"}
                  </button>
                </div>
              )}

              {audioSrc && (
                <audio
                  key={audioSrc}
                  ref={audioRef}
                  src={audioSrc}
                  preload="metadata"
                  onEnded={() => setPlaying(false)}
                />
              )}
              {voiceSrc && (
                <audio key={voiceSrc} ref={voiceRef} src={voiceSrc} preload="metadata" />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** m:ss.t — tenths, because a cut is judged in tenths and minutes are the unit. */
function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}
