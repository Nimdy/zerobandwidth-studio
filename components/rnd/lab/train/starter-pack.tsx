"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl, randomLabSeed } from "@/lib/lab/lab-view";
import { Button, Textarea } from "@/components/ui/primitives";
import { Notice, RunState } from "@/components/ui/workbench";
import { useLabPoster } from "@/components/rnd/lab/take-browser/use-lab-poster";
import { useRolledSeed } from "@/components/rnd/lab/use-rolled-seed";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabMasterEncode } from "@/lib/lab/lab-video-presets";
import { labHouseImageToVideoRequest } from "@/lib/lab/lab-house-video-request";
import type { SubjectWords } from "@/lib/training/training-subject";
import {
  STARTER_PACK_GROUP_LABEL,
  STARTER_PACK_VIEW_LABEL,
  STARTER_PACK_VIEWS,
  starterPackMissingViews,
  starterPackQuery,
  starterPackTags,
  starterPackTakes,
  type StarterPackPicture,
  type StarterPackTake,
} from "@/lib/training/training-starter-pack";
import { JSON_HEADERS, NO_STORE, answer, errorText, type Character } from "@/components/rnd/lab/train/use-train-data";
import type { TrainHandoffPicture } from "@/components/rnd/lab/train/train-tab";

/**
 * THE STARTER PACK CARD (Training set step; owner, 2026-11-12). One compact card per take: what it rendered (its last
 * frame, cropped to the take's own shape) or, until then, the picture it lands on; its words as text, editable on a
 * press; and whether it is rendered. A take already rendered for this subject starts unticked, so the button offers only
 * what is missing (owner: "since we already did the pack ... it should show up" as done). One press copies the subject's
 * own Canvas pictures into the Lab's input store by their bytes and admits each ticked take through the ordinary Lab
 * admission (POST /api/lab/runs, the House request Image → Video's Render would send), tagged so "Add from takes" opens
 * on exactly the pack's takes. Nothing is judged for you: compare each face with the headshot beside the title.
 */

type Ref = NonNullable<NonNullable<Character["views"]>[string]>;

interface PackRow {
  readonly runId: string;
  readonly status: string;
  readonly mode: string;
  readonly tags: readonly string[];
}

const ACTIVE = new Set(["admitting", "queued", "claimed", "running"]);
const POSTER_CELL_ASPECT = 16 / 9;

function refUrl(ref: Ref): string {
  return labMediaUrl({ filename: ref.filename, subfolder: ref.subfolder ?? "", type: (ref.type as "input" | "output" | undefined) ?? "input" }, 320);
}

/** A picture's width over height once loaded in the browser (null until then, and always on the server). */
function usePictureAspect(url: string | null): number | null {
  const [aspect, setAspect] = useState<number | null>(null);
  useEffect(() => {
    if (!url || typeof Image === "undefined") return;
    const image = new Image();
    image.onload = () => { if (image.naturalWidth && image.naturalHeight) setAspect(image.naturalWidth / image.naturalHeight); };
    image.src = url;
    return () => { image.onload = null; };
  }, [url]);
  return aspect;
}

/*
 * A take's last frame, from its poster sprite. The sprite's cells are 16:9 with the picture padded to fit, so a portrait
 * take is a narrow picture between black bars: this box takes the take's own shape and shows only the picture.
 */
function PackFrame({ runId, aspect, alt }: { runId: string; aspect: number; alt: string }) {
  const poster = useLabPoster(runId, 640, true);
  if (poster.state !== "ready" || !poster.src) return <span aria-hidden className="block h-full w-full bg-panel-2 motion-safe:animate-pulse" />;
  const cell = aspect < POSTER_CELL_ASPECT ? POSTER_CELL_ASPECT / aspect : 1;
  const shown = poster.cells - 1;
  const offset = shown * cell + (cell - 1) / 2;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img data-pack-picture src={poster.src} alt={alt} draggable={false} className="absolute top-0 h-full max-w-none select-none" style={{ width: `${poster.cells * cell * 100}%`, left: `-${offset * 100}%` }} />
  );
}

