"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RenderProgress } from "@/components/render-progress";
import { Button, PANEL_2, Select, Spinner, Textarea, Toggle } from "@/components/ui/primitives";
import { changeShotRetakeTake, fetchShotRetakeTakes, runShotRetakeTake, viewUrl } from "@/lib/api-client";
import { labRetakeSecondsWords } from "@/lib/lab/lab-retake";
import {
  planShotRetake,
  shotRetakeDefaultStretch,
  shotRetakeEndAtOrAfter,
  shotRetakeStartAtOrBefore,
  shotRetakeEndOptions,
  shotRetakeStartOptions,
  shotRetakeWords,
  type ShotRetakeIntent,
} from "@/lib/projects/shot-retake-take";
import type { ShotRetakeTakeProjection, ShotRetakeTakeView } from "@/lib/projects/shot-retake-take-server";
import type { Shot } from "@/lib/projects/types";
import { cn, randomSeed } from "@/lib/utils";

const at = (seconds: number) => labRetakeSecondsWords(seconds);

function stretchLabel(candidate: ShotRetakeTakeView): string {
  if (candidate.startSeconds === null || candidate.endSeconds === null) return "Retaken stretch";
  return candidate.intent === "end" ? `The end from ${at(candidate.startSeconds)}` : `${at(candidate.startSeconds)} to ${at(candidate.endSeconds)}`;
}

/**
 * RETAKE A STRETCH (2026-12-08, DGX Spark only). One stretch of the shot's clip redrawn by the R&D Lab's measured Retake
 * graph, PICTURES ONLY: the take's own sound stays. Two ways, from what the Lab measured:
 *  - "Fix a stretch" (the default): a stretch strictly inside the take, both ends held. The action stays the take's own
 *    and the pixels are drawn again, for a bad hand or a smeared face; the words are the shot's own, shown, not edited.
 *  - "To the end": the stretch runs to the take's end, and the words (starting as the shot's own) can say a new ending.
 * The ends sit on the take's own frame grid (eight frames at a time), offered from what this take admits; the seed is
 * shown before the press and a new one is drawn for the next attempt. The result appears here beside the clip; it
 * becomes the shot's take only when "Use as the shot's take" is pressed (the take it replaces stays in the shot's past
 * takes), and "Discard" removes one that is not wanted. Silent on a machine that cannot make it.
 *
 * While a retake is in line or drawing, the panel shows it whether or not it is open: the live render (sampler, pass,
 * GPU, Stop) in the clip's shape, or its place in line (owner, 2026-12-08: "i dont see the shot animation or something
 * letting the user know its retaking"). When it lands the panel opens on the result.
 *
 * The props are ShotExtendTake's, so both mount the same way wherever a shot's clip is. `watch` also re-reads the
 * retakes every 20 s while none is running, so one started elsewhere (Editor mode, the Motion step) shows here; it is
 * for a surface that mounts one shot's panel at a time, never a list of shots.
 */
