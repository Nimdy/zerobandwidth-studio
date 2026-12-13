"use client";
import { useEffect, useState } from "react";
import { listCharacters } from "@/lib/api-client";
import type { Character } from "@/lib/projects/types";

/**
 * ONE cached load of the character library, shared by every Caster + CastStrip
 * on the page. The old scene pickers each re-fetched on open (4×N round-trips
 * per project); this loads once and hands the same array to all consumers.
 *
 * It used to carry locations and items beside characters. Both lost their last
 * reader with #57, which replaced id-based place and prop attachment with prompt
 * words — so this now fetches one library instead of three on every mount. The
 * location and item LIBRARIES are untouched and still have their own routes and
 * Canvas Studio surfaces; what went is casting BY ID onto a shot.
 *
 * The cache is REACTIVE: `invalidateCastLibraries()` refetches and pushes the fresh
 * arrays to every mounted consumer, so a deleted character (or a new one) updates
 * open pickers live instead of lingering until a hard reload. Call it after any
 * mutation to the global libraries — create / delete / rename.
 */
export interface CastLibraries {
  characters: Character[];
}

let cache: CastLibraries | null = null;
let inflight: Promise<CastLibraries> | null = null;
const listeners = new Set<() => void>();

function fetchLibs(): Promise<CastLibraries> {
  return listCharacters().then((characters) => ({ characters }));
}

function load(): Promise<CastLibraries> {
  if (cache) return Promise.resolve(cache);
  if (!inflight) {
    inflight = fetchLibs()
      .then((l) => (cache = l))
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/**
 * Refetch the libraries and notify every mounted consumer. Fire-and-forget: the
 * current cache stays visible until the fresh data lands, so a slow or failed
 * refetch never blanks an open picker.
 */
export function invalidateCastLibraries(): void {
  fetchLibs()
    .then((l) => {
      cache = l;
      listeners.forEach((notify) => notify());
    })
    .catch(() => {
      /* keep the current cache; the next load()/invalidate retries */
    });
}

const EMPTY: CastLibraries = { characters: [] };

export function useCastLibraries(): CastLibraries & { loading: boolean; refresh: () => Promise<void> } {
  const [libs, setLibs] = useState<CastLibraries | null>(cache);
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    let alive = true;
    // Subscribe so an invalidate from anywhere (a delete in the Studio) refreshes
    // this consumer live — the fix for a deleted cast member lingering in the picker.
    const sync = () => {
      if (alive) {
        setLibs(cache);
        setLoading(false);
      }
    };
    listeners.add(sync);
    if (cache) {
      setLibs(cache);
      setLoading(false);
    } else {
      load()
        .then((l) => alive && (setLibs(l), setLoading(false)))
        .catch(() => alive && setLoading(false));
    }
    return () => {
      alive = false;
      listeners.delete(sync);
    };
  }, []);

  return {
    ...(libs ?? EMPTY),
    loading,
    refresh: async () => {
      invalidateCastLibraries();
    },
  };
}
