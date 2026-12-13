"use client";

import { useState } from "react";
import { Button, MEDIA_TILE, optionTone, Panel, PanelTitle, SectionLabel, Spinner, TextInput } from "@/components/ui/primitives";
import { filmLibraryWithAdded, filmLibraryWithChange, saveFilmLibraryPicks, type FilmLibraryKind, type FilmLibraryPicks, type FilmLibraryReading } from "@/components/workspace/use-film-library";
import { previewFilmLibraryChange, viewUrl } from "@/lib/api-client";
import type { FilmLibraryImpact } from "@/lib/projects/planning/film-library-impact";
import type { Character, ComfyRef, Location, Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/** A choosable picture in the library: lit when chosen (the accent wash), dimmed when it is already in the film. */
const PICK = "focusable flex rounded-lg text-left ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-60";

function Thumb({ image, name, round = false }: { image: ComfyRef | null; name: string; round?: boolean }) {
  return image
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={viewUrl(image, { width: 320 })} alt="" className={cn("shrink-0 object-cover", round ? "size-9 rounded-full ring-1 ring-accent/30" : "h-9 w-14 rounded-md ring-1 ring-line")} />
    : <span aria-hidden className={cn(MEDIA_TILE, "grid shrink-0 place-items-center text-2xs font-semibold text-muted", round ? "size-9 rounded-full" : "h-9 w-14")}>{name.slice(0, 1)}</span>;
}

/** The library as the picker groups it: each world with its places, then places that belong to no world. */
export function libraryWorlds(locations: readonly Location[]): { id: string; name: string; places: readonly Location[] }[] {
  const worlds = locations.filter((entry) => !entry.parentId && locations.some((child) => child.parentId === entry.id));
  const grouped = worlds.map((world) => ({ id: world.id, name: world.name, places: locations.filter((entry) => entry.parentId === world.id) }));
  const loose = locations.filter((entry) => !worlds.includes(entry) && !worlds.some((world) => world.id === entry.parentId));
  return loose.length ? [...grouped, { id: "", name: "Other places", places: loose }] : grouped;
}

interface Tile { kind: FilmLibraryKind; id: string; name: string; image: ComfyRef | null; source: "adopted" | "picked"; caption: string | null; replaces?: string }

/** A change waiting for the artist's confirm: what it is in words, the film's library with it made, and what it would put out of date. */
interface Proposal { title: string; confirm: string; next: FilmLibraryPicks; impact: FilmLibraryImpact | null; error: string | null }

const UPDATE_WORDS = { "carry-forward": "Update keeps your choices: only what used it changes.", pass: "Update has the Director write just this again.", locked: "Locked: it stays as you accepted it until you unlock it." } as const;

/**
 * YOUR WORLD (owner, 2026-11-16: "if people already have locations like I do... I should be able to add them so it
 * knows" and "what happens if we need to delete something does it need to redo it again... make it optional but also
 * make sure it doesnt impact anything down the road"). The library places and people this film uses, each as its own
 * picture, marked adopted (the Director took it from the story) or picked (the artist added it here). "+ Add from your
 * library" opens the library by world, with pictures and a search, and Add writes the picks through the project's
 * PATCH. Every tile, adopted or picked, can be swapped for another library record of its kind (the same picker) or
 * removed from this film; the story's words and the picks are never rewritten, the film records the change. Before
 * a change is saved, the sheet says exactly what it would put out of date and what stays (a read, no writes); after
 * it, out-of-date steps wait for the artist's own Update. Nothing here runs a pass.
 */
export function WorldTray({ project, library, picks, locations, characters, onProjectUpdated, error: readError = null }: {
  project: Project;
  library: FilmLibraryReading;
  picks: FilmLibraryPicks;
  locations: readonly Location[];
  characters: readonly Character[];
  onProjectUpdated: (project: Project) => void;
  error?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<{ locationIds: string[]; characterIds: string[] }>({ locationIds: [], characterIds: [] });
  const [menu, setMenu] = useState<Tile | null>(null);
  const [swapping, setSwapping] = useState<Tile | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = library.changed ?? [];
  const inFilm = new Set([...library.locations.map((entry) => entry.id), ...library.characters.map((entry) => entry.id),
    ...picks.locationIds.filter((id) => picks.overrides?.locations?.[id] !== null), ...picks.characterIds.filter((id) => picks.overrides?.characters?.[id] !== null)]);
  const count = adding.locationIds.length + adding.characterIds.length;

  async function save(next: FilmLibraryPicks) {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      onProjectUpdated(await saveFilmLibraryPicks(project.id, next));
      setAdding({ locationIds: [], characterIds: [] }); setOpen(false); setQuery(""); setProposal(null); setSwapping(null); setMenu(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The film's library could not be saved."); }
    finally { setBusy(false); }
  }
  /* Read what the change would put out of date before anything is saved: the sheet shows it, and only Confirm writes. */
  async function propose(title: string, confirm: string, next: FilmLibraryPicks) {
    setMenu(null); setSwapping(null); setOpen(false); setError(null);
    setProposal({ title, confirm, next, impact: null, error: null });
    try {
      const { impact } = await previewFilmLibraryChange(project.id, next as Parameters<typeof previewFilmLibraryChange>[1]);
      setProposal((value) => value && value.next === next ? { ...value, impact } : value);
    } catch (cause) {
      setProposal((value) => value && value.next === next ? { ...value, error: cause instanceof Error ? cause.message : "What this would change could not be read." } : value);
    }
  }
  /* A tile swapped in for another is changed through the record it replaced, so the story's binding never moves. */
  const changeOf = (tile: Tile, to: string | null) => filmLibraryWithChange(picks, tile.kind, tile.replaces ?? tile.id, { to });
  const swapFor = (tile: Tile, record: { id: string; name: string }) => void propose(`Swap ${tile.name} for ${record.name}`, `Swap for ${record.name}`, changeOf(tile, record.id));
  const remove = (tile: Tile) => void propose(`Remove ${tile.name} from this film`, `Remove ${tile.name}`, changeOf(tile, null));
  const undo = (change: FilmLibraryReading["changed"][number]) => void propose(change.to ? `Put ${change.name} back instead of ${change.toName ?? "its swap"}` : `Put ${change.name} back in this film`,
    `Put ${change.name} back`, filmLibraryWithChange(picks, change.kind === "location" ? "locationIds" : "characterIds", change.id, "undo"));

  const toggle = (kind: FilmLibraryKind, id: string) => setAdding((value) => ({ ...value,
    [kind]: value[kind].includes(id) ? value[kind].filter((entry) => entry !== id) : [...value[kind], id] }));
  const words = query.trim().toLowerCase();
  const matches = (...names: (string | null | undefined)[]) => !words || names.some((name) => name?.toLowerCase().includes(words));
  const worlds = libraryWorlds(locations).map((world) => ({ ...world, places: world.places.filter((place) => matches(place.name, world.name)) })).filter((world) => world.places.length > 0);
  const people = characters.filter((person) => matches(person.name));
  const tiles: Tile[] = [...library.locations.map((entry) => ({ kind: "locationIds" as const, ...entry, caption: entry.worldName })),
    ...library.characters.map((entry) => ({ kind: "characterIds" as const, ...entry, caption: null }))];
  /* Swap mode reuses the picker for one kind, one choice: choosing a record opens the sheet. */
  const picking = !!swapping || open;
  const showPlaces = !swapping || swapping.kind === "locationIds", showPeople = !swapping || swapping.kind === "characterIds";

  return <Panel as="section" aria-label="Your world" data-world-tray={library.resolved ? "resolved" : "picks"} className="space-y-3 px-4 py-3">
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <PanelTitle as="h3">Your world</PanelTitle>
      <p className="min-w-0 flex-1 basis-60 text-xs text-muted">{tiles.length === 0 && !changed.length
        ? "The places and people from your library this film uses. None yet: add the ones you already made, and the Director plans with them."
        : "The places and people from your library this film uses. Swap or remove any of them: you see what it changes first, and only what used it goes out of date."}</p>
      <Button size="sm" variant={tiles.length === 0 ? "primary" : "subtle"} aria-expanded={open} disabled={!!swapping} onClick={() => { setOpen((value) => !value); setMenu(null); }}>{open ? "Close the library" : "+ Add from your library"}</Button>
    </div>
    {tiles.length > 0 && <ul aria-label="In this film" className="flex min-w-0 gap-2 overflow-x-auto pb-1 scroll-fade-x">
      {tiles.map((tile) => <li key={`${tile.kind}:${tile.id}`} data-source={tile.source} className={cn("flex shrink-0 items-center gap-2 rounded-lg bg-panel-2/60 py-1.5 pl-1.5 pr-1 ring-1", menu?.id === tile.id ? "ring-accent/60" : "ring-line")}>
        <Thumb image={tile.image} name={tile.name} round={tile.kind === "characterIds"} />
        <span className="min-w-0 leading-tight">
          <span className="block max-w-40 truncate text-xs font-medium">{tile.name}</span>
          <span className="flex items-center gap-1.5 text-2xs text-muted">
            <span className={cn("rounded-full px-1.5 text-3xs font-semibold uppercase tracking-wider ring-1", tile.source === "adopted" ? "text-accent ring-accent/40" : "text-good ring-good/40")}>{tile.source}</span>
            {tile.replaces && <span className="text-warm">swapped in</span>}
            {tile.caption && <span className="max-w-28 truncate">{tile.caption}</span>}
          </span>
        </span>
        <button type="button" aria-label={`Swap or remove ${tile.name}`} aria-expanded={menu?.id === tile.id} disabled={busy}
          onClick={() => { setMenu((value) => value?.id === tile.id ? null : tile); setOpen(false); setSwapping(null); }}
          className="focusable ml-1 grid size-6 place-items-center rounded-full text-muted hover:bg-panel-2 hover:text-fg disabled:opacity-50">⋯</button>
      </li>)}
    </ul>}
    {menu && <div role="group" aria-label={`Change ${menu.name}`} className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted">{menu.name}:</span>
      <Button size="xs" variant="subtle" disabled={busy} onClick={() => { setSwapping(menu); setMenu(null); setQuery(""); }}>Swap for…</Button>
      <Button size="xs" variant="subtle" className="text-danger" disabled={busy} onClick={() => remove(menu)}>Remove from this film</Button>
      <Button size="xs" variant="ghost" onClick={() => setMenu(null)}>Cancel</Button>
    </div>}
    {changed.length > 0 && <ul aria-label="Changed for this film" className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted">
      {changed.map((change) => <li key={`${change.kind}:${change.id}`} className="flex items-center gap-1.5">
        <span>{change.to ? `${change.name} → ${change.toName ?? "a record no longer in your library"}` : `${change.name} removed from this film`}</span>
        <button type="button" aria-label={`Put ${change.name} back`} disabled={busy} onClick={() => undo(change)} className="focusable underline decoration-dotted hover:text-fg disabled:opacity-50">Undo</button>
      </li>)}
    </ul>}
    {proposal && <ImpactSheet proposal={proposal} busy={busy} onConfirm={() => void save(proposal.next)} onCancel={() => setProposal(null)} />}
    {picking && <div aria-label={swapping ? `Swap ${swapping.name} for` : "Add from your library"} className="space-y-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <TextInput aria-label="Search your library" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={swapping ? (swapping.kind === "locationIds" ? "Search places and worlds" : "Search people") : "Search places, worlds and people"} className="max-w-xs" />
        {swapping
          ? <><span className="text-xs text-muted">Choose what plays {swapping.name}&apos;s part in this film. You see what it changes before anything is saved.</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSwapping(null)}>Cancel</Button></>
          : <><span className="text-xs text-muted">{count === 0 ? "Choose the places and people this film should use." : `${count} chosen`}</span>
            <Button size="sm" variant="primary" className="ml-auto" disabled={busy || count === 0}
              onClick={() => void save(filmLibraryWithAdded(picks, adding))}>
              {busy ? <Spinner /> : null} Add {count || ""} to this film</Button></>}
      </div>
      <div className="max-h-[22rem] space-y-3 overflow-y-auto pr-1">
        {showPlaces && worlds.map((world) => <section key={world.id || "loose"} aria-label={world.name} className="space-y-1.5">
          <SectionLabel as="h4">{world.name}</SectionLabel>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
            {world.places.map((place) => {
              const there = inFilm.has(place.id), on = adding.locationIds.includes(place.id);
              return <li key={place.id}><button type="button" aria-pressed={swapping ? undefined : on} disabled={there || busy}
                onClick={() => swapping ? swapFor(swapping, place) : toggle("locationIds", place.id)}
                className={cn(PICK, "w-full flex-col items-stretch gap-1.5 p-1.5", optionTone(on), on ? "ring-accent/60" : "ring-line")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {place.image ? <img src={viewUrl(place.image, { width: 320 })} alt="" className="aspect-video w-full rounded object-cover" /> : <span className={cn(MEDIA_TILE, "grid aspect-video w-full place-items-center text-2xs")}>no image yet</span>}
                <span className="truncate text-xs">{place.name}</span>
                {there && <span className="text-2xs text-good">in this film</span>}
              </button></li>;
            })}
          </ul>
        </section>)}
        {showPeople && people.length > 0 && <section aria-label="People" className="space-y-1.5">
          <SectionLabel as="h4">People</SectionLabel>
          <ul className="flex flex-wrap gap-2">{people.map((person) => {
            const there = inFilm.has(person.id), on = adding.characterIds.includes(person.id);
            return <li key={person.id}><button type="button" aria-pressed={swapping ? undefined : on} disabled={there || busy}
              onClick={() => swapping ? swapFor(swapping, person) : toggle("characterIds", person.id)}
              className={cn(PICK, "items-center gap-2 py-1 pl-1 pr-3", optionTone(on), on ? "ring-accent/60" : "ring-line")}>
              <Thumb image={person.image ?? null} name={person.name} round />
              <span className="text-xs">{person.name}{there ? " · in this film" : ""}{swapping && !there && !person.castForm ? " · no recorded form yet" : ""}</span>
            </button></li>;
          })}</ul>
        </section>}
        {(showPlaces ? worlds.length : 0) === 0 && (showPeople ? people.length : 0) === 0 && <p className="text-xs text-muted">{words ? "Nothing in your library matches." : "Your library is empty. Make places and people on Canvas, then add them here."}</p>}
      </div>
    </div>}
    {(error || readError) && <p role="alert" className="text-xs text-danger">{error ?? readError}</p>}
  </Panel>;
}

/**
 * THE SHEET BEFORE A CHANGE IS SAVED: what it would put out of date, why, how Update would bring each back, and what
 * stays. Read from the studio's preview (no writes); Confirm is the only press that saves, and it runs nothing.
 */
function ImpactSheet({ proposal, busy, onConfirm, onCancel }: { proposal: Proposal; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const impact = proposal.impact;
  return <Panel as="section" level={2} tone="selected" aria-label="Before you change your world" className="space-y-2.5 px-4 py-3">
    <PanelTitle as="h4">{proposal.title}</PanelTitle>
    {!impact && !proposal.error && <p className="flex items-center gap-2 text-xs text-muted"><Spinner /> Reading what this would change…</p>}
    {proposal.error && <p role="alert" className="text-xs text-danger">{proposal.error}</p>}
    {impact && <>
      <p data-impact-sentence className="text-sm leading-relaxed">{impact.sentence}</p>
      {impact.affected.length > 0 && <ul aria-label="Goes out of date" className="space-y-1 border-l-2 border-warm/50 pl-3 text-xs">
        {impact.affected.map((entry) => <li key={`${entry.stage}:${entry.key}`} data-update={entry.update} data-when={entry.when}>
          <span className="font-medium">{entry.name}</span>
          <span className="text-muted"> · {entry.why}{entry.when === "after-look" ? " Once the look is updated." : ""} {UPDATE_WORDS[entry.update]}</span>
        </li>)}
      </ul>}
      {impact.keeps.length > 0 && <p aria-label="Stays" className="text-xs text-muted">Stays: {impact.keeps.join(" · ")}</p>}
    </>}
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="primary" disabled={busy || (!impact && !proposal.error) || !!proposal.error} onClick={onConfirm}>{busy ? <Spinner /> : null} {proposal.confirm}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      <span className="text-2xs text-muted">Nothing runs on its own: out-of-date steps wait for your Update.</span>
    </div>
  </Panel>;
}
