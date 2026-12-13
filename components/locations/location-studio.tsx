"use client";

import Link from "next/link";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Button, Heading, PanelTitle, PILL, Segmented, SectionLabel, Spinner, Textarea, TextInput, WELL } from "@/components/ui/primitives";
import { refreshLocationAngles, setLocationAngleReading, useLocationAngleReadings } from "@/components/director/use-location-angles";
import { chooseLocationPicture, drawLocationAngle, drawLocationPictures, pickLocationAngle, promoteLocationAngle, readLocationPictures, trashLabDrawing, viewUrl } from "@/lib/api-client";
import { SuggestButton } from "@/components/brain-suggest";
import { aboutTime } from "@/lib/projects/render-cost";
import { labRunsHref } from "@/lib/lab/lab-take-url";
import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";
import { LOCATION_ANGLE, LOCATION_ANGLE_KINDS, composeLocationAngleInstruction, locationAngleNamesRoom, locationAngleProblem, locationAngleTargetNamedIn,
  type LocationAngleKind, type LocationAngleSetting, type LocationAngleSide } from "@/lib/projects/location-angles";
import { locationTargetPhrase } from "@/lib/projects/location-coverage";
import { locationQueuePlace, locationViewTime } from "@/lib/projects/location-view-cost";
import type { FilmAngleSuggestion, FilmPlaceViewsAdvice } from "@/lib/director/film-angle-pictures";
import type { ComfyRef, Location, LocationAngleDrawing, LocationAngleReading, LocationCoverageReadingEntry, LocationPicturesReading } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * A LOCATION'S VIEWS STUDIO (owner, 2026-11-18, on the References card's "Keep one picture of each view": "UI UX is
 * kinda [broken] on this... keep this one? what if I want them all... and maybe more? ... this should be a experience were
 * new users are having fun generating differnet views and finding that right one... yeah it takes time make sure they
 * know... maybe I would want 8 more different concepts and then I might want them to be its own location later too").
 *
 * One library location: its wide picture large, every view drawn of it as a real-size tile, and the presses that make
 * more. Every finished drawing has an "In the film" toggle, as many as the artist likes, recorded at once and never
 * blocked by the GPU (`PUT /api/locations/[id]/angles/picks`): the location's kept views follow when the GPU is free,
 * and the studio says so while they wait. "4 more like this" and "Try another angle" draw several of one view in one
 * press (`POST /api/locations/[id]/angles`, one Lab Run each), the cost on the button. A drawing can become a place of
 * its own (`POST .../angles/promote`). A drawing in the queue says its place in line; the one on the GPU shows its own
 * sampler steps from `/api/comfy/events` (its prompt id is its Run) and how long it has run; a finished one fades in.
 * While anything draws, "Guess the view" is a small game with no GPU or network cost, off under reduced motion.
 *
 * The vocabulary is `lib/projects/location-angles.ts`: side, closer and reverse only (a reverse is another part of the
 * place, MEASURED_REFERENCE §8cq), a thing in the picture as the target, never a relation, camera equipment or a low or
 * high angle; its own words refuse them. The References card shows one of these per planned place with the Director's
 * advice above it; Canvas › Locations shows one for the open location. Both read the one shared reader.
 */

/** What the Director's locations plan says for this place, shown above its studio (References). */
export interface LocationStudioPlan {
  /** The place as the story names it ("LTX 2.5 Chamber"). */
  readonly placeName: string;
  readonly recommended: FilmPlaceViewsAdvice | null;
  /** The views beyond the wide the Director suggests (its count less the wide, else its suggested draws). */
  readonly suggested: number;
  readonly suggestions: readonly FilmAngleSuggestion[];
  /** The place's stated setting (`FilmPlaceViewsRow.setting`): "Try another angle" starts there; absent when its design states none. */
  readonly setting?: LocationAngleSetting | null;
  /**
   * When this film first planned its views (`FilmPlaceViewsRow.forFilmSince`): a view kept before it, for an earlier
   * film, stays in the studio but is not one of this film's own unless it is exactly a suggested view, so the progress
   * agrees with the card (Four Seasons take 4, 2026-11-20: the card said "7 places still need a view" while every studio
   * read "1 of 1 suggested in the film"). Null or absent: every view counts.
   */
  readonly since?: string | null;
}

/* `setting` is the artist's statement of where the viewpoint stands; absent is the measured room wording. */
interface Intent { readonly words?: string; readonly kind: LocationAngleKind; readonly toward: string; readonly from: LocationAngleSide | null; readonly setting?: LocationAngleSetting | null }

/** One picture in the studio: a kept view (with the drawing behind it, when known), or a finished drawing. */
interface View {
  readonly key: string;
  readonly kind: LocationAngleKind;
  readonly toward: string | null;
  readonly from: LocationAngleSide | null;
  /** Where its viewpoint was asked to stand, when its drawing recorded one. */
  readonly setting: LocationAngleSetting | null;
  readonly ref: ComfyRef;
  readonly prompt: string | null;
  readonly drawing: LocationAngleDrawing | null;
  readonly kept: LocationCoverageReadingEntry | null;
}

const MORE = 4;
const COUNTS = ["1", "2", "4", "8"] as const;
const GLASS_CHIP = "inline-flex max-w-full items-center gap-1.5 rounded-full bg-bg/70 px-2.5 py-1 text-2xs font-semibold text-fg ring-1 ring-inset ring-white/10 backdrop-blur-md";
const TILE = "zb-loc-studio-tile min-w-0 overflow-hidden rounded-xl bg-bg/60 ring-1 ring-inset";