export function ShotRetakeTake({
  projectId,
  shot,
  number,
  disabled = false,
  onShotUpdated,
  className,
  watch = false,
}: {
  projectId: string;
  shot: Shot;
  /** The Shot's number as every surface shows it (`shotNumber`), never its stored order key. */
  number: number;
  disabled?: boolean;
  onShotUpdated: (shot: Shot) => void;
  className?: string;
  watch?: boolean;
}) {
  const [projection, setProjection] = useState<ShotRetakeTakeProjection | null>(null);
  const [open, setOpen] = useState(false);
  const [toEnd, setToEnd] = useState(false);
  const [start, setStart] = useState<number | null>(null);
  const [end, setEnd] = useState<number | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [seed, setSeed] = useState(() => randomSeed());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [playhead, setPlayhead] = useState(0);
  const takeVideo = useRef<HTMLVideoElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      setProjection(await fetchShotRetakeTakes(projectId, shot.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The retakes could not be read.");
    }
  }, [projectId, shot.id]);

  useEffect(() => {
    if (shot.clip) void refresh();
  }, [refresh, shot.clip?.filename]);

  /* While a retake is queued or drawing, the worker settles it; this only reads. */
  useEffect(() => {
    if (!projection?.running) return;
    const timer = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(timer);
  }, [projection?.running, refresh]);

  useEffect(() => {
    if (!watch || !projection || projection.running || projection.hostRefusal) return;
    const timer = setInterval(() => void refresh(), 20_000);
    return () => clearInterval(timer);
  }, [watch, projection, refresh]);

  /*
   * A retake that was running and has settled opens the panel on its result, and so does a first read that finds
   * finished retakes of this clip nobody has used: they are what the artist came to watch (owner, 2026-12-08, looking
   * at a closed "4 retakes" header: "i only see the same view").
   */
  const wasRunning = useRef(false);
  const firstRead = useRef(true);
  useEffect(() => {
    if (!projection) return;
    const running = projection.running;
    if (wasRunning.current && !running) setOpen(true);
    if (firstRead.current && projection.candidates.some((candidate) => candidate.state === "completed" && candidate.fromCurrentClip && !candidate.inUse)) setOpen(true);
    firstRead.current = false;
    wasRunning.current = running;
  }, [projection]);

  const intent: ShotRetakeIntent = toEnd ? "end" : "fix";
  const clip = projection?.clip && !projection.clipRefusal ? projection.clip : null;
  const starts = useMemo(() => (clip ? shotRetakeStartOptions(clip, intent) : []), [clip, intent]);
  const suggested = useMemo(() => (clip ? shotRetakeDefaultStretch(clip, intent) : null), [clip, intent]);
  const chosenStart = start !== null && starts.includes(start) ? start : suggested?.startSeconds ?? null;
  const ends = useMemo(() => (clip && chosenStart !== null ? shotRetakeEndOptions(clip, intent, chosenStart) : []), [clip, intent, chosenStart]);
  const chosenEnd = end !== null && ends.includes(end) ? end : ends[0] ?? null;
  const planned = clip && chosenStart !== null && chosenEnd !== null
    ? planShotRetake(clip, { intent, startSeconds: chosenStart, endSeconds: chosenEnd })
    : null;
  const stretch = planned && "stretch" in planned ? planned.stretch : null;

  if (!shot.clip || !projection || projection.hostRefusal) return null;

  const text = intent === "end" ? words ?? projection.words : projection.words;
  const locked = disabled || busy !== null || projection.running || projection.busy;
  const live = projection.candidates.find((candidate) => candidate.state === "queued" || candidate.state === "rendering") ?? null;
  const ready = Boolean(stretch) && text.trim().length > 0 && !locked;

  /* The take's own player stops on the first frame a stretch would redraw, so the artist sees where it starts. */
  function showAt(seconds: number) {
    const video = takeVideo.current;
    if (video) {
      video.pause();
      video.currentTime = seconds;
    }
    setPlayhead(seconds);
  }
  const takeSeconds = clip ? clip.seconds : 0;
  const pct = (seconds: number) => takeSeconds > 0 ? Math.max(0, Math.min(100, (seconds / takeSeconds) * 100)) : 0;
  const startForPlayhead = shotRetakeStartAtOrBefore(starts, playhead);
  const endForPlayhead = shotRetakeEndAtOrAfter(ends, playhead);

  async function act(what: string, work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(what);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The retake could not be changed.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <section aria-label="Retake a stretch" data-shot-retake="" className={cn(PANEL_2, "space-y-2 px-3 py-2", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="focusable flex w-full items-center justify-between gap-2 text-left text-sm font-medium text-fg hover:text-accent"
      >
        <span>Retake a stretch</span>
        <span className={cn("text-2xs", live ? "font-semibold text-accent" : "text-muted")}>{live ? (live.state === "rendering" ? "retaking now" : "in line for the GPU") : open ? "hide" : projection.candidates.length ? `${projection.candidates.length} retake${projection.candidates.length === 1 ? "" : "s"}` : "show"}</span>
      </button>
      {live && (
        <div data-shot-retake-live={live.state} className="space-y-1.5">
          <p className="text-meta text-fg">{`Retaking Shot ${number} · ${stretchLabel(live)}${live.seed !== null ? ` · seed ${live.seed}` : ""}`}</p>
          {live.state === "rendering"
            ? <RenderProgress key={live.id} label={`Retaking Shot ${number} · ${stretchLabel(live)}`}
                aspect={clip ? clip.width / clip.height : 16 / 9}
                onStop={() => void act(`stop:${live.id}`, async () => { setProjection(await changeShotRetakeTake(projectId, shot.id, live.id, "stop")); })} />
            : <p role="status" className="flex items-center gap-2 text-meta text-accent"><Spinner />{`In line for the GPU: it starts when the job ahead of it finishes${projection.minutes ? `, then takes about ${projection.minutes} min` : ""}.`}</p>}
          <p className="text-2xs text-muted">The take you have stays in the cut; the retake lands here, and you choose whether to use it.</p>
        </div>
      )}
      {open && (
        <div className="space-y-2 text-meta">
          <p className="text-muted">
            Draws one stretch of this take again, pictures only: everything outside it, and the take&apos;s sound, stays as it is. The take you have stays; the retake appears here, and becomes the shot&apos;s take only when you choose it.
          </p>
          {projection.clipRefusal ? <p data-shot-retake-refusal="" className="text-warm">{projection.clipRefusal}</p> : clip && (
            <>
              <Toggle checked={toEnd} disabled={locked} onChange={(next) => { setToEnd(next); setStart(null); setEnd(null); }}
                label="To the end: redo how the take ends (the words can change what happens)" />
              <p className="text-muted">
                {toEnd
                  ? "The stretch runs to the end of the take, so the new ending can follow new words."
                  : "Fix a stretch inside the take: the same action, drawn again, for a bad hand or a smeared face. Both ends of the stretch hold the take's own movement, so the words are the shot's own. It keeps the action, so it cannot pull a hand out of something the take put it into: for that, turn on To the end and start before it happens."}
              </p>
              {starts.length > 0 && (
                <div data-shot-retake-picker="" className="space-y-1.5">
                  <p className="text-fg/80">
                    {toEnd
                      ? "Play the take and pause where things should start to go differently, then press Start here. Start before the trouble: everything before the start is kept exactly as it is."
                      : "Play the take and pause where it starts to go wrong, then press Start here; pause where it looks right again and press End here. Everything outside the stretch is kept exactly as it is."}
                  </p>
                  <video ref={takeVideo} src={viewUrl(shot.clip)} controls muted playsInline preload="metadata"
                    aria-label={`Shot ${number}'s take`} className="max-h-56 w-full rounded bg-black"
                    onTimeUpdate={(event) => setPlayhead(event.currentTarget.currentTime)}
                    onSeeked={(event) => setPlayhead(event.currentTarget.currentTime)} />
                  <div aria-hidden className="relative h-2.5 w-full rounded-full bg-line">
                    {chosenStart !== null && chosenEnd !== null && (
                      <div data-shot-retake-span="" className="absolute inset-y-0 rounded-full bg-accent/70"
                        style={{ left: `${pct(chosenStart)}%`, width: `${pct(chosenEnd) - pct(chosenStart)}%` }} />
                    )}
                    <div className="absolute -top-1 h-[18px] w-0.5 rounded bg-fg" style={{ left: `${pct(playhead)}%` }} />
                  </div>
                  {stretch && (
                    <p data-shot-retake-kept="" className="text-2xs text-muted">
                      {stretch.intent === "end"
                        ? `Kept: ${at(0)} to ${at(stretch.startSeconds)}. Redrawn: ${at(stretch.startSeconds)} to the end.`
                        : `Kept: ${at(0)} to ${at(stretch.startSeconds)} and ${at(stretch.endSeconds)} to the end. Redrawn: ${at(stretch.startSeconds)} to ${at(stretch.endSeconds)}.`}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" disabled={locked || startForPlayhead === null}
                      title="The stretch starts at the last place before the paused picture where a retake can begin"
                      onClick={() => { if (startForPlayhead === null) return; setStart(startForPlayhead); setEnd(null); showAt(startForPlayhead); }}>
                      {`Start here · ${at(startForPlayhead ?? 0)}`}
                    </Button>
                    {!toEnd && (
                      <Button size="sm" disabled={locked || endForPlayhead === null}
                        title="The stretch ends at the first place after the paused picture where a retake can end"
                        onClick={() => { if (endForPlayhead !== null) setEnd(endForPlayhead); }}>
                        {`End here · ${at(endForPlayhead ?? 0)}`}
                      </Button>
                    )}
                    <span className="text-2xs text-muted">{`Paused at ${at(playhead)}`}</span>
                  </div>
                </div>
              )}
              {starts.length === 0 || chosenStart === null ? (
                <p data-shot-retake-refusal="" className="text-warm">
                  {toEnd ? "This take has no stretch of at least 2 s to its end after its first frame." : "This take is too short for a stretch of at least 2 s with both ends inside it; try redoing the end."}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Starts at</span>
                    <Select aria-label="Stretch starts at" disabled={locked} value={String(chosenStart)}
                      onChange={(event) => { const next = Number(event.target.value); setStart(next); setEnd(null); showAt(next); }}>
                      {starts.map((value) => <option key={value} value={String(value)}>{at(value)}</option>)}
                    </Select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Ends at</span>
                    <Select aria-label="Stretch ends at" disabled={locked || toEnd} value={String(chosenEnd)}
                      onChange={(event) => setEnd(Number(event.target.value))}>
                      {ends.map((value) => <option key={value} value={String(value)}>{toEnd ? `${at(value)} (the end)` : at(value)}</option>)}
                    </Select>
                  </label>
                </div>
              )}
              {toEnd ? (
                <label className="block space-y-1">
                  <span className="text-2xs font-semibold uppercase tracking-wider text-muted">What happens to the end (sent exactly as written)</span>
                  <Textarea aria-label="What happens to the end" rows={4} disabled={locked} value={text}
                    onChange={(event) => setWords(event.target.value)} />
                </label>
              ) : (
                <div className="space-y-1">
                  <span className="text-2xs font-semibold uppercase tracking-wider text-muted">The shot&apos;s own words (kept)</span>
                  <p data-shot-retake-shot-words="" className="whitespace-pre-wrap rounded border border-line px-2 py-1 text-fg">{text || "This shot has no motion words."}</p>
                </div>
              )}
              {planned && "refusal" in planned && <p className="text-warm">{planned.refusal}</p>}
              {stretch && <p data-shot-retake-words="" className="text-muted">{shotRetakeWords(stretch)} Seed {seed}.</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" disabled={!ready}
                  onClick={() => void act("run", async () => {
                    if (!stretch) return;
                    setProjection(await runShotRetakeTake(projectId, shot.id, stretch.intent === "end"
                      ? { intent: "end", startSeconds: stretch.startSeconds, instruction: text, seed }
                      : { intent: "fix", startSeconds: stretch.startSeconds, endSeconds: stretch.endSeconds, instruction: text, seed }));
                    /* A new attempt draws a new seed; the one just used is on the Run's receipt. */
                    setSeed(randomSeed());
                  })}>
                  {busy === "run" ? <Spinner /> : null} {stretch ? (stretch.intent === "end" ? `Redo the end · from ${at(stretch.startSeconds)}` : `Retake ${at(stretch.startSeconds)}–${at(stretch.endSeconds)}`) : "Retake this stretch"}
                </Button>
                {projection.busy && <span className="text-2xs text-muted">The shot is rendering; this waits for it.</span>}
              </div>
            </>
          )}
          {projection.candidates.length > 0 && (
            <ul className="space-y-2" aria-label="Retakes">
              {projection.candidates.map((candidate) => (
                <li key={candidate.id} data-shot-retake-candidate={candidate.state} className="space-y-1 rounded border border-line px-2 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-fg">{stretchLabel(candidate)}</span>
                    <span className="text-muted">
                      {candidate.state === "completed" ? "finished" : candidate.state === "rendering" ? "drawing" : candidate.state}
                      {candidate.seed !== null ? ` · seed ${candidate.seed}` : ""}
                      {" · "}{new Date(candidate.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                    {candidate.inUse && <span className="rounded-full border border-accent/50 px-2 text-accent">the shot&apos;s take</span>}
                    {!candidate.fromCurrentClip && !candidate.inUse && <span className="text-muted">made from an earlier take</span>}
                  </div>
                  {candidate.video && <video src={viewUrl(candidate.video)} controls preload="metadata" className="max-h-56 w-full rounded bg-black" />}
                  {candidate.error && <p className="text-danger">{candidate.error}</p>}
                  <div className="flex flex-wrap gap-2">
                    {candidate.state === "completed" && !candidate.inUse && (
                      <Button size="sm" disabled={disabled || busy !== null}
                        onClick={() => void act(`use:${candidate.id}`, async () => {
                          const result = await changeShotRetakeTake(projectId, shot.id, candidate.id, "use");
                          setProjection(result);
                          if (result.shot) onShotUpdated(result.shot);
                          setNotice(`This retake is Shot ${number}'s take now. Your cut still plays the one before until you put it in: Review update ▸ on the cut's bar (Newer take), one undoable edit.`);
                        })}>
                        {busy === `use:${candidate.id}` ? <Spinner /> : null} Use as the shot&apos;s take
                      </Button>
                    )}
                    {(candidate.state === "queued" || candidate.state === "rendering") && (
                      <Button size="sm" variant="subtle" disabled={busy !== null}
                        onClick={() => void act(`stop:${candidate.id}`, async () => {
                          setProjection(await changeShotRetakeTake(projectId, shot.id, candidate.id, "stop"));
                        })}>
                        {busy === `stop:${candidate.id}` ? <Spinner /> : null} Stop
                      </Button>
                    )}
                    {candidate.state !== "queued" && candidate.state !== "rendering" && !candidate.inUse && (
                      <Button size="sm" variant="subtle" disabled={disabled || busy !== null}
                        onClick={() => void act(`discard:${candidate.id}`, async () => {
                          setProjection(await changeShotRetakeTake(projectId, shot.id, candidate.id, "discard"));
                        })}>
                        {busy === `discard:${candidate.id}` ? <Spinner /> : null} Discard
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {notice && <p role="status" data-shot-retake-notice="" className="text-good">{notice}</p>}
          {error && <p role="alert" className="text-danger">{error}</p>}
        </div>
      )}
    </section>
  );
}
