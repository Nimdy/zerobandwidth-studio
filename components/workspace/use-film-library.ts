"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { patchProject } from "@/lib/api-client";
import type { Character, ComfyRef, Location, Project } from "@/lib/projects/types";

/**
 * The artist's own picks for this film: library places and people the Director must use (`Project.filmLibrary`), and
 * the swaps and removals the artist made to anything the film uses (`overrides`: a record's id to its replacement's id,
 * or null for "removed from this film"). The adopted story and the picks themselves are never rewritten by a change.
 */
export interface FilmLibraryOverridesView { readonly locations?: Readonly<Record<string, string | null>>; readonly characters?: Readonly<Record<string, string | null>> }
export interface FilmLibraryPicks { readonly locationIds: readonly string[]; readonly characterIds: readonly string[]; readonly overrides?: FilmLibraryOverridesView }
export interface FilmLibraryColour { readonly name: string; readonly hex: string; readonly share: number }
export interface FilmLibraryLocation {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly parentId: string | null;
  readonly worldName: string | null;
  readonly image: ComfyRef | null;
  /** "adopted": the Director took it from the story; "picked": the artist added it here. */
  readonly source: "adopted" | "picked";
  /** Measured from the location's own image (never written by a model): "from your location". */
  readonly palette: readonly FilmLibraryColour[];
  /** The record this one was swapped in for, when it was. */
  readonly replaces?: string;
}
export interface FilmLibraryCharacter { readonly id: string; readonly name: string; readonly image: ComfyRef | null; readonly source: "adopted" | "picked"; readonly replaces?: string }
/** One swap or removal the artist made, by name: what it was, and what plays it now (null: removed). */
export interface FilmLibraryChangeView {
  readonly kind: "character" | "location";
  readonly id: string;
  readonly name: string;
  readonly source: "adopted" | "picked";
  readonly to: string | null;
  readonly toName: string | null;
}
export interface FilmLibraryReading {
  readonly locations: readonly FilmLibraryLocation[];
  readonly characters: readonly FilmLibraryCharacter[];
  /** The swaps and removals applied, so the screen can say them and undo them. */
  readonly changed: readonly FilmLibraryChangeView[];
  /** True when the studio's resolver answered (adopted entries and measured palettes); false when only the picks are known. */
  readonly resolved: boolean;
}

const LIBRARY_ID = /^[A-Za-z0-9_-]{1,128}$/;
function overridesOf(raw: unknown): { locations: Record<string, string | null>; characters: Record<string, string | null> } {
  const read = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([id, to]) => LIBRARY_ID.test(id) && (to === null || (typeof to === "string" && LIBRARY_ID.test(to) && to !== id)))) as Record<string, string | null>;
  };
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return { locations: read(row.locations), characters: read(row.characters) };
}

export function filmLibraryPicks(project: Project): FilmLibraryPicks {
  const raw = (project as Project & { filmLibrary?: unknown }).filmLibrary;
  const ids = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0) : []);
  if (!raw || typeof raw !== "object") return { locationIds: [], characterIds: [] };
  const row = raw as Record<string, unknown>;
  const overrides = overridesOf(row.overrides);
  const changed = Object.keys(overrides.locations).length > 0 || Object.keys(overrides.characters).length > 0;
  return { locationIds: [...new Set(ids(row.locationIds))], characterIds: [...new Set(ids(row.characterIds))], ...(changed ? { overrides } : {}) };
}

/** Which overrides map a kind of record: the PATCH's own field names. */
const OVERRIDE_FIELD = { locationIds: "locations", characterIds: "characters" } as const;
export type FilmLibraryKind = keyof typeof OVERRIDE_FIELD;

/**
 * THE FILM'S LIBRARY WITH ONE CHANGE MADE, as the PATCH stores it. A change is always by the record the film uses as
 * stored (a replacement is changed through what it replaced), so the story's binding and the picks never move:
 *   - `to` a library id: swap for it; null: remove from this film (a pick stays listed, marked removed, so a look that
 *     never used it stays current; adding it again lifts the removal);
 *   - `undo`: the change is taken back.
 * Empty overrides are written as none, so a film that changed nothing stores exactly what it always did.
 */
