"use client";

import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/primitives";
import { labClockHundredths, labClockText, labFollowClock, labFollowerTime, labFrameAtTime, labFrameClockSeconds, labMediaDuration, labTimeOfFrame } from "@/lib/lab/lab-transport";

/**
 * THE LAB'S ONE TRANSPORT: play, pause, a frame back or on, one scrub bar and
 * a clock, driving every player it is given from ONE clock.
 *
 * Compare plays two to four takes with it, and an Upscale or Video → Video
 * wipe plays the source under the result with it. The first player present is
 * the clock (A, or the result); every other one follows it within a frame
 * (`labFollowClock`), so a paused frame of one is the same moment as the
 * other. Scrubbing or stepping pauses every player on the same moment.
 *
 * A player that is clipped (a wipe) or stacked (a flicker) never carries the
 * browser's own controls: `clip-path` clips them with the picture, which is
 * how the wipe lost its play button (owner, 2026-09-26: "no slider and no way
 * to just hit play"). Everything a person operates is here, under the frame.
 *
 * THE BAR SAYS WHICH FRAME IS ON SCREEN (owner, 2026-11-13: "as I am going
 * frame by frame I cannot tell what number I am on"): "frame 89 / 120",
 * counted from 0 as Use this frame and Save frame N count, and the clock to the
 * hundredth. A frame step lands on the MIDDLE of the next frame
 * (`labTimeOfFrame`), never on its edge, where a browser can still show the
 * frame before; the clock on a frame reads that frame's first hundredth, so the
 * time and the frame number always name the same picture. The frame is shown
 * only when the rate is known (the caller's `frameSeconds` or `frameCount`).
 *
 * Browser media only: nothing here makes a request.
 */

type Player = { readonly current: HTMLVideoElement | null };
type MediaEvent = SyntheticEvent<HTMLVideoElement>;

export interface LabTransportOptions {
  /** Seconds per frame when the recipe binds it (Compare reads A's fps). */
  readonly frameSeconds?: number;
  /** Otherwise: one player's frame count, read against that player's own length. */
  readonly frameCount?: { readonly player: number; readonly frames: number } | null;
  /** The clock's own frame count, when the caller has read it (Quick look reads the take's); else its length at the rate. */
  readonly clockFrames?: number | null;
}

export interface LabTransportControl {
  readonly playing: boolean;
  /** The clock's moment and length, in seconds (0 until its metadata is read). */
  readonly time: number;
  readonly duration: number;
  readonly muted: boolean;
  readonly play: () => void;
  readonly pause: () => void;
  readonly toggle: () => void;
  /** Pause every player on this moment of the clock. */
  readonly seek: (seconds: number) => void;
  /** Pause every player on frame n of the clock (its middle), held to the clock's frames. */
  readonly seekFrame: (frame: number) => void;
  /** Pause every player on the middle of the frame `frames` on (or back) from the one on screen. */
  readonly step: (frames: number) => void;
  /** The frame on screen, counted from 0, and how many the clock has; both null while the rate or the length is not known. */
  readonly frame: number | null;
  readonly frameTotal: number | null;
  /** The clock's frame rate, when it is known. */
  readonly fps: number | null;
  /** The clock's moment now, read from its player (exact while it plays): its time and its frame. */
  readonly moment: () => { readonly seconds: number; readonly frame: number | null };
  /** The clock's sound only; a follower is always muted. */
  readonly setMuted: (muted: boolean) => void;
  /** The speed every player plays at (1 is real time); a follower keeps to it. */
  readonly rate: number;
  readonly setRate: (rate: number) => void;
  /** Whether every player starts again at its end (on by default, as the Lab's players always looped). */
  readonly loop: boolean;
  readonly setLoop: (loop: boolean) => void;
  /** Spread on EVERY player: the clock's events move the bar and the followers, a follower's load puts it on the clock. */
  readonly events: {
    readonly onLoadedMetadata: (event: MediaEvent) => void;
    readonly onDurationChange: (event: MediaEvent) => void;
    readonly onLoadedData: (event: MediaEvent) => void;
    readonly onTimeUpdate: (event: MediaEvent) => void;
    readonly onPlay: (event: MediaEvent) => void;
    readonly onPause: (event: MediaEvent) => void;
    readonly onSeeked: (event: MediaEvent) => void;
    readonly onEmptied: (event: MediaEvent) => void;
  };
}

