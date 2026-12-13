"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, PanelTitle, SectionLabel, Spinner } from "@/components/ui/primitives";
import { useDirectorConversation } from "@/components/director/use-director-conversation";
import type { PlanningTableReading } from "@/components/director/use-planning-table";
import { runPlanningStage, takeFilmLookPictures, viewUrl } from "@/lib/api-client";
import { writtenFromPicture } from "@/lib/projects/planning/finding-stops";
import { filmReferencesView, type FilmRefItem, type FilmRefTone } from "@/lib/director/film-references";
import { filmAngleLocationIds, filmPlaceViews } from "@/lib/director/film-angle-pictures";
import { useLocationAngleReadings } from "@/components/director/use-location-angles";
import { filmChosenPitch } from "@/lib/director/film-next-step";
import { filmLookPicture } from "@/lib/projects/planning/film-look-proofs";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { Character, ComfyRef, Location, Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

const TONE_TEXT: Readonly<Record<FilmRefTone, string>> = { done: "text-good", now: "text-accent", attention: "text-warm", later: "text-muted" };
const TONE_DOT: Readonly<Record<FilmRefTone, string>> = {
  done: "bg-good shadow-[0_0_8px_var(--color-good)]", now: "zb-ws-breathe bg-accent", attention: "bg-warm", later: "bg-line-strong",
};
const TONE_RING: Readonly<Record<FilmRefTone, string>> = {
  done: "ring-1 ring-good/30", now: "ring-2 ring-accent shadow-[0_18px_44px_-22px_var(--color-accent)]", attention: "ring-2 ring-warm/70", later: "ring-1 ring-line",
};

/**
 * THE FILM'S PEOPLE AND PLACES, ON ONE BOARD (owner, 2026-11-17: "the whole flow for References is very confusing for
 * NEW users... its feel all over the place"). Under the next-step card: the four things References makes in order
 * (cast, places, props, pictures) with where each one is, and every person and place of the adopted story as a
 * picture with its own state. It shows; it does not act. The one button is the card's, and the board says so on the
 * part in hand. Read from the same conversation and stage table as the card (`filmReferencesView`).
 */
export function FilmReferencesBoard({ project, table, characters, locations, onNavigate }: {
  project: Project;
  table: PlanningTableReading;
  characters: readonly Character[];
  locations: readonly Location[];
  onNavigate: (tab: ArtistStage) => void;
}) {
  const conversation = useDirectorConversation(project.id, true, { planning: true });
  /* The note stays until the work it started is over; anything left to do is then offered again. */
  const started = useRef(false), atWork = table.stages?.some((row) => row.keys.some((key) => key.status === "running" || key.status === "queued" || !!key.waitingRun)) ?? false;
  const [taking, setTaking] = useState<"busy" | "done" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState<string | null>(null);
  useEffect(() => { if (taking !== "done") started.current = false; else if (atWork) started.current = true; else if (started.current) setTaking(null); }, [taking, atWork]);
  /* The planning reading in hand: the exact one, or the early one while the media bytes are read (`Reading.early`). */
  const state = (conversation.snapshot ?? conversation.early)?.state;
  /* The planned views, from the one shared reader the card reads, so Pictures and the card agree. */
  const angleReadings = useLocationAngleReadings(filmAngleLocationIds(state?.artifacts));
  const view = filmReferencesView({ story: state?.story?.adoptedProposal?.content, stages: table.stages, artifacts: state?.artifacts, assets: state?.assets,
    locationNames: Object.fromEntries(locations.map((entry) => [entry.id, entry.name])), placeViews: filmPlaceViews({ artifacts: state?.artifacts, readings: angleReadings }) });
  if (!view) return null;
  const lead = view.parts.find((part) => part.tone !== "done");
  const personPicture = (item: FilmRefItem): ComfyRef | null => {
    const person = item.libraryId ? characters.find((entry) => entry.id === item.libraryId) : undefined;
    return person ? person.views?.headshot ?? person.views?.front ?? person.image ?? null : null;
  };
  /* Until a place has its own picture: the one its look drew of it. */
  const pitch = filmChosenPitch(state?.artifacts)?.pitch ?? null;
  /* The location the written place is kept as (the artist's choice), else the one the story named. */
  const placeLocation = (item: FilmRefItem): Location | null => locations.find((entry) => entry.id === (item.locationId ?? item.libraryId)) ?? null;
  /*
   * PLACES DRAWN FROM WORDS BEFORE 2026-12-04: the artist chose them by their look's pictures and got others. One press takes the
   * look's pictures and has those places written again; a place already made from its look's picture is never offered.
   */
  const own = (item: FilmRefItem) => { const kept = placeLocation(item); return kept && kept.id === item.locationId && !item.libraryId ? kept : null; };
  const mismatched = view.places.filter((item) => { const kept = own(item); return kept && kept.filmPlace?.projectId !== project.id && filmLookPicture(project.storyboardBoard?.concepts ?? undefined, pitch, item.key); });
  /* A place with its look's picture whose newest words were not written from it (owner, 2026-12-04: "nothing is in the queue... nothing is helping"). */
  const unwritten = new Set(view.places.filter((item) => own(item)?.filmPlace?.projectId === project.id && !writtenFromPicture([...(state?.artifacts ?? [])].filter((row) => row.kind === "film.design.place" && row.key === item.key && (row.status === "draft" || row.status === "accepted")).sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0]?.findings)).map((item) => item.key));
  const placeKey = (item: FilmRefItem) => table.stages?.find((row) => row.stage === "film-design-place")?.keys.find((key) => key.key === item.key), keyStatus = (item: FilmRefItem) => placeKey(item)?.status;
  const writing = (item: FilmRefItem) => keyStatus(item) === "running" || keyStatus(item) === "queued" || !!placeKey(item)?.waitingRun;
  async function writeAgain(item: FilmRefItem) {
    if (again) return;
    setAgain(item.key); setProblem(null);
    try { await runPlanningStage(project.id, "film-design-place", item.key, { fresh: true }); await table.refresh(); }
    catch (cause) { setProblem(`${item.name} could not be started: ${cause instanceof Error ? cause.message : "try again"}`); }
    finally { setAgain(null); }
  }
  async function takePictures() {
    if (taking === "busy") return;
    setTaking("busy"); setProblem(null);
    try { const taken = await takeFilmLookPictures(project.id); setTaking("done"); if (taken.failed) setProblem(taken.failed); await table.refresh(); }
    catch (cause) { setTaking(null); setProblem(cause instanceof Error ? cause.message : "The pictures were not changed. Try again."); }
  }

  return <section aria-labelledby="film-references-heading" data-film-references="" className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="min-w-0">
        <PanelTitle as="h3" id="film-references-heading">Your film&apos;s people and places</PanelTitle>
        <p className="text-sm text-muted">References makes five things, in this order. Each one waits for the one before it.</p>
      </div>
      <Button variant="ghost" size="sm" onClick={() => onNavigate("look")}>Swap someone or somewhere on Look →</Button>
    </div>
    <ol aria-label="What References makes" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {view.parts.map((part, index) => <li key={part.id} data-part={part.id} data-tone={part.tone} aria-current={part === lead ? "step" : undefined}
        className={cn("relative min-w-0 space-y-1 rounded-xl bg-bg/40 p-3", TONE_RING[part.tone], part.tone === "later" && "opacity-75")}>
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-full font-mono text-2xs",
            part.tone === "done" ? "bg-good/20 text-good" : part.tone === "now" ? "bg-accent/20 text-accent" : part.tone === "attention" ? "bg-warm/20 text-warm" : "bg-line/50 text-muted")}>
            {part.tone === "done" ? "✓" : index + 1}
          </span>
          {part.name}
        </p>
        <p className={cn("text-xs font-medium leading-snug", TONE_TEXT[part.tone])}>{part.words}</p>
        <p className="text-2xs leading-snug text-muted">{part.what}</p>
        {part === lead && <p className="text-2xs font-semibold text-accent">{part.working ? "The card above shows its progress ↑" : "Its button is on the card above ↑"}</p>}
      </li>)}
    </ol>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="min-w-0 space-y-2">
        <SectionLabel>People</SectionLabel>
        {view.people.length === 0 && view.things.length === 0 ? <p className="text-sm text-muted">The story names no one yet.</p> : null}
        <ul className="flex flex-wrap gap-3">
          {view.people.map((item) => <ReferenceTile key={item.key} item={item} picture={personPicture(item)} shape="portrait" />)}
        </ul>
        {view.things.length > 0 && <ul aria-label="Played by things, not people" className="space-y-1 text-xs text-muted">
          {view.things.map((thing) => <li key={thing.name}><span className="font-semibold text-fg">{thing.name}</span> · {thing.line}</li>)}
        </ul>}
      </div>
      <div className="min-w-0 space-y-2">
        <SectionLabel>Places{view.places.length > 1 ? ` · ${view.places.length}` : ""}</SectionLabel>
        {taking === "done" ? <p role="status" className="text-sm text-good">Your places have your look&apos;s pictures. The Director is writing them again from what each picture shows, and asks you to check each one.</p>
          : mismatched.length + unwritten.size > 0 && !atWork && <div data-film-look-pictures="" className="flex flex-wrap items-center gap-3 rounded-xl bg-accent/10 px-3 py-2.5">
            <p className="min-w-0 flex-1 text-sm">{mismatched.length ? <>Don&apos;t match the look you chose? Use the pictures from your look instead.</> : `${unwritten.size === 1 ? "One place still has" : `${unwritten.size} places still have`} old words that don't match ${unwritten.size === 1 ? "its picture" : "their pictures"}.`}</p>
            <Button variant="primary" size="sm" disabled={taking === "busy"} onClick={() => void takePictures()}>{taking === "busy" ? <Spinner /> : null} {mismatched.length ? "Use my look's pictures · writes" : "Write"} {mismatched.length + unwritten.size} place{mismatched.length + unwritten.size === 1 ? "" : "s"} again</Button>
          </div>}
        {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
        {view.places.length === 0 ? <p className="text-sm text-muted">The story names no place yet.</p> : null}
        <ul className="grid gap-3 sm:grid-cols-2">
          {view.places.map((item) => { const kept = placeLocation(item);
            const stuck = unwritten.has(item.key) && !writing(item);
            return <ReferenceTile key={item.key} item={stuck ? { ...item, state: { tone: "attention", words: "Its words don't match its picture yet" } } : item} picture={kept?.image ?? filmLookPicture(project.storyboardBoard?.concepts ?? undefined, pitch, item.key)} shape="wide"
              source={item.locationId && item.locationId !== item.libraryId && kept ? `Kept as ${kept.name}, from your library` : undefined}
              action={writing(item) ? <span className="flex items-center gap-1.5 text-xs text-accent"><Spinner /> {placeKey(item)?.waitingRun ? "Reading its picture first" : "Writing it now"}</span>
                : keyStatus(item) === "draft" ? <Button size="xs" variant="primary" onClick={() => document.querySelector("[data-film-next-step]")?.scrollIntoView({ behavior: "smooth", block: "start" })}>Check it ↑</Button>
                  : ["accepted", "failed", "stale"].includes(keyStatus(item) ?? "") ? <Button size="xs" variant={stuck ? "primary" : "subtle"} disabled={!!again} onClick={() => void writeAgain(item)}>{again === item.key ? <Spinner /> : null} Write it again</Button> : null} />; })}
        </ul>
      </div>
    </div>
  </section>;
}

