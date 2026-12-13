import "server-only";
import { createHash } from "node:crypto";
import path from "node:path";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { withDirectHeavyGpu } from "@/lib/projects/gpu-busy";
import { readLocalArtifactWithIdentity } from "@/lib/projects/local-artifact-identity";
import { logActivity } from "@/lib/projects/activity";
import { telemetryDeadLetter } from "@/lib/qa/intelligence";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import {
  FILM_STILL_PEOPLE_INSTRUMENT, FILM_STILL_PEOPLE_PROMPT, filmStillExpectedPeople, filmStillPeopleMismatch, filmStillPeopleWords,
  parseFilmStillPeopleAnswer, type FilmStillPeopleCheck, type FilmStillPeopleReadV1,
} from "./film-still-people";
import {
  askFilmPictureReader, filmPictureReaderEncode, filmPictureReaderHealth, filmPictureReaderModel, FilmPlaceReaderUnavailable,
} from "./planning/film-place-reading-worker-server";

/**
 * A FILM STILL'S PEOPLE, COUNTED ONCE AND RECORDED (owner, 2026-12-07; the question and what it is for are in
 * `film-still-people.ts`).
 *
 * WHERE IT LIVES. One immutable row per still in `director_ledger` (kind `film-still-people`), keyed by the project, the
 * shot and the keyframe Run that drew the still: the question, the exact picture read (its sha-256), the model, the
 * answer, the number and where. A new still is a new Run and a new row; a row is never rewritten. A still whose
 * picture could not be read is recorded too, with why, so it is not asked again. The row carries no Director evidence
 * marker, so it is not in the Director's feed.
 *
 * WHO READS. Nothing new: the semantic QA worker, the vision model's one serialized owner, runs one count a pass
 * (`runNextFilmStillPeopleCheck`, called from `ltx-reference-measurement-server.ts` after a due place reading), under the
 * same shared reservation renders and quality reviews take (`withDirectHeavyGpu`), through the same gated, streamed
 * question as the place reading. A reader that is down holds nothing and is tried again after a growing pause.
 *
 * WHAT ASKS. The shots themselves are the queue: a Film shot with a drawn still, a keyframe Run, a planned number of
 * people and no row for that Run is due. A minute's watch started with the server (never by a GET) looks for them and
 * wakes the QA worker, so a new still is counted within a minute or so of landing.
 */

const KIND = "film-still-people";
const SCHEMA = "film-still-people@1";
const MINUTE = 60_000;

export interface FilmStillPeopleRecordV1 {
  readonly schema: typeof SCHEMA;
  readonly projectId: string;
  readonly shotId: string;
  readonly keyframeRunId: string;
  readonly expected: number;
  readonly instrument: string;
  readonly prompt: string;
  readonly picture: { readonly filename: string; readonly sha256: string; readonly byteLength: number } | null;
  readonly sent: { readonly sha256: string; readonly width: number; readonly height: number } | null;
  readonly model: { readonly listed: string | null; readonly answered: string | null };
  readonly answer: string | null;
  readonly read: FilmStillPeopleReadV1 | null;
  /** Why the still could not be read, when it could not. */
  readonly error: string | null;
  readonly durationMs: number;
  readonly readAt: string;
}

const rowId = (projectId: string, shotId: string, keyframeRunId: string) => `${KIND}:${projectId}:${shotId}:${keyframeRunId}`;
function parseRecord(text: string | null | undefined): FilmStillPeopleRecordV1 | null {
  try {
    const value = text ? JSON.parse(text) as FilmStillPeopleRecordV1 : null;
    return value?.schema === SCHEMA && typeof value.keyframeRunId === "string" ? value : null;
  } catch { return null; }
}

/** Every recorded count for this project's shots, by row id; read-only, so a GET may ask. */
function recordedFor(projectId: string): Map<string, FilmStillPeopleRecordV1> {
  const rows = readExistingDirectorLedger((db) => db.prepare("SELECT id, action_json FROM director_ledger WHERE kind = ? AND project_id = ?").all(KIND, projectId) as { id: string; action_json: string }[]) ?? [];
  return new Map(rows.flatMap((row) => { const record = parseRecord(row.action_json); return record ? [[row.id, record] as const] : []; }));
}

