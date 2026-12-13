import "server-only";
import { createHash } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import { BRAIN_CRITIC_URL } from "@/lib/brain/client";
import { withDirectHeavyGpu } from "@/lib/projects/gpu-busy";
import { readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { logActivity } from "@/lib/projects/activity";
import { telemetryDeadLetter } from "@/lib/qa/intelligence";
import { vlmFetch } from "@/lib/brain/vlm-gate";
import { filmPlanningApplies } from "./film-sources";
import type { Project } from "@/lib/projects/types";
import { FILM_PLACE_READING_INSTRUMENT, filmPlaceLayout, filmPlaceReadingPrompt, parseFilmPlaceCutGroundingAnswer, parseFilmPlaceGroundingAnswer, type FilmPlaceGroundingV1 } from "./film-place-reading";
import {
  filmPlaceReadingForKey, queuedFilmPlaceReadingRequests, recordFilmPlaceReading, requestFilmPlaceReadings, updateFilmPlaceReadingRequest,
  type FilmPlaceReadingRecordV1, type FilmPlaceReadingRequestV1,
} from "./film-place-reading-server";
import { FILM_PLACE_INVENTORY_INSTRUMENT, FILM_PLACE_INVENTORY_PROMPT, filmPlaceInventoryNames, parseFilmPlaceInventoryAnswer } from "./film-place-inventory";
import {
  filmPlaceInventoryForKey, queuedFilmPlaceInventoryRequests, recordFilmPlaceInventory, requestFilmPlaceInventories, updateFilmPlaceInventoryRequest,
  type FilmPlaceInventoryRecordV1, type FilmPlaceInventoryRequestV1,
} from "./film-place-inventory-server";

/**
 * THE READER (`film-blocking@2`, 2026-11-19, MEASURED_REFERENCE §8cu): one queued place reading at a time, asked of the
 * Spark's CPU vision model (Qwen3-VL-8B on :8091) exactly as §8cu measured it, and recorded.
 *
 * QUEUED BEHIND THE MODEL'S OTHER USERS. The vision model is shared: the Director's quality reviews and the semantic QA
 * measurements use it, through the semantic QA worker, one at a time, each under the shared heavy reservation
 * (`withDirectHeavyGpu`). On 2026-11-19 a picture sent while another request held its cache failed ("failed to find a
 * memory slot") and the server process died. So this is not a parallel lock and not a second worker: the QA worker
 * calls `runNextFilmPlaceReading` in its own serialized pass (`ltx-reference-measurement-server.ts`), and the reading
 * runs inside the same reservation, so it waits for renders, a quality review or a measurement in flight, and they for
 * it. The question itself also passes the in-process gate every vision-model request now takes (`vlmFetch`, #177), so
 * the Lab's prompt tab and the training captions, which take no reservation, never have a request on the server beside
 * it. A reader that is down is found out before anything is reserved, and said in plain words on the Director's card;
 * it is tried again after a growing pause (one minute, doubling to fifteen), never replaced by invented zones.
 *
 * WHAT ASKS FOR A READING. The watch below, started with the server (never by a GET), looks each minute for an accepted
 * Film place whose kept wide picture and furniture have no reading and no request, queues one, and wakes the QA worker
 * when a request is due. Pressing the blocking's run asks again for one that failed (`queuePlanningRun`).
 *
 * AND WHAT A PICTURE SHOWS, LISTED BY THE SAME READER (`film-design-place@7`, 2026-11-22, MEASURED_REFERENCE §8dh). A
 * place bound to a library picture chooses its furniture from what that picture shows, so the place design waits for a
 * listing of it (`film-place-inventory-server.ts`). The listing is the same model, the same encoding and the same
 * streamed request under the same reservation, so it is one more kind of request for this one reader, never a second
 * worker: `runNextFilmPlaceReading` lists a due picture first (a place design upstream waits on it, and a reading of
 * furniture that is about to be chosen again would be spent for nothing), then reads a due place, one per unit. The
 * watch queues a listing for each picture a place of a Film without built shots is linked or bound to; asking for the
 * place design asks again for one that failed.
 */

/** Why a reading could not be made now, and will be tried again: the reader is down, busy or serving another model. */
export class FilmPlaceReaderUnavailable extends Error { constructor(message: string) { super(message); this.name = "FilmPlaceReaderUnavailable"; } }

export interface FilmPlaceReadingDependencies {
  readonly now: () => Date;
  /** The shared reservation the Director's quality reviews take. */
  readonly reserve: <T>(ownerId: string, action: () => Promise<T>) => Promise<{ readonly admitted: true; readonly value: T } | { readonly admitted: false; readonly reason: string }>;
  /** Null when the reader answers; otherwise why not, in plain words. */
  readonly health: () => Promise<string | null>;
  /** The model file the reader says it serves, or null when it does not say. */
  readonly listedModel: () => Promise<string | null>;
  /** The request's picture, by its exact recorded bytes. */
  readonly picture: (request: Pick<FilmPlaceReadingRequestV1, "picture">) => Promise<Uint8Array>;
  /** The picture as the instrument sends it: a JPEG at most the instrument's width (1344 for both), with the picture's own size. */
  readonly encode: (bytes: Uint8Array, instrument?: { readonly width: number; readonly quality: number }) => Promise<{ readonly bytes: Buffer; readonly width: number; readonly height: number; readonly sourceWidth: number; readonly sourceHeight: number }>;
  /**
   * One question, streamed, at the instrument's temperature and budget (the reading's when not given). Throws
   * `FilmPlaceReaderUnavailable` when the reader could not answer; `finish` is why the model stopped, when it said.
   */
  readonly ask: (input: { readonly image: Buffer; readonly prompt: string; readonly maxTokens?: number; readonly temperature?: number }) => Promise<{ readonly text: string; readonly model: string | null; readonly finish?: string | null }>;
  readonly log: (projectId: string, message: string) => void;
  /**
   * Right after a listing or a reading settles: start each planning press kept until it landed, or drop it when the
   * picture could not be read (wave 2 corr-9, `resumeDeferredPlanningRuns`).
   */
  readonly resume: (keySha: string, settled: { readonly kind: "done" } | { readonly kind: "failed"; readonly why: string }) => Promise<unknown>;
  /**
   * On the reader's start and every pass: settle each kept press whose resume was cut short, through the same owner
   * (fix round part 2, finding 1, `reconcileDeferredPlanningRuns`).
   */
  readonly reconcile: () => Promise<unknown>;
}

const MINUTE = 60_000;
/** The pause after the reader was unavailable `attempts` times: one minute, doubling, at most fifteen. */
export function filmPlaceReaderRetryMs(attempts: number): number { return Math.min(15 * MINUTE, MINUTE * 2 ** Math.max(0, attempts - 1)); }
const reachable = `the picture reader (the vision model on ${BRAIN_CRITIC_URL.replace(/^https?:\/\//, "")})`;

async function defaultHealth(): Promise<string | null> {
  try {
    const response = await fetch(`${BRAIN_CRITIC_URL}/health`, { signal: AbortSignal.timeout(3_000), cache: "no-store" });
    return response.ok ? null : `${reachable} is not ready (HTTP ${response.status}); start or restart it from the System page`;
  } catch { return `${reachable} is not running; start it from the System page`; }
}
async function defaultListedModel(): Promise<string | null> {
  try {
    const response = await fetch(`${BRAIN_CRITIC_URL}/v1/models`, { signal: AbortSignal.timeout(5_000), cache: "no-store" });
    if (!response.ok) return null;
    const body = await response.json() as { data?: { id?: unknown }[]; models?: { model?: unknown }[] };
    const id = body.data?.[0]?.id ?? body.models?.[0]?.model;
    return typeof id === "string" ? id : null;
  } catch { return null; }
}
async function defaultEncode(bytes: Uint8Array, instrument: { readonly width: number; readonly quality: number } = FILM_PLACE_READING_INSTRUMENT) {
  const source = await sharp(bytes).metadata();
  if (!source.width || !source.height) throw new Error("the picture has no measurable size");
  const { data, info } = await sharp(bytes).resize({ width: instrument.width, withoutEnlargement: true }).jpeg({ quality: instrument.quality }).toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height, sourceWidth: source.width, sourceHeight: source.height };
}
/**
 * One streamed question (a long CPU prefill must not outlive Node's 300 s header wait, `lab-prompt-server.ts`), through
 * the in-process vision-model gate (`vlmFetch`, #177): the Lab's prompt tab and the training captions take no shared
 * reservation, so inside it the reading still waits for any of their requests on the server, and they for it; the
 * whole streamed answer is read inside the gate. A broken stream surfaces there, as the reader being unavailable.
 */
