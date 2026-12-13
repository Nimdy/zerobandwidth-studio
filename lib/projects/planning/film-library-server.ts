import "server-only";
import { promises as fs } from "node:fs";
import sharp from "sharp";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { listCharacters } from "@/lib/projects/character-store";
import { listLocations } from "@/lib/projects/location-store";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef, FilmLibraryPicks, Project } from "@/lib/projects/types";
import type { PlanningPassContext } from "./registry";
import { FILM_LIBRARY_PALETTE_METHOD, measureNamedPalette, type FilmLibraryMeasuredPalette } from "./film-library-palette";
import { FILM_LIBRARY_REF, filmLibraryOverrideInputs, filmLibraryOverrides, filmLibraryOverridesError, filmLibraryPicks, filmLibraryPlanningDigest, filmLibrarySelection,
  type FilmLibraryAdoptedBindings, type FilmLibrarySelectionV1 } from "./film-library";
import { currentFilmAdoptedDesigns, FilmAdoptedDesignSourceError } from "./film-adopted-design-source-server";
import { isLibraryOverrideRef } from "./library-scope";
import { planningJsonValue, planningSha } from "./staleness";

/**
 * The server half of the film's library: reads the location and character
 * libraries through their own stores, measures each selected place's picture
 * once per exact image (cached by its content hash), and records the picks'
 * digest the Film look is held to. Reads only; nothing here writes a record.
 */

interface PaletteCache {
  /** Measured palettes by the image's SHA-256: a re-uploaded identical picture is measured once. */
  readonly bySha: Map<string, readonly import("./film-library-palette").FilmLibraryMeasuredColour[]>;
  /** The SHA of a file by its path and stat, so an unchanged file is not hashed again on every read. */
  readonly byStat: Map<string, string>;
}
const CACHE_LIMIT = 512;
const globalCache = globalThis as typeof globalThis & { __zbFilmLibraryPalettes?: PaletteCache };
function cache(): PaletteCache {
  globalCache.__zbFilmLibraryPalettes ??= { bySha: new Map(), byStat: new Map() };
  return globalCache.__zbFilmLibraryPalettes;
}
function remember<K, V>(map: Map<K, V>, key: K, value: V): void {
  map.delete(key); map.set(key, value);
  while (map.size > CACHE_LIMIT) map.delete(map.keys().next().value as K);
}

async function statKey(ref: ComfyRef): Promise<string | null> {
  try {
    const file = refToPath(ref), stat = await fs.stat(file);
    return `${file}\0${stat.size}\0${stat.mtimeMs}\0${stat.ino}`;
  } catch { return null; }
}

