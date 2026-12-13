import "server-only";
import { createHash } from "node:crypto";
import { isTransientPlanningStoreError, PlanningError } from "@/lib/projects/planning/artifact-store";
import { getPlanningJob } from "@/lib/projects/planning/job-store";
import { planningFindingStops } from "@/lib/projects/planning/finding-stops";
import { filmFindingLine, filmFixFindingMessage, isFilmFixNote } from "@/lib/projects/planning/film-fix-note";
import { queuePlanningRun, readPlanningStage } from "@/lib/projects/planning/planning-route-server";
import { refusalText } from "@/lib/server/refusal-text";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingDirectorLedger } from "./read-store";
import { filmFixNote } from "./film-next-step";
import {
  DIRECTOR_FIX_LOOP_MAX_ROUNDS, directorFixLoopCleanWords, directorFixLoopList, directorFixLoopPartialWords,
  type DirectorFixLoopCode, type DirectorFixLoopReading, type DirectorFixLoopRound, type DirectorFixLoopStatus,
} from "./fix-loop";

/**
 * ONE FIX PRESS FIXES UNTIL CLEAN (owner, 2026-12-06; the words are `fix-loop.ts`). The card's "Fix these with the Director"
 * press queues one correction pass, as before. When that pass settles, this carries on by itself: while the checks still find
 * problems on the version it wrote, and each round found fewer than the one before, it asks for another correction of that
 * newest version, up to four rounds in all. Every round is the same artist request: the press's own recorded turn, with the
 * same kind of note the card composes (`filmFixNote`) from the newest version's own findings. Nothing is ever accepted here.
 *
 * WHEN IT RUNS. The planning runner asks it when a pass settles and when the runner starts (`kickAfterSettle`, `drain`), so it
 * works with the browser closed and after a restart; there is no loop, timer or queue of its own, and every pass is queued
 * through the planning owner (`queuePlanningRun`), which checks the lock, the base and the inputs again.
 *
 * WHEN IT STOPS. At no problems left; when a round left as many or more than it started with; after the fourth round; when
 * the version is locked or out of date; when a round failed or was stopped. And it ends, without another round, as soon as
 * the artist does anything of their own: any new turn of theirs in the conversation, an accept or a reject of a version of
 * this stage and key, or another pass for it.
 *
 * ONLY A FIX PRESS STARTS ONE (`startDirectorFixLoop`, from the conversation's request-correction owner): a correction whose
 * note is the checks' own findings, sent with the version it revises. A correction in the artist's own words never does.
 *
 * NO SECOND ROUND AFTER A RESTART. The row is compared and set as a whole, one step at a time in this process. A next round
 * queued just before a restart, before its row was written, is found by its job (this stage and key, the version it revises
 * and a Fix note) and adopted, never queued again; the planning owner refuses a second active pass for one stage and key too.
 *
 * One row on the Director's ledger per press, with no evidence marker, so it never appears in the Director's feed.
 */
const KIND = "director-fix-loop";
const SCHEMA = "director-fix-loop-v1";