export function useLabTransport(players: readonly Player[], options: LabTransportOptions = {}): LabTransportControl {
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMutedState] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [looping, setLooping] = useState(true);
  const live = useRef({ players, options, speed });
  live.current = { players, options, speed };

  const clock = () => live.current.players.find((player) => player.current)?.current ?? null;
  const followers = () => {
    const leader = clock();
    return live.current.players.map((player) => player.current).filter((video): video is HTMLVideoElement => video !== null && video !== leader);
  };
  const length = () => labMediaDuration(clock()) || duration;
  /* Seconds per frame, and whether that is the take's own rate or the 24 fps a step falls back on. */
  const rate = (): { seconds: number; known: boolean } => {
    const { frameSeconds, frameCount } = live.current.options;
    if (frameSeconds && frameSeconds > 0) return { seconds: frameSeconds, known: true };
    const counted = frameCount ? labMediaDuration(live.current.players[frameCount.player]?.current) : 0;
    return frameCount && frameCount.frames > 0 && counted > 0 ? { seconds: counted / frameCount.frames, known: true } : { seconds: 1 / 24, known: false };
  };
  const frame = () => rate().seconds;
  /* How many frames the clock has: the caller's count, else its length at the rate (null while either is unknown). */
  const total = (): number | null => {
    const given = live.current.options.clockFrames;
    if (given && given > 0) return Math.floor(given);
    const end = length();
    return rate().known && end > 0 ? Math.max(1, Math.round(end / frame())) : null;
  };
  const frameOf = (seconds: number): number | null => {
    const count = total();
    return rate().known && count !== null ? labFrameAtTime(seconds, 1 / frame(), count) : null;
  };
  /* Frame n's middle, held to the clock's frames when they are counted (and to its length by `hold`). */
  const holdFrame = (target: number) => {
    const count = total();
    const at = Math.max(0, count !== null ? Math.min(count - 1, Math.round(target)) : Math.round(target));
    hold(labTimeOfFrame(at, 1 / frame()));
  };
  const follow = () => {
    const leader = clock();
    if (!leader) return;
    for (const follower of followers()) labFollowClock(leader, follower, frame(), live.current.speed);
  };
  /* Every player paused on one moment of the clock: what a scrub, a step and Pause leave on screen. */
  const hold = (seconds: number) => {
    const leader = clock();
    if (!leader) return;
    const end = length();
    const moment = Math.min(Math.max(0, seconds), end > 0 ? end : Math.max(0, seconds));
    for (const video of [leader, ...followers()]) {
      video.pause();
      video.playbackRate = live.current.speed;
    }
    if (leader.currentTime !== moment) leader.currentTime = moment;
    for (const follower of followers()) follower.currentTime = labFollowerTime(follower, moment, frame());
    setPlaying(false);
    setTime(moment);
  };

  const play = () => {
    const leader = clock();
    if (!leader) return;
    const end = length();
    if (end > 0 && leader.currentTime >= end - frame() / 2) leader.currentTime = 0;
    const moment = leader.currentTime;
    /* Only the clock may sound, and only when asked: set on the players themselves, whatever the markup says. */
    leader.muted = muted;
    leader.playbackRate = live.current.speed;
    for (const follower of followers()) {
      follower.muted = true;
      follower.playbackRate = live.current.speed;
      follower.currentTime = labFollowerTime(follower, moment, frame());
      void Promise.resolve(follower.play()).catch(() => undefined);
    }
    setPlaying(true);
    void Promise.resolve(leader.play()).catch(() => setPlaying(false));
  };
  const pause = () => hold(clock()?.currentTime ?? 0);
  const setMuted = (value: boolean) => {
    const leader = clock();
    if (leader) leader.muted = value;
    setMutedState(value);
  };
  /* Speed and Loop are set on the players themselves at once, and kept for the next Play. */
  const setRate = (value: number) => {
    const next = Number.isFinite(value) && value > 0 ? value : 1;
    live.current.speed = next;
    setSpeed(next);
    for (const player of live.current.players) if (player.current) player.current.playbackRate = next;
  };
  const setLoop = (value: boolean) => {
    setLooping(value);
    for (const player of live.current.players) if (player.current) player.current.loop = value;
  };

  const fromClock = (event: MediaEvent) => event.currentTarget === clock();
  const measure = (event: MediaEvent) => {
    if (fromClock(event)) setDuration(labMediaDuration(event.currentTarget));
  };
  const events = {
    onLoadedMetadata: measure,
    onDurationChange: measure,
    onLoadedData: (event: MediaEvent) => {
      const leader = clock();
      if (!leader) return;
      /* A follower that loads after the clock is put on the clock's moment: frame 0 of both, before anything plays. */
      if (event.currentTarget !== leader) {
        labFollowClock(leader, event.currentTarget, frame(), live.current.speed);
        return;
      }
      /*
       * A clock that loads while every player is held on a moment is put on
       * that moment, followers with it: Compare's side-by-side view and its
       * wipe are different players, and a switch between them left the bar on
       * the paused moment over pictures back at frame 0 (seen 2026-09-26).
       * A new file for the clock was already held at 0 by `emptied`.
       */
      if (!playing && time > 0 && Math.abs(leader.currentTime - time) > frame() / 2) hold(time);
    },
    onTimeUpdate: (event: MediaEvent) => {
      if (!fromClock(event)) return;
      setTime(event.currentTarget.currentTime);
      follow();
    },
    onPlay: (event: MediaEvent) => {
      if (!fromClock(event)) return;
      setPlaying(true);
      follow();
    },
    onPause: (event: MediaEvent) => {
      if (!fromClock(event)) return;
      setPlaying(false);
      setTime(event.currentTarget.currentTime);
      follow();
    },
    onSeeked: (event: MediaEvent) => {
      if (!fromClock(event)) return;
      setTime(event.currentTarget.currentTime);
      follow();
    },
    /*
     * The clock was given another file (a Run chosen in Compare, a chain's
     * result replaced as it finishes). Loading it pauses the player WITHOUT a
     * `pause` event, so Pause would stay on the button over a stopped take:
     * every player is held at the start instead, and the button offers Play.
     */
    onEmptied: (event: MediaEvent) => {
      if (!fromClock(event)) return;
      hold(0);
      setDuration(0);
    },
  };

  /*
   * While playing, the followers are checked every painted frame, not only on
   * `timeupdate` (about four times a second), and the bar moves with the
   * clock at up to twenty steps a second.
   *
   * A clock found paused here stopped without a `pause` event reaching this
   * transport: its element was replaced (Compare's layout remounts every take)
   * or reloaded, or there is no clock left. The followers are paused on its
   * moment and the button offers Play again, rather than Pause over takes
   * that sit still (2026-09-26: one click then did nothing visible). A clock
   * that is only buffering is not paused and stays playing; `labFollowClock`
   * holds the followers on its moment until it moves again.
   */
  useEffect(() => {
    if (!playing) return;
    const request = typeof globalThis.requestAnimationFrame === "function" ? globalThis.requestAnimationFrame.bind(globalThis) : null;
    const cancel = typeof globalThis.cancelAnimationFrame === "function" ? globalThis.cancelAnimationFrame.bind(globalThis) : null;
    if (!request || !cancel) return;
    let handle = 0;
    const tick = () => {
      const leader = clock();
      follow();
      if (!leader || leader.paused) {
        setPlaying(false);
        setTime(leader?.currentTime ?? 0);
        return;
      }
      setTime(Math.floor(leader.currentTime * 20) / 20);
      handle = request(tick);
    };
    handle = request(tick);
    return () => cancel(handle);
  }, [playing]);

  return {
    playing,
    time,
    duration: length(),
    muted,
    play,
    pause,
    toggle: () => (playing ? pause() : play()),
    seek: hold,
    seekFrame: holdFrame,
    step: (frames: number) => {
      const now = clock()?.currentTime ?? time;
      /* From the frame on screen (an uncounted clock reads its frame at the 24 fps it steps at), one frame's middle on. */
      holdFrame(labFrameAtTime(now, 1 / frame(), total() ?? Number.MAX_SAFE_INTEGER) + frames);
    },
    frame: frameOf(time),
    frameTotal: rate().known ? total() : null,
    fps: rate().known ? 1 / frame() : null,
    moment: () => {
      const seconds = clock()?.currentTime ?? time;
      return { seconds, frame: frameOf(seconds) };
    },
    setMuted,
    rate: speed,
    setRate,
    loop: looping,
    setLoop,
    events,
  };
}

