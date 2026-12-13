"use client";

import { useEffect, useMemo, useState } from "react";
import { AlignedCard, AlignedCards, Badge, Button, CardRow, Heading, Panel, PanelTitle, SectionLabel, Select, Spinner } from "@/components/ui/primitives";
import { fetchPlanningStage, fetchPlanningTable, fetchProject, listCharacters, listLocations, openStoryboardBoard, placeLibraryRecordOnBoard, setStoryboardSceneCast, viewUrl } from "@/lib/api-client";
import { characterIdentityBound } from "@/lib/projects/character-source";
import {
  directorCastsScene,
  directorLivePlaceRows,
  directorPanelCast,
  directorPiecePlaces,
  directorPlannedCast,
  type DirectorPlaceRow,
} from "@/lib/projects/planning/planning-card-model";
import { storyboardCastingCardNamed, storyboardSceneCast } from "@/lib/projects/storyboard-board-types";
import type { Character, Location, Project } from "@/lib/projects/types";

/** Said on a scene the Director casts, where a toggle would change nothing the build reads. */
const DIRECTOR_SCENE_NOTE = "The Director casts these panels from Presence; change Presence to change who is in them.";

const panelsWord = (count: number) => `${count} panel${count === 1 ? "" : "s"}`;

/**
 * WHO AND WHERE, FOR THE WHOLE PIECE (#148). The roster is the board's
 * official casting cards: people and places this project uses. Adding one
 * from the library goes through the existing from-library owner; putting a
 * person in scenes goes through the existing scene-cast owner, one explicit
 * toggle at a time. Nothing is cast for the artist.
 *
 * ON A DIRECTOR BOARD (2026-09-25). Accepting Presence puts its cast here as
 * official cards (`cast-projection-server.ts`). A planned panel is cast from
 * its plan and never from the scene list, so a scene whose panels are all the
 * Director's shows who is in it and offers no toggle (the toggle would only
 * move the board approval). The Director's designed places are words, not
 * library locations: they are read, never written, through the planning GETs
 * and shown with the board's own drawing of each.
 *
 * READ AGAIN WHEN PLANNING MOVES (review 2026-09-25). Accepting or editing a
 * place moves neither the project nor the board (design-place writes nothing
 * onto it), so a read keyed on the board alone kept showing the earlier words
 * beside the Places card that had just replaced them. The workspace counts
 * every settled planning action (`planningStamp`) and the read follows it.
 */
/** A place card's rows, in order, the same in every card of the grid (subgrid): the picture leads. */
const PLACE_CARD_ROWS = ["picture", "name", "meta", "stale", "words"] as const;
const LIBRARY_PLACE_ROWS = ["picture", "name", "status"] as const;