/* What a picture shows, said as someone who has never drawn a place would (owner, 2026-12-04). */
const KIND_LABEL: Readonly<Record<LocationAngleKind, string>> = { side: "From the side", closer: "Close up", reverse: "Another part" };
const kindWords = (kind: LocationAngleKind, from: LocationAngleSide | null) => kind === "closer" ? "Close up" : kind === "reverse" ? "Another part" : from ? `From the ${from}` : "New view";
/* An edit drawn from the main picture's whole description draws the main picture again (MEASURED_REFERENCE §8dv). */
const EDIT_WORDS_NOTE = "Say only where it is seen from and what it looks toward. Describing the whole place again draws your main picture again.";
const towardWords = (toward: string | null) => (toward ? `toward ${locationTargetPhrase(toward)}` : "kept before views had a target");
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const ordinalShots = (count: number) => `${count} shot${count === 1 ? "" : "s"}`;
/** A first name for a view made its own place: the thing it looks toward, in title case. */
const placeNameFrom = (toward: string | null) => (toward ?? "").trim().replace(/^(?:the|a|an|its)\s+/i, "").replace(/[.,;:]+$/, "")
  .split(/\s+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ").slice(0, 80);

/** The studio's pictures in the order the artist reads them: kept first, then picked, then on the GPU, queued, and new. */
function arrange(reading: LocationAngleReading) {
  const drawings = reading.drawings ?? [];
  const byRun = new Map(drawings.map((drawing) => [drawing.runId, drawing] as const));
  const keptRuns = new Set<string>();
  const kept: View[] = (reading.coverage ?? []).map((entry) => {
    if (entry.runId) keptRuns.add(entry.runId);
    const drawing = entry.runId ? byRun.get(entry.runId) ?? null : null;
    return { key: entry.legacy ? `slot:${entry.id}` : entry.id, kind: entry.kind, toward: entry.toward, from: entry.from,
      setting: drawing?.setting ?? entry.provenance?.setting ?? null, ref: entry.ref,
      prompt: drawing?.prompt ?? entry.provenance?.prompt ?? null, drawing, kept: entry };
  });
  const rest = drawings.filter((drawing) => !keptRuns.has(drawing.runId));
  const asView = (drawing: LocationAngleDrawing): View => ({ key: drawing.runId, kind: drawing.kind, toward: drawing.toward, from: drawing.from,
    setting: drawing.setting ?? null, ref: drawing.output!.ref, prompt: drawing.prompt, drawing, kept: null });
  const finished = rest.filter((drawing) => drawing.status === "drawn" && drawing.output);
  const inFlight = rest.filter((drawing) => drawing.status === "drawing");
  const running = reading.progress ? inFlight.find((drawing) => drawing.runId === reading.progress!.runId) ?? null : null;
  const queued = inFlight.filter((drawing) => drawing !== running).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return {
    kept,
    picked: finished.filter((drawing) => drawing.picked).map(asView),
    loose: finished.filter((drawing) => !drawing.picked).map(asView),
    running,
    queued,
    ended: rest.filter((drawing) => drawing.status === "failed" || drawing.status === "gone"),
  };
}

/** Whether the server's reading now matches what the artist pressed, so the studio can stop showing its own copy. */
function settled(reading: LocationAngleReading, runId: string, want: boolean): boolean {
  const drawing = (reading.drawings ?? []).find((entry) => entry.runId === runId);
  if (!drawing) return true;
  const kept = (reading.coverage ?? []).some((entry) => entry.runId === runId);
  return want ? (drawing.picked && (kept || drawing.pickWaiting)) || !!drawing.pickRefusal : !drawing.picked && !kept;
}

/** The sampler's own steps for one prompt on `/api/comfy/events` (ComfyUI's previews are off on this machine). */
function useSamplerSteps(runId: string | null): { readonly value: number; readonly max: number } | null {
  const [steps, setSteps] = useState<{ value: number; max: number } | null>(null);
  useEffect(() => {
    setSteps(null);
    if (!runId || typeof EventSource === "undefined") return;
    const events = new EventSource(COMFY_EVENTS_URL);
    events.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as { type?: string; data?: Record<string, unknown> };
        const data = message.data ?? {};
        if ((data.prompt_id ?? data.promptId) !== runId) return;
        if (message.type === "progress" && typeof data.value === "number" && typeof data.max === "number" && data.max > 0) setSteps({ value: data.value, max: data.max });
        else if (message.type === "execution_start") setSteps(null);
      } catch {
        /* not a message this tile reads; the reading still owns the drawing's state */
      }
    };
    return () => events.close();
  }, [runId]);
  return steps;
}

function useClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function useCalm(): boolean {
  const [calm, setCalm] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setCalm(query.matches);
    const change = () => setCalm(query.matches);
    query.addEventListener?.("change", change);
    return () => query.removeEventListener?.("change", change);
  }, []);
  return calm;
}

