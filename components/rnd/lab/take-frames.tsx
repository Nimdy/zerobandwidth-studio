"use client";

import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { labFrameAtTime, labTimeOfFrame } from "@/lib/lab/lab-transport";
import type { LabInputView } from "@/components/rnd/lab/run-card";
import { LabSendToShot } from "@/components/rnd/lab/send-to-shot";
import { SCREEN_FIT_MEDIA } from "@/components/ui/primitives";
import { LabTransportBar, useLabTransport } from "@/components/rnd/lab/lab-transport";
import { LabViewer } from "@/components/rnd/lab/lab-viewer";

/**
 * USE THIS FRAME (2026-09-27): a finished take in the Lab viewer (zoom, compare, full screen, the Lab transport;
 * lab-viewer.tsx, 2026-12-10), and Save frame N under it for the frame on screen.
 *
 * The page plays the take (its 8-bit view, through `/playable`) and counts
 * frames from its own facts (`GET /api/lab/runs/[id]/frames`: frames, rate,
 * size). Scrubbing pauses the player and shows the chosen frame; "Save frame
 * N" asks the SERVER for frame N by index (`POST /api/lab/inputs
 * { fromTakeFrame: { runId, frame } }`), and the server decodes it with ffmpeg
 * from the take's own file into a lossless PNG. Nothing is captured from the
 * browser's canvas: that is the browser's decode, re-encoded, and may shift
 * colour. The saved picture shown here is the server's PNG, so what is shown
 * is what was stored.
 *
 * A saved frame is a Lab input like an upload, listed in every picture well
 * under "a saved frame" with its Run and frame; from here it can also go
 * straight to a well, to Image → Video or to a shot.
 */

interface FrameFacts {
  readonly frames: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly streamFormat: string | null;
}