/** A shot this check is about: a Film shot with a drawn still from a keyframe Run, and a planned number of people. */
function checkable(project: Project, shot: Shot): { readonly keyframe: ComfyRef; readonly keyframeRunId: string; readonly expected: number } | null {
  if (!shot.keyframe || !shot.keyframeRunId) return null;
  const expected = filmStillExpectedPeople(project, shot);
  return expected === null ? null : { keyframe: shot.keyframe, keyframeRunId: shot.keyframeRunId, expected };
}

/** Each checkable shot's check for its CURRENT still, by shot id: what the Still and Motion steps show. */
export function filmStillPeopleChecks(project: Project): Record<string, FilmStillPeopleCheck> {
  const recorded = recordedFor(project.id);
  const checks: Record<string, FilmStillPeopleCheck> = {};
  for (const shot of project.shots) {
    const due = checkable(project, shot);
    if (!due) continue;
    const record = recorded.get(rowId(project.id, shot.id, due.keyframeRunId));
    checks[shot.id] = record
      ? { shotId: shot.id, keyframeRunId: due.keyframeRunId, expected: record.expected, state: record.read ? "read" : "failed", people: record.read?.people ?? null, where: record.read?.where ?? [], error: record.error, readAt: record.readAt }
      : { shotId: shot.id, keyframeRunId: due.keyframeRunId, expected: due.expected, state: "waiting", people: null, where: [], error: null, readAt: null };
  }
  return checks;
}

function record(value: FilmStillPeopleRecordV1): void {
  cockpitDb().prepare(`INSERT OR IGNORE INTO director_ledger (id, kind, project_id, shot_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, NULL, '[]', ?, 'executed', 'keyframes', ?, ?)`).run(rowId(value.projectId, value.shotId, value.keyframeRunId), KIND, value.projectId, value.shotId,
    "How many people a Film still shows", JSON.stringify(value), value.readAt, value.readAt);
}

/* ------------------------------------------------------------------ the reader */

export interface FilmStillPeopleDependencies {
  readonly now: () => Date;
  readonly list: () => Promise<readonly Project[]>;
  readonly reserve: <T>(ownerId: string, action: () => Promise<T>) => Promise<{ readonly admitted: true; readonly value: T } | { readonly admitted: false; readonly reason: string }>;
  readonly health: () => Promise<string | null>;
  readonly listedModel: () => Promise<string | null>;
  readonly picture: (ref: ComfyRef) => Promise<{ readonly bytes: Uint8Array; readonly sha256: string; readonly byteLength: number }>;
  readonly encode: (bytes: Uint8Array, instrument: { readonly width: number; readonly quality: number }) => Promise<{ readonly bytes: Buffer; readonly width: number; readonly height: number }>;
  readonly ask: (input: { readonly image: Buffer; readonly prompt: string; readonly maxTokens?: number; readonly temperature?: number }) => Promise<{ readonly text: string; readonly model: string | null; readonly finish?: string | null }>;
  readonly log: (projectId: string, message: string) => void;
  readonly record: (value: FilmStillPeopleRecordV1) => void;
}

const DEFAULTS: FilmStillPeopleDependencies = {
  now: () => new Date(),
  list: async () => (await import("@/lib/projects/store")).listProjectsReadOnly(),
  reserve: (ownerId, action) => withDirectHeavyGpu("Film still people count · CPU", async () => action(), { ownerId }),
  health: filmPictureReaderHealth,
  listedModel: filmPictureReaderModel,
  picture: async (ref) => { const read = await readLocalArtifactWithIdentity(ref); return { bytes: read.bytes, sha256: read.sha256, byteLength: read.byteLength }; },
  encode: filmPictureReaderEncode,
  ask: askFilmPictureReader,
  log: (projectId, message) => { void logActivity(projectId, "still", message).catch(() => undefined); },
  record,
};

interface Due { readonly project: Project; readonly shot: Shot; readonly keyframe: ComfyRef; readonly keyframeRunId: string; readonly expected: number }

/** The checkable shots with no recorded count for their current still, film order, oldest project first. */
export function dueFilmStillPeople(projects: readonly Project[]): Due[] {
  const due: Due[] = [];
  for (const project of projects) {
    if (!project.shots.some((shot) => shot.film && shot.keyframeRunId)) continue;
    const recorded = recordedFor(project.id);
    for (const shot of [...project.shots].sort((a, b) => a.index - b.index)) {
      const target = checkable(project, shot);
      if (target && !recorded.has(rowId(project.id, shot.id, target.keyframeRunId))) due.push({ project, shot, ...target });
    }
  }
  return due;
}