export function StarterPack({ subject, words, embodiment, offer, masterEncode, onReview }: {
  subject: Character;
  words: SubjectWords;
  embodiment: string | null;
  /** Image → Video's offer on this machine; null where the Lab offers no Image → Video. */
  offer: LabModeOffer | null;
  masterEncode: LabMasterEncode;
  /** Opens "Add from takes" on this query; null before the set exists (nothing to add to yet). */
  onReview: ((query: string) => void) | null;
}) {
  const missing = starterPackMissingViews(subject.views);
  const looks = useMemo(() => (subject.looks ?? []).map((look) => ({ id: look.id, name: look.name, hasPicture: Boolean(look.image) })), [subject.looks]);
  const takes = useMemo(() => starterPackTakes({ name: subject.name, embodiment, words, looks }), [subject.name, embodiment, words, looks]);
  const [ticked, setTicked] = useState<Readonly<Record<string, boolean>>>({});
  const [edited, setEdited] = useState<Readonly<Record<string, string>>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [seeds] = useRolledSeed<Readonly<Record<string, number>>>(() => Object.fromEntries(takes.map((take) => [take.id, randomLabSeed()])));
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<readonly PackRow[] | null>(null);
  const query = starterPackQuery(subject.id);
  const headshot = subject.views?.headshot ?? null;
  const bodyRef = subject.views?.body ?? null;
  const aspect = usePictureAspect(bodyRef ? refUrl(bodyRef) : null) ?? 3 / 4;

  const load = useCallback(async () => {
    try {
      const body = await answer<{ runs: readonly PackRow[] }>(fetch(`/api/lab/runs?q=${encodeURIComponent(query)}&limit=48`, NO_STORE));
      setRows(body.runs);
    } catch {
      setRows((current) => current ?? []);
    }
  }, [query]);
  useEffect(() => { void load(); }, [load]);
  const active = (rows ?? []).some((row) => ACTIVE.has(row.status));
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void load(), 8000);
    return () => clearInterval(timer);
  }, [active, load]);

  /* The newest take of each pack entry (the listing is newest first), and how many times it has been rendered. */
  const latest = useMemo(() => {
    const found = new Map<string, { row: PackRow; count: number }>();
    for (const row of rows ?? []) {
      const take = takes.find((entry) => row.tags.includes(entry.id));
      if (!take) continue;
      const held = found.get(take.id);
      found.set(take.id, held ? { ...held, count: held.count + 1 } : { row, count: 1 });
    }
    return found;
  }, [rows, takes]);
  const statusOf = (take: StarterPackTake) => latest.get(take.id)?.row.status ?? null;
  const rendered = takes.filter((take) => statusOf(take) === "succeeded").length;
  const inFlight = takes.filter((take) => ACTIVE.has(statusOf(take) ?? "")).length;
  /* A take is ticked until it has a take that finished or is on its way; the artist's own tick always wins. */
  const isTicked = (take: StarterPackTake) => ticked[take.id] ?? !(statusOf(take) === "succeeded" || ACTIVE.has(statusOf(take) ?? ""));
  const wordsFor = (take: StarterPackTake) => edited[take.id] ?? take.words;
  const chosen = rows === null ? [] : takes.filter((take) => isTicked(take) && wordsFor(take).trim());
  const pictureRef = (picture: StarterPackPicture): Ref | null =>
    picture.view === "look" ? (subject.looks?.find((look) => look.id === picture.lookId)?.image ?? null) : (subject.views?.[picture.view] ?? null);
  const pictureName = (picture: StarterPackPicture) =>
    picture.view === "look" ? (subject.looks?.find((look) => look.id === picture.lookId)?.name ?? "look") : STARTER_PACK_VIEW_LABEL[picture.view];

  const render = async () => {
    if (!offer || !seeds) return;
    setError(null);
    setEditing(null);
    const copies = new Map<string, TrainHandoffPicture>();
    const copy = async (picture: StarterPackPicture) => {
      const key = picture.view === "look" ? `look:${picture.lookId}` : picture.view;
      const held = copies.get(key);
      if (held) return held;
      const body = picture.view === "look" ? { view: "look", lookId: picture.lookId } : { view: picture.view };
      const { input } = await answer<{ input: TrainHandoffPicture }>(fetch(`/api/characters/${subject.id}/lab-input`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) }));
      copies.set(key, input);
      return input;
    };
    let queued = 0;
    try {
      for (const take of chosen) {
        setSending(`Queuing ${queued + 1} of ${chosen.length}: ${take.label}…`);
        const start = await copy(take.start);
        const end = take.end ? await copy(take.end) : null;
        const built = labHouseImageToVideoRequest({ offer, masterEncode, start, end, prompt: wordsFor(take), seed: seeds[take.id] ?? randomLabSeed() });
        if ("refusal" in built) throw new Error(`${take.label}: ${built.refusal}`);
        await answer(fetch("/api/lab/runs", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ ...built.request, tags: starterPackTags(subject.id, take) }) }));
        queued += 1;
      }
      setTicked({});
    } catch (cause) {
      setError(`${queued ? `${queued} of ${chosen.length} queued; the rest were not. ` : ""}${errorText(cause)}`);
    } finally {
      setSending(null);
      await load();
    }
  };

  const shell = (children: ReactNode) => (
    <section data-train-starter-pack aria-label={`Starter pack for ${subject.name}`} className="space-y-3 rounded-lg border border-line bg-panel p-3">{children}</section>
  );

  if (missing.length) {
    return shell(
      <>
        <div>
          <p className="text-sm font-semibold text-fg">{`Starter pack: first, ${subject.name}'s four Canvas pictures`}</p>
          <p className="mt-0.5 text-meta leading-relaxed text-muted">{`The pack turns, moves and animates ${words.object} from ${words.possessive} own pictures, so it needs a Headshot, a Full body, a Side and a Back in the Canvas. Missing: ${missing.map((view) => STARTER_PACK_VIEW_LABEL[view]).join(", ")}.`}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {STARTER_PACK_VIEWS.map((view) => {
            const ref = subject.views?.[view];
            return (
              <figure key={view} className="w-16 text-center">
                {ref
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img data-pack-picture src={refUrl(ref)} alt={`${subject.name} · ${STARTER_PACK_VIEW_LABEL[view]}`} className="aspect-[3/4] w-full rounded object-cover ring-1 ring-inset ring-line" />
                  : <span aria-hidden className="flex aspect-[3/4] w-full items-center justify-center rounded border border-dashed border-warm/60 text-meta text-warm">?</span>}
                <figcaption className={cn("mt-0.5 text-2xs", ref ? "text-muted" : "font-semibold text-warm")}>{STARTER_PACK_VIEW_LABEL[view]}</figcaption>
              </figure>
            );
          })}
          <a href="/canvas?tab=characters" className="focusable ml-1 self-center rounded-md border border-line px-2.5 py-1 text-meta text-accent hover:border-line-strong">Make them in the Canvas →</a>
        </div>
      </>,
    );
  }

  const groups = [...new Set(takes.map((take) => take.group))];
  const summary = inFlight
    ? `${rendered} of ${takes.length} rendered · ${inFlight} rendering`
    : rendered === takes.length ? `All ${takes.length} rendered` : rendered ? `${rendered} of ${takes.length} rendered` : `${takes.length} takes`;
  return shell(
    <>
      <header className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {headshot && (
          // eslint-disable-next-line @next/next/no-img-element
          <img data-pack-picture src={refUrl(headshot)} alt={`${subject.name} · Headshot`} title={`Compare every face with ${words.possessive} headshot`} className="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-accent/50" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-fg">
            {`Starter pack · ${subject.name}`}
            <span data-pack-summary className={cn("ml-2 rounded-full px-2 py-0.5 text-2xs font-semibold", rendered === takes.length ? "bg-good/15 text-good" : "bg-panel-2 text-muted")}>{summary}</span>
          </p>
          <p className="mt-0.5 text-meta text-muted">{`From every side, expressions and movement, from ${words.possessive} own Canvas pictures, all in the plain studio: the first round of ${words.possessive} set. ${words.Possessive} first LoRA then draws ${words.object} in your places for the next.`}</p>
        </div>
        {onReview && rendered > 0 && <Button size="sm" variant="primary" onClick={() => onReview(query)}>Add from these takes…</Button>}
        {!onReview && rendered > 0 && <span className="text-meta text-muted">Make the set to add them.</span>}
      </header>

      <div className="space-y-3">
        {groups.map((group) => (
          <div key={group} className="space-y-1.5">
            <p className="text-2xs font-semibold uppercase tracking-wider text-muted">{STARTER_PACK_GROUP_LABEL[group]}</p>
            <div className="grid min-w-0 gap-2 sm:grid-cols-2 2xl:grid-cols-3">
              {takes.filter((take) => take.group === group).map((take) => {
                const on = isTicked(take);
                const held = latest.get(take.id);
                const status = statusOf(take);
                const start = pictureRef(take.start);
                const end = take.end ? pictureRef(take.end) : null;
                const from = `${pictureName(take.start)}${take.end ? ` → ${pictureName(take.end)}` : ""}`;
                return (
                  <article key={take.id} data-pack-take={take.id} data-status={status ?? "none"} className={cn("flex min-w-0 gap-2.5 rounded-md border p-2", on ? "border-accent/50 bg-accent/5" : "border-line bg-panel-2/40")}>
                    <span className="relative block w-16 shrink-0 self-start overflow-hidden rounded bg-bg ring-1 ring-inset ring-line" style={{ aspectRatio: String(aspect) }}>
                      {status === "succeeded" && held
                        ? <PackFrame runId={held.row.runId} aspect={aspect} alt={`${take.label}, last frame`} />
                        : start
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img data-pack-picture src={refUrl(end ?? start)} alt={`${take.end ? "Ends on" : "Starts from"}: ${take.end ? pictureName(take.end) : pictureName(take.start)}`} className="h-full w-full object-cover opacity-60" />
                          : null}
                      {status && status !== "succeeded" && <span className="absolute inset-x-0 bottom-0 bg-bg/80 px-1 py-0.5 text-center"><RunState status={status} /></span>}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <p className="min-w-0 truncate text-meta font-semibold text-fg">{take.label}</p>
                        {status === "succeeded" && <span className="shrink-0 text-2xs font-semibold text-good">{held && held.count > 1 ? `✓ ${held.count} takes` : "✓ rendered"}</span>}
                      </div>
                      <p className="truncate text-2xs text-muted">{`${from}${seeds?.[take.id] !== undefined && on ? ` · seed ${seeds[take.id]}` : ""}`}</p>
                      {editing === take.id
                        ? <Textarea aria-label={`Words for ${take.label}`} rows={3} autoFocus value={wordsFor(take)} onChange={(event) => setEdited((current) => ({ ...current, [take.id]: event.target.value }))} className="min-h-0 py-1 text-meta" />
                        : <p data-pack-words={take.id} title={wordsFor(take)} className="line-clamp-2 text-meta leading-snug text-fg/85">{wordsFor(take)}</p>}
                      {take.check && <p className="text-2xs text-warm">{take.check}</p>}
                      <div className="flex flex-wrap items-center gap-3 pt-0.5">
                        <label className="flex cursor-pointer items-center gap-1.5 text-2xs text-fg">
                          <input type="checkbox" aria-label={`Render ${take.label}`} checked={on} onChange={() => setTicked((current) => ({ ...current, [take.id]: !on }))} className="focusable" />
                          {held ? "Render again" : "Render"}
                        </label>
                        <button type="button" onClick={() => setEditing((current) => (current === take.id ? null : take.id))} className="focusable rounded text-2xs text-accent hover:underline">{editing === take.id ? "Done" : "Edit words"}</button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <footer className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
        {chosen.length > 0
          ? <Button size="sm" variant={rendered ? "subtle" : "primary"} disabled={!offer || !seeds || sending !== null} onClick={() => void render()}>{sending ? "Queuing…" : `Render ${chosen.length} take${chosen.length === 1 ? "" : "s"}`}</Button>
          : <span className="text-meta text-muted">{rows === null ? "Reading this pack's takes…" : inFlight ? "Rendering in the Lab queue, one after another." : "Every take is rendered. Tick one to render it again."}</span>}
        {chosen.length > 0 && !sending && <span className="text-2xs text-muted">They queue in the Lab one after another.</span>}
        {sending && <span role="status" className="text-meta text-muted">{sending}</span>}
        {!offer && <span className="text-meta text-warm">Image → Video is not offered on this machine.</span>}
      </footer>
      {error && <Notice tone="error">{error}</Notice>}
    </>,
  );
}