export function LocationViewsStudio({ locationId, plan = null, placeWords = null, pictureBusy = null, layout = "hero", explain = true, onLocationChange, onPromoted }: {
  locationId: string;
  /** The four plain lines on what a view is and costs; said once where several studios stack (the References card). */
  explain?: boolean;
  /** The Director's advice and suggested draws for this place (References); absent in Canvas. */
  plan?: LocationStudioPlan | null;
  /** The exact words a reverse is drawn from before its clause, when the caller holds the record (Canvas). */
  placeWords?: string | null;
  /** Why the location's own picture is being replaced right now, so an edit of it waits; null when it is not. */
  pictureBusy?: string | null;
  /** "hero": the wide large beside the views (References); "tile": the wide as the first tile, its picture already shown above (Canvas). */
  layout?: "hero" | "tile";
  /** The location record a draw returns, for a caller that shows it (Canvas's library). */
  onLocationChange?: (location: Location) => void;
  /** The new place a view became, for a caller that lists the library. */
  onPromoted?: (location: Location) => void;
}) {
  const readings = useLocationAngleReadings([locationId]);
  const reading = readings ? readings[locationId] : undefined;
  const [intents, setIntents] = useState<Readonly<Record<string, boolean>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [promoting, setPromoting] = useState<string | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);
  const [repainting, setRepainting] = useState(false);
  const [made, setMade] = useState<{ readonly name: string } | null>(null);
  const [guesses, setGuesses] = useState<Readonly<Record<string, { readonly x: number; readonly y: number }>>>({});
  const [scores, setScores] = useState<Readonly<Record<string, boolean>>>({});
  const [gameOff, setGameOff] = useState(false);
  const calm = useCalm();

  /* A press the reading now agrees with is the reading's again. */
  useEffect(() => {
    if (!reading) return;
    setIntents((current) => {
      const left = Object.fromEntries(Object.entries(current).filter(([runId, want]) => !settled(reading, runId, want)));
      return Object.keys(left).length === Object.keys(current).length ? current : left;
    });
  }, [reading]);

  const headingId = `location-studio-${locationId}`;
  const hero = layout === "hero";
  const title = plan?.placeName ?? (reading ? `Views of ${reading.name}` : "Views");
  const keptAs = plan && reading && reading.name !== plan.placeName ? reading.name : null;

  if (reading === undefined) {
    return <section data-location-studio={locationId} aria-labelledby={headingId} className="zb-loc-studio zb-sys-glass space-y-2 rounded-2xl p-4">
      <StudioTitle hero={hero} id={headingId}>{title}</StudioTitle>
      <p className="flex items-center gap-2 text-xs text-muted"><Spinner /> Reading this place&apos;s views…</p>
    </section>;
  }
  if (reading === null) {
    return <section data-location-studio={locationId} aria-labelledby={headingId} className="zb-loc-studio zb-sys-glass space-y-2 rounded-2xl p-4">
      <StudioTitle hero={hero} id={headingId}>{title}</StudioTitle>
      <p role="alert" className="text-xs text-danger">This place&apos;s views could not be read.</p>
      <Button size="sm" variant="subtle" onClick={() => void refreshLocationAngles([locationId])}>Read them again</Button>
    </section>;
  }

  const views = arrange(reading);
  /* A kept view whose drawing the artist un-picked reads as off until the GPU is free to take it out. */
  const onOf = (view: View) => intents[view.key] ?? (view.kept ? !view.drawing?.unpickWaiting : !!view.drawing?.picked);
  const counted = (view: View) => onOf(view) && !(view.kept?.stale) && !(view.drawing && !view.kept && view.drawing.pickRefusal);
  const inFilm = [...views.kept, ...views.picked, ...views.loose].filter(counted).length;
  const since = plan?.since ?? null;
  const asked = (view: View) => !!view.toward && !!plan?.suggestions.some((angle) => angle.kind === view.kind
    && angle.toward.trim().toLowerCase() === view.toward!.trim().toLowerCase() && (angle.from ?? null) === (view.from ?? null));
  const thisFilm = (view: View) => !since || !view.kept || (view.kept.keptAt !== null && view.kept.keptAt >= since) || asked(view);
  const inThisFilm = [...views.kept, ...views.picked, ...views.loose].filter((view) => counted(view) && thisFilm(view)).length;
  const earlier = inFilm - inThisFilm;
  const pending = (reading.pendingPicks ?? 0) + (reading.pendingUnpicks ?? 0);
  const inFlight = (views.running ? 1 : 0) + views.queued.length;

  /** Why a view of this kind cannot be drawn now, in plain words; null when it can. */
  const blockFor = (kind: LocationAngleKind): string | null => {
    const edit = LOCATION_ANGLE[kind].method === "edit";
    const lane = edit ? reading.lanes.edit : reading.lanes.draw;
    if (!lane.offered) return lane.refusal ?? "This machine cannot draw this view.";
    if (edit && !reading.wide) return "This place has no picture to draw its views from yet. Draw or upload its picture first.";
    if (edit && pictureBusy) return pictureBusy;
    return null;
  };

  async function draw(intent: Intent, count: number, key: string) {
    if (busy) return;
    setBusy(key); setError(null); setNote(null);
    try {
      const drawn = await drawLocationAngle(locationId, { kind: intent.kind, toward: intent.toward, from: intent.from,
        ...(intent.setting === "exterior" ? { setting: intent.setting } : {}), ...(count > 1 ? { count } : {}), ...(intent.words ? { words: intent.words } : {}) });
      onLocationChange?.(drawn.location);
      if (drawn.refused) setNote(`${drawn.draws.length} of ${count} queued. ${drawn.refused}`);
      await refreshLocationAngles([locationId]);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That view could not be drawn.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function pick(view: View, picked: boolean) {
    const sha256 = view.kept?.artifactSha256 ?? view.drawing?.output?.sha256;
    const runId = view.drawing?.runId ?? view.kept?.runId;
    if (!sha256 || !runId) return;
    setIntents((current) => ({ ...current, [view.key]: picked })); setError(null);
    try {
      const result = await pickLocationAngle(locationId, { runId, sha256, picked });
      setLocationAngleReading(locationId, result.reading);
    } catch (cause) {
      setIntents((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== view.key)));
      setError(cause instanceof Error ? cause.message : "That pick did not save. Try again.");
    }
  }

  /** A picture the artist does not want: out of sight, and one press brings it back. */
  async function remove(runId: string, back = false) {
    if (busy) return;
    setBusy(`remove:${runId}`); setError(null);
    try {
      await trashLabDrawing(runId, back ? "restore" : "trash");
      setRemoved(back ? null : runId);
      await refreshLocationAngles([locationId]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "That did not go through. Try again."); }
    finally { setBusy(null); }
  }

  async function promote(view: View, name: string) {
    const sha256 = view.kept?.artifactSha256 ?? view.drawing?.output?.sha256;
    const runId = view.drawing?.runId ?? view.kept?.runId;
    if (!sha256 || !runId || !name.trim() || busy) return;
    setBusy(`promote:${view.key}`); setError(null);
    try {
      const result = await promoteLocationAngle(locationId, { runId, sha256, name: name.trim() });
      setMade({ name: result.location.name });
      setPromoting(null);
      onPromoted?.(result.location);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That view could not become its own place.");
    } finally {
      setBusy(null);
    }
  }

  /* ── Guess the view: the next edit on its way that has no guess yet, and a finished one with a guess to reveal. ── */
  const target = [views.running, ...views.queued].find((drawing) => drawing && LOCATION_ANGLE[drawing.kind].method === "edit" && !guesses[drawing.runId]) ?? null;
  const reveal = (reading.drawings ?? []).find((drawing) => drawing.status === "drawn" && drawing.output && guesses[drawing.runId] && scores[drawing.runId] === undefined) ?? null;
  const locked = [views.running, ...views.queued].filter((drawing) => drawing && guesses[drawing.runId]).length;
  const game = !gameOff && !calm && !!reading.wide && (!!target || !!reveal || locked > 0)
    ? <GuessTheView wide={reading.wide!} target={target} reveal={reveal} guess={reveal ? guesses[reveal.runId] ?? null : null} inFlight={inFlight}
      scores={scores} onGuess={(runId, at) => setGuesses((current) => ({ ...current, [runId]: at }))}
      onScore={(runId, hit) => setScores((current) => ({ ...current, [runId]: hit }))} onStop={() => setGameOff(true)} />
    : null;

  const advice = plan ? (plan.recommended
    ? `About ${ordinalShots(plan.recommended.shots)} happen here. Use the pictures you like, so they do not all look the same.`
    : "Use the pictures you like, so your shots here do not all look the same.") : null;

  const wide = reading.wide;
  /* A place with no picture yet (2026-11-19): on References the card's first press draws it, with exactly these words. */
  const need = reading.picture ?? null;
  const wideFigure = <figure data-location-view="wide" className={cn(TILE, "ring-line")}>
    <div className="relative aspect-video bg-black/40">
      {wide
        // eslint-disable-next-line @next/next/no-img-element
        ? <img data-zoom data-zoom-src={viewUrl(wide)} data-lab-run={reading.wideMade?.labRun ?? undefined} data-receipt={reading.wideMade?.receipt ?? undefined} src={viewUrl(wide, { width: hero ? 1280 : 640 })} alt={`${reading.name}, the wide`} className="h-full w-full object-cover" />
        : need?.drawing ? <div data-location-picture="drawing" className="grid h-full place-items-center p-4 text-center text-xs text-muted"><span className="flex items-center gap-2"><Spinner /> Drawing its picture…</span></div>
        : <div className="grid h-full place-items-center p-4 text-center text-xs text-muted">{plan && need?.request ? "No picture yet. The card's first press draws it from the words below." : "No picture yet. Draw or upload it in Canvas › Locations."}</div>}
      <span title="The first picture of this place. The others are drawn from it." className={cn(GLASS_CHIP, "absolute left-2 top-2")}>Main picture</span>
    </div>
    <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs text-fg/85"><span><span className="font-semibold text-fg">Main picture</span>{hero ? " · the others are drawn from it" : ""}</span>
      {wide && <Button variant="subtle" size="xs" className="ml-auto" aria-expanded={repainting} onClick={() => setRepainting((open) => !open)}>{repainting ? "Close" : "↻ New main picture"}</Button>}</figcaption>
    {repainting && <NewMainPicture locationId={locationId} name={reading.name} onUsed={() => void refreshLocationAngles([locationId])} />}
    {!wide && plan && need?.request && <details data-location-picture-words="" className="px-3 pb-2 text-xs">
      <summary className="focusable cursor-pointer text-muted hover:text-fg">The words its picture is drawn from</summary>
      <p className="mt-1 whitespace-pre-wrap leading-relaxed text-fg/85">{need.request.prompt}</p>
    </details>}
  </figure>;

  /* Only what nobody has drawn yet: a suggestion already drawn read as work still to do (owner, 2026-12-04). */
  /* And only what the main picture still shows: a plan read from words the picture was redrawn away from named a rock pass over a lake (owner, 2026-12-05). */
  const shows = [reading.pictureWords ?? "", ...(reading.words ?? [])];
  const toSuggest = plan?.suggestions.filter((angle) => !angle.drawn && (!reading.pictureWords || locationAngleTargetNamedIn(angle.toward, shows))) ?? [];
  const suggestions = toSuggest.length > 0 && <div data-location-suggestions="" className="space-y-1.5">
    <SectionLabel>The Director also suggests</SectionLabel>
    <ul className="flex flex-wrap gap-2">
      {toSuggest.map((angle) => {
        const blocked = blockFor(angle.kind);
        return <li key={angle.id} className="min-w-0">
          <button type="button" data-location-suggestion={angle.id} title={blocked ?? angle.why} disabled={!!busy || !!blocked}
            onClick={() => void draw({ kind: angle.kind, toward: angle.toward, from: angle.from, setting: angle.setting ?? null }, MORE, `suggest:${angle.id}`)}
            className={cn(PILL, "focusable group flex min-w-0 max-w-full flex-col items-start gap-0.5 rounded-xl px-3 py-2 text-left transition-colors hover:border-accent/60 disabled:cursor-not-allowed disabled:opacity-50")}>
            <span className="line-clamp-2 max-w-full text-xs font-semibold text-fg">{kindWords(angle.kind, angle.from)} {towardWords(angle.toward)}</span>
            <span className="text-meta text-accent">{busy === `suggest:${angle.id}` ? "Queuing…" : `Draw ${MORE} pictures · ${locationViewTime(MORE)}`}</span>
          </button>
        </li>;
      })}
    </ul>
  </div>;

  /* Where the place stands, when its design says (Four Seasons take 5, 2026-11-20: the meadow's angle opened on Indoors). */
  const placeSetting = plan?.setting ?? plan?.suggestions.find((angle) => angle.setting)?.setting ?? null;
  const composer = composing && <AngleComposer reading={reading} placeWords={placeWords} placeSetting={placeSetting} busy={!!busy} blockFor={blockFor}
    onCancel={() => setComposing(false)}
    onDraw={async (intent, count) => { if (await draw(intent, count, "compose")) setComposing(false); }} />;

  /* A view whose own words say where it is seen from (a suggested view, §8dv): drawn again from those words, since it names no wall. */
  const ownView = (view: View) => view.kind === "side" && !view.from ? view.prompt : null;
  const viewIdeas = <PlaceViewIdeas name={reading.name} pictureWords={reading.pictureWords ?? null} things={reading.words ?? []} busy={busy} blocked={blockFor("side")}
    onDraw={(idea, key) => void draw({ kind: "side", toward: idea.thing, from: null, words: idea.words }, 1, key)} />;

  const tile = (view: View, fresh: boolean) => <ViewTile key={view.key} view={view} on={onOf(view)} counts={counted(view)} fresh={fresh}
    waiting={view.kept ? !onOf(view) && !!view.drawing : onOf(view) && !view.drawing?.pickRefusal}
    busy={!!busy} moreBlocked={blockFor(view.kind)} promoting={promoting === view.key}
    onPick={(picked) => void pick(view, picked)}
    onMore={() => view.toward ? void draw({ kind: view.kind, toward: view.toward, from: view.from, setting: view.setting, ...(ownView(view) ? { words: ownView(view)! } : {}) }, MORE, `more:${view.key}`) : undefined}
    onAgain={(words) => view.toward ? void draw({ kind: view.kind, toward: view.toward, from: view.from, setting: view.setting, ...(words ?? ownView(view) ? { words: (words ?? ownView(view))! } : {}) }, 1, `again:${view.key}`) : undefined}
    onRemove={view.drawing && !view.kept ? () => void remove(view.drawing!.runId) : null}
    onPromote={() => { setPromoting(view.key); setMade(null); }} onCancelPromote={() => setPromoting(null)}
    onMakePlace={(name) => void promote(view, name)} />;

  const grid = <ul aria-label={`Views of ${reading.name}`} data-location-views="" className={cn("grid gap-3", hero ? "@lg:grid-cols-2 @7xl:grid-cols-3" : "@lg:grid-cols-2 @4xl:grid-cols-3")}>
    {!hero && <li className="min-w-0">{wideFigure}</li>}
    {views.kept.map((view) => tile(view, false))}
    {views.picked.map((view) => tile(view, true))}
    {views.running && <RunningTile key={views.running.runId} drawing={views.running} wide={wide} startedAt={reading.progress?.startedAt ?? null} />}
    {views.queued.map((drawing, at) => <QueuedTile key={drawing.runId} drawing={drawing} position={at + 1} ahead={at + (views.running ? 1 : 0)} wide={wide} />)}
    {views.loose.map((view) => tile(view, true))}
    {views.kept.length + views.picked.length + views.loose.length + inFlight === 0 && <li className={cn(WELL, "grid min-h-40 place-items-center p-4 text-center text-xs text-muted")}>
      No views yet. {toSuggest.length ? "Draw the Director's suggestions, or try an angle of your own." : "Press “Suggest four views” for spots with room for someone, or try an angle of your own."}
    </li>}
  </ul>;

  const progress = plan && <span data-location-progress="" title={`The Director suggests about ${plan.suggested}. Use as many as you like.`} className={cn(PILL, "inline-flex items-center gap-2 px-3 py-1 text-xs", inThisFilm > 0 ? "text-good" : "text-fg/85")}>
    <span aria-hidden className="flex gap-1">{Array.from({ length: Math.max(plan.suggested, inThisFilm, 1) }, (_, at) =>
      <span key={at} className={cn("size-2 rounded-full", at < inThisFilm ? "bg-good shadow-[0_0_6px_var(--color-good)]" : "bg-line-strong")} />)}</span>
    {inThisFilm} in your film{earlier > 0 ? ` · ${earlier} kept from an earlier film` : ""}
  </span>;

  return (
    <section data-location-studio={locationId} aria-labelledby={headingId} className="zb-loc-studio zb-sys-glass @container space-y-4 rounded-2xl p-3 sm:p-4">
      <header className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_18rem] space-y-1">
          <StudioTitle hero={hero} id={headingId}>{title}{keptAs ? <span className="font-normal text-muted"> · kept as {keptAs}</span> : null}</StudioTitle>
          {advice && <p data-location-advice="" className="max-w-4xl text-xs leading-snug text-fg/80">{advice}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {progress}
          {!plan && <span data-location-kept="" className={cn(PILL, "px-3 py-1 text-xs", inFilm > 0 ? "text-good" : "text-fg/85")}>{inFilm} kept for your films</span>}
          <Button variant={composing ? "ghost" : "subtle"} size="sm" aria-expanded={composing} onClick={() => setComposing((open) => !open)}>{composing ? "Close the angle" : "＋ Draw another angle"}</Button>
        </div>
      </header>
      {explain && <ul aria-label="How views work" className="flex flex-wrap gap-1.5 text-meta text-fg/85">
        <li className={cn(PILL, "px-2.5 py-1")}>{plan ? "Press “Use in my film” on the pictures you like" : "Each picture shows this place from another spot"}</li>
        <li className={cn(PILL, "px-2.5 py-1")}>Not happy with one? Draw more like it, {locationViewTime(1)} each</li>
      </ul>}
      {pending > 0 && <p role="status" data-location-studio-waiting="" className="flex items-center gap-2 text-xs text-warm">
        <span aria-hidden className="zb-ws-breathe inline-block size-2 rounded-full bg-warm" />
        {[reading.pendingPicks ? `${reading.pendingPicks} pick${reading.pendingPicks === 1 ? "" : "s"} saved, added to the film` : null,
          reading.pendingUnpicks ? `${reading.pendingUnpicks} taken out` : null].filter(Boolean).join(" · ")} when the GPU is free.
      </p>}
      {made && <p role="status" data-location-made="" className="text-xs text-good">
        ✓ {made.name} is a place of its own now, in the same world. <Link href="/canvas?tab=locations" prefetch={false} className="focusable font-semibold text-accent hover:underline">Open it in Canvas › Locations ↗</Link>
        <span className="text-fg/80"> Use it in this film&apos;s Look, or in your next film.</span>
      </p>}
      {removed && <p role="status" className="flex items-center gap-2 text-xs text-fg/85">Picture removed. <Button variant="ghost" size="xs" disabled={!!busy} onClick={() => void remove(removed, true)}>Bring it back</Button></p>}
      {note && <p className="text-xs text-warm">{note}</p>}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      {hero ? (
        <div className="grid gap-4 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @4xl:items-start">
          <div className="min-w-0 space-y-3 @4xl:max-w-none">{wideFigure}{viewIdeas}{suggestions}{composer}{game}</div>
          <div className="min-w-0">{grid}</div>
        </div>
      ) : (
        <div className="space-y-3">{viewIdeas}{suggestions}{composer}{game}{grid}</div>
      )}
      {views.ended.length > 0 && <details className="text-xs text-muted">
        <summary className="focusable cursor-pointer hover:text-fg">{views.ended.length} drawing{views.ended.length === 1 ? "" : "s"} did not finish</summary>
        <ul className="mt-2 space-y-1">{views.ended.map((drawing) => <li key={drawing.runId} className="min-w-0 truncate" title={drawing.error ?? undefined}>
          {kindWords(drawing.kind, drawing.from)} {towardWords(drawing.toward)} · {drawing.status === "gone" ? "deleted in the Lab" : drawing.error ?? "did not finish"}
        </li>)}</ul>
      </details>}
    </section>
  );
}