interface SavedFrame {
  readonly input: LabInputView;
  readonly origin: { readonly frame: number; readonly ptsSeconds: number | null; readonly runId: string };
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

/* The frame a player time shows, and where to seek to show one: the Lab's one frame count (from 0), the transport's too. */
export { labFrameAtTime, labTimeOfFrame };

export function LabTakeFrames({
  runId,
  src,
  className,
  autoPlay = false,
  startCell = null,
  onUseAsInput,
  onSendToVideo,
  compare = null,
  stage = false,
  saveFrames = true,
}: {
  runId: string;
  /** What the player plays (the take's 8-bit view); the saved frame is always decoded from the take's own file. */
  src: string;
  className?: string;
  autoPlay?: boolean;
  /**
   * Open on the frame a poster's cell shows (0 the first frame, 4 the middle, 8 the last: frame
   * round(cell·(N−1)/8), the poster's own rule), paused there, with "Use this frame" at that frame. The Runs
   * inspector opens an i2v take on its LAST frame, as its tile rests (review, 2026-09-28: frame 0 is only the
   * start picture it was given, so every take sharing one looked the same until played).
   */
  startCell?: number | null;
  onUseAsInput?: (input: LabInputView) => void;
  onSendToVideo?: (input: LabInputView) => void;
  /**
   * A take this one is compared with in the viewer (its parent, or the original it reproduces): already read with
   * the Run, never fetched here. It is drawn at this take's size and follows its clock.
   */
  compare?: { readonly src: string; readonly kind: "video" | "image"; readonly name: string } | null;
  /**
   * On the workbench stage (LabVideoResult): from xl the take fills the stage, Use this frame is one line with no
   * explanation beside it (the explanation is the Save button's title and the take's ⓘ Details), and a saved frame is one
   * line under it, so the stage never scrolls (owner, 2026-12-11).
   */
  stage?: boolean;
  /**
   * Whether a frame of it may be saved (Use this frame). Off for a research take, which the server refuses as a saved
   * frame (lib/lab/lab-take-frame-server.ts): the viewer still plays it and counts its frames, with no Save.
   */
  saveFrames?: boolean;
}) {
  const video = useRef<HTMLVideoElement | null>(null);
  const other = useRef<HTMLVideoElement | null>(null);
  /* A seek asked for before the player had its metadata: made when it has. */
  const pendingSeek = useRef<number | null>(null);
  const [facts, setFacts] = useState<FrameFacts | null>(null);
  const [factsError, setFactsError] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<SavedFrame | null>(null);
  const [error, setError] = useState<string | null>(null);
  /* The take is the clock; a compared take follows it. Frames are the take's own count at its own rate. */
  const transport = useLabTransport([video, other], facts ? { frameSeconds: 1 / facts.fps, clockFrames: facts.frames } : {});

  useEffect(() => {
    let cancelled = false;
    setFacts(null);
    setFactsError(null);
    setSaved(null);
    setFrame(0);
    void (async () => {
      try {
        const response = await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/frames`, { cache: "no-store" });
        if (!response.ok) throw new Error(await readError(response));
        const body = (await response.json()) as { facts: FrameFacts };
        if (!cancelled) setFacts(body.facts);
      } catch (cause) {
        if (!cancelled) setFactsError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => { cancelled = true; };
  }, [runId]);

  /* While it plays, or when the native controls are scrubbed, the counter follows the player. */
  const follow = () => {
    const element = video.current;
    if (!element || !facts) return;
    setFrame(labFrameAtTime(element.currentTime, facts.fps, facts.frames));
  };

  const seekTo = (clamped: number, fps: number) => {
    const element = video.current;
    if (!element) return;
    element.pause();
    if (element.readyState >= 1) {
      element.currentTime = labTimeOfFrame(clamped, fps);
      pendingSeek.current = null;
    } else pendingSeek.current = clamped;
  };

  /* The frame to open on, once the take's frames are counted. */
  useEffect(() => {
    if (!facts || startCell === null) return;
    const cell = Math.max(0, Math.min(8, startCell));
    const start = Math.max(0, Math.min(facts.frames - 1, Math.round((cell * (facts.frames - 1)) / 8)));
    setFrame(start);
    seekTo(start, facts.fps);
  }, [facts, startCell]);

  const onMetadata = () => {
    if (pendingSeek.current === null || !facts) return;
    const at = pendingSeek.current;
    pendingSeek.current = null;
    seekTo(at, facts.fps);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/lab/inputs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromTakeFrame: { runId, frame } }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setSaved((await response.json()) as SavedFrame);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  const seconds = facts ? frame / facts.fps : 0;
  /* The take plays in the Lab viewer from the Lab's one transport (play, frames, scrub, speed, loop, sound), with a take it is compared with following it. */
  const composed = {
    ...transport.events,
    onTimeUpdate: (event: SyntheticEvent<HTMLVideoElement>) => { if (event) transport.events.onTimeUpdate(event); follow(); },
    onSeeked: (event: SyntheticEvent<HTMLVideoElement>) => { if (event) transport.events.onSeeked(event); follow(); },
    onLoadedMetadata: (event: SyntheticEvent<HTMLVideoElement>) => { if (event) transport.events.onLoadedMetadata(event); onMetadata(); },
  };
  /* How Save makes its picture: beside it off the stage, in its title (and the take's Details) on the stage. */
  const how = facts ? `Stop on a frame (Pause, −1 / +1 frame, or , and . with the viewer focused) and save it as a picture you can animate, edit or send to a shot. It is decoded by ffmpeg from the take's own file, frame ${frame} by index, at full size as a lossless PNG${facts.streamFormat ? ` (the stream is ${facts.streamFormat})` : ""}, and kept in the Lab's inputs with this Run and frame beside it.` : undefined;
  const savedFacts = saved ? `sha256 ${saved.input.sha256.slice(0, 16)} · ${saved.input.width}×${saved.input.height} · Run ${saved.origin.runId.slice(0, 8)}` : "";
  const savedWords = saved ? `Saved frame ${saved.origin.frame}${saved.origin.ptsSeconds === null ? "" : ` (${saved.origin.ptsSeconds.toFixed(3)} s)`} as a Lab input. This is the stored PNG.` : "";
  const savedActions = saved ? (
    <>
      {onUseAsInput && (
        <button type="button" onClick={() => onUseAsInput(saved.input)} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">Use as input</button>
      )}
      {onSendToVideo && (
        <button type="button" onClick={() => onSendToVideo(saved.input)} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">Animate →</button>
      )}
    </>
  ) : null;
  return (
    <div className={cn("space-y-2", stage && "xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:gap-2 xl:space-y-0")}>
      <LabViewer
        label={`Take ${runId.slice(0, 8)}`}
        width={facts?.width ?? 1920}
        height={facts?.height ?? 1080}
        stageMedia={stage}
        viewportClassName={cn(SCREEN_FIT_MEDIA, className)}
        transport={transport}
        resultName="This take"
        sourceName={compare?.name ?? "Source"}
        defaultCompare="result"
        result={(layer) => (
          <video
            ref={video}
            key={src}
            src={src}
            aria-label="The take"
            autoPlay={autoPlay}
            loop={transport.loop}
            muted={transport.muted}
            playsInline
            preload="auto"
            {...composed}
            className={cn(layer.className, "bg-black")}
          />
        )}
        source={compare ? (layer) => compare.kind === "video"
          ? <video ref={other} key={compare.src} src={compare.src} aria-label={`The ${compare.name.toLowerCase()}`} muted loop={transport.loop} playsInline preload="auto" {...transport.events} className={cn(layer.className, "bg-black")} />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={compare.src} alt={`The ${compare.name.toLowerCase()}`} draggable={false} className={layer.className} />
        : null}
        bar={<LabTransportBar transport={transport} scrubLabel="Scrub the take" sound speed loop />}
      />
      {/* Under the viewer, one line: the frame on screen, and Save, which asks the server for exactly that frame (how, in its title and the short note). */}
      <div data-lab-use-frame="" className="shrink-0 space-y-1.5 rounded-md border border-line/70 bg-bg/40 px-2 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-2xs font-semibold uppercase tracking-wider text-muted">{saveFrames ? "Use this frame" : "Frame"}</span>
          {facts ? (
            <span className="font-mono text-2xs text-muted">
              frame {frame} of {facts.frames - 1} · {seconds.toFixed(3)} s · {facts.width}×{facts.height}
            </span>
          ) : (
            <span className="text-2xs text-muted">{factsError ?? "Reading the take's frames…"}</span>
          )}
          {facts && saveFrames && !saved && !stage && (
            <span className="min-w-0 flex-1 truncate text-3xs text-muted/90" title={how}>
              a lossless PNG of frame {frame}, decoded by ffmpeg from the take&apos;s own file
            </span>
          )}
          {facts && saveFrames && (
            <button type="button" onClick={() => void save()} disabled={saving} title={stage ? how : undefined} className="focusable ml-auto shrink-0 rounded-md bg-accent px-2.5 py-1 text-meta font-semibold text-bg hover:brightness-125 disabled:opacity-50">
              {saving ? "Saving…" : `Save frame ${frame}`}
            </button>
          )}
        </div>
        {error && <p className="text-2xs leading-relaxed text-danger">{error}</p>}
        {saved && stage && (
          /* On the stage the saved frame is one line: its picture small, what it is, its facts and where it can go. */
          <div data-lab-saved-frame="" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={labMediaUrl(saved.input.ref, 640)} alt={`Saved frame ${saved.origin.frame}`} title={savedFacts} className="h-9 w-auto rounded border border-line bg-bg object-contain" />
            <span className="text-2xs text-good">{savedWords}</span>
            <span className="min-w-0 truncate font-mono text-3xs text-muted" title={savedFacts}>{savedFacts}</span>
            <span className="ml-auto flex flex-wrap items-center gap-1.5">
              {savedActions}
              <LabSendToShot source={{ kind: "lab-input", sha256: saved.input.sha256 }} what={`frame ${saved.origin.frame}`} />
            </span>
          </div>
        )}
        {saved && !stage && (
          <div className="grid gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={labMediaUrl(saved.input.ref, 640)} alt={`Saved frame ${saved.origin.frame}`} className="w-full rounded border border-line bg-bg object-contain" />
            <div className="min-w-0 space-y-1.5">
              <p className="text-2xs leading-relaxed text-good">{savedWords}</p>
              <p className="break-all font-mono text-3xs text-muted">{savedFacts}</p>
              <div className="flex flex-wrap items-center gap-1.5">{savedActions}</div>
              <LabSendToShot source={{ kind: "lab-input", sha256: saved.input.sha256 }} what={`frame ${saved.origin.frame}`} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
