"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, PANEL_2, Select, Spinner, Textarea } from "@/components/ui/primitives";
import { RenderCostChip } from "@/components/production/render-cost-chip";
import { changeFilmMultishot, fetchFilmMultishot, shootFilmMultishot, viewUrl } from "@/lib/api-client";
import { FILM_MULTISHOT_RESULT_WORDS, filmMultishotStillLine, filmShotNumber } from "@/lib/projects/film-multishot";
import type { FilmMultishotProjection } from "@/lib/projects/film-multishot-take-server";
import type { Shot } from "@/lib/projects/types";
import { cn, randomSeed } from "@/lib/utils";

/* The number the Editor shows ("01" for the first shot), never the raw index (a Film counts its shots from 0). */
const numberOf = (shots: readonly Pick<Shot, "id" | "index">[], id: string) => filmShotNumber(shots, id);
const STATE_WORDS: Record<string, string> = {
  queued: "in line", rendering: "drawing", cutting: "cutting into its shots", completed: "finished", failed: "failed", stopped: "stopped",
};

/**
 * SHOOT SHOTS N–M AS ONE TAKE (owner, 2026-12-09: "let's build native multi-shot into the director"; DGX Spark only).
 * 2-4 consecutive shots of this shot's scene drawn as ONE LTX 2.5 take, each shot's still written at the frame where
 * that shot begins (lib/projects/film-multishot.ts, MEASURED_REFERENCE §8ee). Before the press the card shows the
 * exact paragraph (each shot's own clip words, in order, joined by the cut sentence; editable, sent exactly as
 * written), each still and the frame it lands on, the take's length and its cost. When the take finishes it is cut
 * into one candidate take per shot; nothing is put in the cut and no take is chosen: each shot's piece is used here,
 * by its own press, and the take it replaces stays in the shot's past takes.
 *
 * Mounted in the Editor's take stack ("Make more"), and under the Director's reply to "Shoot shots N and M as one take"
 * (opened on those shots). Silent on a machine that cannot make it.
 */
