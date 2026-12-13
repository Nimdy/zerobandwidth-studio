import "server-only";
import type { ComfyRef, Project } from "@/lib/projects/types";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { currentAcceptedPlanningArtifact } from "./artifact-store";
import { FILM_ARTIFACT_KINDS } from "./film-types";
import { filmPlanningApplies } from "./film-sources";
import { chosenFilmPitch } from "./film-look-types";
import { parseFilmPlaceV1, type FilmPlaceV1 } from "./film-design";
import { parseFilmScenePlanV1 } from "./film-plan";
import type { PlanningPassContext } from "./registry";
import { planningJsonValue, planningSha } from "./staleness";
import {
  FILM_PLACE_READING_INSTRUMENT, filmPlaceLayout, filmPlaceReadingPlaceId, filmPlaceReadingRef, isFilmPlaceReadingRef,
  type FilmPlaceBox, type FilmPlaceGroundingV1, type FilmPlaceMeasureV1,
} from "./film-place-reading";

/**
 * A PLACE'S PICTURE, READ, RECORDED AND WAITED FOR (`film-blocking@2`, 2026-11-19, MEASURED_REFERENCE §8cu).
 *
 * WHERE THE READING LIVES. One immutable evidence row per reading in `director_ledger` (kind `film-place-reading`),
 * keyed by exactly what it read: the picture's bytes (sha-256), the place's furniture list (its sha), and the
 * instrument (the measured prompt, its version and the model). A repeat with the same key reuses the reading, whichever
 * Film asked; a new picture or new furniture is a new key and a new reading, and an old reading is never rewritten. A
 * request row per key (kind `film-place-reading-request`) is the durable cursor the reader works from: queued, failed
 * with its reason, or done. This is the quality review's pattern (an immutable evidence row and a request cursor,
 * `lib/director/quality-review-server.ts`). Neither row carries the Director's evidence marker, so neither appears in
 * the Director's feed.
 *
 * WHERE IT IS ASKED FOR, AND BY WHOM. Never by a GET and never inside a planning pass. A pass holds no reservation (the
 * planning runner "waits outside the ledger it only reads"), but a still or a clip that is about to load holds the
 * shared slot while it waits up to 30 minutes for the pass in flight to finish (`releasePlannerForRender`), so a pass
 * that waited for the slot to ask the vision model would wait on a render that waits on it. So the reading happens
 * before: the watch started with the server (`film-place-reading-worker-server.ts`) requests a reading for every
 * accepted Film place whose kept wide picture and furniture have none, and the semantic QA worker -- the vision model's
 * existing serialized owner -- reads one at a time under the same shared reservation the Director's quality reviews take
 * (`withDirectHeavyGpu`). The blocking records each place's reading as an input (`source.film-place-reading:<placeId>`)
 * and waits while one is missing, with the reason in plain words on the Director's card.
 *
 * This module only reads and writes the rows and says where each place stands; it never calls the model.
 */

const READING_KIND = "film-place-reading";
const REQUEST_KIND = "film-place-reading-request";
const SCHEMA = "film-place-reading@1";
const REQUEST_SCHEMA = "film-place-reading-request@1";

/** The identity a reading is recorded under: exactly what it read, and how. */
export interface FilmPlaceReadingKeyV1 {
  readonly pictureSha256: string;
  readonly marksSha256: string;
  readonly instrument: string;
  readonly model: string;
}
export function filmPlaceReadingKey(pictureSha256: string, marks: readonly string[]): { readonly key: FilmPlaceReadingKeyV1; readonly keySha: string } {
  const key = { pictureSha256, marksSha256: planningSha(planningJsonValue([...marks])), instrument: `${FILM_PLACE_READING_INSTRUMENT.id}@${FILM_PLACE_READING_INSTRUMENT.version}`, model: FILM_PLACE_READING_INSTRUMENT.model };
  return { key, keySha: planningSha(planningJsonValue(key)) };
}