/** The process's view between passes: how many were due at the last look (-1: not looked yet), and the pause after an unavailable reader. */
interface ReaderState { due: number; attempts: number; retryAfterMs: number }
const STATE_KEY = "__zerobandwidthFilmStillPeopleV1";
function state(): ReaderState {
  const host = globalThis as typeof globalThis & { [STATE_KEY]?: ReaderState };
  return host[STATE_KEY] ??= { due: -1, attempts: 0, retryAfterMs: 0 };
}
/** The pause after the reader was unavailable `attempts` times: one minute, doubling, at most fifteen. */
export function filmStillPeopleRetryMs(attempts: number): number { return Math.min(15 * MINUTE, MINUTE * 2 ** Math.max(0, attempts - 1)); }

/** Whether a count is due now (the QA worker's "anything pending"): one was due at the last look and the reader is not paused. */
export function hasDueFilmStillPeopleCheck(now = Date.now()): boolean {
  const s = state();
  return s.due !== 0 && now >= s.retryAfterMs;
}

export interface FilmStillPeoplePass {
  readonly worked: boolean;
  readonly deferred: boolean;
  /** How long until a count is worth trying again, or null when none waits. */
  readonly nextDueMs: number | null;
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type Outcome = { readonly kind: "recorded"; readonly value: FilmStillPeopleRecordV1 } | { readonly kind: "unavailable"; readonly why: string };

/** The count itself, inside the reservation: the exact picture, the model it is meant for, the question, the answer read strictly. */
async function countOne(due: Due, d: FilmStillPeopleDependencies): Promise<Outcome> {
  const started = d.now().getTime();
  const instrument = `${FILM_STILL_PEOPLE_INSTRUMENT.id}@${FILM_STILL_PEOPLE_INSTRUMENT.version}`;
  const base = { schema: SCHEMA, projectId: due.project.id, shotId: due.shot.id, keyframeRunId: due.keyframeRunId, expected: due.expected, instrument, prompt: FILM_STILL_PEOPLE_PROMPT } as const;
  const failed = (why: string, rest: Partial<FilmStillPeopleRecordV1> = {}): Outcome => ({ kind: "recorded", value: {
    ...base, picture: null, sent: null, model: { listed: null, answered: null }, answer: null, read: null, ...rest, error: why, durationMs: d.now().getTime() - started, readAt: d.now().toISOString(),
  } });
  const listed = await d.listedModel();
  const served = listed ? path.basename(listed) : null;
  if (served !== FILM_STILL_PEOPLE_INSTRUMENT.model) return { kind: "unavailable", why: served
    ? `the picture reader is serving ${served}, not ${FILM_STILL_PEOPLE_INSTRUMENT.model}, the model this count is asked of`
    : "the picture reader did not say which model it is serving" };
  let picture: Awaited<ReturnType<FilmStillPeopleDependencies["picture"]>>;
  try { picture = await d.picture(due.keyframe); } catch (error) { return failed(`its still could not be read (${message(error)})`); }
  const pictureFacts = { filename: due.keyframe.filename, sha256: picture.sha256, byteLength: picture.byteLength };
  let sent: Awaited<ReturnType<FilmStillPeopleDependencies["encode"]>>;
  try { sent = await d.encode(picture.bytes, FILM_STILL_PEOPLE_INSTRUMENT); } catch (error) { return failed(`its still could not be prepared (${message(error)})`, { picture: pictureFacts }); }
  const sentFacts = { sha256: sha(sent.bytes), width: sent.width, height: sent.height };
  let answer: Awaited<ReturnType<FilmStillPeopleDependencies["ask"]>>;
  try { answer = await d.ask({ image: sent.bytes, prompt: FILM_STILL_PEOPLE_PROMPT, maxTokens: FILM_STILL_PEOPLE_INSTRUMENT.maxTokens, temperature: FILM_STILL_PEOPLE_INSTRUMENT.temperature }); }
  catch (error) {
    if (error instanceof FilmPlaceReaderUnavailable) return { kind: "unavailable", why: error.message };
    return failed(`the picture reader gave no answer (${message(error)})`, { picture: pictureFacts, sent: sentFacts, model: { listed: served, answered: null } });
  }
  const read = parseFilmStillPeopleAnswer(answer.text);
  return { kind: "recorded", value: {
    ...base, picture: pictureFacts, sent: sentFacts, model: { listed: served, answered: answer.model }, answer: answer.text,
    read: read.ok ? read.value : null, error: read.ok ? null : read.error, durationMs: d.now().getTime() - started, readAt: d.now().toISOString(),
  } };
}

/**
 * ONE FINITE UNIT FOR THE QA WORKER: the first due still (film order) is counted and recorded, or left due with the
 * reader paused when it is unavailable. Never two at once, never outside the shared reservation, never a guess.
 */
export async function runNextFilmStillPeopleCheck(overrides: Partial<FilmStillPeopleDependencies> = {}): Promise<FilmStillPeoplePass> {
  const d = { ...DEFAULTS, ...overrides };
  const s = state(), nowMs = d.now().getTime();
  /* Nothing was due at the last look (the watch looks each minute): no list of every project. */
  if (s.due === 0) return { worked: false, deferred: false, nextDueMs: null };
  if (nowMs < s.retryAfterMs) return { worked: false, deferred: true, nextDueMs: s.retryAfterMs - nowMs };
  const due = dueFilmStillPeople(await d.list());
  s.due = due.length;
  const next = due[0];
  if (!next) return { worked: false, deferred: false, nextDueMs: null };
  const number = shotNumber(next.shot, next.project.shots);
  const unavailable = (why: string): FilmStillPeoplePass => {
    s.attempts += 1;
    const waitMs = filmStillPeopleRetryMs(s.attempts);
    s.retryAfterMs = nowMs + waitMs;
    if (s.attempts === 1) d.log(next.project.id, `Could not count the people in Shot ${number}'s still yet: ${why}. Trying again in a minute.`);
    return { worked: false, deferred: true, nextDueMs: waitMs };
  };
  /* A reader that is down holds nothing: it is found out before the shared reservation is taken. */
  const down = await d.health();
  if (down) return unavailable(down);
  const admitted = await d.reserve(`film-still-people:${next.shot.id}:${next.keyframeRunId}`, () => countOne(next, d));
  /* Renders, a quality review or a reading hold the reservation: nothing is recorded, and the still waits its turn. */
  if (!admitted.admitted) return { worked: false, deferred: true, nextDueMs: 5_000 };
  if (admitted.value.kind === "unavailable") return unavailable(admitted.value.why);
  s.attempts = 0; s.retryAfterMs = 0; s.due = Math.max(0, due.length - 1);
  const value = admitted.value.value;
  d.record(value);
  const check: FilmStillPeopleCheck = { shotId: value.shotId, keyframeRunId: value.keyframeRunId, expected: value.expected, state: value.read ? "read" : "failed", people: value.read?.people ?? null, where: value.read?.where ?? [], error: value.error, readAt: value.readAt };
  if (filmStillPeopleMismatch(check)) d.log(value.projectId, `${filmStillPeopleWords(check, number)} Open it before animating: draw it again, or change its words by hand.`);
  else if (!value.read) d.log(value.projectId, `Could not count the people in Shot ${number}'s still: ${value.error}`);
  return { worked: true, deferred: false, nextDueMs: s.due > 0 ? 0 : null };
}

/* ------------------------------------------------------------------ the watch */

async function look(): Promise<void> {
  const due = dueFilmStillPeople(await DEFAULTS.list());
  state().due = due.length;
  if (hasDueFilmStillPeopleCheck()) (await import("@/lib/receipts/ltx-reference-measurement-server")).ensureLtxReferenceSemanticMeasurementWorker();
}

const WATCH_KEY = "__zerobandwidthFilmStillPeopleWatchV1";
/** START THE WATCH, AT SERVER START ONLY (`instrumentation-node.ts`): each minute it looks for due stills and wakes the QA worker. */
export function ensureFilmStillPeopleWatch(): void {
  const host = globalThis as typeof globalThis & { [WATCH_KEY]?: { timer: ReturnType<typeof setInterval>; running: boolean } };
  if (host[WATCH_KEY]) return;
  const watch = { timer: setInterval(() => void tick(), MINUTE), running: false };
  watch.timer.unref?.();
  host[WATCH_KEY] = watch;
  const first = setTimeout(() => void tick(), 20_000);
  first.unref?.();
  async function tick() {
    if (watch.running) return;
    watch.running = true;
    try { await look(); } catch (error) { telemetryDeadLetter("film-still-people.watch", error); }
    finally { watch.running = false; }
  }
}