function StudioTitle({ hero, id, children }: { hero: boolean; id: string; children: ReactNode }) {
  return hero ? <Heading as="h3" id={id}>{children}</Heading> : <PanelTitle as="h3" id={id}>{children}</PanelTitle>;
}

/** One finished picture: its kind and thing, "In the film", "4 more like this", and "Make it a place of its own". */
function ViewTile({ view, on, counts, fresh, waiting, busy, moreBlocked, promoting, onPick, onMore, onAgain, onRemove, onPromote, onCancelPromote, onMakePlace }: {
  /* On: the artist's pick. Counts: on, and still made from what the place is now, so it is in the film. */
  view: View; on: boolean; counts: boolean; fresh: boolean; waiting: boolean; busy: boolean; moreBlocked: string | null; promoting: boolean;
  onPick: (picked: boolean) => void; onMore: () => void; onAgain: (words?: string) => void; onRemove: (() => void) | null; onPromote: () => void; onCancelPromote: () => void; onMakePlace: (name: string) => void;
}) {
  const [name, setName] = useState(() => placeNameFrom(view.toward));
  /* The words it is drawn again from: its own, the artist's to change (owner, 2026-12-05: "we need to be able to change whatever the input is asking"). */
  const [again, setAgain] = useState<string | null>(null);
  const legacy = !!view.kept?.legacy;
  const refusal = !view.kept ? view.drawing?.pickRefusal ?? null : null;
  /* A view kept before a place held many can be taken out like any other, when a drawing stands behind it. */
  const canPick = !!(view.drawing?.runId ?? view.kept?.runId) && (on || !refusal);
  const stale = view.kept?.stale ?? null;
  const label = `${LOCATION_ANGLE[view.kind].label} view ${towardWords(view.toward)}`;
  return (
    <li data-location-view={view.key} data-view-state={on ? (waiting ? "saving" : "in-film") : "drawn"}
      className={cn(TILE, fresh && "zb-loc-studio-arrive", counts ? "ring-good/70 shadow-[0_0_26px_-14px_var(--color-good)]" : "ring-line hover:ring-line-strong")}>
      <div className="relative aspect-video bg-black/40">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img data-zoom data-zoom-src={viewUrl(view.ref)} data-lab-run={view.drawing?.runId ?? view.kept?.runId ?? undefined} src={viewUrl(view.ref, { width: 640 })} alt={label} title="Press to see it large." className="h-full w-full object-cover" />
        <span className={cn(GLASS_CHIP, "absolute left-2 top-2")}>{kindWords(view.kind, view.from)}</span>
        {counts && <span aria-hidden className="absolute right-2 top-2 grid size-7 place-items-center rounded-full bg-good text-sm font-bold text-bg shadow-[0_0_14px_var(--color-good)]">✓</span>}
      </div>
      <div className="space-y-2 p-2.5">
        <p className="min-w-0 truncate text-xs text-fg/90" title={towardWords(view.toward)}>{towardWords(view.toward)}</p>
        {promoting ? (
          <div data-location-promote={view.key} className="space-y-1.5">
            <TextInput aria-label="Name the new place" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} className="h-8 text-xs" />
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="xs" variant="primary" disabled={busy || !name.trim()} onClick={() => onMakePlace(name)}>Make the place · no GPU</Button>
              <Button size="xs" variant="ghost" onClick={onCancelPromote}>Cancel</Button>
            </div>
            <p className="text-meta text-muted">A new location in the same world, this picture as its own. This one stays as it is.</p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {canPick
              ? <Button variant="chip" size="sm" selected={on} data-location-pick={view.key} onClick={() => onPick(!on)}>{on ? "In my film ✓" : "＋ Use in my film"}</Button>
              : legacy ? <span className="text-meta text-good">In my film ✓ · kept before a place held many views</span> : null}
            {view.toward && <Button variant="subtle" size="sm" aria-expanded={again !== null} disabled={busy || !!moreBlocked} title={moreBlocked ?? undefined} onClick={() => setAgain((open) => open === null ? view.prompt ?? "" : null)}>↻ Draw again</Button>}
            {onRemove && !on && <Button variant="ghost" size="sm" disabled={busy} onClick={onRemove}>Remove</Button>}
            {view.toward && <details className="w-full text-xs"><summary className="focusable cursor-pointer text-muted hover:text-fg">More you can do</summary>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Button variant="ghost" size="xs" disabled={busy || !!moreBlocked} title={moreBlocked ?? undefined} onClick={onMore}>Draw {MORE} more like it · {locationViewTime(MORE)}</Button>
                {!refusal && !stale && <Button variant="ghost" size="xs" onClick={onPromote}>Save as its own place</Button>}
                {view.drawing && <Link href={view.drawing.labHref} prefetch={false} target="_blank" rel="noopener noreferrer" title="See exactly how this picture was made, change any setting and draw it again." className="focusable px-2 text-meta text-accent hover:underline">Open it in the Lab ↗</Link>}
              </div></details>}
          </div>
        )}
        {again !== null && <div data-location-again={view.key} className="space-y-1.5">
          <Textarea aria-label="The words it is drawn from" rows={4} value={again} onChange={(event) => setAgain(event.target.value)} className="text-xs leading-relaxed" />
          {view.kind !== "reverse" && <p className="text-meta text-muted">{EDIT_WORDS_NOTE}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="xs" variant="primary" disabled={busy || !again.trim()} onClick={() => { onAgain(again.trim() === (view.prompt ?? "").trim() ? undefined : again.trim()); setAgain(null); }}>{`Draw it · ${locationViewTime(1)}`}</Button>
            <Button size="xs" variant="ghost" onClick={() => setAgain(null)}>Cancel</Button>
          </div>
        </div>}
        {waiting && <p className="text-meta text-warm">{on ? "Saved · added when the GPU is free" : "Saved · taken out when the GPU is free"}</p>}
        {refusal && <p className="text-meta text-warm">{refusal}</p>}
        {stale && <p className="text-meta text-warm">{stale} It no longer counts for the film; draw it again.</p>}
      </div>
    </li>
  );
}