/** One reading, as recorded: the question, the picture and what was sent, the model's words and what code read from them. */
export interface FilmPlaceReadingRecordV1 {
  readonly schema: typeof SCHEMA;
  readonly key: FilmPlaceReadingKeyV1;
  readonly marks: readonly string[];
  readonly prompt: string;
  readonly request: { readonly temperature: number; readonly maxTokens: number };
  readonly picture: { readonly sha256: string; readonly byteLength: number; readonly width: number; readonly height: number };
  readonly sent: { readonly format: "jpeg"; readonly quality: number; readonly sha256: string; readonly byteLength: number; readonly width: number; readonly height: number };
  /** What the server said it was serving, from its model list and from the answer itself. */
  readonly model: { readonly listed: string | null; readonly answered: string | null };
  readonly answer: string;
  /**
   * Only when the first answer ran into its budget (§8dy): that budget, and each follow-up question about the marks the
   * cut answer never reached, with its words and whether it was cut too. `read` holds every answer's boxes together.
   * Absent on a reading answered in one go, so those records are unchanged.
   */
  readonly cut?: { readonly maxTokens: number; readonly followUps: readonly { readonly marks: readonly string[]; readonly prompt: string; readonly answer: string; readonly cut: boolean }[] };
  readonly read: FilmPlaceGroundingV1;
  readonly durationMs: number;
  readonly readAt: string;
}
interface EvidenceRow { readonly schema: typeof SCHEMA; readonly sha256: string; readonly record: FilmPlaceReadingRecordV1 }

/** Why a request is not done: the reader was unavailable (it is tried again), or the reading itself failed. */
export type FilmPlaceReadingFailure = "unavailable" | "failed";
export interface FilmPlaceReadingRequestV1 {
  readonly schema: typeof REQUEST_SCHEMA;
  readonly keySha: string;
  readonly key: FilmPlaceReadingKeyV1;
  readonly projectId: string;
  readonly placeId: string;
  readonly placeName: string;
  readonly locationId: string;
  readonly picture: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number };
  readonly marks: readonly string[];
  readonly status: "queued" | "failed" | "done";
  readonly attempts: number;
  /** While queued after the reader was unavailable: not before this time. */
  readonly retryAfter: string | null;
  readonly failure: FilmPlaceReadingFailure | null;
  readonly error: string | null;
  readonly readingSha256: string | null;
  readonly requestedAt: string;
  readonly updatedAt: string;
}

/* ------------------------------------------------------------------ rows */