/** The speeds Speed offers, slowest first (the `<` and `>` keys step through them). */
export const LAB_SPEEDS: readonly number[] = Object.freeze([0.25, 0.5, 1, 1.5, 2]);

function PlayGlyph({ playing }: { playing: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-3 w-3 fill-current">
      {playing ? <path d="M4 2.5h3v11H4zM9 2.5h3v11H9z" /> : <path d="M4.5 2.2v11.6L13.5 8z" />}
    </svg>
  );
}

/**
 * The bar under a frame: Play or Pause, a frame back or on (when `frames`),
 * the frame on screen (when the rate is known: "frame 89 / 120", from 0),
 * the scrub bar with the clock's moment and length, and the clock's sound
 * (when `sound`). One line from `sm` up; on a phone the scrub bar and the clock
 * take the first line and the buttons the second, as a phone's own player does.
 */
export function LabTransportBar({
  transport,
  scrubLabel,
  frames = true,
  sound,
  note,
  speed = false,
  loop = false,
}: {
  transport: LabTransportControl;
  scrubLabel: string;
  frames?: boolean;
  /** Offer the clock's sound; a string says why there is none. */
  sound?: boolean | string;
  note?: string;
  /** Offer Speed (0.25× to 2×) and Loop: the Lab viewer's bar (2026-12-10). */
  speed?: boolean;
  loop?: boolean;
}) {
  const { playing, time, duration, muted, frame, frameTotal, fps } = transport;
  /* Where the pointer is over the scrub bar, and the moment it would scrub to: shown above the bar as it moves. */
  const [hover, setHover] = useState<{ left: number; seconds: number } | null>(null);
  const hoverAt = (event: { clientX: number; currentTarget: { getBoundingClientRect: () => { left: number; width: number } } }) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!(box.width > 0) || !(duration > 0)) return setHover(null);
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    setHover({ left: share * 100, seconds: share * duration });
  };
  const position = duration > 0 ? Math.round(Math.min(1, time / duration) * 1000) : 0;
  /* On a counted frame the clock reads that frame's first hundredth, so the time and the number name one picture. */
  const counted = frame !== null && frameTotal !== null && fps !== null;
  const clock = `${labClockHundredths(counted ? labFrameClockSeconds(frame, fps) : time)} / ${labClockHundredths(duration)}`;
  const button = "order-2 sm:order-none";
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <button type="button" onClick={transport.toggle} className={cn("focusable inline-flex items-center gap-1.5 rounded-md border px-3 py-1 text-meta font-semibold", button, playing ? "border-line bg-panel-2 text-fg hover:border-line-strong" : "border-accent/60 bg-accent/10 text-accent hover:bg-accent/20")}>
        <PlayGlyph playing={playing} />
        {playing ? "Pause" : "Play"}
      </button>
      {frames && (
        <>
          <button type="button" onClick={() => transport.step(-1)} className={cn("focusable rounded-md border border-line px-2 py-1 text-meta text-muted hover:text-fg", button)}>−1 frame</button>
          <button type="button" onClick={() => transport.step(1)} className={cn("focusable rounded-md border border-line px-2 py-1 text-meta text-muted hover:text-fg", button)}>+1 frame</button>
        </>
      )}
      {counted && (
        <span
          data-transport-frame={frame}
          title={`Frames count from 0, as Use this frame and Save frame N count them: frame 0 is the first and ${frameTotal - 1} the last of ${frameTotal}. Frame n starts n ÷ ${Number(fps.toFixed(3))} seconds in.`}
          className={cn("rounded border border-line bg-panel-2 px-1.5 py-0.5 font-mono text-meta tabular-nums text-fg", button)}
        >
          {`frame ${frame} / ${frameTotal - 1}`}
        </span>
      )}
      <span className="relative order-1 flex min-w-0 flex-1 basis-[calc(100%-8rem)] items-center sm:order-none sm:basis-0">
        <input aria-label={scrubLabel} aria-valuetext={`${labClockText(time)} of ${labClockText(duration)}`} type="range" min={0} max={1000} value={position} disabled={duration <= 0} onChange={(event) => transport.seek((Number(event.target.value) / 1000) * duration)} onPointerMove={hoverAt} onPointerLeave={() => setHover(null)} className="focusable w-full min-w-0 accent-[var(--color-accent)] disabled:opacity-50" />
        {hover && (
          <span data-transport-hover="" aria-hidden className="pointer-events-none absolute bottom-full mb-1 -translate-x-1/2 whitespace-nowrap rounded bg-black/85 px-1.5 py-0.5 font-mono text-3xs tabular-nums text-fg shadow" style={{ left: `${hover.left}%` }}>
            {labClockHundredths(hover.seconds)}{fps !== null && frameTotal !== null ? ` · f${labFrameAtTime(hover.seconds, fps, frameTotal)}` : ""}
          </span>
        )}
      </span>
      <span className="order-1 font-mono text-2xs tabular-nums text-muted sm:order-none">{clock}</span>
      {speed && (
        <label className={cn("inline-flex items-center gap-1 text-2xs text-muted", button)}>
          <span className="sr-only">Speed</span>
          <Select size="xs" inline aria-label="Speed" value={String(transport.rate)} onChange={(event) => transport.setRate(Number(event.target.value))} className={cn("font-mono tabular-nums", transport.rate === 1 ? "text-muted" : "border-accent/60 text-accent")}>
            {LAB_SPEEDS.map((value) => <option key={value} value={String(value)}>{`${value}×`}</option>)}
          </Select>
        </label>
      )}
      {loop && (
        <button type="button" aria-pressed={transport.loop} title="Start again at the end (on), or stop on the last frame (off)" onClick={() => transport.setLoop(!transport.loop)} className={cn("focusable inline-flex items-center gap-1 rounded-md border px-2 py-1 text-meta", button, transport.loop ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>
          <svg aria-hidden viewBox="0 0 16 16" className="h-3 w-3 fill-none stroke-current" strokeWidth="1.6"><path d="M3 7V6a2 2 0 0 1 2-2h7m0 0-2-2m2 2-2 2M13 9v1a2 2 0 0 1-2 2H4m0 0 2 2m-2-2 2-2" /></svg>
          Loop
        </button>
      )}
      {typeof sound === "string" ? (
        <span className={cn("text-2xs text-muted", button)}>{sound}</span>
      ) : sound ? (
        <button type="button" aria-pressed={!muted} onClick={() => transport.setMuted(!muted)} className={cn("focusable rounded-md border px-2 py-1 text-meta", button, muted ? "border-line text-muted hover:text-fg" : "border-accent/60 text-accent")}>
          {muted ? "Sound off" : "Sound on"}
        </button>
      ) : null}
      {note && <span className={cn("text-2xs text-muted", button)}>{note}</span>}
    </div>
  );
}
