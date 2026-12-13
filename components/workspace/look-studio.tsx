"use client";
import { uniquePalette } from "@/lib/director/look-palette";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Button, panelSurface, Spinner } from "@/components/ui/primitives";
import { RenderProgress } from "@/components/render-progress";
import { PlanningFindingList } from "@/components/director/pitch-look-board";
import { directorConversationRequestId, useDirectorConversation } from "@/components/director/use-director-conversation";
import type { PlanningTableReading } from "@/components/director/use-planning-table";
import { useLookLive, LOOK_LETTERS, type LookLetter, type ProvisionalPitch } from "@/components/workspace/use-look-live";
import type { FilmLibraryReading } from "@/components/workspace/use-film-library";
import { fetchPlanningStage, fetchProject, viewUrl, type PlanningVersionView } from "@/lib/api-client";
import { FILM_LOOK_PICTURES_EACH, FILM_LOOK_PICTURES_MAX, filmPitchProofConcept } from "@/lib/projects/planning/film-look-proofs";
import type { FilmLookV1, FilmPitchV1 } from "@/lib/projects/planning/film-look-types";
import { planningFindingPitchIndex, planningFindings, planningOpenBlocks } from "@/lib/projects/planning/planning-card-model";
import type { PlanningFinding } from "@/lib/projects/planning/planning-findings";
import type { Character, ComfyRef, Location, Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

const ACTIVE_PROOF_WORK = new Set(["authorized", "waiting-planner", "ready", "admitting", "running"]);

interface BoardFrame {
  readonly title: string;
  readonly image: string | null;
  /** The whole picture, which a press on the small one opens. */
  readonly full?: string | null;
  /** "proof": the look's own drawn preview; "place": the artist's library location this frame's place is bound to. */
  readonly imageKind: "proof" | "place" | null;
  readonly portrait: string | null;
  readonly portraitName: string | null;
  readonly tint: string;
}
export interface LookBoardView {
  readonly letter: LookLetter;
  readonly title: string;
  readonly logline: string;
  readonly medium: string;
  readonly palette: readonly { readonly name: string; readonly hex: string; readonly role: string }[];
  /** Colours measured from the library locations this look's places are bound to. */
  readonly measured: readonly { readonly name: string; readonly hex: string; readonly place: string }[];
  readonly tags: readonly string[];
  /**
   * OPEN PARTS, SAID BEFORE CHOOSING (2026-11-16). A look whose medium cannot use a cast member's references leaves the
   * part open ("human (a woman)"); the owner chose a drawn look without knowing it dropped Bandwidth. Each open part is
   * said on the board with the Director's own reason, so the choice is made knowing a new version will be made.
   */
  readonly openParts?: readonly { readonly needs: string; readonly why: string }[];
  readonly frames: readonly BoardFrame[];
  readonly beats: readonly { readonly label: string; readonly words: string; readonly frames: readonly string[] }[];
  readonly rule: string | null;
  readonly provisional: boolean;
}

const gradient = (hexes: readonly string[]) => hexes.length === 0
  ? "linear-gradient(120deg, var(--color-accent), var(--color-brand-violet), var(--color-brand-magenta))"
  : `linear-gradient(120deg, ${(hexes.length === 1 ? [hexes[0], hexes[0]] : hexes).map((hex, at, all) => `${hex} ${Math.round((at / (all.length - 1)) * 100)}%`).join(", ")})`;

function measuredFor(places: readonly { readonly name: string; readonly locationId: string | null }[], library: FilmLibraryReading) {
  return places.flatMap((place) => {
    const location = place.locationId ? library.locations.find((entry) => entry.id === place.locationId) : null;
    return location ? [...location.palette].sort((a, b) => b.share - a.share).slice(0, 3).map((colour) => ({ name: colour.name, hex: colour.hex, place: location.name })) : [];
  }).slice(0, 6);
}

/** A finished look as its board shows it: its pictures resolved from the drawn proof, else the bound library place, else its colours. */
export function lookBoardView(pitch: FilmPitchV1, input: { project: Project; library: FilmLibraryReading; characters: readonly Character[]; locations: readonly Location[] }): LookBoardView {
  const placeLocation = (placeId: string) => (pitch.places.find((place) => place.id === placeId) as (FilmPitchV1["places"][number] & { locationId?: string | null }) | undefined)?.locationId ?? null;
  const picture = (id: string | null) => {
    if (!id) return null;
    const image: ComfyRef | null = input.library.locations.find((entry) => entry.id === id)?.image ?? input.locations.find((entry) => entry.id === id)?.image ?? null;
    return image ? viewUrl(image, { width: 640 }) : null;
  };
  const person = (id: string | null) => {
    if (!id) return null;
    const known = input.library.characters.find((entry) => entry.id === id) ?? null;
    const library = input.characters.find((entry) => entry.id === id) ?? null;
    const image = known?.image ?? library?.image ?? null;
    return { name: known?.name ?? library?.name ?? null, image: image ? viewUrl(image, { width: 320 }) : null };
  };
  const castNames = pitch.cast.map((cast) => ("characterId" in cast ? person(cast.characterId)?.name ?? cast.characterId : cast.needs));
  return {
    letter: pitch.letter, title: pitch.title, logline: pitch.logline, medium: pitch.medium.phrase, palette: pitch.palette, rule: pitch.visualLaw, provisional: false,
    measured: measuredFor(pitch.places.map((place) => ({ name: place.name, locationId: placeLocation(place.id) })), input.library),
    tags: [...castNames, ...pitch.places.map((place) => place.name)],
    openParts: pitch.cast.flatMap((cast) => "needs" in cast ? [{ needs: cast.needs, why: cast.why }] : []),
    frames: pitch.keyFrames.map((frame, index) => {
      const proof = filmPitchProofConcept(input.project.storyboardBoard?.concepts ?? undefined, pitch, index)?.art?.ref ?? null;
      const place = proof ? null : picture(placeLocation(frame.placeId));
      const who = person(frame.characterId);
      const group = pitch.places.find((entry) => entry.id === frame.placeId)?.paletteGroup;
      const tint = gradient(pitch.palette.filter((colour) => colour.group === group).map((colour) => colour.hex));
      return { title: frame.title, image: proof ? viewUrl(proof, { width: 640 }) : place, full: proof ? viewUrl(proof) : null, imageKind: proof ? "proof" : place ? "place" : null,
        portrait: place ? who?.image ?? null : null, portraitName: who?.name ?? null, tint: group ? tint : gradient(pitch.palette.map((colour) => colour.hex)) };
    }),
    beats: pitch.story.map((scene, index) => ({ label: `Scene ${index + 1}`, words: scene.intention,
      frames: pitch.keyFrames.filter((frame) => frame.sceneId === scene.sceneId).map((frame) => frame.title) })),
  };
}

/** A look the planner is still writing: what has closed so far, and nothing more. */
export function provisionalBoardView(pitch: ProvisionalPitch, library: FilmLibraryReading): LookBoardView {
  const tint = gradient(pitch.palette.map((colour) => colour.hex));
  return {
    letter: pitch.letter, title: pitch.title, logline: pitch.logline, medium: pitch.medium, palette: pitch.palette, rule: null, provisional: true,
    measured: measuredFor(pitch.places, library), tags: pitch.places.map((place) => place.name),
    frames: pitch.keyFrameTitles.map((title) => ({ title, image: null, imageKind: null, portrait: null, portraitName: null, tint })),
    beats: pitch.keyFrameTitles.map((title, index) => ({ label: `Frame ${index + 1}`, words: title, frames: [] })),
  };
}

const FRAME_COLUMNS: Record<number, string> = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-2 sm:grid-cols-3", 4: "grid-cols-2 sm:grid-cols-4" };
const KICKER = "text-2xs font-semibold uppercase tracking-[0.3em] text-muted";

const PALETTE_SHOWN = 6;

/**
 * THE PALETTE, COMPACT (owner, 2026-11-16: "scrolling the layout on the colors is crushing spacing"). A look repeats a
 * name across its palette groups and every bound place added its measured colours as more lines, so a Film board listed
 * 23 colours and the column ran past the frames. Each colour now shows once, the first six with their role and the rest
 * one press away; the measured ones are a row of swatches per place.
 */
function PaletteRing({ view }: { view: LookBoardView }) {
  const colours = uniquePalette(view.palette);
  const stops = colours.map((colour, at) => `${colour.hex} ${(at / colours.length) * 100}% ${((at + 1) / colours.length) * 100}%`).join(", ");
  const ring: CSSProperties = { backgroundImage: `conic-gradient(${stops || "var(--color-line) 0 100%"})`,
    maskImage: "radial-gradient(circle, transparent 54%, #000 55%)", WebkitMaskImage: "radial-gradient(circle, transparent 54%, #000 55%)" };
  const shown = colours.slice(0, PALETTE_SHOWN), rest = colours.slice(PALETTE_SHOWN);
  const places = [...new Set(view.measured.map((colour) => colour.place))].map((place) => ({ place, colours: view.measured.filter((colour) => colour.place === place) }));
  const row = (colour: { name: string; hex: string; role: string }, at: number) => <li key={at} className="flex min-w-0 items-baseline gap-2 text-xs">
    <span aria-hidden className="inline-block size-2.5 shrink-0 translate-y-px rounded-full ring-1 ring-fg/20" style={{ backgroundColor: colour.hex }} />
    <span className="shrink-0 font-semibold uppercase tracking-wider">{colour.name}</span>
    <span className="min-w-0 truncate text-muted" title={colour.role}>{colour.role}</span>
  </li>;
  return <section aria-label={`Look ${view.letter} colour palette`} className="min-w-0 space-y-2">
    <p className={KICKER}>Colour palette{colours.length > 0 ? ` · ${colours.length}` : ""}</p>
    <div className="flex min-w-0 items-start gap-4">
      <span aria-hidden className="size-20 shrink-0 rounded-full shadow-[0_0_40px_-12px_var(--color-accent)] xl:size-24" style={ring} />
      <div className="min-w-0 flex-1 space-y-2">
        <ul className="space-y-1">{shown.map(row)}</ul>
        {rest.length > 0 && <details className="text-xs">
          <summary className="focusable cursor-pointer text-muted">{rest.length} more colour{rest.length === 1 ? "" : "s"}</summary>
          <ul className="mt-1 space-y-1">{rest.map(row)}</ul>
        </details>}
        {places.length > 0 && <div data-measured="" className="space-y-1 border-t border-line pt-2">
          <p className="text-2xs text-good">Measured from your locations</p>
          {places.map((entry) => <p key={entry.place} className="flex min-w-0 items-center gap-2 text-xs">
            <span className="flex shrink-0 gap-1">{entry.colours.map((colour, at) => <span key={at} aria-hidden title={colour.name}
              className="inline-block size-3 rounded-full ring-1 ring-good/50" style={{ backgroundColor: colour.hex }} />)}</span>
            <span className="min-w-0 truncate text-muted" title={`${entry.place}: ${entry.colours.map((colour) => colour.name).join(", ")}`}>{entry.place}</span>
          </p>)}
        </div>}
      </div>
    </div>
  </section>;
}

function BeatStrip({ view }: { view: LookBoardView }) {
  return <section aria-label={`Look ${view.letter} story beats`} className="min-w-0 space-y-2">
    <p className={KICKER}>{view.provisional ? "Key frames, in order" : "Story beats"}</p>
    {view.beats.length === 0 ? <p className="text-xs text-muted">The beats arrive with the finished look.</p>
      : <ol className="flex min-w-0 gap-1.5">{view.beats.map((beat, at) => <li key={at} className="min-w-0 flex-1 space-y-1">
        <span aria-hidden className="block h-1 rounded-full" style={{ backgroundImage: gradient(view.palette.map((colour) => colour.hex)), opacity: 0.45 + (0.55 * (at + 1)) / view.beats.length }} />
        <p className="text-2xs font-semibold uppercase tracking-[0.2em] text-fg/80">{beat.label}</p>
        <p className="line-clamp-3 text-xs leading-snug text-muted" title={beat.words}>{beat.words}</p>
        {beat.frames.length > 0 && <p className="truncate text-2xs text-accent" title={beat.frames.join(" · ")}>◆ {beat.frames.join(" ◆ ")}</p>}
      </li>)}</ol>}
  </section>;
}

const CARD_COLOURS = 5;

/** Pictures of this look are still to be drawn; `now` is the key frame being drawn, when it is this look's turn. */
interface LookDrawing { readonly now: number | null }

/**
 * The pictures a look is chosen by: its first key frames in the story's order, so a film in four seasons shows four (owner,
 * 2026-12-04: "I should have had 4 images"). Each is its own drawn preview, else the artist's library place, else its colours.
 */
function LookPicture({ view, drawing }: { view: LookBoardView; drawing: LookDrawing | null }) {
  const frames = view.frames.slice(0, FILM_LOOK_PICTURES_EACH), drawn = frames.some((frame) => frame.imageKind === "proof");
  /* Until a look has a picture: the same live panel every other render shows in its picture's place. */
  if (drawing && drawing.now !== null && !drawn) return <div data-look-picture="drawing" className="aspect-video overflow-hidden"><RenderProgress label={`Drawing look ${view.letter}`} /></div>;
  const pictured = frames.some((frame) => frame.image);
  return <div data-look-picture={drawn ? "proof" : pictured ? "place" : "colours"} className="relative aspect-video overflow-hidden bg-bg">
    {frames.length === 0 ? <div aria-hidden className="flex h-full w-full">{uniquePalette(view.palette).map((colour, at) => <span key={at} className="h-full flex-1" style={{ backgroundColor: colour.hex }} />)}</div>
      : <ol aria-label={`Look ${view.letter} pictures`} className={cn("grid h-full gap-px", frames.length > 1 && "grid-cols-2", frames.length > 2 && "grid-rows-2")}>
        {frames.map((frame, at) => <li key={at} data-look-frame={drawing?.now === at ? "drawing" : frame.imageKind ?? "colours"} className={cn("relative min-h-0 overflow-hidden", frames.length === 3 && at === 0 && "col-span-2")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {frame.image ? <img data-zoom data-zoom-src={frame.full ?? frame.image} src={frame.image} alt={`Look ${view.letter}: ${frame.title}`} className="absolute inset-0 h-full w-full cursor-zoom-in object-cover" />
            : <div aria-hidden className="absolute inset-0" style={{ backgroundImage: frame.tint }} />}
          {frame.imageKind === "place" && <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-bg/75 px-2 py-0.5 text-3xs font-semibold uppercase tracking-wider text-good">your location</span>}
          <span className="pointer-events-none absolute bottom-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate rounded-md bg-bg/80 px-1.5 py-0.5 text-2xs text-fg/90">{drawing?.now === at ? <><Spinner className="mr-1 align-[-2px]" />Drawing </> : null}{frame.title}</span>
        </li>)}
      </ol>}
    {!pictured && <span className="absolute inset-x-1.5 top-1.5 rounded-md bg-bg/80 px-2 py-1 text-xs text-fg/90">{drawing ? "Its pictures are drawn next." : view.provisional ? "Its colours. The pictures come when all three are ready." : "Its colours. No pictures yet."}</span>}
  </div>;
}

/**
 * ONE LOOK AS A CARD, THREE SIDE BY SIDE (owner, 2026-12-04: "the UI here should be able to show all three", "the user is left
 * guessing"). What a look is chosen by, and nothing else: its picture, its colours, one sentence, Choose. Its frames, beats,
 * rule and notes open under the row.
 */
function LookCard({ view, chosen, drawing, replaced = false, action, note, open, onOpen }: {
  view: LookBoardView;
  chosen: boolean;
  drawing: LookDrawing | null;
  /** Written before the Director started again; it stays until the new one arrives. */
  replaced?: boolean;
  action: React.ReactNode;
  note: string | null;
  open: boolean;
  onOpen: (() => void) | null;
}) {
  const colours = uniquePalette(view.palette);
  return <article aria-label={`Look ${view.letter}`} data-look-board={view.letter} data-provisional={view.provisional ? "" : undefined}
    data-replaced={replaced ? "" : undefined} className={cn(panelSurface(1, chosen ? "chosen" : "default"), "flex min-w-0 flex-col overflow-hidden", replaced && "opacity-60")}>
    <LookPicture view={view} drawing={drawing} />
    <div className="flex min-w-0 flex-1 flex-col gap-2.5 p-4">
      <h3 className="font-serif text-xl font-normal leading-tight text-fg"><span className="text-muted">{view.letter} · </span>{view.title}</h3>
      {view.logline && <p className="line-clamp-3 text-sm leading-relaxed text-fg/85" title={view.logline}>{view.logline}</p>}
      <ul aria-label={`Look ${view.letter} colours`} className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {colours.slice(0, CARD_COLOURS).map((colour, at) => <li key={at} className="flex items-center gap-1.5"><span aria-hidden className="inline-block size-3 rounded-full ring-1 ring-fg/20" style={{ backgroundColor: colour.hex }} />{colour.name}</li>)}
      </ul>
      {(view.openParts ?? []).map((part, at) => <p key={at} data-open-part="" className="rounded-lg bg-warm/10 px-3 py-1.5 text-xs text-warm">Choosing this look means making a new character for it ({part.needs}). Why: {part.why}</p>)}
      {view.provisional && <p className="text-xs text-warm">{replaced ? "Being written again. This one stays until the new one is here." : "Written. The Director checks all three next."}</p>}
      <div className="mt-auto space-y-1.5 pt-1">
        {action}
        {note && <p className="text-xs text-muted">{note}</p>}
        {onOpen && <button type="button" aria-expanded={open} onClick={onOpen} className="focusable w-full rounded-md py-1 text-xs text-muted hover:text-fg">{open ? "Hide the details" : "More about this look"}</button>}
      </div>
    </div>
  </article>;
}

/** What a look's card leaves out: every frame, the story beats, each colour's role and the visual rule. */
function LookDetails({ view, medium, children }: { view: LookBoardView; medium: string; children?: React.ReactNode }) {
  const columns = FRAME_COLUMNS[Math.min(4, Math.max(1, view.frames.length))] ?? FRAME_COLUMNS[4];
  return <section aria-label={`More about look ${view.letter}`} data-look-details={view.letter} className={cn(panelSurface(1), "min-w-0 overflow-hidden")}>
    <ol aria-label={`Look ${view.letter} key frames`} className={cn("grid gap-px bg-line", columns)}>
      {view.frames.slice(0, 4).map((frame, index) => <li key={index} data-frame={frame.imageKind ?? "colour"} className="relative h-28 overflow-hidden bg-bg">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {frame.image ? <img src={frame.image} alt={`${view.letter}, frame ${index + 1}: ${frame.title}`} className="absolute inset-0 h-full w-full object-cover" />
          : <div aria-hidden className="absolute inset-0 opacity-70" style={{ backgroundImage: frame.tint }} />}
        <div aria-hidden className="absolute inset-0 bg-linear-to-t from-bg/90 via-bg/10 to-transparent" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {frame.portrait && <img src={frame.portrait} alt={frame.portraitName ?? ""} title={frame.portraitName ?? undefined} className="absolute right-2 top-2 size-8 rounded-full object-cover ring-2 ring-bg" />}
        <p className="absolute inset-x-2 bottom-2 truncate text-2xs font-semibold uppercase tracking-[0.2em] text-fg/90" title={frame.title}>{index + 1} · {frame.title}</p>
      </li>)}
    </ol>
    <div className="grid gap-5 p-5 @3xl:grid-cols-3">
      <BeatStrip view={view} />
      <PaletteRing view={view} />
      <section aria-label={`Look ${view.letter} rule`} className="min-w-0 space-y-2">
        <p className={KICKER}>Visual rule</p>
        <p className="text-xs leading-relaxed text-fg/85">{view.rule ?? "The rule comes with the finished look."}</p>
        <p className="text-xs text-muted">{medium}{view.tags.length ? ` · ${view.tags.join(", ")}` : ""}</p>
      </section>
    </div>
    {children && <div className="border-t border-line px-5 py-3">{children}</div>}
  </section>;
}

function PlaceholderCard({ letter }: { letter: LookLetter }) {
  const bar = "animate-pulse rounded-full bg-panel-2 motion-reduce:animate-none";
  return <article aria-label={`Look ${letter}`} data-look-board={letter} data-placeholder="" className={cn(panelSurface(1, "dashed"), "min-w-0 overflow-hidden")}>
    <div aria-hidden className="aspect-video animate-pulse bg-panel-2/60 motion-reduce:animate-none" />
    <div className="space-y-3 p-4">
      <p className="text-sm text-muted"><Spinner className="mr-1.5 align-[-2px]" />Writing look {letter}</p>
      <div aria-hidden className={cn(bar, "h-4 w-3/4")} />
      <div aria-hidden className={cn(bar, "h-3 w-1/2")} />
    </div>
  </article>;
}

/** Three steps, the one it is on, and one sentence: what the artist is waiting for (owner, 2026-12-04: "so the user isnt left guessing"). */
function LookSteps({ at, clock, done, of, children }: { at: 1 | 2 | 3; clock: string | null; done?: number; of?: number; children: React.ReactNode }) {
  return <div data-look-steps={at} className={cn(panelSurface(1), "space-y-2.5 px-4 py-3")}>
    <ol className="grid grid-cols-3 gap-2">{["Write three looks", "Check them", "Draw the pictures"].map((step, index) => <li key={step} aria-current={index + 1 === at ? "step" : undefined} className="min-w-0 space-y-1.5">
      <span aria-hidden className={cn("block h-1.5 rounded-full", index + 1 < at ? "bg-good" : index + 1 === at ? "animate-pulse bg-accent motion-reduce:animate-none" : "bg-panel-2")} />
      <span className={cn("block truncate text-xs", index + 1 === at ? "font-semibold text-fg" : "text-muted")}>{index + 1 < at ? "✓ " : ""}{step}</span>
    </li>)}</ol>
    {of ? <div role="progressbar" aria-label="Pictures drawn" aria-valuemin={0} aria-valuemax={of} aria-valuenow={done ?? 0} className="h-1.5 overflow-hidden rounded-full bg-panel-2"><div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.round(((done ?? 0) / of) * 100)}%` }} /></div> : null}
    <p role="status" className="text-sm leading-relaxed text-fg/90">{children}{clock ? <span className="tabular-nums text-muted"> · {clock}</span> : null}</p>
  </div>;
}

const clockSince = (since: string | null, now: number) => {
  const started = since ? Date.parse(since) : NaN;
  if (!Number.isFinite(started)) return null;
  const seconds = Math.max(0, Math.round((now - started) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/**
 * LOOK: PICK ONE OF THREE (owner, 2026-12-04). The three looks stand side by side, each with its picture and its own Choose.
 *
 *   While the look pass runs: three placeholders from the moment it starts; each fills as the planner closes it, marked as
 *   still being written. Choose waits for the finished, checked version.
 *   Finished: Choose is the Director's own choose-pitch for exactly these looks, whatever it is asking, and the Director
 *   carries on from there: the visual style is settled with the look, then the cast is written.
 *   "Show me three new looks" asks for a new take and its pictures, in one press that says so. The look that is
 *   chosen stays chosen until another is, and stays one press away beside the new ones.
 */
export function LookStudio({ project, table, library, characters, locations, onProjectUpdated, onPlanningChanged }: {
  project: Project;
  table: PlanningTableReading;
  library: FilmLibraryReading;
  characters: readonly Character[];
  locations: readonly Location[];
  onProjectUpdated: (project: Project) => void;
  onPlanningChanged: () => void;
}) {
  const row = table.stages?.find((entry) => entry.stage === "film-look" && entry.applicable !== false) ?? null;
  const key = row?.keys.find((entry) => !entry.orphaned) ?? null;
  const live = useLookLive(project.id, table.stages);
  const conversation = useDirectorConversation(project.id, true, { planning: true });
  /* The planning reading in hand: the exact one, or the early one while the media bytes are read (`Reading.early`). */
  const reading = conversation.snapshot ?? conversation.early;
  const [versions, setVersions] = useState<{ scope: string; rows: readonly PlanningVersionView[] } | null>(null);
  const [opened, setOpened] = useState<LookLetter | null>(null);
  const [earlier, setEarlier] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scope = JSON.stringify([project.id, key?.key ?? null, key?.status, key?.acceptedId, key?.draftIds?.join(","), key?.locked, key?.jobs?.[0]?.id, key?.jobs?.[0]?.status]);
  const scopeRef = useRef(scope); scopeRef.current = scope;
  useEffect(() => {
    if (!key) return;
    let alive = true;
    void fetchPlanningStage(project.id, "film-look", key.key).then((result) => { if (alive && scopeRef.current === scope) setVersions({ scope, rows: result.versions }); })
      .catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : "The looks could not be read."); });
    return () => { alive = false; };
  }, [project.id, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live.job) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live.job]);

  /* A picture that lands is shown as it lands. */
  const pictures = (reading?.state.proofAuthorizations ?? []).reduce((total, entry) => total + (entry.completedImages ?? 0), 0);
  const seenPictures = useRef<number | null>(null);
  useEffect(() => {
    if (!reading) return;
    const before = seenPictures.current; seenPictures.current = pictures;
    if (before !== null && pictures > before) void fetchProject(project.id).then(onProjectUpdated).catch(() => undefined);
  }, [pictures, !!reading]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = versions?.scope === scope ? versions.rows : null;
  const accepted = (rows ?? []).find((entry) => entry.id === key?.acceptedId && entry.status === "accepted") ?? null;
  /* Looks written since the one that was chosen. An older set nobody chose is history: it covered the chosen look on the owner's film. */
  const drafts = (rows ?? []).filter((entry) => entry.status === "draft" && entry.version > (accepted?.version ?? 0)).sort((a, b) => b.version - a.version);
  const version = (earlier && accepted) || (drafts[0] ?? accepted);
  const look = version && version.content && typeof version.content === "object" && Array.isArray((version.content as unknown as FilmLookV1).pitches)
    && (version.content as unknown as FilmLookV1).pitches.length === 3 ? version.content as unknown as FilmLookV1 : null;
  const findings: readonly PlanningFinding[] = version ? planningFindings(version.findings) : [];
  const question = reading?.question ?? null;
  const asked = question && version && question.binding.stage === "film-look" && question.binding.artifactId === version.id ? question : null;
  /* The exact looks on the screen, when they can still be chosen. */
  const current = reading?.state.lookBinding, binding = current && current.artifactId === version?.id ? current : null;
  const writing = !!live.job;
  if (!writing && !look) return null;

  const input = { project, library, characters, locations };
  const boards = LOOK_LETTERS.map((entry) => {
    if (writing) {
      const provisional = live.pitches?.find((pitch) => pitch.letter === entry) ?? live.earlier.find((pitch) => pitch.letter === entry) ?? null;
      return provisional ? provisionalBoardView(provisional, library) : null;
    }
    const pitch = look!.pitches.find((candidate) => candidate.letter === entry);
    return pitch ? lookBoardView(pitch, input) : null;
  });
  const clock = writing ? clockSince(live.since, now) : null;
  const drawing = writing ? null : (reading?.state.proofAuthorizations ?? []).find((entry) => ACTIVE_PROOF_WORK.has(entry.status) && (!entry.artifactId || entry.artifactId === version?.id)) ?? null;
  const unfinished = (reading?.state.proofAuthorizations ?? []).filter((entry) => entry.artifactId === version?.id).at(-1) ?? null;
  const stoppedPictures = !writing && !drawing && unfinished && unfinished.status !== "completed" ? unfinished : null;
  /* One picture at a time: A's, then B's, then C's. */
  const undrawn = boards.flatMap((view) => (view?.frames ?? []).flatMap((frame, at) => frame.imageKind === "proof" ? [] : [{ letter: view!.letter, at }]));
  const toDraw = drawing ? undrawn.filter((frame) => frame.at < (drawing.framesPerLook ?? Infinity)) : [];
  const drawingOf = (letter: LookLetter): LookDrawing | null => !drawing || !toDraw.some((frame) => frame.letter === letter) ? null
    : { now: toDraw[0].letter === letter && ["ready", "admitting", "running"].includes(drawing.status) ? toDraw[0].at : null };

  const isChosen = (letter: LookLetter) => !writing && !!look && look.chosen === letter && version?.status === "accepted";
  /* Why this look cannot be chosen, or null. */
  function refusal(letter: LookLetter): string | null {
    const option = asked?.options.find((entry) => entry.value === letter) ?? null, blocks = planningOpenBlocks(findings as PlanningFinding[], LOOK_LETTERS.indexOf(letter));
    return writing ? "You can choose once all three are written and checked."
      : asked ? (asked.blocked ? "The Director needs to correct these looks first. Ask for three new ones." : option?.blockers[0] ?? null)
        : version?.locked ? "This look is locked."
          : blocks.cast > 0 ? "It can't show your characters." : blocks.other > 0 ? "The checks found a problem with this one."
            : binding || !reading ? null : "Your story or your cast changed since these were made. Ask for three new looks.";
  }
  const say = (text: string, command: Parameters<typeof conversation.send>[0]["command"], replyToMessageId?: string) =>
    conversation.send({ text, requestId: directorConversationRequestId(), ...(replyToMessageId ? { replyToMessageId } : {}), command });
  async function choose(letter: LookLetter) {
    if (busy || !binding || refusal(letter) || isChosen(letter)) return;
    setBusy(`choose-${letter}`); setError(null);
    try {
      await say(`Let's use ${letter}.`, { kind: "choose-pitch", binding, choice: letter, continueTextPlanning: true }, asked?.binding.messageId);
      setEarlier(false);
      onPlanningChanged();
      await table.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The look was not chosen. Try again."); }
    finally { setBusy(null); }
  }
  async function newLooks() {
    if (busy || writing || !key || key.locked) return;
    setBusy("new"); setError(null);
    try { await say("Show me three new looks, with their pictures.", { kind: "new-looks" }); onPlanningChanged(); await table.refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The new looks were not asked for. Try again."); }
    finally { setBusy(null); }
  }

  async function drawPictures() {
    if (busy || !binding || !missing) return;
    setBusy("draw"); setError(null);
    try { await say(`Draw the ${missing} missing pictures of these looks.`, { kind: "authorize-proofs", binding, letters: [...LOOK_LETTERS], maxNewRuns: missing }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The pictures were not started. Try again."); }
    finally { setBusy(null); }
  }

  const detail = opened && !writing && look ? { view: boards[LOOK_LETTERS.indexOf(opened)], pitch: look.pitches.find((entry) => entry.letter === opened) ?? null } : null;
  const detailFindings = opened ? findings.filter((finding) => planningFindingPitchIndex(finding) === LOOK_LETTERS.indexOf(opened)) : [];
  const chosenBoard = boards.find((entry) => entry && isChosen(entry.letter)) ?? null;
  /* Looks whose pictures were never all drawn: offered until a look is chosen, and never for looks the checks hold. */
  const missing = !writing && !drawing && !chosenBoard && binding && !findings.some((finding) => finding.severity === "block") && undrawn.some((frame) => frame.at < FILM_LOOK_PICTURES_EACH) ? Math.min(24, undrawn.length) : 0;
  return <section aria-label="The looks" data-look-studio={writing ? "writing" : "finished"} className="@container min-w-0 space-y-3">
    {writing && <LookSteps at={live.progress?.stage === "checking" && !live.progress.again ? 2 : 1} clock={clock}>
      {live.progress?.again ? `${live.progress.again} The Director is writing them again. ${live.pitches?.length ? `${live.pitches.length} of 3 done.` : "The ones below stay until the new ones are here."}`
        : live.progress?.stage === "checking" ? "All three are written. The Director is checking them."
          : `${live.pitches?.length ?? 0} of 3 written. This can take up to 20 minutes. There is nothing for you to do, and you can leave this page.`}</LookSteps>}
    {drawing && <LookSteps at={3} clock={null} done={drawing.completedImages} of={drawing.plannedImages}>{`Drawing the pictures${drawing.plannedImages ? `, ${drawing.completedImages ?? 0} of ${drawing.plannedImages} done` : ""}. You can choose a look now or wait to see them.`}</LookSteps>}
    {stoppedPictures && <p role="alert" data-look-pictures-stopped="" className="rounded-lg bg-warm/10 px-3 py-2 text-sm text-warm">The pictures stopped before they were finished. You can still choose a look, or ask for three new ones.{stoppedPictures.error ? ` Why: ${stoppedPictures.error}` : ""}</p>}
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
      {!writing && !chosenBoard && <p className="min-w-0 flex-1 text-sm text-fg/85">{accepted ? "Your film keeps the look it has until you choose one of these." : "Press Choose on the look that feels like your film."}</p>}
      {!writing && accepted && drafts.length > 0 && <Button variant="ghost" size="sm" onClick={() => { setEarlier(!earlier); setOpened(null); }}>{earlier ? "See the new looks" : "Back to the look I have"}</Button>}
      {missing > 0 && <Button variant="subtle" size="sm" disabled={!!busy} onClick={() => void drawPictures()}>{busy === "draw" ? <Spinner /> : null} Draw the missing pictures · {missing}</Button>}
      {!writing && key && !key.locked && <Button variant="subtle" size="sm" disabled={!!busy} onClick={() => void newLooks()}>{busy === "new" ? <Spinner /> : null} Show me three new looks · draws up to {FILM_LOOK_PICTURES_MAX} pictures</Button>}
    </div>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="grid gap-4 @3xl:grid-cols-3">
      {LOOK_LETTERS.map((letter, at) => {
        const view = boards[at], chosen = isChosen(letter), held = refusal(letter);
        if (!view) return <PlaceholderCard key={letter} letter={letter} />;
        return <LookCard key={letter} view={view} chosen={chosen} drawing={drawingOf(letter)}
          replaced={writing && !live.pitches?.some((pitch) => pitch.letter === letter)} note={writing || chosen ? null : held} open={opened === letter} onOpen={writing ? null : () => setOpened(opened === letter ? null : letter)}
          action={chosen ? <p className="flex h-11 items-center justify-center gap-2 text-sm font-semibold text-good"><span aria-hidden>✓</span> Your film&apos;s look</p>
            : <Button variant={chosenBoard ? "subtle" : "primary"} className="h-11 w-full" disabled={!!busy || !!held || !binding} onClick={() => void choose(letter)}>{busy === `choose-${letter}` ? <Spinner /> : null} Choose {letter}{chosenBoard ? " instead" : ""}</Button>} />;
      })}
    </div>
    {detail?.view && detail.pitch && <LookDetails view={detail.view} medium={detail.pitch.medium.phrase}>
      <details className="text-xs">
        <summary className="focusable cursor-pointer text-muted hover:text-fg">The Director&apos;s notes on look {opened}{detailFindings.length ? ` (${detailFindings.length})` : ""}</summary>
        <div className="mt-3 space-y-3">
          {detailFindings.length > 0 && <PlanningFindingList findings={detailFindings} content={look} withinPitch ruled label={`Look ${opened} findings`} />}
          <p className="whitespace-pre-wrap"><span className="text-muted">The idea:</span> {detail.pitch.idea}</p>
          <p className="whitespace-pre-wrap"><span className="text-muted">The world:</span> {detail.pitch.worldSentence}</p>
          {detail.pitch.risks.length > 0 && <ul className="space-y-0.5"><li className="text-muted">Risks</li>{detail.pitch.risks.map((risk, at) => <li key={at}>{risk.what} · {risk.axis}</li>)}</ul>}
          <ol className="space-y-0.5"><li className="text-muted">Every key frame</li>{detail.pitch.keyFrames.map((frame, at) => <li key={at}>{at + 1}. {frame.title} · {frame.size} — <span className="whitespace-pre-wrap">{frame.words}</span></li>)}</ol>
        </div>
      </details>
    </LookDetails>}
  </section>;
}