const evidenceId = (keySha: string) => `${READING_KIND}:${keySha}`;
const requestId = (keySha: string) => `${REQUEST_KIND}:${keySha}`;
function parseJson<T>(text: string | null | undefined): T | null { try { return text ? JSON.parse(text) as T : null; } catch { return null; } }
function evidence(row: { action_json: string } | undefined | null): EvidenceRow | null {
  const value = parseJson<EvidenceRow>(row?.action_json);
  return value?.schema === SCHEMA && typeof value.sha256 === "string" && value.record?.schema === SCHEMA && planningSha(planningJsonValue(value.record)) === value.sha256 ? value : null;
}
/** The reading recorded under this key, if any; read-only, so a GET may ask. */
export function filmPlaceReadingForKey(keySha: string): { readonly sha256: string; readonly record: FilmPlaceReadingRecordV1 } | null {
  return evidence(readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND kind = ?").get(evidenceId(keySha), READING_KIND) as { action_json: string } | undefined));
}
/** The reading with this sha (a recorded input names a reading by its sha). */
export function filmPlaceReadingBySha(sha256: string): { readonly sha256: string; readonly record: FilmPlaceReadingRecordV1 } | null {
  return evidence(readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE kind = ? AND json_extract(action_json, '$.sha256') = ? LIMIT 1").get(READING_KIND, sha256) as { action_json: string } | undefined));
}
function parseRequest(text: string | null | undefined): FilmPlaceReadingRequestV1 | null {
  const value = parseJson<FilmPlaceReadingRequestV1>(text);
  return value?.schema === REQUEST_SCHEMA && typeof value.keySha === "string" ? value : null;
}
export function filmPlaceReadingRequest(keySha: string): FilmPlaceReadingRequestV1 | null {
  const row = readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND kind = ?").get(requestId(keySha), REQUEST_KIND) as { action_json: string } | undefined);
  return parseRequest(row?.action_json);
}
/** Every request still queued, oldest first: what the reader works through. */
export function queuedFilmPlaceReadingRequests(): FilmPlaceReadingRequestV1[] {
  const rows = readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE kind = ? AND status = 'queued' ORDER BY created_at, id").all(REQUEST_KIND) as { action_json: string }[]) ?? [];
  return rows.flatMap((row) => parseRequest(row.action_json) ?? []);
}
function writeRequest(value: FilmPlaceReadingRequestV1, insert: boolean): void {
  const db = cockpitDb();
  if (insert) db.prepare(`INSERT OR IGNORE INTO director_ledger (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, '[]', ?, ?, 'design', ?, ?)`).run(requestId(value.keySha), REQUEST_KIND, value.projectId, `Read where things stand in ${value.placeName}`, JSON.stringify(value), value.status, value.requestedAt, value.updatedAt);
  else db.prepare("UPDATE director_ledger SET action_json = ?, status = ?, updated_at = ? WHERE id = ? AND kind = ?").run(JSON.stringify(value), value.status, value.updatedAt, requestId(value.keySha), REQUEST_KIND);
}
/** Settle a request: the reader's outcome, written to its cursor. */
export function updateFilmPlaceReadingRequest(value: FilmPlaceReadingRequestV1): void { writeRequest(value, false); }

/**
 * RECORD A READING, ONCE. The row is inserted only if none holds the key, so a reading is never rewritten; the row that
 * is there afterwards is the one returned, and the request is settled to it.
 */
export function recordFilmPlaceReading(request: FilmPlaceReadingRequestV1, record: FilmPlaceReadingRecordV1, now: string): { readonly sha256: string; readonly record: FilmPlaceReadingRecordV1 } {
  const sha256 = planningSha(planningJsonValue(record));
  const db = cockpitDb();
  db.prepare(`INSERT OR IGNORE INTO director_ledger (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
    VALUES (?, ?, NULL, ?, NULL, '[]', ?, 'executed', 'design', ?, ?)`).run(evidenceId(request.keySha), READING_KIND, `Where things stand in a place's picture`, JSON.stringify({ schema: SCHEMA, sha256, record }), now, now);
  const saved = evidence(db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND kind = ?").get(evidenceId(request.keySha), READING_KIND) as { action_json: string } | undefined);
  if (!saved) throw new Error("The place reading could not be read back after it was recorded.");
  writeRequest({ ...request, status: "done", failure: null, error: null, retryAfter: null, readingSha256: saved.sha256, updatedAt: now }, false);
  return saved;
}

/* ------------------------------------------------------------------ where each place stands */

export interface FilmPlacePicture { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number }
/** One accepted Film place as its reading sees it: its picture and furniture, its reading, or why it has none. */
export type FilmPlaceReadingState =
  | { readonly state: "read"; readonly placeId: string; readonly name: string; readonly sha256: string; readonly measure: FilmPlaceMeasureV1 }
  | { readonly state: "nothing-seen"; readonly placeId: string; readonly name: string; readonly furniture: readonly string[] }
  | { readonly state: "reading"; readonly placeId: string; readonly name: string; readonly waiting: string | null; readonly request: FilmPlaceReadingRequestV1 | null; readonly want: Omit<FilmPlaceReadingRequestV1, "schema" | "status" | "attempts" | "retryAfter" | "failure" | "error" | "readingSha256" | "requestedAt" | "updatedAt"> }
  | { readonly state: "failed"; readonly placeId: string; readonly name: string; readonly error: string; readonly request: FilmPlaceReadingRequestV1 }
  | { readonly state: "unreadable"; readonly placeId: string; readonly name: string; readonly why: string };

/** The measurement a blocking carries, from a recorded reading (`film-place-reading.ts`). */
export function filmPlaceMeasure(reading: { readonly sha256: string; readonly record: FilmPlaceReadingRecordV1 }): FilmPlaceMeasureV1 {
  return { sha256: reading.sha256, pictureSha256: reading.record.picture.sha256,
    marks: reading.record.read.marks.map(({ furniture, box }) => ({ furniture, box: box ? [box[0], box[1], box[2], box[3]] as FilmPlaceBox : null })) };
}

/**
 * THE PLACE'S KEPT WIDE PICTURE, FOUND THE WAY THE FILM'S PLACE CODE FINDS IT (`readFilmLocationSelection`): the
 * project's frozen copy of its library location's picture, else the library's own, read by its exact bytes. Imported
 * when asked, so the sources owner that reads these shas does not import the place design's server module.
 */
async function placePicture(project: Project, locationId: string): Promise<FilmPlacePicture | null> {
  const { readFilmLocationSelection } = await import("./film-design-server");
  return (await readFilmLocationSelection(project, locationId)).image;
}

/** Each accepted place of the chosen pitch (or of `placeIds`), in the pitch's order, as its reading stands now. Read-only. */
export async function filmPlaceReadingStates(project: Project, placeIds?: readonly string[]): Promise<FilmPlaceReadingState[]> {
  if (!filmPlanningApplies(project)) return [];
  const look = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.look, "");
  const pitch = look ? chosenFilmPitch(look.content) : null;
  const ids = placeIds ?? pitch?.places.map((place) => place.id) ?? [];
  const states: FilmPlaceReadingState[] = [];
  for (const placeId of ids) {
    const row = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.place, placeId);
    const parsed = row ? parseFilmPlaceV1(row.content) : null;
    if (!parsed?.ok) continue; // The place design itself is the missing input then; it says so in its own words.
    states.push(await placeState(project, parsed.value));
  }
  return states;
}
async function placeState(project: Project, place: FilmPlaceV1): Promise<FilmPlaceReadingState> {
  const base = { placeId: place.id, name: place.name };
  if (!place.furniture.length) return { ...base, state: "unreadable", why: `${place.name}'s design names no furniture to find in its picture` };
  if (!place.locationId) return { ...base, state: "unreadable", why: `${place.name} is not kept in your library yet, so it has no picture to read` };
  let picture: FilmPlacePicture | null;
  try { picture = await placePicture(project, place.locationId); }
  catch (error) { return { ...base, state: "unreadable", why: `${place.name}'s picture could not be read (${error instanceof Error ? error.message : String(error)})` }; }
  if (!picture) return { ...base, state: "unreadable", why: `${place.name} has no picture yet; draw it in References and the Director reads where things stand in it` };
  const { key, keySha } = filmPlaceReadingKey(picture.sha256, place.furniture);
  const reading = filmPlaceReadingForKey(keySha);
  if (reading) {
    const measure = filmPlaceMeasure(reading);
    return filmPlaceLayout(measure.marks).zones.length ? { ...base, state: "read", sha256: reading.sha256, measure } : { ...base, state: "nothing-seen", furniture: place.furniture };
  }
  const request = filmPlaceReadingRequest(keySha);
  if (request?.status === "failed") return { ...base, state: "failed", error: request.error ?? "the reading failed", request };
  return { ...base, state: "reading", request, waiting: request?.status === "queued" && request.failure === "unavailable" ? request.error : null,
    want: { keySha, key, projectId: project.id, placeId: place.id, placeName: place.name, locationId: place.locationId, picture: { ref: { ...picture.ref }, sha256: picture.sha256, byteLength: picture.byteLength }, marks: [...place.furniture] } };
}

/** `source.film-place-reading:<placeId> -> reading sha` for every accepted place of this Film with a usable reading now. */
export async function filmPlaceReadingSourceShas(project: Project): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const state of await filmPlaceReadingStates(project)) if (state.state === "read") out.set(filmPlaceReadingRef(state.placeId), state.sha256);
  return out;
}

