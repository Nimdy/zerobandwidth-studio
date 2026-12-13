"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BrainBrainstorm, labeledFields, SuggestButton, useBrainOnline } from "@/components/brain-suggest";
import { invalidateCastLibraries } from "@/components/cast/use-cast-libraries";
import { confirmDialog } from "@/components/confirm";
import { toast } from "@/components/toast";
import { Badge, Button, Field, Heading, Panel, PANEL_1, PANEL_2, PILL, Select, Spinner, Textarea, TextInput, WELL } from "@/components/ui/primitives";
import { CANVAS_GLASS_CHIP, CanvasLibraryHeader, CanvasSearch } from "@/components/canvas/library-header";
import { useMediaRenderPoll } from "@/components/use-media-render-poll";
import { Modal } from "@/components/ui/overlay";
import {
  type LocationRenderEntry,
  type LocationRenderStatus,
  chooseLocationRenderAsImage,
  editLocation,
  listLocationRenders,
  newLocation,
  pollLocation,
  removeLocation,
  renderLocation,
  uploadLocationRef,
  viewUrl,
} from "@/lib/api-client";
import {
  LOCATION_GROUPS,
  compileLocation,
} from "@/lib/projects/location-config";
import {
  LOCATION_ESTABLISHING_DEFAULT_HEIGHT,
  LOCATION_ESTABLISHING_DEFAULT_WIDTH,
  LOCATION_ESTABLISHING_KLEIN_DEFAULT_HEIGHT,
  LOCATION_ESTABLISHING_KLEIN_DEFAULT_WIDTH,
  LOCATION_ESTABLISHING_MAX_DIMENSION,
  LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH,
  LOCATION_ESTABLISHING_MAX_PIXELS,
  LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH,
  LOCATION_ESTABLISHING_MAX_SEED,
  LOCATION_ESTABLISHING_MIN_DIMENSION,
  LOCATION_ESTABLISHING_PROMPT_POLICY,
  LOCATION_ESTABLISHING_RECIPE_ID,
  LOCATION_ESTABLISHING_RECIPE_VERSION,
  LOCATION_WORLD_LOOK_MAX_LENGTH,
  compileLocationEstablishingPrompt,
  compilePlaceEstablishingPrompt,
} from "@/lib/projects/location-establishing-recipe";
import {
  claimLocationCastLibraryRepublish,
  locationCastLibraryIdentity,
  locationRenderEvidence,
  locationWorkflowPackageRunInFlight,
} from "@/lib/projects/location-render-evidence";
import { locationAnglePlaceWords } from "@/lib/projects/location-angle-prompt";
import { LocationViewsStudio } from "@/components/locations/location-studio";
import type { Location, LocationConfig } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

type LocationRunProjection = NonNullable<LocationRenderStatus["run"]>;

/** Presets are structured configs (values match the builder dropdowns). */
const IDEAS: { label: string; config: LocationConfig }[] = [
  {
    label: "Neon city street",
    config: {
      place: "city street",
      timeOfDay: "midnight",
      weather: "rain",
      lighting: "neon",
      mood: "gritty",
      palette: "cyan, magenta, wet asphalt",
      elements: "wet asphalt, neon signage doubling in puddles, humid haze",
    },
  },
  {
    label: "Hotel room, night",
    config: {
      place: "hotel room",
      timeOfDay: "night",
      weather: "rain",
      lighting: "practical lights",
      mood: "intimate",
      palette: "amber and violet city glow",
      elements: "floor-to-ceiling window, rain-streaked glass, single warm lamp",
    },
  },
  {
    label: "Coastal road, dawn",
    config: {
      place: "coastal road",
      timeOfDay: "dawn",
      weather: "clear",
      lighting: "golden sunlight",
      mood: "serene",
      palette: "indigo to gold",
      elements: "salt-bleached tarmac, vast pale ocean, drifting sand",
    },
  },
  {
    label: "Bonfire beach",
    config: {
      place: "beach",
      timeOfDay: "night",
      weather: "clear",
      lighting: "firelight",
      mood: "nostalgic",
      palette: "amber-gold and deep blue",
      elements: "driftwood bonfire, dark ocean, star-field, no buildings",
    },
  },
  {
    label: "Rooftop, dusk",
    config: {
      place: "rooftop",
      timeOfDay: "dusk",
      weather: "clear",
      lighting: "practical lights",
      mood: "dreamlike",
      palette: "warm amber against cool blue",
      elements: "distant skyline, string lights",
    },
  },
];

function defaultEstablishingPrompt(description: string): string {
  try {
    return compileLocationEstablishingPrompt(description);
  } catch {
    return description;
  }
}

function formatBindingValue(value: unknown): string {
  if (typeof value === "string") return value;
  const encoded = JSON.stringify(value);
  return encoded === undefined ? String(value) : encoded;
}