export function filmLibraryWithChange(picks: FilmLibraryPicks, kind: FilmLibraryKind, id: string, change: { readonly to: string | null } | "undo"): FilmLibraryPicks {
  const field = OVERRIDE_FIELD[kind];
  const overrides = { locations: { ...(picks.overrides?.locations ?? {}) }, characters: { ...(picks.overrides?.characters ?? {}) } };
  if (change === "undo") delete overrides[field][id];
  else overrides[field][id] = change.to;
  const changed = Object.keys(overrides.locations).length > 0 || Object.keys(overrides.characters).length > 0;
  return { locationIds: [...picks.locationIds], characterIds: [...picks.characterIds], ...(changed ? { overrides: {
    ...(Object.keys(overrides.locations).length ? { locations: overrides.locations } : {}),
    ...(Object.keys(overrides.characters).length ? { characters: overrides.characters } : {}),
  } } : {}) };
}

/** Picks to add: a record the artist removed from this film is put back by lifting its removal, never listed twice. */
export function filmLibraryWithAdded(picks: FilmLibraryPicks, adding: { readonly locationIds: readonly string[]; readonly characterIds: readonly string[] }): FilmLibraryPicks {
  let next: FilmLibraryPicks = picks;
  const append: { locationIds: string[]; characterIds: string[] } = { locationIds: [], characterIds: [] };
  for (const kind of ["locationIds", "characterIds"] as const) {
    for (const id of adding[kind]) {
      if (next.overrides?.[OVERRIDE_FIELD[kind]]?.[id] === null) next = filmLibraryWithChange(next, kind, id, "undo");
      else if (!next[kind].includes(id)) append[kind].push(id);
    }
  }
  return { ...next, locationIds: [...next.locationIds, ...append.locationIds], characterIds: [...next.characterIds, ...append.characterIds] };
}

const ref = (value: unknown): ComfyRef | null => (value && typeof value === "object" && typeof (value as ComfyRef).filename === "string" ? value as ComfyRef : null);
const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);
const source = (value: unknown): "adopted" | "picked" => (value === "adopted" ? "adopted" : "picked");

/**
 * THE ONE PLACE THE FILM'S LIBRARY IS READ FROM THE STUDIO (2026-11-16). The resolver answers which library places and
 * people this film uses, adopted from the story or picked by the artist, with each place's colours measured from its
 * own image, and the swaps and removals applied. A studio without the resolver answers 404, and the screen then shows
 * the artist's picks from the library it already holds. The route is named here only.
 */
export async function fetchFilmLibrary(projectId: string): Promise<Omit<FilmLibraryReading, "resolved"> | null> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/film-library`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The film's library could not be read (${res.status}).`);
  const body = await res.json() as { locations?: unknown; characters?: unknown; changed?: unknown };
  const rows = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object") : []);
  return {
    locations: rows(body.locations).flatMap((row) => {
      const id = str(row.id), name = str(row.name);
      if (!id || !name) return [];
      const palette = rows(row.palette).flatMap((colour) => {
        const hex = typeof colour.hex === "string" && /^#[0-9a-f]{3,8}$/i.test(colour.hex) ? colour.hex : null;
        return hex ? [{ name: str(colour.name) ?? hex, hex, share: typeof colour.share === "number" && Number.isFinite(colour.share) ? colour.share : 0 }] : [];
      });
      const replaces = str(row.replaces);
      return [{ id, name, description: str(row.description) ?? "", parentId: str(row.parentId), worldName: str(row.worldName), image: ref(row.image), source: source(row.source), palette, ...(replaces ? { replaces } : {}) }];
    }),
    characters: rows(body.characters).flatMap((row) => {
      const id = str(row.id), name = str(row.name), replaces = str(row.replaces);
      return id && name ? [{ id, name, image: ref(row.image), source: source(row.source), ...(replaces ? { replaces } : {}) }] : [];
    }),
    changed: rows(body.changed).flatMap((row) => {
      const id = str(row.id), kind = row.kind === "character" || row.kind === "location" ? row.kind : null;
      return id && kind ? [{ kind, id, name: str(row.name) ?? id, source: source(row.source), to: str(row.to), toName: str(row.toName) }] : [];
    }),
  };
}