/** The drawing on the GPU now: its own sampler steps as a ring, how long it has run, over the picture it edits. */
function RunningTile({ drawing, wide, startedAt }: { drawing: LocationAngleDrawing; wide: ComfyRef | null; startedAt: string | null }) {
  const steps = useSamplerSteps(drawing.runId);
  const now = useClock(true);
  const began = startedAt ? Date.parse(startedAt) : NaN;
  const seconds = Number.isFinite(began) ? Math.max(0, (now - began) / 1000) : null;
  const share = steps ? Math.min(1, steps.value / steps.max) : 0;
  const around = 2 * Math.PI * 26;
  return (
    <li data-location-view={drawing.runId} data-view-state="drawing" className={cn(TILE, "ring-accent/60")}>
      <div className="relative grid aspect-video place-items-center overflow-hidden bg-black/60">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {wide && drawing.method === "edit" && <img src={viewUrl(wide, { width: 640 })} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover opacity-25 blur-[2px] grayscale" />}
        <span aria-hidden className="zb-loc-studio-scan pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-linear-to-r from-transparent via-accent/15 to-transparent" />
        <div className="relative flex flex-col items-center gap-1.5 text-center">
          <svg width="64" height="64" viewBox="0 0 64 64" role="progressbar" aria-label="Sampler steps" aria-valuemin={0} aria-valuemax={steps?.max ?? 0} aria-valuenow={steps?.value ?? undefined}>
            <circle cx="32" cy="32" r="26" fill="none" stroke="var(--color-line)" strokeWidth="5" />
            {steps
              ? <circle className="zb-loc-studio-ring" cx="32" cy="32" r="26" fill="none" stroke="var(--color-accent)" strokeWidth="5" strokeLinecap="round"
                strokeDasharray={around} strokeDashoffset={around * (1 - share)} transform="rotate(-90 32 32)" />
              : <circle className="zb-loc-studio-spin" cx="32" cy="32" r="26" fill="none" stroke="var(--color-accent)" strokeWidth="5" strokeLinecap="round"
                strokeDasharray={`${around / 4} ${around}`} />}
          </svg>
          <p className="font-mono text-sm text-fg">{steps ? `step ${steps.value}/${steps.max}` : "loading the model"}{seconds !== null ? <span className="text-muted"> · {clock(seconds)}</span> : null}</p>
        </div>
      </div>
      <div className="space-y-1 p-2.5">
        <p className="text-xs font-semibold text-accent">Drawing now · {kindWords(drawing.kind, drawing.from)}</p>
        <p className="min-w-0 truncate text-xs text-fg/85" title={drawing.prompt}>{towardWords(drawing.toward)}</p>
      </div>
    </li>
  );
}

/** A drawing waiting for the GPU: its place in this location's line and about how long until it lands. */
function QueuedTile({ drawing, position, ahead, wide }: { drawing: LocationAngleDrawing; position: number; ahead: number; wide: ComfyRef | null }) {
  return (
    <li data-location-view={drawing.runId} data-view-state="queued" className={cn(TILE, "ring-line")}>
      <div className="relative grid aspect-video place-items-center overflow-hidden bg-linear-to-br from-panel-2/60 to-bg/80 p-3 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {wide && drawing.method === "edit" && <img src={viewUrl(wide, { width: 480 })} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover opacity-10 grayscale" />}
        <div className="relative space-y-1">
          <p className="text-sm font-semibold text-fg">Queued · {locationQueuePlace(position)}</p>
          <p className="text-meta text-muted">lands in {locationViewTime(ahead + 1)}</p>
        </div>
      </div>
      <div className="space-y-1 p-2.5">
        <p className="text-xs font-semibold text-fg/90">{kindWords(drawing.kind, drawing.from)}</p>
        <p className="min-w-0 truncate text-xs text-muted" title={drawing.prompt}>{towardWords(drawing.toward)}</p>
      </div>
    </li>
  );
}