export function LocationLibrary({
  initial,
  kleinPlates = false,
  onCount,
}: {
  initial: Location[];
  /** This machine draws plates with FLUX.2 klein base under the Recipe's -klein twin (the DGX Spark, 2026-09-28). */
  kleinPlates?: boolean;
  /** Told how many locations (worlds and places) the library holds, as it creates and deletes (the Canvas tab's count). */
  onCount?: (count: number) => void;
}) {
  const [locations, setLocations] = useState<Location[]>(initial);
  useEffect(() => {
    onCount?.(locations.length);
  }, [locations.length, onCount]);
  const [runsByLocationId, setRunsByLocationId] = useState<Record<string, LocationRunProjection>>({});
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [config, setConfig] = useState<LocationConfig>({});
  const [builderOpen, setBuilderOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  /* The world a new record is created in, or "" for a new world of its own. */
  const [createParentId, setCreateParentId] = useState<string>("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /* The open studio's own work in flight: the dialog is not closed under it. */
  const [studioBusy, setStudioBusy] = useState(false);

  // What each Location has already been republished to the shared cast
  // libraries for. Seeded from the server-rendered records, so the poll ticks
  // that precede an adoption cost nothing.
  const publishedToCastLibraries = useRef(new Map(
    initial.map((location) => [location.id, locationCastLibraryIdentity(location)]),
  ));

  // EVERY post-mount change to a Location lands here — the establishing-Run
  // poll, the projection upsert, upload, and the record editor all funnel
  // through this one function.
  //
  // Adoption happens on the SERVER, so a poll tick is the only moment this page
  // learns an establishing image exists. Other mounted surfaces read the shared
  // cast-library cache, which still holds the pre-render `image: null` copy and
  // therefore reports "No establishing image" for a Location that has one until
  // a full reload. Create (handleCreate) and delete (LocationCard.del) already
  // invalidate; adoption and upload were the mutations nothing told them about.
  const upsert = (location: Location) => {
    setLocations((current) => current.some((entry) => entry.id === location.id)
      ? current.map((entry) => entry.id === location.id ? location : entry)
      : [location, ...current]);
    if (claimLocationCastLibraryRepublish(publishedToCastLibraries.current, location)) {
      invalidateCastLibraries();
    }
  };

  const rememberProjection = (locationId: string, projection: LocationRenderStatus) => {
    if (projection.location) upsert(projection.location);
    const run = projection.run;
    if (!run) return;
    setRunsByLocationId((current) => {
      const prior = current[locationId];
      if (
        prior?.id === run.id
        && prior.updatedAt === run.updatedAt
        && prior.status === run.status
        && prior.error === run.error
      ) {
        return current;
      }
      return { ...current, [locationId]: run };
    });
  };

  // Restore the read-only receipt projection for pre-existing Locations. This
  // GET is pure; it does not settle, queue, or free anything.
  useEffect(() => {
    const sources = initial.filter((location) => location.lastRenderRunId);
    if (sources.length === 0) return;
    let alive = true;

    async function hydrateReceiptProjections() {
      const settled = await Promise.allSettled(sources.map(async (source) => ({ source, projection: await pollLocation(source.id) })));
      if (!alive) return;
      for (const result of settled) {
        if (result.status !== "fulfilled") continue;
        const { source, projection } = result.value;
        const { id } = source;
        if (projection.location) {
          setLocations((current) => current.map((entry) => (
            entry.id === id && entry.lastRenderRunId === projection.runId && entry.updatedAt === source.updatedAt
              ? projection.location!
              : entry
          )));
        }
        const run = projection.run;
        if (run && locationsRef.current.find((entry) => entry.id === id)?.lastRenderRunId === run.id) {
          setRunsByLocationId((current) => current[id]?.updatedAt > run.updatedAt
            ? current
            : { ...current, [id]: run });
        }
      }
    }

    void hydrateReceiptProjections();
    return () => {
      alive = false;
    };
  }, [initial]);

  const locationsRef = useRef(locations);
  locationsRef.current = locations;
  const runsRef = useRef(runsByLocationId);
  runsRef.current = runsByLocationId;
  const inFlightLocations = locations.filter((location) =>
    locationWorkflowPackageRunInFlight(
      location,
      runsByLocationId[location.id] ?? null,
    ));
  const { error: pollError, clearError } = useMediaRenderPoll<Location, Location>({
    inFlightKey: inFlightLocations.map((location) => location.id).join("|"),
    getInFlight: () => locationsRef.current.filter((location) =>
      locationWorkflowPackageRunInFlight(
        location,
        runsRef.current[location.id] ?? null,
      )),
    poll: async (location) => {
      const projection = await pollLocation(location.id);
      rememberProjection(location.id, projection);
      return {
        phase: projection.phase,
        error: projection.error,
        entity: projection.location,
      };
    },
    onUpdate: upsert,
  });

  function setField(key: keyof LocationConfig, value: string) {
    setConfig((current) => {
      const next = { ...current, [key]: value };
      setDescription(compileLocation(next));
      return next;
    });
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!description.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const location = await newLocation({
        name,
        description,
        config: Object.keys(config).length ? config : undefined,
        ...(createParentId ? { parentId: createParentId } : {}),
      });
      setLocations((current) => [location, ...current]);
      invalidateCastLibraries();
      setName("");
      setDescription("");
      setConfig({});
      setBuilderOpen(false);
      setCreateOpen(false);
      /* Straight into its studio, where Generate is one click away. */
      setOpenId(location.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to create location.");
    } finally {
      setCreating(false);
    }
  }


  const worlds = locations.filter((location) => !location.parentId || !locations.some((entry) => entry.id === location.parentId));
  const placesOf = (id: string) => locations.filter((location) => location.parentId === id);
  const needle = query.trim().toLowerCase();
  const matches = (location: Location) => !needle
    || location.name.toLowerCase().includes(needle)
    || location.description.toLowerCase().includes(needle);
  const shownWorlds = worlds.filter((world) => matches(world) || placesOf(world.id).some(matches));
  const openLocation = openId ? locations.find((location) => location.id === openId) ?? null : null;
  const openParent = openLocation?.parentId ? locations.find((location) => location.id === openLocation.parentId) ?? null : null;
  const openWorld = openParent ?? openLocation;

  /* Switching between a world and its places keeps the one dialog and brings its top back into view. */
  useEffect(() => {
    if (openId && typeof document !== "undefined") document.getElementById("location-studio-top")?.scrollIntoView({ block: "start" });
  }, [openId]);

  return (
    <div className="space-y-5">
      <CanvasLibraryHeader
        id="canvas-locations-heading"
        title="Locations"
        count={locations.length}
        blurb="Worlds and the places inside them, each with every render it has had. A place carries its world's look."
      >
          <CanvasSearch>
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search locations"
              aria-label="Search locations"
              className="h-9 pl-9 text-sm"
            />
          </CanvasSearch>
          <Button variant="primary" onClick={() => { setCreateParentId(""); setCreateOpen(true); }}>
            ＋ New location
          </Button>
      </CanvasLibraryHeader>

      {pollError && (
        <div className="flex items-center gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          <span className="flex-1">{pollError}</span>
          <button type="button" onClick={clearError} className="hover:text-fg">✕</button>
        </div>
      )}

      {locations.length === 0 ? (
        <Panel tone="dashed" className="flex flex-col items-center gap-2 px-6 py-12 text-center">
          <span aria-hidden className="text-4xl opacity-60">🗺</span>
          <p className="text-sm text-muted">No locations yet. Make your first with ＋ New location.</p>
        </Panel>
      ) : shownWorlds.length === 0 ? (
        <Panel tone="dashed" className="p-8 text-center text-sm text-muted">No location matches “{query}”.</Panel>
      ) : (
        <div className="zb-home-rise grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shownWorlds.map((world) => (
            <LocationTile
              key={world.id}
              location={world}
              places={placesOf(world.id)}
              rendering={locationWorkflowPackageRunInFlight(world, runsByLocationId[world.id] ?? null)}
              onOpen={() => setOpenId(world.id)}
            />
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => { if (!creating) setCreateOpen(false); }} className="max-w-3xl!" labelledBy="location-create-title">
        <form onSubmit={handleCreate} className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <Heading id="location-create-title" as="h2">New location</Heading>
            <button type="button" onClick={() => setCreateOpen(false)} className="focusable rounded px-2 py-1 text-muted hover:text-fg" aria-label="Close">✕</button>
          </div>
          <div className="grid gap-3 sm:grid-cols-[minmax(160px,220px)_1fr] sm:items-start">
            <Field label="Name">
              <TextInput maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="Night City Street" />
            </Field>
            <Field label="Description" hint="Creates the reusable record only. Generation is a separate reviewed action.">
              <TextInput
                value={description}
                maxLength={LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="rain-soaked neon city street after midnight, wet asphalt, humid haze"
              />
            </Field>
          </div>
          {worlds.length > 0 && (
            <Field label="Inside" hint="A place inside a world carries that world's look (its material, light and mood) in its prompt.">
              <Select value={createParentId} onChange={(event) => setCreateParentId(event.target.value)} size="sm">
                <option value="">A new world of its own</option>
                {worlds.map((world) => <option key={world.id} value={world.id}>A place in {world.name}</option>)}
              </Select>
            </Field>
          )}

          <div className="flex flex-wrap items-start gap-2">
            <SuggestButton
              kind="location-description"
              getContext={() => ({
                name,
                fields: labeledFields(LOCATION_GROUPS, config),
                current: description,
              })}
              onApply={(result) => result.description && setDescription(result.description)}
            />
            <div className="min-w-64 flex-1">
              <BrainBrainstorm
                topic="location"
                getFields={() => labeledFields(LOCATION_GROUPS, config)}
                getCurrent={() => description}
                onApply={setDescription}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-16 shrink-0 text-meta uppercase tracking-wider text-muted">Ideas</span>
            {IDEAS.map((idea) => (
              <button
                key={idea.label}
                type="button"
                title={compileLocation(idea.config)}
                onClick={() => {
                  setConfig(idea.config);
                  setDescription(compileLocation(idea.config));
                  setBuilderOpen(true);
                }}
                className={cn(PILL, "focusable px-2.5 py-1 text-meta text-muted hover:border-accent hover:text-fg")}
              >
                {idea.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setBuilderOpen((value) => !value)}
              className="focusable rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-meta text-accent hover:bg-accent/20"
            >
              🎛 {builderOpen ? "Hide builder" : "Scene builder"}
            </button>
          </div>

          {builderOpen && (
            <div className={cn(PANEL_2, "grid gap-4 p-3 sm:grid-cols-3")}>
              {LOCATION_GROUPS.map((group) => (
                <div key={group.title} className="space-y-2">
                  <div className="text-meta font-semibold uppercase tracking-wider text-accent">{group.title}</div>
                  {group.fields.map((field) => field.options ? (
                    <div key={field.key}>
                      <label className="text-2xs text-muted">{field.label}</label>
                      <Select
                        value={config[field.key] ?? ""}
                        onChange={(event) => setField(field.key, event.target.value)}
                        size="sm"
                      >
                        <option value="">—</option>
                        {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
                      </Select>
                    </div>
                  ) : (
                    <div key={field.key}>
                      <label className="text-2xs text-muted">{field.label}</label>
                      <TextInput
                        value={config[field.key] ?? ""}
                        onChange={(event) => setField(field.key, event.target.value)}
                        placeholder={field.placeholder}
                        className="h-8 text-xs"
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {error && <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button variant="ghost" type="button" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
            <Button
              variant="primary"
              type="submit"
              disabled={
                creating
                || !description.trim()
                || description.trim().length > LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH
              }
            >
              {creating ? <Spinner /> : "＋"} Create location
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!openLocation} onClose={() => { if (!studioBusy) setOpenId(null); }} className="max-w-7xl!" labelledBy="location-studio-title">
        {openLocation && openWorld && (
          <>
            <WorldStrip
              world={openWorld}
              places={placesOf(openWorld.id)}
              active={openLocation}
              busy={studioBusy}
              onOpen={setOpenId}
              onClose={() => setOpenId(null)}
              onCreatePlace={(place) => {
                setLocations((current) => [place, ...current]);
                invalidateCastLibraries();
                setOpenId(place.id);
              }}
              onWorldChanged={(updated) => {
                setLocations((current) => current.map((location) => (location.id === updated.id ? updated : location)));
                invalidateCastLibraries();
              }}
            />
            <LocationStudio
              key={openLocation.id}
              location={openLocation}
              parent={openParent}
              places={placesOf(openLocation.id)}
              kleinPlates={kleinPlates}
              projectedRun={runsByLocationId[openLocation.id] ?? null}
              onProjection={(projection) => rememberProjection(openLocation.id, projection)}
              onChange={upsert}
              onBusy={setStudioBusy}
              onRemove={(id) => {
                setLocations((current) => current.filter((entry) => entry.id !== id));
                setStudioBusy(false);
                setOpenId(openParent ? openParent.id : null);
              }}
            />
          </>
        )}
      </Modal>
    </div>
  );
}

/** One world in the grid: its picture, its name, and how many places it holds. */
function LocationTile({
  location,
  places,
  rendering,
  onOpen,
}: {
  location: Location;
  places: Location[];
  rendering: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      data-location-tile={location.id}
      onClick={onOpen}
      aria-label={`Open ${location.name}`}
      className={cn(PANEL_1, "focusable group/card flex flex-col overflow-hidden text-left transition duration-300 hover:-translate-y-1 hover:border-accent/50 hover:shadow-[0_30px_60px_-36px_var(--color-accent)] motion-reduce:hover:translate-y-0")}
    >
      <div className="relative aspect-video overflow-hidden bg-bg">
        {location.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={viewUrl(location.image, { width: 960 })} alt={location.name} className="h-full w-full object-cover transition-transform duration-[1400ms] ease-out group-hover/card:scale-[1.05]" />
        ) : (
          <div className="grid h-full place-items-center bg-[radial-gradient(ellipse_at_50%_35%,var(--color-panel-2),var(--color-bg)_75%)] text-meta text-muted">{rendering ? <span className="flex items-center gap-1 text-accent"><Spinner /> rendering…</span> : "no image yet"}</div>
        )}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-linear-to-t from-bg/90 via-bg/40 to-transparent" />
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {places.length > 0 && <span className={CANVAS_GLASS_CHIP}><span aria-hidden className="size-1.5 rounded-full bg-accent" /> {places.length} {places.length === 1 ? "place" : "places"}</span>}
          {rendering && location.image && <span className={cn(CANVAS_GLASS_CHIP, "text-accent")}><Spinner /> rendering</span>}
        </div>
        <div className="absolute inset-x-0 bottom-0 p-3.5">
          <div className="truncate text-lg font-semibold tracking-tight text-fg" title={location.name}>{location.name}</div>
        </div>
      </div>
      {/* A place's thumbnails along the card's foot, so a world reads as somewhere with rooms in it. */}
      {places.some((place) => place.image) && (
        <div aria-hidden className="flex gap-1 bg-bg/60 px-2 py-2">
          {places.slice(0, 6).map((place) => (
            <span key={place.id} className="block aspect-video min-w-0 flex-1 overflow-hidden rounded-[3px] bg-panel-2/50 ring-1 ring-inset ring-white/10">
              {place.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={viewUrl(place.image, { width: 320 })} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
              )}
            </span>
          ))}
        </div>
      )}
      <div className="flex-1 px-3.5 py-3">
        <p className="line-clamp-2 text-meta leading-snug text-muted">{location.description}</p>
      </div>
    </button>
  );
}

/**
 * THE WORLD AND ITS PLACES, across the top of the one dialog (2026-09-29, the
 * owner: clicking a place "opens a completely new model and I cannot go back
 * easily"). The dialog stays put: a chip per place, the world first, the one
 * open highlighted, and clicking one swaps what is beneath it in place. The way
 * back is the world's chip, always in view.
 */
function WorldStrip({
  world,
  places,
  active,
  busy,
  onOpen,
  onClose,
  onCreatePlace,
  onWorldChanged,
}: {
  world: Location;
  places: Location[];
  active: Location;
  busy: boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
  onCreatePlace: (place: Location) => void;
  /** The world's record after its look is saved here. */
  onWorldChanged: (world: Location) => void;
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [placeName, setPlaceName] = useState("");
  const [placeDescription, setPlaceDescription] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /*
   * Owner, 2026-11-12: "add a place ... should have ai suggestion based on what is generated so it follows the same style
   * and look". A place follows its world only through the world's LOOK (compilePlaceEstablishingPrompt, §8cl), so the
   * panel offers places in their own words, and, where the world has no look yet, a look read from the world's words.
   * The local brain reads the world's words (what drew its picture), not the picture. Nothing is saved until pressed.
   */
  const brainOnline = useBrainOnline();
  const [suggesting, setSuggesting] = useState<"places" | "look" | null>(null);
  const [placeIdeas, setPlaceIdeas] = useState<readonly { name: string; description: string }[]>([]);
  const [lookIdea, setLookIdea] = useState<string | null>(null);
  const [savingLook, setSavingLook] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  async function suggest(kind: "places" | "look") {
    setSuggesting(kind);
    setSuggestError(null);
    try {
      const context = {
        world: world.name,
        worldDescription: world.description,
        worldLook: world.worldLook ?? "",
        places: places.map((place) => ({ name: place.name, description: place.description })),
      };
      const res = await fetch("/api/brain/suggest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: kind === "places" ? "place-in-world" : "world-look", context }) });
      const body = (await res.json()) as { result?: { places?: unknown; look?: unknown }; error?: string };
      if (!res.ok || !body.result) throw new Error(body.error ?? "The suggestion failed.");
      if (kind === "places") {
        const ideas = Array.isArray(body.result.places)
          ? (body.result.places as unknown[]).flatMap((entry) => {
            const idea = entry as Record<string, unknown> | null;
            return idea && typeof idea.name === "string" && typeof idea.description === "string" && idea.description.trim()
              ? [{ name: idea.name.trim().slice(0, 80), description: idea.description.trim().slice(0, LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH) }]
              : [];
          }).slice(0, 3)
          : [];
        if (!ideas.length) throw new Error("The brain answered without a usable place. Try again.");
        setPlaceIdeas(ideas);
      } else {
        const look = typeof body.result.look === "string" ? body.result.look.trim().slice(0, LOCATION_WORLD_LOOK_MAX_LENGTH) : "";
        if (!look) throw new Error("The brain answered without a look. Try again.");
        setLookIdea(look);
      }
    } catch (cause) {
      setSuggestError(cause instanceof Error ? cause.message : "The suggestion failed.");
    } finally {
      setSuggesting(null);
    }
  }

  async function saveLook() {
    if (!lookIdea?.trim()) return;
    setSavingLook(true);
    setSuggestError(null);
    try {
      onWorldChanged(await editLocation(world.id, { worldLook: lookIdea.trim() }));
      setLookIdea(null);
    } catch (cause) {
      setSuggestError(cause instanceof Error ? cause.message : "The look could not be saved.");
    } finally {
      setSavingLook(false);
    }
  }

  async function addPlace() {
    setAdding(true);
    setError(null);
    try {
      const place = await newLocation({ name: placeName, description: placeDescription, parentId: world.id });
      setPlaceName("");
      setPlaceDescription("");
      setAddOpen(false);
      onCreatePlace(place);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add the place.");
    } finally {
      setAdding(false);
    }
  }

  const locked = busy || adding;
  return (
    <header id="location-studio-top" className="space-y-2.5 border-b border-line px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-meta text-muted">
            {active.id === world.id
              ? (places.length > 0 ? `A world · ${places.length} ${places.length === 1 ? "place" : "places"}` : "A world")
              : `A place in ${world.name}`}
          </div>
          <Heading id="location-studio-title" as="h2" className="truncate" title={active.name}>{active.name}</Heading>
        </div>
        <button type="button" onClick={onClose} disabled={busy} className="focusable rounded px-2 py-1 text-muted hover:text-fg" aria-label="Close">✕</button>
      </div>
      <div className="flex items-stretch gap-2">
      {/* The chips scroll; Add a place stays in view beside them however many places the world holds. */}
      <div className="flex min-w-0 flex-1 items-stretch gap-2 overflow-x-auto pb-1" role="tablist" aria-label={`${world.name} and its places`}>
        {[world, ...places].map((location) => {
          const selected = location.id === active.id;
          return (
            <button
              key={location.id}
              type="button"
              role="tab"
              aria-selected={selected}
              data-location-chip={location.id}
              onClick={() => { if (!selected) onOpen(location.id); }}
              disabled={locked && !selected}
              title={location.name}
              className={cn(
                "focusable flex w-40 shrink-0 flex-col overflow-hidden rounded-md border text-left transition",
                selected ? "border-accent bg-accent/10" : "border-line hover:border-accent/60",
              )}
            >
              <span className="block aspect-video bg-black/40">
                {location.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={viewUrl(location.image, { width: 320 })} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="grid h-full place-items-center text-3xs text-muted">no image yet</span>
                )}
              </span>
              <span className={cn("truncate px-2 py-1 text-2xs", selected ? "text-accent" : "text-fg")}>
                {location.id === world.id ? `${location.name} · world` : location.name}
              </span>
            </button>
          );
        })}
      </div>
        <button
          type="button"
          onClick={() => setAddOpen((value) => !value)}
          disabled={locked}
          className="focusable grid w-32 shrink-0 place-items-center rounded-md border border-dashed border-line text-2xs text-muted hover:border-accent/60 hover:text-fg"
        >
          {addOpen ? "Cancel" : "＋ Add a place"}
        </button>
      </div>
      {addOpen && (
        <div className={cn(PANEL_2, "space-y-2 p-2")}>
          {world.worldLook ? (
            <p className="text-2xs text-muted" title={world.worldLook}>
              <span className="font-semibold text-fg">{`Every place in ${world.name} carries its look: `}</span>
              {world.worldLook}
            </p>
          ) : (
            <div data-world-look-missing className="space-y-1.5 rounded-md border border-warm/40 bg-warm/5 px-2 py-1.5">
              <p className="text-2xs leading-relaxed text-fg">
                {`${world.name} has no look yet, so a new place carries only its own words and will not match the world's style. A look is the material, light and mood every place inside it carries (its rooms and objects stay out, or every place comes back as the world).`}
              </p>
              {lookIdea === null ? (
                <Button size="sm" variant="subtle" disabled={suggesting !== null || brainOnline === false} onClick={() => void suggest("look")}>
                  {suggesting === "look" ? <Spinner /> : null} ✨ Suggest a look from its words
                </Button>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <TextInput aria-label={`${world.name}'s look`} value={lookIdea} maxLength={LOCATION_WORLD_LOOK_MAX_LENGTH} onChange={(event) => setLookIdea(event.target.value)} className="h-8 min-w-64 flex-1 text-xs" />
                  <Button size="sm" variant="primary" disabled={savingLook || !lookIdea.trim()} onClick={() => void saveLook()}>{savingLook ? <Spinner /> : null} Save as the world&apos;s look</Button>
                  <Button size="sm" variant="ghost" onClick={() => setLookIdea(null)}>Discard</Button>
                </div>
              )}
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-[minmax(140px,200px)_1fr_auto] sm:items-end">
          <Field label="Name">
            <TextInput maxLength={80} value={placeName} onChange={(event) => setPlaceName(event.target.value)} placeholder="The artifact chamber" className="h-8 text-xs" />
          </Field>
          <Field label={`What this place in ${world.name} is`}>
            <TextInput
              value={placeDescription}
              maxLength={LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH}
              onChange={(event) => setPlaceDescription(event.target.value)}
              placeholder="a sealed chamber at the heart of the vault, one plinth under a cold spotlight"
              className="h-8 text-xs"
            />
          </Field>
          <Button size="sm" variant="primary" onClick={() => void addPlace()} disabled={locked || !placeDescription.trim()}>
            {adding ? <Spinner /> : null} Add place
          </Button>
          </div>
          <div className="flex flex-wrap items-start gap-1.5">
            <Button size="sm" variant="subtle" disabled={suggesting !== null || brainOnline === false} title={brainOnline === false ? "Local brain offline. Start it with brain/brain-server.sh" : `Three places that belong in ${world.name}, read from its words`} onClick={() => void suggest("places")}>
              {suggesting === "places" ? <Spinner /> : null} {suggesting === "places" ? "Thinking · local CPU" : placeIdeas.length ? "✨ Three more" : "✨ Suggest places"}
            </Button>
            {placeIdeas.map((idea) => (
              <button
                key={`${idea.name}:${idea.description}`}
                type="button"
                data-place-idea
                title={idea.description}
                onClick={() => { setPlaceName(idea.name); setPlaceDescription(idea.description); }}
                className="focusable max-w-[22rem] rounded-md border border-line px-2 py-1 text-left text-2xs hover:border-accent/60"
              >
                <span className="block font-semibold text-fg">{idea.name}</span>
                <span className="line-clamp-2 text-muted">{idea.description}</span>
              </button>
            ))}
          </div>
          {placeIdeas.length > 0 && <p className="text-2xs text-muted">Press one to put it in the fields above; change anything, then Add place.</p>}
          {suggestError && <p role="alert" className="text-2xs text-danger">{suggestError}</p>}
        </div>
      )}
      {!addOpen && places.length === 0 && active.id === world.id && (
        <p className="text-2xs text-muted">No places yet. A place shares this world&apos;s words in its prompt, so they belong together.</p>
      )}
      {error && <p className="rounded-md border border-danger/40 bg-danger/10 px-2 py-1 text-meta text-danger">{error}</p>}
    </header>
  );
}

function LocationEvidence({
  location,
  projectedRun,
}: {
  location: Location;
  projectedRun: LocationRunProjection | null;
}) {
  const evidence = locationRenderEvidence(location, projectedRun);
  const exactRun = projectedRun?.id === evidence.lastRunId ? projectedRun : null;
  const provenanceTone = evidence.provenance === "generated"
    ? "border-good/40 bg-good/10 text-good"
    : evidence.provenance === "uploaded-or-legacy"
      ? "border-warm/40 bg-warm/10 text-warm"
      : "border-line bg-panel-2 text-muted";

  return (
    <div className={cn(PANEL_2, "space-y-1.5 px-2.5 py-2 text-2xs")}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="uppercase tracking-wider text-muted">Current image provenance</span>
        <span className={`rounded border px-1.5 py-0.5 font-medium ${provenanceTone}`}>
          {evidence.provenanceLabel}
        </span>
      </div>
      {evidence.imageRunId && evidence.imageRunId !== evidence.lastRunId && (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 text-muted">
          <span>Image Run</span>
          <code className="break-all text-right text-fg" title={evidence.imageRunId}>{evidence.imageRunId}</code>
        </div>
      )}
      {evidence.lastRunId && evidence.receiptPath && (
        <div className="space-y-1 border-t border-line/70 pt-1.5">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 text-muted">
            <span>Last Run</span>
            <code className="break-all text-right text-fg" title={evidence.lastRunId}>{evidence.lastRunId}</code>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted">
              {exactRun?.recipeId && exactRun.recipeVersion
                ? `${exactRun.recipeId}@${exactRun.recipeVersion} · ${exactRun.status}`
                : "Receipted Workflow Package Run"}
            </span>
            <Link
              href={evidence.receiptPath}
              prefetch={false}
              className="focusable font-medium text-accent hover:underline"
            >
              Open receipt ↗
            </Link>
          </div>
          {exactRun && (
            <details className={cn(WELL, "px-2 py-1.5")}>
              <summary className="focusable cursor-pointer font-medium text-muted">
                Last Run declared settings · {exactRun.bindings.length}
              </summary>
              <div className="mt-1.5 space-y-1.5">
                {exactRun.bindings.map((binding) => (
                  <div key={binding.slotId} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2">
                    <code className="text-accent">{binding.slotId}</code>
                    <pre className="whitespace-pre-wrap break-all text-right font-mono text-2xs text-fg">
                      {formatBindingValue(binding.value)}
                    </pre>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}


/**
 * ONE LOCATION, OPEN (2026-09-29, the owner: "add the modal popup for previewing
 * like we do for the char generation so we can easily generate new renders and
 * add new locations to the parent location"). The picture large, every render
 * it has had beneath it, the exact Recipe settings beside it, and for a world,
 * the places inside it. Nothing here renders on its own: Generate is the one
 * control that admits a Run, and Use this render only moves the image between
 * renders that already exist.
 */
function LocationStudio({
  location,
  parent,
  places,
  kleinPlates,
  projectedRun,
  onProjection,
  onChange,
  onBusy,
  onRemove,
}: {
  location: Location;
  /** The world this is a place in, or null for a world. */
  parent: Location | null;
  places: Location[];
  kleinPlates: boolean;
  projectedRun: LocationRunProjection | null;
  onProjection: (projection: LocationRenderStatus) => void;
  onChange: (location: Location) => void;
  /** Tells the dialog around it whether work is in flight, so it is not closed or switched under it. */
  onBusy: (busy: boolean) => void;
  onRemove: (id: string) => void;
}) {
  const [busy, setBusy] = useState<null | "render" | "upload" | "save" | "delete" | "use">(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(location.name);
  const [description, setDescription] = useState(location.description);
  const [config, setConfig] = useState<LocationConfig>(location.config ?? {});
  const [worldLook, setWorldLook] = useState(location.worldLook ?? "");
  const [prompt, setPrompt] = useState(() => studioDefaultPrompt(location, parent));
  /*
   * null means "let the server pick", which is what a producer clicking
   * "Render again" expects. It was `useState(0)`, and 0 is a LEGITIMATE seed
   * rather than an absent one, so it pinned every render of a location to the
   * same image (`0 ?? randomSeed()` is `0`).
   */
  const [seed, setSeed] = useState<number | null>(null);
  /* On the Spark a place is drawn at the 1 MP its stills read it at (2026-09-29). */
  const [width, setWidth] = useState(kleinPlates ? LOCATION_ESTABLISHING_KLEIN_DEFAULT_WIDTH : LOCATION_ESTABLISHING_DEFAULT_WIDTH);
  const [height, setHeight] = useState(kleinPlates ? LOCATION_ESTABLISHING_KLEIN_DEFAULT_HEIGHT : LOCATION_ESTABLISHING_DEFAULT_HEIGHT);
  const [error, setError] = useState<string | null>(null);
  const [renders, setRenders] = useState<LocationRenderEntry[] | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { onBusy(busy !== null); }, [busy, onBusy]);

  const rendering = locationWorkflowPackageRunInFlight(location, projectedRun);
  const finalizing = rendering && !location.promptId;
  const locationBusy = rendering || !!location.promptId;
  const blockedByUnreceiptedPrompt = !!location.promptId && !rendering;
  const dimensionsValid = Number.isSafeInteger(width)
    && Number.isSafeInteger(height)
    && width >= LOCATION_ESTABLISHING_MIN_DIMENSION
    && height >= LOCATION_ESTABLISHING_MIN_DIMENSION
    && width <= LOCATION_ESTABLISHING_MAX_DIMENSION
    && height <= LOCATION_ESTABLISHING_MAX_DIMENSION
    && width % 32 === 0
    && height % 32 === 0
    && width * height <= LOCATION_ESTABLISHING_MAX_PIXELS;
  // An absent seed is VALID: it means the server picks one. Only a typed seed
  // has to be in range.
  const seedValid =
    seed === null
    || (Number.isSafeInteger(seed) && seed >= 0 && seed <= LOCATION_ESTABLISHING_MAX_SEED);
  const promptValid = prompt.trim().length > 0 && prompt.length <= LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH;
  const settingsValid = promptValid && seedValid && dimensionsValid;

  /* The gallery is re-read whenever the image or the newest Run moves, so a finished render appears in it. */
  useEffect(() => {
    let live = true;
    listLocationRenders(location.id)
      .then((entries) => { if (live) setRenders(entries); })
      .catch(() => { if (live) setRenders([]); });
    return () => { live = false; };
  }, [location.id, location.imageRunId, location.lastRenderRunId, location.updatedAt]);

  const selected = renders?.find((entry) => entry.runId === selectedRunId) ?? null;
  const previewSrc = selected ? viewUrl(selected.ref) : location.image ? viewUrl(location.image) : null;

  function setField(key: keyof LocationConfig, value: string) {
    setConfig((current) => {
      const next = { ...current, [key]: value };
      setDescription(compileLocation(next));
      return next;
    });
  }

  async function generateEstablishing() {
    setBusy("render");
    setError(null);
    setSelectedRunId(null);
    try {
      onProjection(await renderLocation(location.id, {
        prompt,
        // Omitted entirely when unset, so the server reaches its own randomSeed().
        ...(seed === null ? {} : { seed }),
        width,
        height,
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to admit establishing Run.");
    } finally {
      setBusy(null);
    }
  }

  async function useRender(entry: LocationRenderEntry) {
    setBusy("use");
    setError(null);
    try {
      onChange(await chooseLocationRenderAsImage(location.id, entry.runId));
      setSelectedRunId(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not use that render.");
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File) {
    setBusy("upload");
    setError(null);
    try {
      onChange(await uploadLocationRef(location.id, file));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed.");
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setError(null);
    try {
      onChange(await editLocation(location.id, {
        name,
        description,
        config: Object.keys(config).length ? config : undefined,
        /* Only a world holds a look; blank clears it. */
        ...(parent ? {} : { worldLook: worldLook.trim() ? worldLook : null }),
      }));
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to save location.");
    } finally {
      setBusy(null);
    }
  }

  async function del() {
    if (!(await confirmDialog({ title: `Delete location "${location.name}"?`, danger: true }))) return;
    setBusy("delete");
    setError(null);
    try {
      await removeLocation(location.id);
      onRemove(location.id);
      invalidateCastLibraries();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to delete location.");
      setBusy(null);
    }
  }

  return (
      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-3">
          <div className="relative h-[min(58vh,620px)] min-h-64 overflow-hidden rounded-lg border border-line bg-black/40">
            {previewSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img data-zoom src={previewSrc} alt={location.name} className="h-full w-full object-contain" />
            ) : (
              <div className="grid h-full place-items-center text-xs text-muted">
                {rendering ? <span className="flex items-center gap-1 text-accent"><Spinner /> {finalizing ? "finalizing receipted Run…" : "rendering establishing image…"}</span> : "no establishing image yet"}
              </div>
            )}
            <div className="absolute left-2 top-2 flex items-center gap-1.5">
              <Badge tone={selected && !selected.current ? "neutral" : "good"}>{selected && !selected.current ? "An earlier render" : "Current image"}</Badge>
              {rendering && <Badge tone="accent"><Spinner /> receipted Run</Badge>}
            </div>
            {selected && !selected.current && (
              <div className="absolute inset-x-2 bottom-2 flex flex-wrap items-center gap-2 rounded-md bg-black/70 px-2 py-1.5 text-2xs text-muted">
                <span className="min-w-0 flex-1 truncate" title={selected.prompt ?? ""}>
                  seed {selected.seed ?? "?"} · {selected.width ?? "?"}×{selected.height ?? "?"}
                  {selected.sameWords ? "" : " · drawn from earlier words"}
                </span>
                <Button size="sm" variant="ghost" onClick={() => setSelectedRunId(null)} disabled={!!busy}>Back to current</Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void useRender(selected)}
                  disabled={!!busy || locationBusy || !selected.sameWords}
                  title={selected.sameWords ? undefined : "Drawn from earlier words: put those words back, or render again from these."}
                >
                  {busy === "use" ? <Spinner /> : null} Use this render
                </Button>
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-2 text-2xs uppercase tracking-wider text-muted">
              <span>Renders</span>
              {renders && <span className="normal-case tracking-normal">· {renders.length}</span>}
            </div>
            {renders === null ? (
              <Spinner />
            ) : renders.length === 0 ? (
              <p className="text-2xs text-muted">No renders yet. Generate one on the right.</p>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {renders.map((entry) => (
                  <button
                    key={entry.runId}
                    type="button"
                    data-location-render={entry.runId}
                    onClick={() => setSelectedRunId(entry.current ? null : entry.runId)}
                    aria-label={entry.current ? "The current image" : `An earlier render, seed ${entry.seed ?? "unknown"}`}
                    className={cn(
                      "focusable relative h-20 w-36 shrink-0 overflow-hidden rounded border bg-black/40",
                      entry.current ? "border-good" : entry.runId === selectedRunId ? "border-accent" : "border-line hover:border-accent/60",
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={viewUrl(entry.ref, { width: 320 })} alt="" className="h-full w-full object-cover" />
                    {entry.current && <span className="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 text-3xs text-good">current</span>}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* THE LOCATION'S VIEWS (2026-11-18): the same studio the References step shows, for this location. A draw hands
              back the record and a view made its own place joins the library, through the dialog's own upsert. */}
          <LocationViewsStudio
            locationId={location.id}
            layout="tile"
            placeWords={reverseWords(location, parent)}
            pictureBusy={locationBusy ? "This place's picture is being drawn; an edit of it waits for the new one." : null}
            onLocationChange={onChange}
            onPromoted={onChange}
          />

        </div>

        <div className="min-w-0 space-y-3">
          {editing ? (
            <div className="space-y-2">
              <label className="text-2xs uppercase tracking-wider text-muted">Name</label>
              <TextInput maxLength={80} value={name} onChange={(event) => setName(event.target.value)} className="h-8 text-sm" />
              <div className="grid grid-cols-2 gap-2">
                {LOCATION_GROUPS.flatMap((group) => group.fields).map((field) => field.options ? (
                  <div key={field.key}>
                    <label className="text-2xs text-muted">{field.label}</label>
                    <Select
                      value={config[field.key] ?? ""}
                      onChange={(event) => setField(field.key, event.target.value)}
                      size="sm"
                    >
                      <option value="">—</option>
                      {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
                    </Select>
                  </div>
                ) : (
                  <div key={field.key}>
                    <label className="text-2xs text-muted">{field.label}</label>
                    <TextInput
                      value={config[field.key] ?? ""}
                      onChange={(event) => setField(field.key, event.target.value)}
                      placeholder={field.placeholder}
                      className="h-8 text-xs"
                    />
                  </div>
                ))}
              </div>
              <label className="text-2xs uppercase tracking-wider text-muted">Description</label>
              <Textarea
                rows={3}
                maxLength={LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="text-xs"
              />
              {!parent && (
                <>
                  <label className="text-2xs uppercase tracking-wider text-muted">World look · carried into every place inside</label>
                  <Textarea
                    rows={3}
                    maxLength={LOCATION_WORLD_LOOK_MAX_LENGTH}
                    value={worldLook}
                    onChange={(event) => setWorldLook(event.target.value)}
                    placeholder="What its places share: material, light, mood. Not a room, or every place becomes this one."
                    className="text-xs"
                  />
                </>
              )}
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={save}
                  disabled={
                    busy === "save"
                    || !name.trim()
                    || name.trim().length > 80
                    || !description.trim()
                    || description.trim().length > LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH
                  }
                >
                  {busy === "save" ? <Spinner /> : "Save"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
                <span className="ml-auto self-center text-2xs text-muted">Render prompt remains an explicit separate setting</span>
              </div>
            </div>
          ) : (
            <div>
              <p className="text-meta leading-snug text-muted">{location.description}</p>
              {/* What a place carries from its world is the world's look, never its description (MEASURED_REFERENCE §8cl). */}
              {parent && (parent.worldLook
                ? <p className="mt-1 line-clamp-3 text-2xs text-muted" title={parent.worldLook}>In {parent.name} · look: {parent.worldLook}</p>
                : <p className="mt-1 text-2xs text-warm">In {parent.name}, which has no look yet, so this place is drawn from its own words only. Give {parent.name} a look (Edit on {parent.name}) to carry its material and light into every place.</p>)}
              {!parent && location.worldLook && (
                <p className="mt-1 line-clamp-3 text-2xs text-muted" title={location.worldLook}>Look carried into its places: {location.worldLook}</p>
              )}
              {!parent && !location.worldLook && places.length > 0 && (
                <p className="mt-1 text-2xs text-warm">No look yet: its places are drawn from their own words only. Edit to give {location.name} a look.</p>
              )}
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-accent/25 bg-accent/5 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-meta font-semibold uppercase tracking-wider text-accent">Generate</span>
              <Badge tone="accent">{LOCATION_ESTABLISHING_RECIPE_ID}{kleinPlates ? "-klein" : ""}@{LOCATION_ESTABLISHING_RECIPE_VERSION}</Badge>
              {kleinPlates && <span className="text-2xs text-muted">drawn by FLUX.2 klein base on this machine</span>}
            </div>
            <Field
              label="Exact final prompt"
              hint={`Submitted byte-for-byte to the declared prompt slot · ${prompt.length}/${LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH} · policy: ${LOCATION_ESTABLISHING_PROMPT_POLICY.id}`}
            >
              <Textarea rows={5} value={prompt} onChange={(event) => setPrompt(event.target.value)} className="text-xs" />
            </Field>
            <details className={cn(WELL, "px-2 py-1.5")}>
              <summary className="focusable cursor-pointer text-2xs font-medium text-muted">
                Seed and size · {seed ?? "random"} · {width}×{height}
              </summary>
              <div className="mt-2 grid grid-cols-3 gap-2">
                <Field
                  label="Seed"
                  hint="Blank picks a new one each render. Type a number to reproduce an image."
                >
                  <TextInput
                    type="number"
                    min={0}
                    max={LOCATION_ESTABLISHING_MAX_SEED}
                    step={1}
                    value={seed ?? ""}
                    placeholder="random"
                    onChange={(event) => {
                      const raw = event.target.value.trim();
                      setSeed(raw === "" ? null : Number(raw));
                    }}
                    className="h-8 text-xs"
                  />
                </Field>
                <Field label="Width">
                  <TextInput
                    type="number"
                    min={LOCATION_ESTABLISHING_MIN_DIMENSION}
                    max={LOCATION_ESTABLISHING_MAX_DIMENSION}
                    step={32}
                    value={width}
                    onChange={(event) => setWidth(Number(event.target.value))}
                    className="h-8 text-xs"
                  />
                </Field>
                <Field label="Height">
                  <TextInput
                    type="number"
                    min={LOCATION_ESTABLISHING_MIN_DIMENSION}
                    max={LOCATION_ESTABLISHING_MAX_DIMENSION}
                    step={32}
                    value={height}
                    onChange={(event) => setHeight(Number(event.target.value))}
                    className="h-8 text-xs"
                  />
                </Field>
              </div>
            </details>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setPrompt(studioDefaultPrompt(location, parent))}
                disabled={!!busy || locationBusy}
              >
                Reset to Recipe default
              </Button>
              <Button
                size="sm"
                variant="primary"
                className="ml-auto"
                onClick={generateEstablishing}
                disabled={!!busy || locationBusy || !settingsValid}
              >
                {busy === "render" || rendering
                  ? <><Spinner /> Running…</>
                  : location.image ? "Render again" : "Generate establishing image"}
              </Button>
            </div>
            {!settingsValid && (
              <p className="text-2xs text-danger">
                Prompt, seed, and dimensions must satisfy the visible Recipe limits; dimensions are multiples of 32 and at most {LOCATION_ESTABLISHING_MAX_PIXELS.toLocaleString()} pixels.
              </p>
            )}
            {blockedByUnreceiptedPrompt && (
              <p className="text-2xs text-warm">A preserved legacy/unreceipted prompt marker is active. This exact Recipe lane will not poll or overwrite it.</p>
            )}
          </div>

          <LocationEvidence location={location} projectedRun={projectedRun} />

          {(location.looks?.length ?? 0) > 0 && <LegacyLooksReview location={location} />}

          <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
            <Button size="sm" variant="subtle" onClick={() => fileRef.current?.click()} disabled={!!busy || locationBusy}>
              {busy === "upload" ? <Spinner /> : "↑ Upload an image"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setName(location.name);
                setDescription(location.description);
                setConfig(location.config ?? {});
                setEditing(true);
              }}
              disabled={!!busy || locationBusy}
            >
              Edit record
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto text-danger"
              onClick={del}
              disabled={!!busy || locationBusy || places.length > 0}
              title={places.length > 0 ? `Delete its ${places.length === 1 ? "place" : `${places.length} places`} first.` : undefined}
            >
              Delete
            </Button>
          </div>
          {places.length > 0 && <p className="text-2xs text-muted">A world is deleted after its places.</p>}

          {(error || location.renderError) && (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-2 py-1 text-meta text-danger">
              {error || location.renderError}
            </p>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
              event.target.value = "";
            }}
          />
        </div>
      </div>
  );
}

/**
 * The Recipe's default for this record's prompt slot. A place carries its
 * world's LOOK after its own words, never the world's description, which drew
 * nine of the Vault's ten places as the Vault's own corridor (MEASURED_REFERENCE
 * §8cl). The result is shown in full in the Exact final prompt box, and edited
 * there, never added out of sight.
 */
function studioDefaultPrompt(location: Location, parent: Location | null): string {
  if (parent) {
    try {
      return compilePlaceEstablishingPrompt(location.description, parent.worldLook);
    } catch {
      /* the place's own words do not fit the slot: shown as they are, and refused on Generate */
    }
  }
  return defaultEstablishingPrompt(location.description);
}

/** The place lane's words a reverse is drawn from before its clause, shown before the press; null when they do not fit. */
function reverseWords(location: Location, parent: Location | null): string | null {
  try {
    return locationAnglePlaceWords(location, parent);
  } catch {
    return null;
  }
}

function LegacyLooksReview({ location }: { location: Location }) {
  const looks = location.looks ?? [];

  return (
    <details className={cn(PANEL_2, "px-2.5 py-2")}>
      <summary className="focusable cursor-pointer text-2xs font-semibold uppercase tracking-wider text-muted">
        Legacy lighting looks · review only {looks.length > 0 ? `· ${looks.length} stored` : "· unavailable"}
      </summary>
      <p className="mt-2 text-2xs leading-snug text-muted">
        Existing look records remain readable. Relighting generation is unavailable until an exact, measured Recipe replaces the legacy path.
      </p>
      {looks.length > 0 && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {looks.map((look) => (
            <div key={look.id} className={cn(PANEL_2, "flex gap-2 p-1.5")}>
              <div className="h-14 w-24 shrink-0 overflow-hidden rounded bg-black/40">
                {look.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img data-zoom src={viewUrl(look.image)} alt={look.label} className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full place-items-center text-3xs text-muted">{look.promptId ? "legacy pending" : "no image"}</div>
                )}
              </div>
              <div className="min-w-0">
                <div className="truncate text-2xs font-medium">{look.label}</div>
                <p className="line-clamp-3 text-3xs leading-snug text-muted">{look.description}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </details>
  );
}