export interface DirectorFixLoop {
  readonly schema: typeof SCHEMA;
  readonly loopId: string;
  readonly projectId: string;
  readonly stage: string;
  readonly key: string;
  /** The artist's press: its request and its recorded turn. Every round is this request. */
  readonly requestId: string;
  readonly userMessageId: string;
  readonly found: number;
  readonly maxRounds: number;
  readonly rounds: readonly DirectorFixLoopRound[];
  readonly status: DirectorFixLoopStatus;
  readonly code: DirectorFixLoopCode | null;
  readonly text: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/* ── the record ────────────────────────────────────────────────────────────────────────────────────────────────── */

function parse(text: string | null | undefined): DirectorFixLoop | null {
  try { const row = JSON.parse(text ?? "null") as DirectorFixLoop | null; return row?.schema === SCHEMA ? row : null; } catch { return null; }
}
/** Oldest first; read-only, so a GET may ask. */
function records(projectId?: string, fixing = false): DirectorFixLoop[] {
  const rows = readExistingDirectorLedger((db) => db.prepare(`SELECT action_json FROM director_ledger WHERE kind = ?${projectId ? " AND project_id = ?" : ""}${fixing ? " AND status = 'waiting'" : ""} ORDER BY created_at, rowid`)
    .all(KIND, ...(projectId ? [projectId] : [])) as { action_json: string | null }[]) ?? [];
  return rows.flatMap((row) => parse(row.action_json) ?? []);
}
const record = (loopId: string, projectId: string) => records(projectId).find((row) => row.loopId === loopId) ?? null;
const ledgerStatus = (status: DirectorFixLoopStatus) => status === "fixing" ? "waiting" : status === "done" ? "executed" : "resolved";
/** Compare and set on the whole row: a step that lost to another writes nothing. */
function save(next: DirectorFixLoop, previous: DirectorFixLoop): boolean {
  return cockpitDb().prepare("UPDATE director_ledger SET action_json = ?, status = ?, updated_at = ? WHERE id = ? AND kind = ? AND action_json = ?")
    .run(JSON.stringify(next), ledgerStatus(next.status), next.updatedAt, next.loopId, KIND, JSON.stringify(previous)).changes === 1;
}
const reading = (row: DirectorFixLoop): DirectorFixLoopReading => ({ loopId: row.loopId, stage: row.stage, key: row.key, status: row.status, code: row.code,
  found: row.found, maxRounds: row.maxRounds, rounds: row.rounds, text: row.text, createdAt: row.createdAt, updatedAt: row.updatedAt });
/** This project's fix loops, oldest first. */
export function readDirectorFixLoops(projectId: string): DirectorFixLoopReading[] {
  return records(projectId).map(reading);
}

/* ── what the checks found ─────────────────────────────────────────────────────────────────────────────────────── */

interface CheckedVersion { readonly id: string; readonly content: unknown; readonly findings: readonly unknown[] }
/** The problems the checks found on a version that stop it being accepted, each once, as the card counts and sends them. */
export function directorFixLoopProblems(findings: readonly unknown[]): string[] {
  return [...new Set(findings.flatMap((entry) => planningFindingStops(entry) ? [filmFixFindingMessage(entry) ?? "Unresolved review finding"] : []))];
}
/** The next round's note: exactly what the card's Fix press sends for this version (`filmFixNote`). */
function roundNote(version: CheckedVersion): string {
  const flagged = version.findings.flatMap((entry) => {
    const finding = entry as { severity?: unknown; match?: unknown; code?: unknown } | null;
    return finding && typeof finding === "object" && (finding.severity === "block" || finding.severity === "gate") ? [finding] : [];
  });
  const words = flagged.flatMap((entry) => typeof entry.match === "string" && !/^(?:CONT|BLOCK|SCENE)-/.test(String(entry.code ?? "")) ? [entry.match] : []);
  return filmFixNote(directorFixLoopProblems(version.findings), { content: version.content, words, findings: version.findings });
}
const leftLines = (version: CheckedVersion | null) => version ? directorFixLoopProblems(version.findings).map((line) => filmFindingLine(line, version.content)) : [];

/* ── one step ──────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface DirectorFixLoopDependencies {
  readonly queue: typeof queuePlanningRun;
  readonly stage: typeof readPlanningStage;
}
const DEFAULTS: DirectorFixLoopDependencies = { queue: queuePlanningRun, stage: readPlanningStage };
const now = () => new Date().toISOString();

/** Whether the artist has said anything in this conversation since the press: any later turn of theirs. */
function artistSpokeSince(row: DirectorFixLoop): boolean {
  const said = readExistingDirectorLedger((db) => db.prepare(`SELECT 1 FROM director_ledger WHERE kind = 'project-chat-user' AND project_id = ? AND id != ?
    AND rowid > (SELECT rowid FROM director_ledger WHERE id = ? AND kind = 'project-chat-user')`).get(row.projectId, row.userMessageId, row.userMessageId));
  return said !== undefined && said !== null;
}

type Patch = Partial<Pick<DirectorFixLoop, "rounds" | "status" | "code" | "text">>;
const ended = (code: DirectorFixLoopCode, text: string, rounds?: readonly DirectorFixLoopRound[]): Patch => ({ status: "ended", code, text, ...(rounds ? { rounds } : {}) });
const stopped = (code: DirectorFixLoopCode, text: string, rounds?: readonly DirectorFixLoopRound[]): Patch => ({ status: "stopped", code, text, ...(rounds ? { rounds } : {}) });
/** "I fixed 3 of 27 so far." — said before why it stopped early; nothing when no round had settled. */
function soFar(row: DirectorFixLoop, rounds: readonly DirectorFixLoopRound[]): string {
  const after = [...rounds].reverse().find((round) => round.after !== null)?.after;
  return after === undefined || after === null ? "" : after >= row.found ? " None of the problems is fixed yet." : ` I fixed ${row.found - after} of ${row.found} so far.`;
}

/** The next change to one loop, or null while its round is still being written. */
async function step(row: DirectorFixLoop, deps: DirectorFixLoopDependencies): Promise<Patch | null> {
  const current = row.rounds.at(-1);
  const job = current ? getPlanningJob(current.planningJobId) : null;
  if (!current || !job) return stopped("refused", "I couldn't find my fix's own pass, so I stopped. Your version is as it was; you can fix it by hand or ask me again.");
  if (job.status === "queued" || job.status === "running") return null;
  /* The round as it settled: the version it wrote and what the checks found on it, recorded whatever happens next. */
  const { versions, jobs } = (await deps.stage(row.projectId, row.stage, row.key)).body;
  const written = job.status === "done" ? versions.find((version) => version.id === job.artifactId) ?? null : null;
  const left = leftLines(written), after = written ? left.length : null;
  const rounds: DirectorFixLoopRound[] = [...row.rounds.slice(0, -1), { ...current, artifactId: written?.id ?? null, after }];
  /* The artist's own move ends it: anything they said since the press, or a decision on this stage and key. */
  if (artistSpokeSince(row)) return ended("artist", `I stopped fixing what my checks found because you asked for something new.${soFar(row, rounds)}`, rounds);
  if (versions.some((version) => version.decidedAt && version.decidedAt >= row.createdAt))
    return ended("decided", `I stopped fixing what my checks found because you decided on a version.${soFar(row, rounds)}`, rounds);
  /* Another pass for this stage and key: a next round queued before a restart is adopted; anything else ends the loop. */
  const ours = new Set(row.rounds.map((round) => round.planningJobId));
  const others = jobs.filter((other) => !ours.has(other.id) && other.createdAt >= row.createdAt);
  if (others.length) {
    const next = others.length === 1 && written && after !== null && others[0].baseArtifactId === written.id && isFilmFixNote(others[0].note) ? others[0] : null;
    if (!next) return ended("other-pass", `I stopped fixing what my checks found because another pass started for it.${soFar(row, rounds)}`, rounds);
    return { rounds: [...rounds, { round: current.round + 1, planningJobId: next.id, baseArtifactId: written!.id, before: after!, artifactId: null, after: null }] };
  }
  if (job.status === "cancelled") return stopped("cancelled", `My fix was stopped before it was finished.${soFar(row, rounds)} The rest are on the card — you can fix them by hand or ask me again.`, rounds);
  if (job.status === "failed" || !written || after === null) {
    const why = (job.error ?? "the pass ended without an answer").replace(/[.\s]+$/, "");
    return stopped("failed", `Round ${current.round} of my fix didn't finish: ${why}.${soFar(row, rounds)} The rest are on the card — you can fix them by hand or ask me again.`, rounds);
  }
  const newest = versions.filter((version) => version.status === "draft" || version.status === "accepted").sort((a, b) => b.version - a.version)[0];
  if (newest?.id !== written.id) return ended("newer-version", `I stopped fixing what my checks found because there is a newer version.${soFar(row, rounds)}`, rounds);
  if (written.stale) return stopped("stale", `I stopped fixing: what it is made from changed while I was fixing it.${after ? ` ${after === 1 ? "This one is" : `These ${after} are`} left: ${directorFixLoopList(left)}.` : ""} Ask me for a new version.`, rounds);
  if (after === 0) return { status: "done", code: "clean", text: directorFixLoopCleanWords(row.found, row.stage), rounds };
  /* A round that did not help is not tried again: the same press would only spend the next round the same way. */
  if (after >= current.before) return stopped("no-progress", directorFixLoopPartialWords(row.found, left), rounds);
  if (rounds.length >= row.maxRounds) return stopped("rounds", directorFixLoopPartialWords(row.found, left), rounds);
  if (versions.some((version) => version.status === "accepted" && version.locked))
    return stopped("locked", `I stopped fixing: the accepted version is locked.${soFar(row, rounds)} Unlock it, then ask me again.`, rounds);
  let planningJobId: string | null;
  try {
    planningJobId = (await deps.queue(row.projectId, row.stage, { key: row.key, note: roundNote(written), fresh: true, baseArtifactId: written.id })).body.planningJobId;
  } catch (error) {
    if (isTransientPlanningStoreError(error)) throw error;
    const why = refusalText(error, "the next round could not start", "Queuing a Director fix round failed").replace(/[.\s]+$/, "");
    return stopped(error instanceof PlanningError && /locked/i.test(why) ? "locked" : "refused", `I stopped fixing: ${why}.${soFar(row, rounds)} You can fix the rest by hand or ask me again.`, rounds);
  }
  if (!planningJobId) return stopped("kept", `I stopped fixing: my next round has to wait for its pictures.${soFar(row, rounds)} Ask me again once they are read.`, rounds);
  return { rounds: [...rounds, { round: current.round + 1, planningJobId, baseArtifactId: written.id, before: after, artifactId: null, after: null }] };
}

/* One at a time in this process: the runner's settle and its start would otherwise step the same row twice. */
const host = globalThis as typeof globalThis & { __zerobandwidthDirectorFixLoops?: Promise<void> };
/** Carry every fixing loop as far as it can go now. Called when a planning pass settles and when the runner starts. */
export function advanceDirectorFixLoops(overrides: Partial<DirectorFixLoopDependencies> = {}): Promise<void> {
  const deps = { ...DEFAULTS, ...overrides };
  const run = (host.__zerobandwidthDirectorFixLoops ?? Promise.resolve()).then(async () => {
    for (const row of records(undefined, true)) await carry(row.loopId, row.projectId, deps);
  });
  host.__zerobandwidthDirectorFixLoops = run.catch(() => undefined);
  return run;
}
async function carry(loopId: string, projectId: string, deps: DirectorFixLoopDependencies): Promise<void> {
  for (let busy = 0; ;) {
    const row = record(loopId, projectId);
    if (!row || row.status !== "fixing") return;
    let patch: Patch | null;
    try { patch = await step(row, deps); }
    catch (error) {
      /* Another transaction on the shared connection: the same step again shortly, then at the next settled pass. */
      if (isTransientPlanningStoreError(error)) { if ((busy += 1) > 40) return; await new Promise((resolve) => setTimeout(resolve, 250)); continue; }
      patch = stopped("refused", `I stopped fixing: ${refusalText(error, "something went wrong, and the detail is in the server log", "Carrying on a Director fix failed").replace(/[.\s]+$/, "")}. You can fix the rest by hand or ask me again.`);
    }
    /* A new round, or the end, is progress; a round still being written leaves the row as it is. */
    if (!patch || !save({ ...row, ...patch, updatedAt: now() }, row)) return;
  }
}

/* ── the press ─────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Record the loop a Fix press starts: its first round is the pass the press just queued. Called by the conversation's
 * request-correction owner for a Fix press only, under the artist's recorded turn; a press replayed under the same request
 * answers the loop already recorded. A press on a version the checks found nothing on starts none.
 */
export function startDirectorFixLoop(input: { readonly projectId: string; readonly stage: string; readonly key: string; readonly requestId: string;
  readonly userMessageId: string; readonly version: CheckedVersion; readonly planningJobId: string }): DirectorFixLoopReading | null {
  const found = directorFixLoopProblems(input.version.findings).length;
  if (!found) return null;
  const loopId = `${KIND}-${createHash("sha256").update(`${input.projectId}:${input.requestId}`).digest("hex")}`;
  const existing = record(loopId, input.projectId);
  if (existing) return reading(existing);
  const stamp = now();
  const row: DirectorFixLoop = { schema: SCHEMA, loopId, projectId: input.projectId, stage: input.stage, key: input.key, requestId: input.requestId,
    userMessageId: input.userMessageId, found, maxRounds: DIRECTOR_FIX_LOOP_MAX_ROUNDS,
    rounds: [{ round: 1, planningJobId: input.planningJobId, baseArtifactId: input.version.id, before: found, artifactId: null, after: null }],
    status: "fixing", code: null, text: null, createdAt: stamp, updatedAt: stamp };
  cockpitDb().prepare(`INSERT INTO director_ledger (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, '[]', ?, 'waiting', 'design', ?, ?) ON CONFLICT(id) DO NOTHING`)
    .run(loopId, KIND, input.projectId, `Fix what the checks found · ${input.stage}${input.key ? ` · ${input.key}` : ""}`, JSON.stringify(row), stamp, stamp);
  return reading(record(loopId, input.projectId) ?? row);
}