export function ProjectRoster({
  project,
  characters: initialCharacters,
  locations: initialLocations,
  planningStamp = 0,
  onProjectUpdated,
}: {
  project: Project;
  characters: readonly Character[];
  locations: readonly Location[];
  /** Moves each time the Director's planning card settles an action; the Director's places are read again. */
  planningStamp?: number;
  onProjectUpdated: (project: Project) => void;
}) {
  const [characters, setCharacters] = useState(initialCharacters);
  const [locations, setLocations] = useState(initialLocations);
  const [personChoice, setPersonChoice] = useState("");
  const [placeChoice, setPlaceChoice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [designed, setDesigned] = useState<{ readonly rows: readonly DirectorPlaceRow[]; readonly contents: Readonly<Record<string, unknown>> } | null>(null);
  const [designedError, setDesignedError] = useState<string | null>(null);
  const [designedReads, setDesignedReads] = useState(0);
  const board = project.storyboardBoard ?? null;
  const panels = useMemo(() => board?.panels ?? [], [board?.panels]);
  const cards = (board?.casting ?? []).filter(card => card.status !== "dropped");
  const people = cards.filter(card => card.kind === "character" && card.officialId);
  const places = cards.filter(card => card.kind === "place" && card.officialId);
  const proposals = cards.filter(card => !card.officialId).length;
  const scenes = useMemo(() => [...new Set(panels.map(panel => panel.sceneNumber))].sort((a, b) => a - b), [panels]);
  const nobody = project.castPolicy === "none";
  const availablePeople = characters.filter(character => !people.some(card => card.officialId === character.id));
  const availablePlaces = locations.filter(location => !places.some(card => card.officialId === location.id));
  const planned = panels.some(panel => panel.plan);
  const plannedCast = directorPlannedCast(panels);
  /* Scenes whose every panel the Director casts: the scene list does not reach them. */
  const directorScenes = new Set(scenes.filter(sceneNumber => directorCastsScene(panels, sceneNumber)));
  const toggleable = scenes.filter(sceneNumber => !directorScenes.has(sceneNumber));
  /* Cast by the Director's panels but with no card yet (Presence accepted before it wrote the roster). */
  const unlisted = [...plannedCast.keys()].filter(id => !people.some(card => card.officialId === id));
  const designedPlaces = designed ? directorPiecePlaces(designed.rows, designed.contents, panels) : [];

  /* The Director's accepted places, read through the planning GETs. A failed read is said, and blanks nothing. */
  const projectId = project.id;
  const boardStamp = board?.updatedAt ?? null;
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const table = await fetchPlanningTable(projectId);
        const rows = directorLivePlaceRows(table.stages.find(stage => stage.stage === "design-place")?.keys ?? []);
        const contents: Record<string, unknown> = {};
        await Promise.all(rows.map(async row => {
          const stage = await fetchPlanningStage(projectId, "design-place", row.key);
          const accepted = stage.versions.find(version => version.id === row.acceptedId);
          if (accepted) contents[row.key] = accepted.content;
        }));
        if (live) { setDesigned({ rows, contents }); setDesignedError(null); }
      } catch (e) {
        if (live) setDesignedError(`The Director's places could not be read: ${e instanceof Error ? e.message : "the planning stages did not answer"}.`);
      }
    })();
    return () => { live = false; };
  }, [projectId, boardStamp, planningStamp, designedReads]);

  async function run(name: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(name); setError(null);
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : "That did not work."); }
    finally { setBusy(null); }
  }
  const add = (record: { characterId: string } | { locationId: string }) => run("add", async () => {
    if (!project.storyboardBoard) await openStoryboardBoard(project.id, project.songTitle?.trim() || project.name);
    await placeLibraryRecordOnBoard(project.id, record);
    // The route also freezes a place's image into the project; show the stored record.
    onProjectUpdated(await fetchProject(project.id));
    setPersonChoice(""); setPlaceChoice("");
  });
  const toggleScene = (characterId: string, sceneNumber: number) => run(`scene-${characterId}-${sceneNumber}`, async () => {
    if (!board || directorScenes.has(sceneNumber)) return;
    const cast = storyboardSceneCast(board, sceneNumber);
    const next = cast.includes(characterId) ? cast.filter(id => id !== characterId) : [...cast, characterId];
    onProjectUpdated({ ...project, storyboardBoard: await setStoryboardSceneCast(project.id, sceneNumber, next) });
  });
  const everyScene = (characterId: string) => run(`all-${characterId}`, async () => {
    let current = board;
    for (const sceneNumber of toggleable) {
      if (!current) return;
      const cast = storyboardSceneCast(current, sceneNumber);
      if (cast.includes(characterId)) continue;
      current = await setStoryboardSceneCast(project.id, sceneNumber, [...cast, characterId]);
    }
    if (current) onProjectUpdated({ ...project, storyboardBoard: current });
  });
  const refreshLibrary = () => run("library", async () => {
    const [nextCharacters, nextLocations] = await Promise.all([listCharacters(), listLocations()]);
    setCharacters(nextCharacters); setLocations(nextLocations);
    setDesignedReads(count => count + 1);
  });

  return <Panel className="space-y-5 p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <Heading as="h2">People and places in this piece</Heading>
        <p className="mt-1 text-sm text-muted">Bring in what you already made. The exact images for each picture are chosen in Still.</p>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <a href="/canvas?tab=characters" target="_blank" rel="noreferrer" className="text-accent">Character library ↗</a>
        <a href="/canvas?tab=locations" target="_blank" rel="noreferrer" className="text-accent">Location library ↗</a>
        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void refreshLibrary()}>{busy === "library" ? <Spinner /> : null} Refresh library</Button>
      </div>
    </div>
    {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
    {proposals > 0 && <p className="text-xs text-muted">{proposals === 1 ? "One proposal from the Director is" : `${proposals} proposals from the Director are`} waiting on the board; decide them with the Director.</p>}

    <section aria-label="People" className="space-y-2">
      <PanelTitle as="h3">People</PanelTitle>
      {nobody ? <p className="text-sm text-muted">Nobody appears in this piece.</p> : <>
        {people.length === 0 && unlisted.length === 0 && <p className="text-sm text-muted">No one yet.</p>}
        <ul className="space-y-2">
          {people.map(card => {
            const character = characters.find(entry => entry.id === card.officialId) ?? null;
            const ready = characterIdentityBound(character);
            return <li key={card.id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {character?.image ? <img src={viewUrl(character.image, { width: 320 })} alt="" className="size-10 shrink-0 rounded-full object-cover ring-1 ring-accent/30" />
                  : <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-panel-2 font-semibold text-muted ring-1 ring-line">{card.name.slice(0, 1)}</span>}
                <span className="font-medium">{card.name}</span>
                {ready ? <Badge tone="good">identity confirmed</Badge> : <Badge tone="warm">needs a confirmed identity</Badge>}
                {planned && <Badge tone="accent">planned in {panelsWord(plannedCast.get(card.officialId!) ?? 0)}</Badge>}
                {!ready && <a href="/canvas?tab=characters" target="_blank" rel="noreferrer" className="text-xs text-accent">Confirm it in the library ↗</a>}
              </div>
              {scenes.length > 0 && board && <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={`Scenes with ${card.name}`}>
                {scenes.map(sceneNumber => {
                  if (directorScenes.has(sceneNumber)) {
                    const inScene = panels.some(panel => panel.sceneNumber === sceneNumber && directorPanelCast(panel) === card.officialId);
                    return <span key={sceneNumber} title={DIRECTOR_SCENE_NOTE} aria-label={`Scene ${sceneNumber}: ${inScene ? "in it" : "not in it"}, cast by the Director`}
                      className={`rounded-full border border-dashed px-2.5 py-0.5 text-xs ${inScene ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted"}`}>Scene {sceneNumber}</span>;
                  }
                  const inScene = storyboardSceneCast(board, sceneNumber).includes(card.officialId!);
                  return <Button key={sceneNumber} variant="chip" size="xs" selected={inScene} disabled={!!busy} onClick={() => void toggleScene(card.officialId!, sceneNumber)}>Scene {sceneNumber}</Button>;
                })}
                <Button size="sm" variant="ghost" disabled={!!busy || toggleable.every(sceneNumber => storyboardSceneCast(board, sceneNumber).includes(card.officialId!))} onClick={() => void everyScene(card.officialId!)}>In every scene</Button>
              </div>}
            </li>;
          })}
          {unlisted.map(id => {
            const name = characters.find(entry => entry.id === id)?.name ?? null;
            /* A card of their name stands (a redesign keeps the name), and Presence adds no one beside it. */
            const standing = name ? storyboardCastingCardNamed(board?.casting, "character", name) : null;
            return <li key={`planned-${id}`} className="rounded-lg border border-dashed border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{name ?? "A character no longer in the library"}</span>
                <Badge tone="accent">planned in {panelsWord(plannedCast.get(id) ?? 0)}</Badge>
              </div>
              {standing
                ? <p className="mt-1 text-xs text-muted">A card named {standing.name} is on the board already{standing.officialId ? "" : ", being designed anew in The cast and the places"}, so Presence does not add the library&apos;s {name} beside it. The Director&apos;s panels cast the library&apos;s {name} until Presence casts someone else.</p>
                : <p className="mt-1 text-xs text-muted">The Director&apos;s panels cast them, but they are not on this list yet. In Director mode, press &ldquo;Write onto the board again&rdquo; on Who is in it to add them.</p>}
            </li>;
          })}
        </ul>
        {directorScenes.size > 0 && (people.length > 0 || unlisted.length > 0) && <p className="text-xs text-muted">A scene with a dashed outline is cast by the Director from Presence, so it has no switch here. Change Presence to change who is in it.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Person from the library" value={personChoice} disabled={!!busy} onChange={event => setPersonChoice(event.target.value)} className="max-w-xs">
            <option value="">Add a person from the library…</option>
            {availablePeople.map(character => <option key={character.id} value={character.id}>{character.name}{characterIdentityBound(character) ? "" : " · needs a confirmed identity"}</option>)}
          </Select>
          <Button size="sm" disabled={!!busy || !personChoice} onClick={() => void add({ characterId: personChoice })}>{busy === "add" ? <Spinner /> : null} Add person</Button>
        </div>
        {planned && <p className="text-xs text-muted">A person added here is not in the Director&apos;s panels until Presence casts them.</p>}
      </>}
    </section>

    <section aria-label="Places" className="space-y-2">
      <PanelTitle as="h3">Places</PanelTitle>
      {places.length === 0 && designedPlaces.length === 0 && <p className="text-sm text-muted">No places yet.</p>}
      {designedPlaces.length > 0 && <div role="group" aria-label="Designed by the Director" className="space-y-2">
        <SectionLabel as="h4">Designed by the Director</SectionLabel>
        <p className="text-xs text-muted">Designed in words. The panels and stills draw it from these words. It is not a library location, so a still is not offered its picture.</p>
        {/* PLACES THAT LINE UP (2026-09-27): the picture leads each card at one aspect, and the grid gives the
            name, the times, a warning and the words one row each across the cards (CSS subgrid). A row's content is
            `cond ? <x/> : null`, so an empty row stays `:empty` and costs nothing. */}
        <AlignedCards as="ul" wrap rows={PLACE_CARD_ROWS.length} from="sm" className="sm:grid-cols-2 xl:grid-cols-3">
          {designedPlaces.map(place => <AlignedCard as="li" key={place.key} from="sm" flush className="overflow-hidden pb-3">
            <CardRow from="sm" flush name="picture">{place.drawing ? <figure>
              <img src={viewUrl(place.drawing.ref, { width: 640 })} alt={`${place.name}, as drawn on the board`} className="aspect-video w-full bg-bg object-cover" />
              <figcaption className="px-3 pt-1.5 text-2xs text-muted">as drawn on the board, panel {place.drawing.panelNumber}</figcaption>
            </figure> : <div className="grid aspect-video place-items-center bg-bg px-3 text-center text-2xs text-muted">not drawn on the board yet</div>}</CardRow>
            <CardRow from="sm" flush name="name" className="flex flex-wrap items-center gap-1.5 px-3 pt-2">
              <PanelTitle as="p">{place.name}</PanelTitle>
              {place.stale ? <Badge tone="warm">out of date</Badge> : null}
            </CardRow>
            <CardRow from="sm" flush name="meta" className="px-3 pt-0.5 text-xs text-muted">{[place.timeOfDay, panelsWord(place.panelCount)].filter(Boolean).join(" · ")}</CardRow>
            <CardRow from="sm" flush name="stale" className="px-3 pt-1 text-xs text-warm empty:p-0">{place.stale ? <p>What it was designed from has changed since you accepted it; see Places in the Director&apos;s planning.</p> : null}</CardRow>
            <CardRow from="sm" flush name="words" className="px-3 pt-1.5 text-xs empty:p-0">{place.paragraph ? <details>
              <summary className="focusable cursor-pointer text-muted">The Director&apos;s words for it</summary>
              <p className="mt-1">{place.paragraph}</p>
            </details> : null}</CardRow>
          </AlignedCard>)}
        </AlignedCards>
      </div>}
      {designedError && <p className="text-xs text-muted">{designedError}</p>}
      {designedPlaces.length > 0 && places.length > 0 && <SectionLabel as="h4">From the library</SectionLabel>}
      <AlignedCards as="ul" wrap rows={LIBRARY_PLACE_ROWS.length} from="sm" className="sm:grid-cols-2 xl:grid-cols-3">
        {places.map(card => {
          const frozen = project.locationDescriptors?.[card.officialId!];
          /* Copied into the film when its first still is made; until then the library's own picture is the place's (owner, 2026-12-05: it read "no image"). */
          const picture = frozen?.image ?? locations.find((location) => location.id === card.officialId)?.image ?? null;
          return <AlignedCard as="li" key={card.id} from="sm" flush className="overflow-hidden pb-3">
            <CardRow from="sm" flush name="picture">{picture ? <img src={viewUrl(picture)} alt="" className="aspect-video w-full bg-bg object-cover" /> : <div className="grid aspect-video place-items-center bg-bg text-2xs text-muted">no image</div>}</CardRow>
            <CardRow from="sm" flush name="name" className="px-3 pt-2"><PanelTitle as="p" className="truncate">{card.name}</PanelTitle></CardRow>
            <CardRow from="sm" flush name="status" className="px-3 pt-0.5 text-xs text-muted">{frozen?.image ? "Copied into the film for its stills" : picture ? "From your library. Copied into the film when its first still is made." : "No picture yet. Give it one in Canvas › Locations."}</CardRow>
          </AlignedCard>;
        })}
      </AlignedCards>
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Place from the library" value={placeChoice} disabled={!!busy} onChange={event => setPlaceChoice(event.target.value)} className="max-w-xs">
          <option value="">Add a place from the library…</option>
          {availablePlaces.map(location => <option key={location.id} value={location.id}>{location.name}{location.image ? "" : " · no image yet"}</option>)}
        </Select>
        <Button size="sm" disabled={!!busy || !placeChoice} onClick={() => void add({ locationId: placeChoice })}>{busy === "add" ? <Spinner /> : null} Add place</Button>
      </div>
    </section>
  </Panel>;
}
