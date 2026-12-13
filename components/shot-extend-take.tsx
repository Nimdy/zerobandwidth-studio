"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, PANEL_2, Select, Spinner, Textarea } from "@/components/ui/primitives";
import { changeShotExtendTake, fetchShotExtendTakes, runShotExtendTake, viewUrl } from "@/lib/api-client";
import { shotExtendWords } from "@/lib/projects/shot-extend-take";
import type { ShotExtendTakeProjection } from "@/lib/projects/shot-extend-take-server";
import type { Shot } from "@/lib/projects/types";
import { cn, randomSeed } from "@/lib/utils";

const seconds = (value: number) => `${Number(value.toFixed(1))} s`;

/**
 * MAKE THIS SHOT LONGER (2026-12-06, DGX Spark only). New seconds that carry on from the end of the shot's clip, made
 * by the R&D Lab's measured Extend graph: choose how much longer from the lengths this clip allows, read and edit the
 * words (they start as the shot's own and are sent exactly as written), and press. The result appears here beside the
 * clip; it becomes the shot's take only when "Use as the shot's take" is pressed, the take it replaces stays in the
 * shot's past takes, and the cut changes only through the editor's "Newer take". Silent on a machine that cannot make it.
 *
 * Mounted where a shot's clip is: the Film's Motion step and the editor's new-take popover.
 */
export function ShotExtendTake({
  projectId,
  shot,
  disabled = false,
  onShotUpdated,
  className,
}: {
  projectId: string;
  shot: Shot;
  disabled?: boolean;
  onShotUpdated: (shot: Shot) => void;
  className?: string;
}) {
  const [projection, setProjection] = useState<ShotExtendTakeProjection | null>(null);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<number | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [seed] = useState(() => randomSeed());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setProjection(await fetchShotExtendTakes(projectId, shot.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The longer takes could not be read.");
    }
  }, [projectId, shot.id]);

  useEffect(() => {
    if (shot.clip) void refresh();
  }, [refresh, shot.clip?.filename]);

  /* While a longer take is queued or drawing, the worker settles it; this only reads. */
  useEffect(() => {
    if (!projection?.running) return;
    const timer = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(timer);
  }, [projection?.running, refresh]);

  if (!shot.clip || !projection || projection.hostRefusal) return null;

  const option = projection.options.find((row) => row.seconds === choice) ?? projection.suggested;
  const text = words ?? projection.words;
  const locked = disabled || busy !== null || projection.running || projection.busy;
  const ready = Boolean(option) && text.trim().length > 0 && !locked;

  async function act(what: string, work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The longer take could not be changed.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <section aria-label="Make this shot longer" data-shot-extend="" className={cn(PANEL_2, "space-y-2 px-3 py-2", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="focusable flex w-full items-center justify-between gap-2 text-left text-sm font-medium text-fg hover:text-accent"
      >
        <span>Make this shot longer</span>
        <span className="text-2xs text-muted">{projection.running ? "drawing a longer take…" : open ? "hide" : projection.candidates.length ? `${projection.candidates.length} longer take${projection.candidates.length === 1 ? "" : "s"}` : "show"}</span>
      </button>
      {open && (
        <div className="space-y-2 text-meta">
          <p className="text-muted">
            Adds new seconds that carry on from the end of this clip: the same picture, moving on. The take you have stays as it is; the longer one appears here, and becomes the shot&apos;s take only when you choose it.
          </p>
          {projection.clipRefusal ? <p data-shot-extend-refusal="" className="text-warm">{projection.clipRefusal}</p> : option && (
            <>
              <label className="block space-y-1">
                <span className="text-2xs font-semibold uppercase tracking-wider text-muted">How much longer</span>
                <Select aria-label="How much longer" disabled={locked} value={String(option.seconds)}
                  onChange={(event) => setChoice(Number(event.target.value))}>
                  {projection.options.map((row) => <option key={row.frames} value={String(row.seconds)}>
                    {`+${seconds(row.seconds)} → ${seconds(row.outputSeconds)} in all · about ${row.minutes} min`}
                  </option>)}
                </Select>
              </label>
              <label className="block space-y-1">
                <span className="text-2xs font-semibold uppercase tracking-wider text-muted">What happens in the new seconds (sent exactly as written)</span>
                <Textarea aria-label="What happens in the new seconds" rows={4} disabled={locked} value={text}
                  onChange={(event) => setWords(event.target.value)} />
              </label>
              <p data-shot-extend-words="" className="text-muted">{shotExtendWords(option)} Seed {seed}.</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" disabled={!ready}
                  onClick={() => void act("run", async () => {
                    setProjection(await runShotExtendTake(projectId, shot.id, { extendSeconds: option.seconds, instruction: text, seed }));
                  })}>
                  {busy === "run" ? <Spinner /> : null} {`Make this shot longer · +${seconds(option.seconds)}`}
                </Button>
                {projection.busy && <span className="text-2xs text-muted">The shot is rendering; this waits for it.</span>}
              </div>
            </>
          )}
          {projection.candidates.length > 0 && (
            <ul className="space-y-2" aria-label="Longer takes">
              {projection.candidates.map((candidate) => (
                <li key={candidate.id} data-shot-extend-candidate={candidate.state} className="space-y-1 rounded border border-line px-2 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-fg">{candidate.addedSeconds !== null ? `+${seconds(candidate.addedSeconds)}` : "Longer take"}{candidate.outputSeconds !== null ? ` · ${seconds(candidate.outputSeconds)} in all` : ""}</span>
                    <span className="text-muted">
                      {candidate.state === "completed" ? "finished" : candidate.state === "rendering" ? "drawing" : candidate.state}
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
                          const result = await changeShotExtendTake(projectId, shot.id, candidate.id, "use");
                          setProjection(result);
                          if (result.shot) onShotUpdated(result.shot);
                        })}>
                        {busy === `use:${candidate.id}` ? <Spinner /> : null} Use as the shot&apos;s take
                      </Button>
                    )}
                    {(candidate.state === "queued" || candidate.state === "rendering") && (
                      <Button size="sm" variant="subtle" disabled={busy !== null}
                        onClick={() => void act(`stop:${candidate.id}`, async () => {
                          setProjection(await changeShotExtendTake(projectId, shot.id, candidate.id, "stop"));
                        })}>
                        {busy === `stop:${candidate.id}` ? <Spinner /> : null} Stop
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert" className="text-danger">{error}</p>}
        </div>
      )}
    </section>
  );
}