/**
 * TRY ANOTHER ANGLE: the kind (side, closer, reverse, each with its plain words), the thing it looks toward (a chip from
 * the picture's own words, or the artist's own words, checked by the vocabulary), where a side or reverse stands
 * (indoors, the measured room words, or outdoors, 2026-11-19: a meadow's side view drew a wall), the wall or side for a
 * side, and how many.
 * The words it will bind are shown before the press, and the press says its cost.
 */
function AngleComposer({ reading, placeWords, placeSetting, busy, blockFor, onDraw, onCancel }: {
  reading: LocationAngleReading;
  placeWords: string | null;
  /** The place's stated setting (References, from the Director's plan); null in Canvas and for a place that states none. */
  placeSetting: LocationAngleSetting | null;
  busy: boolean;
  blockFor: (kind: LocationAngleKind) => string | null;
  onDraw: (intent: Intent, count: number) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<LocationAngleKind>(reading.lanes.edit.offered && reading.wide ? "side" : "reverse");
  const [toward, setToward] = useState("");
  const [from, setFrom] = useState<LocationAngleSide>("left");
  /* Stated by the artist, or by the place's own design where it states one (an outdoor place starts Outdoors); never
     guessed from the place's words. With neither, indoors: the measured wording. */
  const [setting, setSetting] = useState<LocationAngleSetting>(placeSetting ?? "interior");
  const [count, setCount] = useState<(typeof COUNTS)[number]>("4");
  const roomWords = locationAngleNamesRoom(kind);
  const outdoors = roomWords && setting === "exterior";
  const intent: Intent = { kind, toward: toward.trim(), from: kind === "side" ? from : null, ...(outdoors ? { setting } : {}) };
  const problem = toward.trim() ? locationAngleProblem(intent) : null;
  const blocked = blockFor(kind);
  const edit = LOCATION_ANGLE[kind].method === "edit";
  const unnamed = edit && !problem && !!toward.trim() && !locationAngleTargetNamedIn(toward, reading.words ?? []);
  const clause = !problem && toward.trim() ? composeLocationAngleInstruction(intent) : null;
  /* The words it binds, the artist's to change before it draws (owner, 2026-12-05). */
  const knownPlaceWords = placeWords ?? reading.placeWords ?? null;
  const composed = clause ? (edit ? clause : knownPlaceWords ? `${knownPlaceWords}. ${clause}` : null) : null;
  const [own, setOwn] = useState<string | null>(null);
  useEffect(() => { setOwn(null); }, [composed]);
  const ownWords = own !== null && own.trim() && own.trim() !== composed ? own.trim() : null;
  const n = Number(count);
  /* The one-press ideas are the studio's "Views with room for someone" now (owner, 2026-12-05: "the ideas are just meh"). */
  return (
    <div data-location-composer="" className={cn(WELL, "space-y-3 p-3")}>
      <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
        <div className="space-y-1.5">
          <SectionLabel>What kind of picture</SectionLabel>
          <Segmented label="Kind of view" value={kind} onChange={setKind} size="sm"
            options={LOCATION_ANGLE_KINDS.map((each) => ({ id: each, label: KIND_LABEL[each], disabled: !!blockFor(each), title: blockFor(each) ?? LOCATION_ANGLE[each].plain }))} />
        </div>
        {roomWords && <div data-location-setting="" className="space-y-1.5">
          <SectionLabel>Where</SectionLabel>
          <Segmented label="Where the view stands" value={setting} onChange={setSetting} size="sm" options={[{ id: "interior", label: "Indoors" }, { id: "exterior", label: "Outdoors" }]} />
        </div>}
        {kind === "side" && <div className="space-y-1.5">
          <SectionLabel>From which side</SectionLabel>
          <Segmented label={outdoors ? "The side it stands to" : "The wall it stands beside"} value={from} onChange={setFrom} size="sm"
            options={outdoors ? [{ id: "left", label: "Left" }, { id: "right", label: "Right" }] : [{ id: "left", label: "Left wall" }, { id: "right", label: "Right wall" }]} />
        </div>}
        <div className="space-y-1.5">
          <SectionLabel>How many</SectionLabel>
          <Segmented label="How many drawings" value={count} onChange={setCount} size="sm" options={COUNTS.map((each) => ({ id: each, label: each }))} />
        </div>
      </div>
      <p className="text-xs text-fg/80"><span className="font-semibold text-fg">{KIND_LABEL[kind]}:</span> {outdoors ? LOCATION_ANGLE[kind].plainOutdoors : LOCATION_ANGLE[kind].plain}.</p>
      <div className="space-y-1.5">
        <SectionLabel>What should it show?</SectionLabel>
        {(reading.words ?? []).length > 0 && <div className="flex flex-wrap gap-1.5">
          {(reading.words ?? []).map((word) => <Button key={word} variant="chip" size="xs" selected={toward.trim().toLowerCase() === word.toLowerCase()} data-angle-word={word} onClick={() => setToward(word)}>{word}</Button>)}
        </div>}
        <TextInput value={toward} maxLength={80} onChange={(event) => setToward(event.target.value)} aria-label={kind === "reverse" ? "What it faces" : "The thing to look toward"}
          placeholder="Pick one above, or type something you can see in the picture" className="h-8 text-xs" />
      </div>
      {composed && <div data-location-words="" className="space-y-1">
        <SectionLabel>The words it is drawn from</SectionLabel>
        <Textarea aria-label="The words it is drawn from" rows={4} value={own ?? composed} onChange={(event) => setOwn(event.target.value)} className="font-mono text-meta leading-relaxed" />
        {edit && <p className="text-meta text-muted">{EDIT_WORDS_NOTE}</p>}
        {ownWords && <Button variant="ghost" size="xs" onClick={() => setOwn(null)}>Put back the Studio's words</Button>}
      </div>}
      {clause && !composed &&<div className="space-y-0.5">
        <SectionLabel>{edit || placeWords ? "The exact words it binds" : "Its words"}</SectionLabel>
        <p className="whitespace-pre-wrap break-words font-mono text-meta text-fg/90">{edit ? clause : placeWords ? `${placeWords}. ${clause}` : `This place's own words and its world's look, then: ${clause}`}</p>
      </div>}
      {problem && <p role="alert" data-location-composer-problem="" className="text-xs text-warm">{problem}</p>}
      {unnamed && <p className="text-xs text-warm">This place&apos;s words do not name “{toward.trim()}”, so the edit may not find it in the picture. A chip above is a thing it shows.</p>}
      {blocked && <p className="text-xs text-warm">{blocked}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" disabled={busy || !toward.trim() || !!problem || !!blocked} onClick={() => void onDraw(ownWords ? { ...intent, words: ownWords } : intent, n)}>{busy ? <Spinner /> : null} {`Draw ${n === 1 ? "1 picture" : `${n} pictures`} · ${locationViewTime(n)}`}</Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </div></div>
    </div>
  );
}

/** One view with room for someone, as `/api/brain/suggest` (kind `place-views`) returns it: its name, what it looks toward, the exact words it binds. */
interface PlaceViewIdea { readonly name: string; readonly thing: string; readonly words: string }

/**
 * VIEWS WITH ROOM FOR SOMEONE (owner, 2026-12-05: "I should easily be able to draw 4 completely different views that look just like
 * my main picture ... one walking on the lake shore ... walking down to the lake ... sitting on a bench at the lake and look from
 * the pov"). The brain reads the words the main picture was drawn from and names four spots inside it; each press is an edit of the
 * main picture from that spot, so it keeps the picture's own mountains, water and light (MEASURED_REFERENCE §8dv). The words are
 * shown before the press and are the ones it binds.
 */
function PlaceViewIdeas({ name, pictureWords, things, busy, blocked, onDraw }: {
  name: string;
  pictureWords: string | null;
  things: readonly string[];
  busy: string | null;
  blocked: string | null;
  onDraw: (idea: PlaceViewIdea, key: string) => void | Promise<void>;
}) {
  const [ideas, setIdeas] = useState<readonly PlaceViewIdea[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(new Set());
  async function ask() {
    if (asking) return;
    setAsking(true); setError(null);
    try {
      const res = await fetch("/api/brain/suggest", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "place-views", context: { name, words: pictureWords ?? "", things: things.slice(0, 8).join(", ") } }) });
      const body = (await res.json().catch(() => ({}))) as { result?: { views?: PlaceViewIdea[] }; error?: string };
      if (!res.ok || !body.result?.views?.length) throw new Error(body.error ?? "No views came back. Press again.");
      setIdeas(body.result.views); setDrawn(new Set());
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No views came back. Press again."); }
    finally { setAsking(false); }
  }
  async function drawEach(list: readonly PlaceViewIdea[]) {
    for (const idea of list) {
      await onDraw(idea, `idea:${idea.words}`);
      setDrawn((current) => new Set([...current, idea.words]));
    }
  }
  const left = (ideas ?? []).filter((idea) => !drawn.has(idea.words));
  return (
    <div data-place-view-ideas="" className={cn(WELL, "space-y-2 p-3")}>
      <div className="flex flex-wrap items-center gap-2">
        <SectionLabel>✨ Views with room for someone</SectionLabel>
        <Button variant={ideas ? "ghost" : "subtle"} size="xs" className="ml-auto" disabled={asking || !pictureWords} onClick={() => void ask()}>
          {asking ? <><Spinner /> Reading your picture…</> : ideas ? "Other ideas" : "Suggest four views"}</Button>
      </div>
      {!ideas && <p className="text-xs text-fg/80">Four new views of this same place, each with a spot to walk, stand or sit. Each is drawn from your main picture, so it keeps its look.</p>}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      {blocked && ideas && <p className="text-xs text-warm">{blocked}</p>}
      {ideas && <ul className="grid gap-2 @lg:grid-cols-2">
        {ideas.map((idea) => {
          const key = `idea:${idea.words}`, done = drawn.has(idea.words);
          return <li key={idea.words} className={cn(PILL, "min-w-0 space-y-1 rounded-xl px-3 py-2")}>
            <p className="text-xs font-semibold text-fg">{idea.name}</p>
            <p className="text-meta leading-snug text-fg/75" title="The exact words it is drawn from">{idea.words}</p>
            <Button variant={done ? "ghost" : "subtle"} size="xs" disabled={!!busy || !!blocked || done} onClick={() => void drawEach([idea])}>
              {busy === key ? <><Spinner /> Queuing…</> : done ? "Queued ✓" : `Draw it · ${locationViewTime(1)}`}</Button>
          </li>;
        })}
      </ul>}
      {left.length > 1 && <Button variant="primary" size="sm" disabled={!!busy || !!blocked} onClick={() => void drawEach(left)}>{`Draw all ${left.length} · ${locationViewTime(left.length)}`}</Button>}
    </div>
  );
}

/**
 * GUESS THE VIEW, WHILE THE GPU WORKS (owner, 2026-11-18: "maybe a mini game too while we wait"). The next view on its
 * way, in words, over the wide: tap where the camera will stand. When it lands, the guess sits beside the picture and
 * the artist calls it. No GPU, no network, nothing kept; stopped by its ✕ and never shown under reduced motion.
 */
function GuessTheView({ wide, target, reveal, guess, inFlight, scores, onGuess, onScore, onStop }: {
  wide: ComfyRef;
  target: LocationAngleDrawing | null;
  reveal: LocationAngleDrawing | null;
  guess: { readonly x: number; readonly y: number } | null;
  inFlight: number;
  scores: Readonly<Record<string, boolean>>;
  onGuess: (runId: string, at: { x: number; y: number }) => void;
  onScore: (runId: string, hit: boolean) => void;
  onStop: () => void;
}) {
  const played = Object.keys(scores).length;
  const called = Object.values(scores).filter(Boolean).length;
  const dot = (at: { readonly x: number; readonly y: number }) => <span aria-hidden className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2" style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}>
    <span className="zb-loc-studio-ping absolute inset-0 rounded-full bg-accent/60" />
    <span className="absolute inset-0 rounded-full bg-accent ring-2 ring-bg" />
  </span>;
  function tap(event: MouseEvent<HTMLButtonElement>) {
    if (!target) return;
    const box = event.currentTarget.getBoundingClientRect();
    const keyboard = event.detail === 0 || !box.width;
    onGuess(target.runId, keyboard ? { x: 0.5, y: 0.5 } : { x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)) });
  }
  return (
    <section aria-label="Guess the view" data-location-guess="" className={cn(WELL, "space-y-2 p-3")}>
      <div className="flex items-center gap-2">
        <SectionLabel>Guess the view · while you wait</SectionLabel>
        {played > 0 && <span className="text-meta text-muted">{called} of {played} called</span>}
        <Button variant="ghost" size="xs" className="ml-auto" aria-label="Stop the game" onClick={onStop}>✕</Button>
      </div>
      {reveal && guess ? (
        <div className="space-y-2">
          <div className="grid max-w-lg grid-cols-2 gap-2">
            <figure className="space-y-1">
              <div className="relative aspect-video overflow-hidden rounded-lg">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={viewUrl(wide, { width: 480 })} alt="The wide, with your guess" className="h-full w-full object-cover" />
                {dot(guess)}
              </div>
              <figcaption className="text-meta text-muted">Your guess</figcaption>
            </figure>
            <figure className="space-y-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={viewUrl(reveal.output!.ref, { width: 480 })} alt="What it drew" className="aspect-video w-full rounded-lg object-cover" />
              <figcaption className="text-meta text-muted">What it drew · {kindWords(reveal.kind, reveal.from)}</figcaption>
            </figure>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-fg/85">Close?</span>
            <Button variant="subtle" size="xs" onClick={() => onScore(reveal.runId, true)}>Nailed it</Button>
            <Button variant="ghost" size="xs" onClick={() => onScore(reveal.runId, false)}>Not quite</Button>
          </div>
        </div>
      ) : target ? (
        <div className="flex flex-wrap items-start gap-3">
          <button type="button" data-location-guess-tap="" aria-label="Tap where you think the camera will stand" onClick={tap} className="focusable relative block aspect-video w-full shrink-0 cursor-crosshair overflow-hidden rounded-lg sm:w-56">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={viewUrl(wide, { width: 480 })} alt="" className="h-full w-full object-cover" />
          </button>
          <p className="min-w-[12rem] flex-1 text-xs leading-relaxed text-fg/85">Where will the camera stand for <span className="font-semibold text-fg">{kindWords(target.kind, target.from)} {towardWords(target.toward)}</span>? Tap the picture; when it lands your guess sits beside it.</p>
        </div>
      ) : (
        <p className="text-xs text-fg/85">Guesses locked in. {inFlight > 0 ? `They land in ${locationViewTime(inFlight)}.` : "They land soon."}</p>
      )}
    </section>
  );
}