async function defaultAsk(input: { readonly image: Buffer; readonly prompt: string; readonly maxTokens?: number; readonly temperature?: number }): Promise<{ text: string; model: string | null; finish: string | null }> {
  let response: Response;
  try {
    response = await vlmFetch(`${BRAIN_CRITIC_URL}/v1/chat/completions`, {
      method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20 * MINUTE),
      body: JSON.stringify({
        messages: [{ role: "user", content: [
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${input.image.toString("base64")}` } },
          { type: "text", text: input.prompt },
        ] }],
        temperature: input.temperature ?? FILM_PLACE_READING_INSTRUMENT.temperature, max_tokens: input.maxTokens ?? FILM_PLACE_READING_INSTRUMENT.maxTokens, stream: true,
      }),
    });
  } catch (error) { throw new FilmPlaceReaderUnavailable(`${reachable} could not be reached (${error instanceof Error ? error.message : String(error)})`); }
  if (!response.ok) throw new FilmPlaceReaderUnavailable(`${reachable} answered HTTP ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
  let raw: string;
  try { raw = await response.text(); } catch (error) { throw new FilmPlaceReaderUnavailable(`${reachable} broke off its answer (${error instanceof Error ? error.message : String(error)})`); }
  let text = "", model: string | null = null, finish: string | null = null, done = false;
  for (const line of raw.split("\n")) {
    const data = line.startsWith("data:") ? line.slice(5).trim() : "";
    if (!data) continue;
    if (data === "[DONE]") { done = true; continue; }
    let chunk: { model?: string; error?: { message?: string }; choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[] };
    try { chunk = JSON.parse(data); } catch { throw new FilmPlaceReaderUnavailable(`${reachable} sent an answer that broke off mid-line`); }
    if (chunk.error) throw new FilmPlaceReaderUnavailable(`${reachable} failed: ${chunk.error.message ?? "unknown error"}`);
    model = chunk.model ?? model;
    text += chunk.choices?.[0]?.delta?.content ?? "";
    finish = chunk.choices?.[0]?.finish_reason ?? finish;
  }
  if (!done) throw new FilmPlaceReaderUnavailable(`${reachable} broke off its answer`);
  if (!text.trim()) throw new Error("it returned no answer");
  /* A cut answer is the caller's to judge: a reading never uses one; a listing keeps the entries before the cut (§8dh). */
  return { text, model, finish };
}

const DEFAULTS: FilmPlaceReadingDependencies = {
  now: () => new Date(),
  reserve: (ownerId, action) => withDirectHeavyGpu("Director place reading · CPU", async () => action(), { ownerId }),
  health: defaultHealth,
  listedModel: defaultListedModel,
  picture: async (request) => (await readExactLocalArtifactBytes(request.picture.ref, { sha256: request.picture.sha256, byteLength: request.picture.byteLength })).bytes,
  encode: defaultEncode,
  ask: defaultAsk,
  log: (projectId, message) => { void logActivity(projectId, "planning", message).catch(() => undefined); },
  resume: async (keySha, settled) => (await import("./planning-deferred-run-server")).resumeDeferredPlanningRuns(keySha, settled),
  reconcile: async () => (await import("./planning-deferred-run-server")).reconcileDeferredPlanningRuns(),
};

/** What one reading came to: recorded words and boxes, a reader that could not answer now, a reading that failed, or a reservation held by other work. */
export type FilmPlaceReadOutcome = { readonly kind: "read"; readonly record: FilmPlaceReadingRecordV1 } | { readonly kind: "unavailable"; readonly why: string }
  | { readonly kind: "failed"; readonly why: string } | { readonly kind: "busy"; readonly why: string };
type ReadOutcome = Exclude<FilmPlaceReadOutcome, { readonly kind: "busy" }>;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** The reading itself, inside the reservation: the exact picture, the model it is meant for, the measured question, the answer read strictly. */
async function readOne(request: FilmPlaceReadingRequestV1, d: FilmPlaceReadingDependencies): Promise<ReadOutcome> {
  const started = d.now().getTime();
  let bytes: Uint8Array;
  try { bytes = await d.picture(request); }
  catch (error) { return { kind: "failed", why: `its picture is no longer the one this reading was asked for (${message(error)}); the picture it has now is read instead` }; }
  const listed = await d.listedModel();
  const served = listed ? path.basename(listed) : null;
  if (served !== FILM_PLACE_READING_INSTRUMENT.model) return { kind: "unavailable", why: served
    ? `${reachable} is serving ${served}, not ${FILM_PLACE_READING_INSTRUMENT.model}, the model this reading is measured with`
    : `${reachable} did not say which model it is serving` };
  let sent: Awaited<ReturnType<FilmPlaceReadingDependencies["encode"]>>;
  try { sent = await d.encode(bytes); } catch (error) { return { kind: "failed", why: `its picture could not be prepared (${message(error)})` }; }
  const prompt = filmPlaceReadingPrompt(request.marks);
  let answer: { text: string; model: string | null; finish?: string | null };
  try { answer = await d.ask({ image: sent.bytes, prompt }); }
  catch (error) { return { kind: error instanceof FilmPlaceReaderUnavailable ? "unavailable" : "failed", why: message(error) }; }
  let read: { readonly ok: true; readonly value: FilmPlaceGroundingV1 } | { readonly ok: false; readonly error: string };
  const followUps: { marks: string[]; prompt: string; answer: string; cut: boolean }[] = [];
  if (answer.finish !== "length") read = parseFilmPlaceGroundingAnswer(answer.text, request.marks);
  else {
    /* A cut answer keeps the marks it boxed, and only the marks it never reached are asked about again (§8dy). Each
       question asks strictly fewer marks than the one before, so this ends within one question per mark. */
    const settled = new Map<string, FilmPlaceGroundingV1["marks"][number]>();
    const unmatched: FilmPlaceGroundingV1["unmatched"][number][] = [], refused: string[] = [];
    let remaining: readonly string[] = request.marks, text = answer.text, cut = true;
    for (;;) {
      let value: FilmPlaceGroundingV1, reached: Set<string>;
      if (cut) {
        const part = parseFilmPlaceCutGroundingAnswer(text, remaining);
        if (!part.ok || part.reached.length === 0) {
          return { kind: "failed", why: `its answer ran past ${FILM_PLACE_READING_INSTRUMENT.maxTokens} tokens, repeating itself before it boxed any of ${remaining.join(", ")}${part.ok ? "" : ` (${part.error})`}` };
        }
        value = part.value; reached = new Set(part.reached);
      } else {
        const part = parseFilmPlaceGroundingAnswer(text, remaining);
        if (!part.ok) return { kind: "failed", why: `its answer could not be read: ${part.error}` };
        value = part.value; reached = new Set(remaining);
      }
      for (const mark of value.marks) if (reached.has(mark.furniture)) settled.set(mark.furniture, mark);
      unmatched.push(...value.unmatched); refused.push(...value.refused);
      remaining = remaining.filter((mark) => !reached.has(mark));
      if (!remaining.length) break;
      const followPrompt = filmPlaceReadingPrompt(remaining);
      let next: { text: string; model: string | null; finish?: string | null };
      try { next = await d.ask({ image: sent.bytes, prompt: followPrompt }); }
      catch (error) { return { kind: error instanceof FilmPlaceReaderUnavailable ? "unavailable" : "failed", why: message(error) }; }
      text = next.text; cut = next.finish === "length";
      followUps.push({ marks: [...remaining], prompt: followPrompt, answer: next.text, cut });
    }
    read = { ok: true, value: { marks: request.marks.map((mark) => settled.get(mark) ?? { furniture: mark, box: null, alsoBoxed: [] }), unmatched, refused } };
  }
  if (!read.ok) return { kind: "failed", why: `its answer could not be read: ${read.error}` };
  return { kind: "read", record: {
    ...(answer.finish === "length" ? { cut: { maxTokens: FILM_PLACE_READING_INSTRUMENT.maxTokens, followUps } } : {}),
    schema: "film-place-reading@1", key: request.key, marks: [...request.marks], prompt,
    request: { temperature: FILM_PLACE_READING_INSTRUMENT.temperature, maxTokens: FILM_PLACE_READING_INSTRUMENT.maxTokens },
    picture: { sha256: request.picture.sha256, byteLength: request.picture.byteLength, width: sent.sourceWidth, height: sent.sourceHeight },
    sent: { format: "jpeg", quality: FILM_PLACE_READING_INSTRUMENT.quality, sha256: sha(sent.bytes), byteLength: sent.bytes.byteLength, width: sent.width, height: sent.height },
    model: { listed: served, answered: answer.model }, answer: answer.text, read: read.value,
    durationMs: d.now().getTime() - started, readAt: d.now().toISOString(),
  } };
}

/** What one listing came to, as a reading's outcome is told. */
export type FilmPlaceListOutcome = { readonly kind: "listed"; readonly record: FilmPlaceInventoryRecordV1 } | { readonly kind: "unavailable"; readonly why: string }
  | { readonly kind: "failed"; readonly why: string } | { readonly kind: "busy"; readonly why: string };
type ListOutcome = Exclude<FilmPlaceListOutcome, { readonly kind: "busy" }>;

/**
 * The listing itself, inside the reservation: the exact picture, the model it is measured with, §8dh's question at its
 * own budget, the answer read strict but tolerant. A list the model cut short by running into its budget (§8dh's jetty
 * loop) keeps every complete entry before the cut, and the record says the model stopped at its budget.
 */
async function listOne(request: FilmPlaceInventoryRequestV1, d: FilmPlaceReadingDependencies): Promise<ListOutcome> {
  const started = d.now().getTime();
  let bytes: Uint8Array;
  try { bytes = await d.picture(request); }
  catch (error) { return { kind: "failed", why: `its picture is no longer the one this listing was asked for (${message(error)}); the picture it has now is listed instead` }; }
  const listed = await d.listedModel();
  const served = listed ? path.basename(listed) : null;
  if (served !== FILM_PLACE_INVENTORY_INSTRUMENT.model) return { kind: "unavailable", why: served
    ? `${reachable} is serving ${served}, not ${FILM_PLACE_INVENTORY_INSTRUMENT.model}, the model this listing is measured with`
    : `${reachable} did not say which model it is serving` };
  let sent: Awaited<ReturnType<FilmPlaceReadingDependencies["encode"]>>;
  try { sent = await d.encode(bytes, FILM_PLACE_INVENTORY_INSTRUMENT); } catch (error) { return { kind: "failed", why: `its picture could not be prepared (${message(error)})` }; }
  const prompt = FILM_PLACE_INVENTORY_PROMPT;
  let answer: { text: string; model: string | null; finish?: string | null };
  try { answer = await d.ask({ image: sent.bytes, prompt, maxTokens: FILM_PLACE_INVENTORY_INSTRUMENT.maxTokens, temperature: FILM_PLACE_INVENTORY_INSTRUMENT.temperature }); }
  catch (error) { return { kind: error instanceof FilmPlaceReaderUnavailable ? "unavailable" : "failed", why: message(error) }; }
  const read = parseFilmPlaceInventoryAnswer(answer.text);
  if (!read.ok) return { kind: "failed", why: `its answer could not be read: ${read.error}` };
  return { kind: "listed", record: {
    schema: "film-place-inventory@1", key: request.key, prompt,
    request: { temperature: FILM_PLACE_INVENTORY_INSTRUMENT.temperature, maxTokens: FILM_PLACE_INVENTORY_INSTRUMENT.maxTokens },
    picture: { sha256: request.picture.sha256, byteLength: request.picture.byteLength, width: sent.sourceWidth, height: sent.sourceHeight },
    sent: { format: "jpeg", quality: FILM_PLACE_INVENTORY_INSTRUMENT.quality, sha256: sha(sent.bytes), byteLength: sent.bytes.byteLength, width: sent.width, height: sent.height },
    model: { listed: served, answered: answer.model }, answer: answer.text, finish: answer.finish ?? null, read: read.value,
    durationMs: d.now().getTime() - started, readAt: d.now().toISOString(),
  } };
}

/**
 * LIST ONE PICTURE NOW, UNDER THE SHARED RESERVATION, AND RECORD NOTHING, exactly as a reading is made: the reader's
 * health first, then the reservation, then the listing. The unit below records what this returns.
 */
export async function listFilmPlacePicture(request: FilmPlaceInventoryRequestV1, overrides: Partial<FilmPlaceReadingDependencies> = {}): Promise<FilmPlaceListOutcome> {
  const d = { ...DEFAULTS, ...overrides };
  const down = await d.health();
  if (down) return { kind: "unavailable", why: down };
  const admitted = await d.reserve(`film-place-inventory:${request.keySha}`, () => listOne(request, d));
  return admitted.admitted ? admitted.value : { kind: "busy", why: admitted.reason };
}

/**
 * READ ONE PLACE'S PICTURE NOW, UNDER THE SHARED RESERVATION, AND RECORD NOTHING: the reader's health first (a reader
 * that is down holds nothing), then the reservation, then the reading. The QA worker's unit below records what this
 * returns; a validation run calls it directly.
 */
export async function readFilmPlacePicture(request: FilmPlaceReadingRequestV1, overrides: Partial<FilmPlaceReadingDependencies> = {}): Promise<FilmPlaceReadOutcome> {
  const d = { ...DEFAULTS, ...overrides };
  const down = await d.health();
  if (down) return { kind: "unavailable", why: down };
  const admitted = await d.reserve(`film-place-reading:${request.keySha}`, () => readOne(request, d));
  return admitted.admitted ? admitted.value : { kind: "busy", why: admitted.reason };
}

export interface FilmPlaceReadingPass {
  /** A reading was recorded or a request settled: the QA worker comes back soon for the next. */
  readonly worked: boolean;
  /** Nothing could be done now (the reservation is held, or the reader is unavailable): come back after `nextDueMs`. */
  readonly deferred: boolean;
  /** How long until the next queued request is due, or null when none waits. */
  readonly nextDueMs: number | null;
}

/** Whether a queued request (a listing or a reading) is due now: the QA worker's "anything pending" includes it. */
export function hasDueFilmPlaceReading(now = Date.now()): boolean {
  const due = (request: { readonly retryAfter: string | null }) => !request.retryAfter || Date.parse(request.retryAfter) <= now;
  return queuedFilmPlaceInventoryRequests().some(due) || queuedFilmPlaceReadingRequests().some(due);
}

/**
 * ONE FINITE UNIT FOR THE QA WORKER: the oldest due listing, else the oldest due reading, is made and recorded, or
 * settled to one another Film already made under its key, or left queued with why and when it is tried again. Never two
 * at once (the worker's pass is single-flight), never outside the shared reservation, never a fallback.
 */
export async function runNextFilmPlaceReading(overrides: Partial<FilmPlaceReadingDependencies> = {}): Promise<FilmPlaceReadingPass> {
  const d = { ...DEFAULTS, ...overrides };
  /* A kept press whose picture landed (or whose pass was created) before a resume was cut short is settled first. */
  try { await d.reconcile(); } catch (error) { telemetryDeadLetter("film-place-reading.reconcile", error); }
  const nowMs = d.now().getTime(), stamp = () => d.now().toISOString();
  const queued = queuedFilmPlaceReadingRequests(), listings = queuedFilmPlaceInventoryRequests();
  const isDue = (request: { readonly retryAfter: string | null }) => !request.retryAfter || Date.parse(request.retryAfter) <= nowMs;
  const due = queued.find(isDue), listing = listings.find(isDue);
  const later = (except: string | null) => {
    const waits = [...listings, ...queued].filter((request) => request.keySha !== except && request.retryAfter && Date.parse(request.retryAfter) > nowMs).map((request) => Date.parse(request.retryAfter!) - nowMs);
    return waits.length ? Math.min(...waits) : null;
  };
  if (listing) return runListing(listing, d, nowMs, stamp, later);
  if (!due) return { worked: false, deferred: false, nextDueMs: later(null) };
  const existing = filmPlaceReadingForKey(due.keySha);
  if (existing) {
    updateFilmPlaceReadingRequest({ ...due, status: "done", readingSha256: existing.sha256, failure: null, error: null, retryAfter: null, updatedAt: stamp() });
    await d.resume(due.keySha, { kind: "done" });
    return { worked: true, deferred: false, nextDueMs: 0 };
  }
  const unavailable = (why: string): FilmPlaceReadingPass => {
    const attempts = due.attempts + 1, waitMs = filmPlaceReaderRetryMs(attempts);
    updateFilmPlaceReadingRequest({ ...due, attempts, status: "queued", failure: "unavailable", error: why, retryAfter: new Date(nowMs + waitMs).toISOString(), updatedAt: stamp() });
    const next = later(due.keySha);
    return { worked: false, deferred: true, nextDueMs: next === null ? waitMs : Math.min(next, waitMs) };
  };
  /* A reader that is down holds nothing: it is found out before the shared reservation is taken. */
  const outcome = await readFilmPlacePicture(due, d);
  /* Renders, a quality review or a measurement hold the reservation: nothing is recorded, and the request waits its turn. */
  if (outcome.kind === "busy") return { worked: false, deferred: true, nextDueMs: 5_000 };
  if (outcome.kind === "unavailable") return unavailable(outcome.why);
  if (outcome.kind === "failed") {
    updateFilmPlaceReadingRequest({ ...due, attempts: due.attempts + 1, status: "failed", failure: "failed", error: outcome.why, retryAfter: null, updatedAt: stamp() });
    d.log(due.projectId, `Could not read where things stand in ${due.placeName}'s picture: ${outcome.why}`);
    await d.resume(due.keySha, { kind: "failed", why: outcome.why });
    return { worked: true, deferred: false, nextDueMs: 0 };
  }
  const saved = recordFilmPlaceReading({ ...due, attempts: due.attempts + 1 }, outcome.record, stamp());
  const layout = filmPlaceLayout(saved.record.read.marks.map(({ furniture, box }) => ({ furniture, box })));
  d.log(due.projectId, `Read where things stand in ${due.placeName}'s picture: ${layout.zones.length} of ${due.marks.length} found${layout.unseen.length ? ` (not in it: ${layout.unseen.join(", ")})` : ""}, in ${Math.round(saved.record.durationMs / 1000)} s`);
  await d.resume(due.keySha, { kind: "done" });
  return { worked: true, deferred: false, nextDueMs: 0 };
}

/** One due listing, settled exactly as a reading is: reused, recorded, failed with why, or tried again after a pause. */
async function runListing(due: FilmPlaceInventoryRequestV1, d: FilmPlaceReadingDependencies, nowMs: number, stamp: () => string, later: (except: string | null) => number | null): Promise<FilmPlaceReadingPass> {
  const existing = filmPlaceInventoryForKey(due.keySha);
  if (existing) {
    updateFilmPlaceInventoryRequest({ ...due, status: "done", inventorySha256: existing.sha256, failure: null, error: null, retryAfter: null, updatedAt: stamp() });
    await d.resume(due.keySha, { kind: "done" });
    return { worked: true, deferred: false, nextDueMs: 0 };
  }
  const outcome = await listFilmPlacePicture(due, d);
  if (outcome.kind === "busy") return { worked: false, deferred: true, nextDueMs: 5_000 };
  if (outcome.kind === "unavailable") {
    const attempts = due.attempts + 1, waitMs = filmPlaceReaderRetryMs(attempts);
    updateFilmPlaceInventoryRequest({ ...due, attempts, status: "queued", failure: "unavailable", error: outcome.why, retryAfter: new Date(nowMs + waitMs).toISOString(), updatedAt: stamp() });
    const next = later(due.keySha);
    return { worked: false, deferred: true, nextDueMs: next === null ? waitMs : Math.min(next, waitMs) };
  }
  if (outcome.kind === "failed") {
    updateFilmPlaceInventoryRequest({ ...due, attempts: due.attempts + 1, status: "failed", failure: "failed", error: outcome.why, retryAfter: null, updatedAt: stamp() });
    d.log(due.projectId, `Could not list what ${due.placeName}'s picture shows: ${outcome.why}`);
    await d.resume(due.keySha, { kind: "failed", why: outcome.why });
    return { worked: true, deferred: false, nextDueMs: 0 };
  }
  const saved = recordFilmPlaceInventory({ ...due, attempts: due.attempts + 1 }, outcome.record, stamp());
  const names = filmPlaceInventoryNames(saved.record.read.things, saved.record.read.refused).map((row) => row.name);
  d.log(due.projectId, `Listed what ${due.placeName}'s picture shows: ${names.length ? names.join(", ") : "nothing a person could stand at"}${saved.record.read.cut ? " (its answer was cut short; the things before the cut are kept)" : ""}, in ${Math.round(saved.record.durationMs / 1000)} s`);
  /* A listing of nothing a person could stand at refuses the kept press in its own words when it is started (corr-9). */
  await d.resume(due.keySha, { kind: "done" });
  return { worked: true, deferred: false, nextDueMs: 0 };
}

/* ------------------------------------------------------------------ the watch */

/**
 * Queue a reading for every accepted Film place with a picture and furniture but none, in a Film whose shots are not
 * built yet; how many were queued. A reading feeds the blocking, which comes before the shots: a Film already built
 * (every Film made before film-blocking@2, the owner's own included) would only spend minutes of the shared CPU vision
 * model on it and write evidence into a finished project. Starting a blocking still asks for its places' readings.
 */
export async function discoverFilmPlaceReadings(list?: () => Promise<readonly Project[]>): Promise<number> {
  const projects = list ? await list() : await (await import("@/lib/projects/store")).listProjectsReadOnly();
  let queued = 0;
  for (const project of projects) {
    if (!filmPlanningApplies(project) || project.shots.length > 0) continue;
    try { queued += await requestFilmPlaceReadings(project, undefined); }
    catch (error) { telemetryDeadLetter("film-place-reading.discover", error); }
  }
  return queued;
}

/**
 * Queue a listing for every picture a place of the chosen pitch is linked or bound to and that has none, in a Film whose
 * shots are not built yet (the place design comes before them, as the blocking does); how many were queued. Asking for
 * a place design still asks for its picture's listing.
 */
export async function discoverFilmPlaceInventories(list?: () => Promise<readonly Project[]>): Promise<number> {
  const projects = list ? await list() : await (await import("@/lib/projects/store")).listProjectsReadOnly();
  let queued = 0;
  for (const project of projects) {
    if (!filmPlanningApplies(project) || project.shots.length > 0) continue;
    try { queued += await requestFilmPlaceInventories(project, undefined); }
    catch (error) { telemetryDeadLetter("film-place-inventory.discover", error); }
  }
  return queued;
}

const WATCH_KEY = "__zerobandwidthFilmPlaceReadingWatchV1";
const WATCH_MS = MINUTE;
/**
 * START THE WATCH, AT SERVER START ONLY (`instrumentation-node.ts`): each minute it queues the listings and the readings
 * Film places need and wakes the semantic QA worker when one is due. A GET never starts it and never writes a request.
 */
export function ensureFilmPlaceReadingWatch(): void {
  const host = globalThis as typeof globalThis & { [WATCH_KEY]?: { timer: ReturnType<typeof setInterval>; running: boolean } };
  if (host[WATCH_KEY]) return;
  const state = { timer: setInterval(() => void tick(), WATCH_MS), running: false };
  state.timer.unref?.();
  host[WATCH_KEY] = state;
  const first = setTimeout(() => void tick(), 15_000);
  first.unref?.();
  async function tick() {
    if (state.running) return;
    state.running = true;
    try {
      await discoverFilmPlaceInventories();
      await discoverFilmPlaceReadings();
      if (hasDueFilmPlaceReading()) (await import("@/lib/receipts/ltx-reference-measurement-server")).ensureLtxReferenceSemanticMeasurementWorker();
    } catch (error) { telemetryDeadLetter("film-place-reading.watch", error); }
    finally { state.running = false; }
  }
}

/*
 * THE SAME READER, FOR ANOTHER QUESTION: a Film still's people count (`film-still-people-server.ts`) asks this model
 * through exactly these calls (its health, its listed model, the picture's encoding and the streamed, gated question),
 * so there is one way to reach the picture reader, not two.
 */
export { defaultHealth as filmPictureReaderHealth, defaultListedModel as filmPictureReaderModel, defaultEncode as filmPictureReaderEncode, defaultAsk as askFilmPictureReader };