/** The measured colours of exact image bytes (sharp: longest side `FILM_LIBRARY_PALETTE_METHOD.side`, alpha kept for the opacity test). */
export async function measureImageBytesPalette(bytes: Uint8Array): Promise<readonly import("./film-library-palette").FilmLibraryMeasuredColour[]> {
  const side = FILM_LIBRARY_PALETTE_METHOD.side;
  const { data, info } = await sharp(bytes).resize(side, side, { fit: "inside", withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return measureNamedPalette(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), info.channels);
}

/**
 * One library picture's measured palette, or null when it has no readable
 * image. Cached by the image's SHA-256, so it is measured once per exact
 * picture; a changed file has a new hash and is measured again.
 */
export async function measureLibraryImagePalette(ref: ComfyRef | null): Promise<FilmLibraryMeasuredPalette | null> {
  if (!ref) return null;
  const store = cache();
  try {
    const key = await statKey(ref);
    let sha = key ? store.byStat.get(key) : undefined;
    let identity: { sha256: string; byteLength: number } | null = null;
    if (!sha) { identity = await identifyLocalArtifact(ref); sha = identity.sha256; if (key) remember(store.byStat, key, sha); }
    let colours = store.bySha.get(sha);
    if (!colours) {
      identity ??= await identifyLocalArtifact(ref);
      if (identity.sha256 !== sha) { store.byStat.clear(); sha = identity.sha256; }
      const exact = await readExactLocalArtifactBytes(ref, identity);
      colours = await measureImageBytesPalette(exact.bytes);
      remember(store.bySha, sha, colours);
    }
    return { method: "measured", rule: FILM_LIBRARY_PALETTE_METHOD.id, imageSha256: sha, colours };
  } catch {
    // An unreadable or undecodable picture has no measurement; it is never guessed.
    return null;
  }
}

/** Every requested pick names a record in the library now; the refusal names what is missing. */
export class FilmLibraryPickError extends Error {
  readonly status = 400;
  constructor(message: string) { super(message); this.name = "FilmLibraryPickError"; }
}
export async function assertFilmLibraryPicksExist(picks: FilmLibraryPicks): Promise<void> {
  const [locations, characters] = await Promise.all([
    picks.locationIds.length ? listLocations() : Promise.resolve([]),
    picks.characterIds.length ? listCharacters() : Promise.resolve([]),
  ]);
  const locationIds = new Set(locations.map((row) => row.id)), characterIds = new Set(characters.map((row) => row.id));
  const missingPlaces = picks.locationIds.filter((id) => !locationIds.has(id)), missingPeople = picks.characterIds.filter((id) => !characterIds.has(id));
  if (missingPlaces.length || missingPeople.length) {
    throw new FilmLibraryPickError([
      missingPlaces.length ? `No library location has the id ${missingPlaces.join(", ")}.` : "",
      missingPeople.length ? `No library character has the id ${missingPeople.join(", ")}.` : "",
    ].filter(Boolean).join(" ") + " Nothing was saved.");
  }
}

/**
 * THE FILM'S SWAPS AND REMOVALS NAME WHAT IS IN IT (`filmLibraryOverridesError`):
 * read against the adopted story's bindings and the library as they are now,
 * before anything is written. A story whose bindings cannot be read refuses a
 * change to anything but the picks, rather than guessing what it bound.
 */
export async function assertFilmLibraryOverridesValid(project: Project, picks: FilmLibraryPicks): Promise<void> {
  const overrides = filmLibraryOverrides({ filmLibrary: picks });
  if (!Object.keys(overrides.locations).length && !Object.keys(overrides.characters).length) return;
  const { adopted, adoptedError } = await adoptedBindings(project);
  const [locations, characters] = await Promise.all([listLocations(), listCharacters()]);
  const problem = filmLibraryOverridesError(picks, adopted, { locationIds: new Set(locations.map((row) => row.id)), characterIds: new Set(characters.map((row) => row.id)) });
  if (problem) throw new FilmLibraryPickError(adoptedError && /not in this film/.test(problem) ? `${problem} ${adoptedError}` : problem);
}

/** The adopted story's library bindings now, or the reason they cannot be read. */
async function adoptedBindings(project: Project): Promise<{ readonly adopted: FilmLibraryAdoptedBindings | null; readonly adoptedError: string | null }> {
  try {
    const designs = await currentFilmAdoptedDesigns(project);
    return { adopted: designs ? { characters: designs.characters, locations: designs.locations } : null, adoptedError: null };
  } catch (error) {
    if (!(error instanceof FilmAdoptedDesignSourceError)) throw error;
    return { adopted: null, adoptedError: error.message };
  }
}

/**
 * The film's library as it is now: the resolver's union with every selected
 * place's picture measured. `adopted` may be supplied by a caller that already
 * read the recorded adopted designs; otherwise they are read here, and a
 * binding that cannot be read is reported, never guessed.
 */
export async function readFilmLibrarySelection(project: Project, options: { readonly adopted?: FilmLibraryAdoptedBindings | null; readonly picksOnly?: boolean } = {}): Promise<{
  /** The film's library with its swaps and removals applied: what the screen shows and a pass plans from. */
  readonly selection: FilmLibrarySelectionV1;
  /** The union as stored, without them: what the picks digest records. */
  readonly stored: FilmLibrarySelectionV1;
  readonly adoptedError: string | null;
}> {
  const read = options.picksOnly ? { adopted: null, adoptedError: null } : options.adopted !== undefined ? { adopted: options.adopted, adoptedError: null } : await adoptedBindings(project);
  const [locations, characters] = await Promise.all([listLocations(), listCharacters()]);
  const palettes = new Map<string, FilmLibraryMeasuredPalette | null>();
  for (const overrides of [true, false]) {
    for (const entry of filmLibrarySelection(project, { locations, characters }, read.adopted, undefined, { overrides }).locations) {
      if (!palettes.has(entry.id)) palettes.set(entry.id, await measureLibraryImagePalette(entry.image));
    }
  }
  return { selection: filmLibrarySelection(project, { locations, characters }, read.adopted, palettes),
    stored: filmLibrarySelection(project, { locations, characters }, read.adopted, palettes, { overrides: false }), adoptedError: read.adoptedError };
}

/** The sha of the picks' digest now: what the Film look records as `source.library-picks:`. A swap or removal leaves it as it was. */
export async function filmLibrarySourceSha(project: Project): Promise<string> {
  const empty = filmLibraryPicks(project);
  if (!empty.locationIds.length && !empty.characterIds.length) {
    return planningSha(planningJsonValue(filmLibraryPlanningDigest(filmLibrarySelection(project, { locations: [], characters: [] }, null, undefined, { overrides: false }))));
  }
  const { stored } = await readFilmLibrarySelection(project, { picksOnly: true });
  return planningSha(planningJsonValue(filmLibraryPlanningDigest(stored)));
}

/**
 * Each swap or removal's recorded input now (`filmLibraryOverrideInputs`), by
 * ref; empty when the film changed nothing. Reads the adopted bindings, so a
 * swapped adopted record's replacement is measured like a pick.
 */
export async function filmLibraryOverrideShas(project: Project, selection?: FilmLibrarySelectionV1): Promise<Map<string, string>> {
  const overrides = filmLibraryOverrides(project);
  if (!Object.keys(overrides.locations).length && !Object.keys(overrides.characters).length) return new Map();
  const resolved = selection ?? (await readFilmLibrarySelection(project)).selection;
  return new Map(filmLibraryOverrideInputs(resolved).map((entry) => [entry.ref, planningSha(planningJsonValue(entry.digest))]));
}

/**
 * The film's library a pass reads, held to what it recorded: the picks digest
 * (a pick added, removed or re-pictured after admission) and every swap or
 * removal, exactly (one made, undone or re-pictured after admission). Either
 * refuses the pass rather than letting it plan from a library it did not record.
 */
export async function recordedFilmLibrary(context: PlanningPassContext, adopted: FilmLibraryAdoptedBindings | null): Promise<FilmLibrarySelectionV1> {
  const { selection, stored } = await readFilmLibrarySelection(context.project, { adopted });
  const sha = planningSha(planningJsonValue(filmLibraryPlanningDigest(stored)));
  if (context.inputs[FILM_LIBRARY_REF] !== sha) {
    throw new Error("The film's library picks changed after this pass was admitted, so its recorded source is no longer what it would read. Run it again.");
  }
  await recordedFilmLibraryOverrides(context, selection);
  return selection;
}

/** The swaps and removals a pass recorded are exactly the film's now, or the pass refuses. */
export async function recordedFilmLibraryOverrides(context: PlanningPassContext, selection?: FilmLibrarySelectionV1): Promise<void> {
  const current = await filmLibraryOverrideShas(context.project, selection);
  const recorded = Object.entries(context.inputs).filter(([ref]) => isLibraryOverrideRef(ref));
  if (recorded.length !== current.size || recorded.some(([ref, value]) => current.get(ref) !== value)) {
    throw new Error("The film's swaps or removals changed after this pass was admitted, so its recorded source is no longer what it would read. Run it again.");
  }
}
