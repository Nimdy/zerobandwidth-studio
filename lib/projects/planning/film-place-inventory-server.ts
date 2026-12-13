import "server-only";
import type { ComfyRef, Project } from "@/lib/projects/types";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { currentAcceptedPlanningArtifact, listPlanningArtifactVersions } from "./artifact-store";
import { FILM_ARTIFACT_KINDS } from "./film-types";
import { filmPlanningApplies } from "./film-sources";
import { chosenFilmPitch } from "./film-look-types";
import { parseFilmPlaceV1 } from "./film-design";
import type { PlanningPassContext } from "./registry";
import { planningJsonValue, planningSha, type PlanningArtifact } from "./staleness";
import {
  FILM_PLACE_INVENTORY_INSTRUMENT, filmPlaceInventoryKeySha, filmPlaceInventoryNames, filmPlaceInventoryRef, isFilmPlaceInventoryRef,
  type FilmPlaceInventoryNameV1, type FilmPlaceInventoryReadV1,
} from "./film-place-inventory";
import type { FilmPlaceListingV1 } from "./film-continuity";

/**
 * WHAT A PLACE'S PICTURE SHOWS, LISTED, RECORDED AND WAITED FOR (`film-design-place@7`, 2026-11-22, MEASURED_REFERENCE
 * §8dh). The place reading's pattern (`film-place-reading-server.ts`), for the question that comes before it.
 *
 * WHERE THE LISTING LIVES. One immutable evidence row per listing in `director_ledger` (kind `film-place-inventory`),
 * keyed by exactly what it read: the picture's bytes (sha-256) and the instrument (the measured question, its version
 * and the model). No furniture is in the key: the listing is what names the furniture. A repeat with the same key reuses
 * the listing, whichever Film or place asked; a new picture is a new key, and an old listing is never rewritten. A
 * request row per key (kind `film-place-inventory-request`) is the durable cursor the reader works from: queued, failed
 * with its reason, or done. Neither row carries the Director's evidence marker, so neither appears in the Director's feed.
 *
 * WHERE IT IS ASKED FOR, AND BY WHOM. Never by a GET and never inside a planning pass (a pass holds no reservation, and
 * a render about to load waits on the pass in flight; `film-place-reading-server.ts` says why). The reader's watch,
 * started with the server, requests a listing for each place of the chosen pitch whose linked or bound library picture
 * has none; asking for the place design asks for its picture's listing; and the place reader
 * (`film-place-reading-worker-server.ts`) lists one picture at a time, inside the semantic QA worker's serialized pass,
 * under the same shared reservation the readings and the quality reviews take. The place design records the listing of
 * the picture it binds as an input (`source.place-inventory:<keySha>`) and waits while there is none, with the reason
 * in plain words on the Director's card.
 *
 * This module only reads and writes the rows and says where each place's picture stands; it never calls the model.
 */

const INVENTORY_KIND = "film-place-inventory";
const REQUEST_KIND = "film-place-inventory-request";
const SCHEMA = "film-place-inventory@1";
const REQUEST_SCHEMA = "film-place-inventory-request@1";

/** The identity a listing is recorded under: exactly what it read, and how. */
export interface FilmPlaceInventoryKeyV1 {
  readonly pictureSha256: string;
  readonly instrument: string;
  readonly model: string;
}
export function filmPlaceInventoryKey(pictureSha256: string): { readonly key: FilmPlaceInventoryKeyV1; readonly keySha: string } {
  const key = { pictureSha256, instrument: `${FILM_PLACE_INVENTORY_INSTRUMENT.id}@${FILM_PLACE_INVENTORY_INSTRUMENT.version}`, model: FILM_PLACE_INVENTORY_INSTRUMENT.model };
  return { key, keySha: planningSha(planningJsonValue(key)) };
}