/** One person or place: its picture (or an honest empty frame), its name, where it comes from, and its state. */
function ReferenceTile({ item, picture, shape, source: said, action }: { item: FilmRefItem; picture: ComfyRef | null; shape: "portrait" | "wide"; source?: string; action?: ReactNode }) {
  const source = said ?? (item.libraryId ? "From your library" : "New to this film");
  return <li data-reference={item.kind} data-tone={item.state.tone} className={cn("min-w-0 overflow-hidden rounded-xl bg-bg", TONE_RING[item.state.tone], shape === "portrait" && "w-40")}>
    <div className={cn("relative", shape === "portrait" ? "aspect-[3/4]" : "aspect-video")}>
      {picture
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={viewUrl(picture, { width: shape === "portrait" ? 480 : 640 })} alt={`${item.name}, ${source.toLowerCase()}`} className="absolute inset-0 h-full w-full object-cover" />
        : <div className="absolute inset-0 grid place-items-center bg-radial from-brand-violet/20 via-accent/5 to-transparent p-3 text-center text-2xs leading-snug text-muted">
          {item.libraryId ? "No picture in your library yet" : "Drawn in your look once it is written"}
        </div>}
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-linear-to-t from-bg via-bg/60 to-transparent" />
      <span className="absolute inset-x-0 bottom-0 p-2.5">
        <span className="block truncate text-sm font-semibold text-fg">{item.name}</span>
        <span className="block truncate text-2xs text-fg/70">{source}</span>
      </span>
    </div>
    <div className="space-y-1 p-2.5">
      <p className={cn("flex items-start gap-1.5 text-xs font-medium leading-snug", TONE_TEXT[item.state.tone])}>
        <span aria-hidden className={cn("mt-1 inline-block size-1.5 shrink-0 rounded-full", TONE_DOT[item.state.tone])} />
        <span>{item.state.words}</span>
      </p>
      {item.line && <p className="line-clamp-2 text-2xs leading-snug text-muted" title={item.line}>{item.line}</p>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  </li>;
}