/** The places a story unit's accepted timing sets its shots in, in order of first use; none while there is no ready timing. */
export function filmUnitPlaceIds(project: Pick<Project, "id">, sceneId: string): string[] {
  const row = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.scenes, "");
  const read = row ? parseFilmScenePlanV1(row.content) : null;
  const unit = read?.ok && read.value.status === "ready" ? read.value.scenes.find((scene) => scene.sceneId === sceneId) : null;
  return unit ? [...new Set(unit.slots.map((slot) => slot.placeId))] : [];
}

/** A blocking's reading inputs for its unit's places: the reading's sha, or null while there is no usable reading. */
export async function filmPlaceReadingInputs(project: Project, placeIds: readonly string[]): Promise<Record<string, string | null>> {
  const states = await filmPlaceReadingStates(project, placeIds);
  return Object.fromEntries(placeIds.map((placeId) => {
    const state = states.find((row) => row.placeId === placeId);
    return [filmPlaceReadingRef(placeId), state?.state === "read" ? state.sha256 : null];
  }));
}

const listed = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
/**
 * WHY A BLOCKING WAITS, IN PLAIN WORDS, per missing reading ref: "Reading where things stand in Stone Farmhouse…" while
 * it is queued or being read (with why it is waiting when the reader was unavailable), and what to do when it cannot be
 * read. Places being read are named together in one sentence. Read-only.
 */