/** One listing, as recorded: the question, the picture and what was sent, the model's words and what code read from them. */
export interface FilmPlaceInventoryRecordV1 {
  readonly schema: typeof SCHEMA;
  readonly key: FilmPlaceInventoryKeyV1;
  readonly prompt: string;
  readonly request: { readonly temperature: number; readonly maxTokens: number };
  readonly picture: { readonly sha256: string; readonly byteLength: number; readonly width: number; readonly height: number };
  readonly sent: { readonly format: "jpeg"; readonly quality: number; readonly sha256: string; readonly byteLength: number; readonly width: number; readonly height: number };
  /** What the server said it was serving, from its model list and from the answer itself. */
  readonly model: { readonly listed: string | null; readonly answered: string | null };
  readonly answer: string;
  /** Why the model stopped ("length" when it ran into its budget, as §8dh's jetty loop did), when the server said. */
  readonly finish: string | null;
  readonly read: FilmPlaceInventoryReadV1;
  readonly durationMs: number;
  readonly readAt: string;
}
interface EvidenceRow { readonly schema: typeof SCHEMA; readonly sha256: string; readonly record: FilmPlaceInventoryRecordV1 }
export interface FilmPlaceInventory { readonly sha256: string; readonly record: FilmPlaceInventoryRecordV1 }

/** Why a request is not done: the reader was unavailable (it is tried again), or the listing itself failed. */
export type FilmPlaceInventoryFailure = "unavailable" | "failed";
export interface FilmPlaceInventoryRequestV1 {
  readonly schema: typeof REQUEST_SCHEMA;
  readonly keySha: string;
  readonly key: FilmPlaceInventoryKeyV1;
  /** The Film and place that first asked, and the library place whose picture it is: for the activity log and the card. */
  readonly projectId: string;
  readonly placeId: string;
  readonly placeName: string;
  readonly locationId: string;
  readonly picture: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number };
  readonly status: "queued" | "failed" | "done";
  readonly attempts: number;
  /** While queued after the reader was unavailable: not before this time. */
  readonly retryAfter: string | null;
  readonly failure: FilmPlaceInventoryFailure | null;
  readonly error: string | null;
  readonly inventorySha256: string | null;
  readonly requestedAt: string;
  readonly updatedAt: string;
}

/* ------------------------------------------------------------------ rows */