/** One: the artist asked to redo the main picture, not to pick among four (owner, 2026-12-05). Draw again for another. */
const NEW_PICTURES = 1;
/** About a minute for each of the card revision's place pictures on the Spark (MEASURED_REFERENCE §8dt: 57 s each). */
const NEW_PICTURE_SECONDS = 60;

/**
 * A NEW MAIN PICTURE, CHOSEN BY THE ARTIST (owner, 2026-12-05, of a fjord drawn as an ocean beach: "we should have some control on
 * those generations"). The words it is drawn from, theirs to change or to have the AI write; one drawn per press; the one they press
 * becomes the place's picture. The pictures drawn from the old one say so once it changes.
 */
function NewMainPicture({ locationId, name, onUsed }: { locationId: string; name: string; onUsed: () => void }) {
  const [reading, setReading] = useState<LocationPicturesReading | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [used, setUsed] = useState(false);
  const drawing = reading?.pictures.some((picture) => picture.status === "drawing") ?? false;
  useEffect(() => {
    let live = true;
    const read = () => readLocationPictures(locationId).then((next) => { if (live) setReading(next); }).catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : "The pictures could not be read."); });
    void read();
    if (!drawing) return () => { live = false; };
    const timer = setInterval(read, 6000);
    return () => { live = false; clearInterval(timer); };
  }, [locationId, drawing]);
  const text = words ?? reading?.words ?? "";
  async function draw() {
    if (busy || !text.trim()) return;
    setBusy("draw"); setError(null); setUsed(false);
    try { setReading(await drawLocationPictures(locationId, { prompt: text.trim(), count: NEW_PICTURES })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "That did not go through. Try again."); }
    finally { setBusy(null); }
  }
  async function choose(runId: string, sha256: string) {
    if (busy) return;
    setBusy(runId); setError(null);
    try { setReading(await chooseLocationPicture(locationId, { runId, sha256 })); setUsed(true); onUsed(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "That did not go through. Try again."); }
    finally { setBusy(null); }
  }
  async function remove(runId: string) {
    if (busy) return;
    setBusy(runId); setError(null);
    try { await trashLabDrawing(runId, "trash"); setReading(await readLocationPictures(locationId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "That did not go through. Try again."); }
    finally { setBusy(null); }
  }
  return <section aria-label={`New main picture for ${name}`} data-new-main-picture="" className={cn(WELL, "space-y-3 p-3")}>
    <div className="flex flex-wrap items-center gap-2">
      <SectionLabel>What should the picture show?</SectionLabel>
      <SuggestButton kind="place-picture" className="ml-auto" getContext={() => ({ name, current: text })} onApply={(idea) => setWords(idea.description ?? text)} />
    </div>
    <Textarea aria-label="The words the picture is drawn from" rows={9} value={text} onChange={(event) => setWords(event.target.value)}
      className="text-sm leading-relaxed" placeholder="For example: a narrow fjord between steep cliffs, calm water, a small pebble beach. Soft lens photography." />
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" size="sm" disabled={!!busy || !text.trim() || reading?.lane.offered === false} title={reading?.lane.refusal ?? undefined} onClick={() => void draw()}>
        {busy === "draw" ? <Spinner /> : null} {`${reading?.pictures.length ? "Draw another" : "Draw it"} · ${aboutTime(NEW_PICTURES * NEW_PICTURE_SECONDS)}`}</Button>
      <span className="text-meta text-muted">Draws one new picture. Your place keeps its old one until you press “Use this one”.</span>
    </div>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    {used && <p role="status" className="text-xs text-good">This is the main picture now. Pictures drawn from the old one say so; draw them again from this one.</p>}
    {!!reading?.pictures.length && <ul aria-label="New main pictures" className="grid gap-2 sm:grid-cols-2">{reading.pictures.map((picture) => <li key={picture.runId} className={cn(TILE, picture.current ? "ring-good/70" : "ring-line")}>
      <div className="relative grid aspect-video place-items-center bg-black/40">
        {picture.output
          // eslint-disable-next-line @next/next/no-img-element
          ? <img data-zoom data-zoom-src={viewUrl(picture.output.ref)} data-lab-run={picture.runId} src={viewUrl(picture.output.ref, { width: 640 })} alt={`A new picture of ${name}`} className="h-full w-full object-cover" />
          : picture.status === "drawing" ? <span className="flex items-center gap-2 text-xs text-muted"><Spinner /> Drawing…</span>
          : <span className="p-3 text-center text-xs text-warm">{picture.error ?? "This picture did not finish."}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 p-2">
        {picture.current ? <span className="text-xs font-semibold text-good">✓ The main picture now</span>
          : picture.output && <Button variant="subtle" size="sm" disabled={!!busy} onClick={() => void choose(picture.runId, picture.output!.sha256)}>Use this one</Button>}
        {picture.status !== "drawing" && <Link href={labRunsHref({ take: picture.runId })} prefetch={false} target="_blank" rel="noopener noreferrer" title="See exactly how this picture was made, change any setting and draw it again." className="focusable ml-auto text-meta text-accent hover:underline">Open it in the Lab ↗</Link>}
        {!picture.current && picture.status !== "drawing" && <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void remove(picture.runId)}>Remove</Button>}
      </div>
    </li>)}</ul>}
  </section>;
}