export async function filmPlaceReadingWords(project: Project, refs: readonly string[]): Promise<Record<string, string>> {
  const placeIds = refs.flatMap((ref) => filmPlaceReadingPlaceId(ref) ?? []);
  if (!placeIds.length) return {};
  const states = await filmPlaceReadingStates(project, placeIds);
  const out: Record<string, string> = {};
  const reading = states.filter((state) => state.state === "reading");
  const waiting = [...new Set(reading.flatMap((state) => state.state === "reading" && state.waiting ? [state.waiting] : []))];
  const together = reading.length ? `Reading where things stand in ${listed(reading.map((state) => state.name))}…${waiting.length ? ` (waiting: ${waiting.join("; ")}; it is tried again in a few minutes)` : ""}` : "";
  reading.forEach((state, at) => { out[filmPlaceReadingRef(state.placeId)] = at === 0 ? together : ""; });
  for (const state of states) {
    const ref = filmPlaceReadingRef(state.placeId);
    if (state.state === "failed") out[ref] = `${state.name}'s picture could not be read (${state.error}); starting the blocking reads it again`;
    if (state.state === "nothing-seen") out[ref] = `${state.name}'s picture shows none of its furniture (${listed(state.furniture)}), so nobody can be placed there: draw its picture again, or name what it shows in its furniture`;
    if (state.state === "unreadable") out[ref] = state.why;
  }
  for (const ref of refs) if (isFilmPlaceReadingRef(ref) && out[ref] === undefined) out[ref] = `the place ${filmPlaceReadingPlaceId(ref)} has no accepted design to read its picture for`;
  return out;
}

/**
 * WHETHER STARTING AGAIN WOULD READ AGAIN: true when one of these missing reading refs is a reading that failed. Starting
 * the blocking queues a failed reading once more (`requestFilmPlaceReadings` with `again`), so the step offers that press
 * instead of leaving the artist with nothing to do (owner, 2026-12-06: "a new user is left wondering what to do"). Read-only.
 */
export async function filmPlaceReadingFailed(project: Project, refs: readonly string[]): Promise<boolean> {
  const placeIds = refs.flatMap((ref) => filmPlaceReadingPlaceId(ref) ?? []);
  if (!placeIds.length) return false;
  return (await filmPlaceReadingStates(project, placeIds)).some((state) => state.state === "failed");
}

/**
 * ASK FOR READINGS: a request for each place that has a picture and furniture but no reading and no request, queued for
 * the reader. `again` also queues a failed request once more (the artist asked the Director to start the blocking).
 * Writes only request rows; the reader is woken by its watch. Returns how many it queued.
 */
export async function requestFilmPlaceReadings(project: Project, placeIds: readonly string[] | undefined, options: { readonly again?: boolean; readonly now?: () => Date } = {}): Promise<number> {
  const now = (options.now ?? (() => new Date()))().toISOString();
  let queued = 0;
  for (const state of await filmPlaceReadingStates(project, placeIds)) {
    if (state.state === "failed" && options.again) {
      writeRequest({ ...state.request, status: "queued", failure: null, error: null, retryAfter: null, updatedAt: now }, false);
      queued += 1;
    }
    if (state.state === "reading" && !state.request) {
      writeRequest({ schema: REQUEST_SCHEMA, ...state.want, status: "queued", attempts: 0, retryAfter: null, failure: null, error: null, readingSha256: null, requestedAt: now, updatedAt: now }, true);
      queued += 1;
    }
  }
  return queued;
}

/**
 * THE READINGS A PASS OR A DECISION WAS ADMITTED WITH, from its recorded inputs: each place's reading by the sha it
 * recorded, held to that place's recorded furniture. A reading that cannot be found, or that read other furniture, is
 * a refusal: the blocking is never derived from anything but the reading it recorded.
 */
export function recordedFilmPlaceReadings(context: Pick<PlanningPassContext, "inputs">, places: readonly Pick<FilmPlaceV1, "id" | "name" | "furniture">[]): { readonly measures: Record<string, FilmPlaceMeasureV1>; readonly ambiguous: Record<string, string[]> } {
  const measures: Record<string, FilmPlaceMeasureV1> = {}, ambiguous: Record<string, string[]> = {};
  for (const place of places) {
    const sha = context.inputs[filmPlaceReadingRef(place.id)];
    if (!sha) throw new Error(`The Film blocking was admitted without a reading of ${place.name}'s picture.`);
    const reading = filmPlaceReadingBySha(sha);
    if (!reading) throw new Error(`The reading of ${place.name}'s picture this blocking recorded (${sha.slice(0, 12)}) can no longer be read.`);
    if (JSON.stringify(reading.record.marks) !== JSON.stringify(place.furniture)) throw new Error(`The reading of ${place.name}'s picture was made for other furniture than its accepted design names.`);
    measures[place.id] = filmPlaceMeasure(reading);
    ambiguous[place.id] = reading.record.read.marks.filter((mark) => mark.box && mark.alsoBoxed.length).map((mark) => mark.furniture);
  }
  return { measures, ambiguous };
}