const evidenceId = (keySha: string) => `${INVENTORY_KIND}:${keySha}`;
const requestId = (keySha: string) => `${REQUEST_KIND}:${keySha}`;
function parseJson<T>(text: string | null | undefined): T | null { try { return text ? JSON.parse(text) as T : null; } catch { return null; } }
function evidence(row: { action_json: string } | undefined | null): EvidenceRow | null {
  const value = parseJson<EvidenceRow>(row?.action_json);
  return value?.schema === SCHEMA && typeof value.sha256 === "string" && value.record?.schema === SCHEMA && planningSha(planningJsonValue(value.record)) === value.sha256 ? value : null;
}
/** The listing recorded under this key, if any; read-only, so a GET may ask. */
export function filmPlaceInventoryForKey(keySha: string): FilmPlaceInventory | null {
  return evidence(readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND kind = ?").get(evidenceId(keySha), INVENTORY_KIND) as { action_json: string } | undefined));
}
/** The listing with this sha (a recorded input names a listing by its sha). */
export function filmPlaceInventoryBySha(sha256: string): FilmPlaceInventory | null {
  return evidence(readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE kind = ? AND json_extract(action_json, '$.sha256') = ? LIMIT 1").get(INVENTORY_KIND, sha256) as { action_json: string } | undefined));
}
function parseRequest(text: string | null | undefined): FilmPlaceInventoryRequestV1 | null {
  const value = parseJson<FilmPlaceInventoryRequestV1>(text);
  return value?.schema === REQUEST_SCHEMA && typeof value.keySha === "string" ? value : null;
}
export function filmPlaceInventoryRequest(keySha: string): FilmPlaceInventoryRequestV1 | null {
  const row = readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND kind = ?").get(requestId(keySha), REQUEST_KIND) as { action_json: string } | undefined);
  return parseRequest(row?.action_json);
}
/** Every request still queued, oldest first: what the reader works through. */
export function queuedFilmPlaceInventoryRequests(): FilmPlaceInventoryRequestV1[] {
  const rows = readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE kind = ? AND status = 'queued' ORDER BY created_at, id").all(REQUEST_KIND) as { action_json: string }[]) ?? [];
  return rows.flatMap((row) => parseRequest(row.action_json) ?? []);
}
function writeRequest(value: FilmPlaceInventoryRequestV1, insert: boolean): void {
  const db = cockpitDb();
  if (insert) db.prepare(`INSERT OR IGNORE INTO director_ledger (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, '[]', ?, ?, 'design', ?, ?)`).run(requestId(value.keySha), REQUEST_KIND, value.projectId, `List what ${value.placeName}'s picture shows`, JSON.stringify(value), value.status, value.requestedAt, value.updatedAt);
  else db.prepare("UPDATE director_ledger SET action_json = ?, status = ?, updated_at = ? WHERE id = ? AND kind = ?").run(JSON.stringify(value), value.status, value.updatedAt, requestId(value.keySha), REQUEST_KIND);
}
/** Settle a request: the reader's outcome, written to its cursor. */
export function updateFilmPlaceInventoryRequest(value: FilmPlaceInventoryRequestV1): void { writeRequest(value, false); }

/**
 * RECORD A LISTING, ONCE. The row is inserted only if none holds the key, so a listing is never rewritten; the row that
 * is there afterwards is the one returned, and the request is settled to it.
 */
export function recordFilmPlaceInventory(request: FilmPlaceInventoryRequestV1, record: FilmPlaceInventoryRecordV1, now: string): FilmPlaceInventory {
  const sha256 = planningSha(planningJsonValue(record));
  const db = cockpitDb();
  db.prepare(`INSERT OR IGNORE INTO director_ledger (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
    VALUES (?, ?, NULL, ?, NULL, '[]', ?, 'executed', 'design', ?, ?)`).run(evidenceId(request.keySha), INVENTORY_KIND, `What a place's picture shows`, JSON.stringify({ schema: SCHEMA, sha256, record }), now, now);
  const saved = evidence(db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND kind = ?").get(evidenceId(request.keySha), INVENTORY_KIND) as { action_json: string } | undefined);
  if (!saved) throw new Error("The place listing could not be read back after it was recorded.");
  writeRequest({ ...request, status: "done", failure: null, error: null, retryAfter: null, inventorySha256: saved.sha256, updatedAt: now }, false);
  return saved;
}

/**
 * `source.place-inventory:<keySha> -> listing sha` for every recorded listing. A listing is immutable evidence about one
 * picture's bytes, so a version that recorded one stays current on it while its row exists, whichever picture that
 * version is bound to now (`film-place-inventory.ts` says why it is keyed this way).
 */
export function filmPlaceInventorySourceShas(): Map<string, string> {
  const rows = readExistingDirectorLedger((db) => db.prepare("SELECT id, action_json FROM director_ledger WHERE kind = ?").all(INVENTORY_KIND) as { id: string; action_json: string }[]) ?? [];
  const out = new Map<string, string>();
  for (const row of rows) {
    const saved = evidence(row);
    if (saved && row.id.startsWith(`${INVENTORY_KIND}:`)) out.set(filmPlaceInventoryRef(row.id.slice(INVENTORY_KIND.length + 1)), saved.sha256);
  }
  return out;
}

/** The names a recorded listing gives the planner (`filmPlaceInventoryNames`), derived again from its things. */
export function filmPlaceInventoryNamesOf(inventory: FilmPlaceInventory): FilmPlaceInventoryNameV1[] {
  return filmPlaceInventoryNames(inventory.record.read.things, inventory.record.read.refused);
}

/* ------------------------------------------------------------------ where each place's picture stands */

export interface FilmPlaceInventoryPicture { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number }
type Want = Omit<FilmPlaceInventoryRequestV1, "schema" | "status" | "attempts" | "retryAfter" | "failure" | "error" | "inventorySha256" | "requestedAt" | "updatedAt">;
/** One picture a place is linked or bound to, as its listing sees it. */
export type FilmPlaceInventoryState =
  | { readonly state: "listed"; readonly placeId: string; readonly name: string; readonly keySha: string; readonly inventory: FilmPlaceInventory; readonly names: readonly FilmPlaceInventoryNameV1[] }
  | { readonly state: "nothing-listed"; readonly placeId: string; readonly name: string; readonly keySha: string; readonly inventory: FilmPlaceInventory }
  | { readonly state: "listing"; readonly placeId: string; readonly name: string; readonly keySha: string; readonly waiting: string | null; readonly request: FilmPlaceInventoryRequestV1 | null; readonly want: Want }
  | { readonly state: "failed"; readonly placeId: string; readonly name: string; readonly keySha: string; readonly error: string; readonly request: FilmPlaceInventoryRequestV1 };

type Link = { readonly selection: { readonly locationId: string; readonly image: FilmPlaceInventoryPicture | null } };
/** The place's picture's listing as it stands now; null when the place binds no picture (it is designed as before). */
export function filmPlaceInventoryState(project: Pick<Project, "id">, place: { readonly id: string; readonly name: string }, link: Link | null | undefined): FilmPlaceInventoryState | null {
  const image = link?.selection.image;
  if (!link || !image) return null;
  const base = { placeId: place.id, name: place.name };
  const { key, keySha } = filmPlaceInventoryKey(image.sha256);
  const inventory = filmPlaceInventoryForKey(keySha);
  if (inventory) {
    const names = filmPlaceInventoryNamesOf(inventory);
    return names.length ? { ...base, state: "listed", keySha, inventory, names } : { ...base, state: "nothing-listed", keySha, inventory };
  }
  const request = filmPlaceInventoryRequest(keySha);
  if (request?.status === "failed") return { ...base, state: "failed", keySha, error: request.error ?? "the listing failed", request };
  return { ...base, state: "listing", keySha, request, waiting: request?.status === "queued" && request.failure === "unavailable" ? request.error : null,
    want: { keySha, key, projectId: project.id, placeId: place.id, placeName: place.name, locationId: link.selection.locationId, picture: { ref: { ...image.ref }, sha256: image.sha256, byteLength: image.byteLength } } };
}

/** The chosen pitch's place by id, or null. */
function pitchPlace(project: Pick<Project, "id">, placeId: string) {
  const look = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.look, "");
  return (look ? chosenFilmPitch(look.content) : null)?.places.find((place) => place.id === placeId) ?? null;
}

/**
 * THE LISTING A PLACE PASS IS ADMITTED WITH (its stage's `inputs`): `source.place-inventory:<keySha>` for the picture
 * the pass binds (`filmPlaceRevisionLink`: the version it revises, else the chosen pitch's), the listing's sha, or null
 * while there is no usable one; nothing when the pass binds no picture. Imported when asked, like the reading's picture.
 */
export async function filmPlaceInventoryInputs(project: Project, placeId: string, base?: Pick<PlanningArtifact, "content" | "metrics"> | null): Promise<Record<string, string | null>> {
  const place = pitchPlace(project, placeId);
  if (!place) return {};
  const { filmPlaceRevisionLink } = await import("./film-design-server");
  const { filmPlaceHome } = await import("./film-place-home-server");
  const state = filmPlaceInventoryState(project, place, await filmPlaceRevisionLink(project, base, await filmPlaceHome(project, place)));
  return state ? { [filmPlaceInventoryRef(state.keySha)]: state.state === "listed" ? state.inventory.sha256 : null } : {};
}

/**
 * THE LISTING A PLACE PASS RECORDED, for the picture it binds: read by the sha its inputs name, and held to that
 * picture's key. Null when the pass binds no picture or recorded no listing for it (an artist's edit is checked without
 * one, `PLACE-PICTURE-FURNITURE` reading the listing found under the picture's key instead). A recorded sha that can no
 * longer be read, or that read another picture, is a refusal: the names are never taken from anything but what it
 * recorded.
 */
export function recordedFilmPlaceInventory(context: Pick<PlanningPassContext, "inputs">, pictureSha256: string | null | undefined): { readonly inventory: FilmPlaceInventory; readonly names: readonly FilmPlaceInventoryNameV1[] } | null {
  if (!pictureSha256) return null;
  const { keySha } = filmPlaceInventoryKey(pictureSha256), sha = context.inputs[filmPlaceInventoryRef(keySha)];
  if (!sha) return null;
  const inventory = filmPlaceInventoryBySha(sha);
  if (!inventory) throw new Error(`The listing of this place's picture the pass recorded (${sha.slice(0, 12)}) can no longer be read.`);
  if (inventory.record.key.pictureSha256 !== pictureSha256) throw new Error("The listing this place pass recorded is of another picture than the one it binds.");
  return { inventory, names: filmPlaceInventoryNamesOf(inventory) };
}

/**
 * WHAT EACH PLACE'S PICTURE SHOWS, FOR THE CONTINUITY CHECK (CONT-UNSEEN, #254; `continuitySceneFurniture`). For each place
 * read from a picture (`pictures`: place id -> the sha of the picture its reading read), when the place's accepted design
 * recorded a listing (a `source.place-inventory:` input: designed at film-design-place@7, or an artist's draft that kept
 * its base's): the listing of that very picture. That is the listing the design recorded when it is of that picture, else
 * the one recorded under that picture's key (a draft that selected another picture keeps its base's listing), else none.
 *
 * A design that recorded no listing (film-design-place@6 and before, or an artist's locked edit) gives no entry, so its
 * unseen furniture stays its reading's alone, exactly as before: its furniture was written from words, never chosen from
 * a listing's names, and the names compare exactly ("wooden jetty" is not the listing's "dock"). Read-only; a recorded
 * listing that can no longer be read is a refusal, as in `recordedFilmPlaceInventory`.
 */
export function filmPlaceListings(context: Pick<PlanningPassContext, "readInput">, pictures: Readonly<Record<string, string>>): Record<string, FilmPlaceListingV1> {
  const out: Record<string, FilmPlaceListingV1> = {};
  for (const [placeId, pictureSha256] of Object.entries(pictures)) {
    const design = context.readInput(`${FILM_ARTIFACT_KINDS.place}:${placeId}`);
    const recorded = Object.entries(design?.inputs ?? {}).filter(([ref, sha]) => isFilmPlaceInventoryRef(ref) && !!sha).map(([, sha]) => {
      const inventory = filmPlaceInventoryBySha(sha);
      if (!inventory) throw new Error(`The listing of ${placeId}'s picture its design recorded (${sha.slice(0, 12)}) can no longer be read.`);
      return inventory;
    });
    if (!recorded.length) continue;
    const inventory = recorded.find((row) => row.record.key.pictureSha256 === pictureSha256) ?? filmPlaceInventoryForKey(filmPlaceInventoryKey(pictureSha256).keySha);
    if (inventory) out[placeId] = { pictureSha256: inventory.record.key.pictureSha256, names: filmPlaceInventoryNamesOf(inventory).map((row) => row.name) };
  }
  return out;
}

/** The names the listing under a picture's key gives, when there is a listing; read-only. */
export function filmPlaceInventoryNamesForPicture(pictureSha256: string | null | undefined): readonly FilmPlaceInventoryNameV1[] | null {
  if (!pictureSha256) return null;
  const inventory = filmPlaceInventoryForKey(filmPlaceInventoryKey(pictureSha256).keySha);
  return inventory ? filmPlaceInventoryNamesOf(inventory) : null;
}

/**
 * EVERY PICTURE A PLACE OF THE CHOSEN PITCH IS LINKED OR BOUND TO, as its listing stands, through the selection owner
 * (`filmPlaceLibraryLink`): the pitch's link, and the picture of each draft or accepted version that binds one, which a
 * Fix or a Change of that version keeps (`filmPlaceRevisionLink`). With `base`, only what a pass revising it binds.
 */
export async function filmPlaceInventoryStates(project: Project, placeIds?: readonly string[], base?: Pick<PlanningArtifact, "content" | "metrics"> | null): Promise<FilmPlaceInventoryState[]> {
  if (!filmPlanningApplies(project)) return [];
  const look = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.look, "");
  const pitch = look ? chosenFilmPitch(look.content) : null;
  if (!pitch) return [];
  const { filmPlaceLibraryLink, filmPlaceRevisionLink } = await import("./film-design-server");
  const { filmPlaceHome } = await import("./film-place-home-server");
  const out: FilmPlaceInventoryState[] = [], seen = new Set<string>();
  const add = (state: FilmPlaceInventoryState | null) => { if (state && !seen.has(`${state.placeId}|${state.keySha}`)) { seen.add(`${state.placeId}|${state.keySha}`); out.push(state); } };
  for (const place of pitch.places.filter((row) => !placeIds || placeIds.includes(row.id))) {
    if (base !== undefined) { add(filmPlaceInventoryState(project, place, await filmPlaceRevisionLink(project, base, await filmPlaceHome(project, place)))); continue; }
    const home = await filmPlaceHome(project, place), bound = new Set<string>(home ? [home] : []);
    for (const version of listPlanningArtifactVersions(project.id, FILM_ARTIFACT_KINDS.place, place.id)) {
      if (version.status !== "draft" && version.status !== "accepted") continue;
      const read = parseFilmPlaceV1(version.content);
      if (read.ok && read.value.locationId) bound.add(read.value.locationId);
    }
    for (const locationId of bound) add(filmPlaceInventoryState(project, place, await filmPlaceLibraryLink(project, locationId)));
  }
  return out;
}

/**
 * WHY A PLACE DESIGN WAITS, IN PLAIN WORDS, per missing listing ref: "Listing what Lake Jetty's picture shows…" while it
 * is queued or being listed (with why it is waiting when the reader was unavailable), and what to do when it cannot be
 * listed or lists nothing. `key` is the place the stage row or the run is for; `base` the version a run revises.
 * Read-only.
 */
export async function filmPlaceInventoryWords(project: Project, refs: readonly string[], key?: string | null, base?: Pick<PlanningArtifact, "content" | "metrics"> | null): Promise<Record<string, string>> {
  const keyShas = refs.flatMap((ref) => filmPlaceInventoryKeySha(ref) ?? []);
  if (!keyShas.length) return {};
  const states = await filmPlaceInventoryStates(project, key ? [key] : undefined, key ? (base ?? null) : undefined);
  const out: Record<string, string> = {};
  for (const keySha of keyShas) {
    const ref = filmPlaceInventoryRef(keySha), state = states.find((row) => row.keySha === keySha);
    if (!state) continue;
    if (state.state === "listing") out[ref] = `Listing what ${state.name}'s picture shows…${state.waiting ? ` (waiting: ${state.waiting}; it is tried again in a few minutes)` : ""}`;
    if (state.state === "failed") out[ref] = `${state.name}'s picture could not be listed (${state.error}); designing ${state.name} again lists it again`;
    if (state.state === "nothing-listed") out[ref] = `${state.name}'s picture shows nothing a person could stand at, sit on or walk along, so it has no furniture to choose from: draw its picture again, or choose another location`;
  }
  return out;
}

/**
 * WHETHER DESIGNING AGAIN WOULD LIST AGAIN: true when one of these missing listing refs is a listing that failed. Designing
 * the place queues a failed listing once more (`requestFilmPlaceInventories` with `again`), so the step offers that press.
 * Read-only.
 */
export async function filmPlaceInventoryFailed(project: Project, refs: readonly string[], key?: string | null): Promise<boolean> {
  const keyShas = new Set(refs.flatMap((ref) => filmPlaceInventoryKeySha(ref) ?? []));
  if (!keyShas.size) return false;
  return (await filmPlaceInventoryStates(project, key ? [key] : undefined)).some((state) => keyShas.has(state.keySha) && state.state === "failed");
}

/**
 * ASK FOR LISTINGS: a request for each picture a place of the chosen pitch is linked or bound to (or, with `base`, the
 * one a pass revising it binds) that has no listing and no request, queued for the reader. `again` also queues a failed
 * request once more (the artist asked for the place design). Writes only request rows; the reader is woken by its
 * watch. Returns how many it queued.
 */
export async function requestFilmPlaceInventories(project: Project, placeIds: readonly string[] | undefined, options: { readonly again?: boolean; readonly base?: Pick<PlanningArtifact, "content" | "metrics"> | null; readonly now?: () => Date } = {}): Promise<number> {
  const now = (options.now ?? (() => new Date()))().toISOString();
  let queued = 0;
  const done = new Set<string>();
  for (const state of await filmPlaceInventoryStates(project, placeIds, options.base)) {
    if (done.has(state.keySha)) continue;
    if (state.state === "failed" && options.again) {
      writeRequest({ ...state.request, status: "queued", failure: null, error: null, retryAfter: null, updatedAt: now }, false);
      done.add(state.keySha); queued += 1;
    }
    if (state.state === "listing" && !state.request) {
      writeRequest({ schema: REQUEST_SCHEMA, ...state.want, status: "queued", attempts: 0, retryAfter: null, failure: null, error: null, inventorySha256: null, requestedAt: now, updatedAt: now }, true);
      done.add(state.keySha); queued += 1;
    }
  }
  return queued;
}