export function FilmMultishotTake({
  projectId,
  shots,
  shot,
  disabled = false,
  onShotUpdated,
  className,
  chosen,
  defaultOpen = false,
}: {
  projectId: string;
  shots: readonly Shot[];
  shot: Shot;
  disabled?: boolean;
  onShotUpdated: (shot: Shot) => void;
  className?: string;
  /** The shots asked for (the Director's conversation): the card opens on the group of that size starting at `shot`. */
  chosen?: readonly string[];
  defaultOpen?: boolean;
}) {
  const [projection, setProjection] = useState<FilmMultishotProjection | null>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [size, setSize] = useState<number | null>(chosen?.length ?? null);
  const [words, setWords] = useState<Record<string, string>>({});
  const [seed] = useState(() => randomSeed());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setProjection(await fetchFilmMultishot(projectId, shot.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The multi-shot takes could not be read.");
    }
  }, [projectId, shot.id]);

  useEffect(() => { void refresh(); }, [refresh, shot.keyframe?.filename, shot.clip?.filename]);

  /* While a take is in line, drawing or being cut, the worker and the cut settle it; this only reads. */
  useEffect(() => {
    if (!projection?.running) return;
    const timer = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(timer);
  }, [projection?.running, refresh]);

  if (!projection || projection.hostRefusal || (projection.groups.length === 0 && projection.takes.length === 0)) return null;

  const group = projection.groups.find((row) => row.shotIds.length === size) ?? projection.groups.find((row) => row.plan) ?? projection.groups[0] ?? null;
  const key = group?.shotIds.join(",") ?? "";
  const plan = group?.plan ?? null;
  const text = plan ? words[key] ?? plan.paragraph : "";
  const locked = disabled || busy !== null || projection.running;
  const ready = Boolean(plan) && text.trim().length > 0 && !locked;
  const span = (ids: readonly string[]) => `${numberOf(shots, ids[0])}–${numberOf(shots, ids[ids.length - 1])}`;

  async function act(what: string, work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The multi-shot take could not be changed.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <section aria-label="Shoot shots as one take" data-film-multishot="" className={cn(PANEL_2, "space-y-2 px-3 py-2", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="focusable flex w-full items-center justify-between gap-2 text-left text-sm font-medium text-fg hover:text-accent"
      >
        <span>{group ? `Shoot shots ${span(group.shotIds)} as one take` : "Shoot shots as one take"}</span>
        <span className="text-2xs text-muted">{projection.running ? "a take is on its way…" : open ? "hide" : projection.takes.length ? `${projection.takes.length} take${projection.takes.length === 1 ? "" : "s"}` : "show"}</span>
      </button>
      {open && (
        <div className="space-y-2 text-meta">
          <p className="text-muted">
            One generation draws these shots one after another, each opening on its own still, so the same person and place carry across the cuts. It comes back cut into one take per shot.
          </p>
          {projection.groups.length > 1 && (
            <label className="block space-y-1">
              <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Which shots</span>
              <Select aria-label="Which shots" disabled={locked} value={String(group?.shotIds.length ?? "")}
                onChange={(event) => setSize(Number(event.target.value))}>
                {projection.groups.map((row) => <option key={row.shotIds.join(",")} value={String(row.shotIds.length)}>
                  {`Shots ${span(row.shotIds)} · ${row.shotIds.length} shots${row.plan ? ` · ${row.plan.durationSeconds.toFixed(1)} s take` : " · not possible"}`}
                </option>)}
              </Select>
            </label>
          )}
          {group?.refusal ? <p data-film-multishot-refusal="" className="text-warm">{group.refusal}</p> : plan && (
            <>
              <ul className="space-y-1.5" aria-label="Where each still lands">
                {plan.pieces.map((piece) => (
                  <li key={piece.shotId} className="flex items-center gap-2">
                    <img src={viewUrl(piece.still)} alt={`${piece.number} still`} className="h-10 w-16 shrink-0 rounded object-cover" />
                    <span className="text-muted">{filmMultishotStillLine(piece, plan.fps)}</span>
                  </li>
                ))}
              </ul>
              <label className="block space-y-1">
                <span className="text-2xs font-semibold uppercase tracking-wider text-muted">The take&apos;s words (sent exactly as written)</span>
                <Textarea aria-label="The take's words" data-film-multishot-words="" rows={6} disabled={locked} value={text}
                  onChange={(event) => setWords((current) => ({ ...current, [key]: event.target.value }))} />
              </label>
              <div className="flex flex-wrap items-center gap-2 text-muted">
                <span data-film-multishot-length="">{`One ${plan.durationSeconds.toFixed(2)} s take (${plan.frames} frames at ${plan.fps} fps) · seed ${seed}`}</span>
                <RenderCostChip medium="clip" lengthSeconds={plan.durationSeconds} />
              </div>
              <p data-film-multishot-result="" className="text-muted">{FILM_MULTISHOT_RESULT_WORDS}</p>
              <Button size="sm" variant="primary" data-film-multishot-shoot="" disabled={!ready}
                onClick={() => void act("shoot", async () => {
                  setProjection(await shootFilmMultishot(projectId, { shotIds: group!.shotIds, paragraph: text, seed }));
                })}>
                {busy === "shoot" ? <Spinner /> : null} {`Shoot shots ${span(group!.shotIds)} as one take · GPU`}
              </Button>
            </>
          )}
          {projection.takes.length > 0 && (
            <ul className="space-y-2" aria-label="Multi-shot takes">
              {projection.takes.map((take) => {
                const mine = take.pieces.find((piece) => piece.shotId === shot.id) ?? null;
                return (
                  <li key={take.id} data-film-multishot-take={take.state} className="space-y-1 rounded border border-line px-2 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-fg">{`Shots ${span(take.shotIds)}`}</span>
                      <span className="text-muted">
                        {STATE_WORDS[take.state] ?? take.state}
                        {" · "}{new Date(take.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        {take.seed !== null ? ` · seed ${take.seed}` : ""}
                      </span>
                      {mine?.inUse && <span className="rounded-full border border-accent/50 px-2 text-accent">the shot&apos;s take</span>}
                    </div>
                    {mine?.video && <video src={viewUrl(mine.video)} controls preload="metadata" className="max-h-56 w-full rounded bg-black" />}
                    <p className="text-muted">{take.pieces.map((piece) => `${numberOf(shots, piece.shotId)} ${piece.candidateId ? `${piece.seconds.toFixed(2)} s` : "not cut yet"}`).join(" · ")}</p>
                    {take.error && <p className="text-danger">{take.error}</p>}
                    <div className="flex flex-wrap gap-2">
                      {mine?.candidateId && !mine.inUse && (
                        <Button size="sm" data-film-multishot-use="" disabled={disabled || busy !== null}
                          onClick={() => void act(`use:${take.id}`, async () => {
                            const result = await changeFilmMultishot(projectId, shot.id, mine.candidateId!, "use");
                            setProjection(result);
                            if (result.shot) onShotUpdated(result.shot);
                          })}>
                          {busy === `use:${take.id}` ? <Spinner /> : null} Use as this shot&apos;s take
                        </Button>
                      )}
                      {take.state === "cutting" && take.error && (
                        <Button size="sm" variant="subtle" disabled={busy !== null}
                          onClick={() => void act(`cut:${take.id}`, async () => {
                            setProjection(await changeFilmMultishot(projectId, shot.id, take.id, "cut"));
                          })}>
                          {busy === `cut:${take.id}` ? <Spinner /> : null} Cut the pieces again
                        </Button>
                      )}
                      {(take.state === "queued" || take.state === "rendering") && (
                        <Button size="sm" variant="subtle" disabled={busy !== null}
                          onClick={() => void act(`stop:${take.id}`, async () => {
                            setProjection(await changeFilmMultishot(projectId, shot.id, take.id, "stop"));
                          })}>
                          {busy === `stop:${take.id}` ? <Spinner /> : null} Stop
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {error && <p role="alert" className="text-danger">{error}</p>}
        </div>
      )}
    </section>
  );
}