/** Writes the artist's picks (and their swaps and removals) through the project's own PATCH. Nothing runs. */
export async function saveFilmLibraryPicks(projectId: string, picks: FilmLibraryPicks): Promise<Project> {
  const changed = !!picks.overrides && (Object.keys(picks.overrides.locations ?? {}).length > 0 || Object.keys(picks.overrides.characters ?? {}).length > 0);
  const filmLibrary = { locationIds: [...new Set(picks.locationIds)], characterIds: [...new Set(picks.characterIds)], ...(changed ? { overrides: picks.overrides } : {}) };
  return patchProject(projectId, { filmLibrary: filmLibrary as Project["filmLibrary"] });
}

/** The picks alone, read against the library the page already holds: what a studio without the resolver can say. */
export function localFilmLibrary(picks: FilmLibraryPicks, locations: readonly Location[], characters: readonly Character[]): FilmLibraryReading {
  const overrides = overridesOf(picks.overrides);
  const changed: FilmLibraryChangeView[] = [];
  const resolve = (kind: "character" | "location", ids: readonly string[], map: Record<string, string | null>, name: (id: string) => string | null) => ids.flatMap((id): { id: string; replaces?: string }[] => {
    if (!Object.hasOwn(map, id)) return [{ id }];
    changed.push({ kind, id, name: name(id) ?? id, source: "picked", to: map[id], toName: map[id] ? name(map[id]!) : null });
    return map[id] ? [{ id: map[id]!, replaces: id }] : [];
  });
  return {
    resolved: false,
    locations: resolve("location", picks.locationIds, overrides.locations, (id) => locations.find((entry) => entry.id === id)?.name ?? null).flatMap(({ id, replaces }) => {
      const place = locations.find((entry) => entry.id === id);
      if (!place) return [];
      const world = place.parentId ? locations.find((entry) => entry.id === place.parentId) ?? null : null;
      return [{ id, name: place.name, description: place.description, parentId: place.parentId ?? null, worldName: world?.name ?? null, image: place.image, source: "picked" as const, palette: [], ...(replaces ? { replaces } : {}) }];
    }),
    characters: resolve("character", picks.characterIds, overrides.characters, (id) => characters.find((entry) => entry.id === id)?.name ?? null).flatMap(({ id, replaces }) => {
      const person = characters.find((entry) => entry.id === id);
      return person ? [{ id, name: person.name, image: person.image ?? null, source: "picked" as const, ...(replaces ? { replaces } : {}) }] : [];
    }),
    changed,
  };
}

/** The film's library, read again whenever the project moves (a pick saved, a story adopted). */
export function useFilmLibrary(project: Project, locations: readonly Location[], characters: readonly Character[], enabled: boolean) {
  const scope = JSON.stringify([project.id, project.updatedAt, enabled]);
  const current = useRef(scope); current.current = scope;
  const [snapshot, setSnapshot] = useState<{ scope: string; remote: Omit<FilmLibraryReading, "resolved"> | null; error: string | null } | null>(null);
  const read = useCallback(async () => {
    if (!enabled) return;
    const at = scope;
    try {
      const remote = await fetchFilmLibrary(project.id);
      if (current.current === at) setSnapshot({ scope: at, remote, error: null });
    } catch (cause) {
      if (current.current === at) setSnapshot({ scope: at, remote: null, error: cause instanceof Error ? cause.message : "The film's library could not be read." });
    }
  }, [enabled, project.id, scope]);
  const readRef = useRef(read); readRef.current = read;
  useEffect(() => { void readRef.current(); }, [scope]);
  const visible = snapshot?.scope === scope ? snapshot : null;
  const picks = filmLibraryPicks(project);
  const reading: FilmLibraryReading = visible?.remote ? { ...visible.remote, resolved: true } : localFilmLibrary(picks, locations, characters);
  return { reading, picks, error: visible?.error ?? null, refresh: read };
}
