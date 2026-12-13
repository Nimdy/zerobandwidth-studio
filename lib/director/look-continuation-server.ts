import "server-only";
import { createHash } from "node:crypto";
import { getProjectReadOnly } from "@/lib/projects/store";
import { currentAcceptedPlanningArtifact, getPlanningArtifact, isTransientPlanningStoreError, PlanningError } from "@/lib/projects/planning/artifact-store";
import { activePlanningJob, getPlanningJob } from "@/lib/projects/planning/job-store";
import { parseFilmDesignStyleV1 } from "@/lib/projects/planning/film-design";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { planningConfirmation, planningFindings } from "@/lib/projects/planning/planning-card-model";
import { acceptPlanningStageArtifact, queuePlanningRun, readPlanningStage } from "@/lib/projects/planning/planning-route-server";
import { planningGuidanceInput, planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";
import { storyboardSketchEngineHardwareRefusal } from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { refusalText } from "@/lib/server/refusal-text";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingDirectorLedger } from "./read-store";
import { writeLedger } from "./service";
import { authorizeFilmLookPreviews, directorArtistTurnRecorded } from "./proof-authorization-server";
import type { DirectorLookContinuationReading, DirectorPitchLetter } from "./conversation-types";

/**
 * CHOOSING A LOOK CARRIES ON BY ITSELF (owner, 2026-12-04: "yes on both"; a recorded exception to AGENTS.md section 4).
 *
 * A new artist was stuck on step 2 for a day: choosing a look stopped at a style draft written for the previous look, and
 * the style written next waited for a Fix over one word. Choosing a look now also approves the visual style written from
 * it. This is that decision's record and its one successor: the style pass, its acceptance, its board write, and then the
 * next text pass (the cast), which waits for the artist as it always did.
 *
 * The record is one row on the Director's existing ledger, traced to the artist's own turn; without that turn nothing is
 * accepted. The planning runner calls `advanceFilmLookContinuations` when a pass settles and when it starts, so it works
 * with the browser closed and after a restart; there is no loop, timer or queue of its own. Every write is the planning
 * owner's. Craft findings left after the pass's own retakes are recorded as accepted with the look and stop nothing. It
 * stops, in plain words, only for a real problem. Choosing another look ends it. A style that is already accepted and
 * current is never replaced here: a change to it waits for the artist's review.
 */
const KIND = "film-look-continuation";
const SCHEMA = "film-look-continuation-v1";
const STYLE = "film-design-style", CAST = "film-design-presence";
const ACTIVE: ReadonlySet<string> = new Set(["writing", "accepting", "next"]);

export type FilmLookStopCode = "cast" | "locked" | "inputs" | "hardware" | "confirm" | "board" | "failed" | "cancelled" | "character" | "next" | "refused";
export interface FilmLookContinuation {
  readonly schema: typeof SCHEMA;
  readonly continuationId: string;
  readonly projectId: string;
  readonly requestId: string;
  /** The artist's recorded turn that chose the look (or asked to carry on from it). */
  readonly userMessageId: string;
  readonly look: { readonly artifactId: string; readonly version: number; readonly contentSha: string; readonly letter: DirectorPitchLetter; readonly title: string };
  readonly identitySha: string;
  /** writing the style; accepting it; queueing the next pass; done; stopped for the artist; ended by another choice. */
  readonly status: "writing" | "accepting" | "next" | "done" | "stopped" | "ended";
  readonly stylePlanningJobId: string | null;
  readonly styleArtifactId: string | null;
  /** When this accepted the style; null while it has not, and when the artist had already accepted it. */
  readonly styleAcceptedAt: string | null;
  /** A draft that could not be accepted before (its cast or its sketch engine), so asking again writes another. */
  readonly refusedStyleId: string | null;
  readonly nextPlanningJobId: string | null;
  readonly nextStage: string | null;
  readonly reason: { readonly code: FilmLookStopCode; readonly text: string } | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
const identity = (row: Pick<FilmLookContinuation, "projectId" | "requestId" | "userMessageId" | "look">) =>
  planningSha(planningJsonValue({ projectId: row.projectId, requestId: row.requestId, userMessageId: row.userMessageId, look: row.look }));

/* ── the record ─────────────────────────────────────────────────────────────────────────────────────────────────── */

function parse(text: string | null): FilmLookContinuation | null {
  try { const row = JSON.parse(text ?? "null") as FilmLookContinuation | null; return row?.schema === SCHEMA && identity(row) === row.identitySha ? row : null; } catch { return null; }
}
/** Oldest first; read-only, so a GET may ask. */
function records(projectId?: string): FilmLookContinuation[] {
  const rows = readExistingDirectorLedger((db) => db.prepare(`SELECT action_json FROM director_ledger WHERE kind = ?${projectId ? " AND project_id = ?" : ""} ORDER BY created_at, rowid`)
    .all(KIND, ...(projectId ? [projectId] : [])) as { action_json: string | null }[]) ?? [];
  return rows.flatMap((row) => parse(row.action_json) ?? []);
}
const record = (id: string, projectId: string) => records(projectId).find((row) => row.continuationId === id) ?? null;
/** Compare and set on the whole row: a step that lost to a newer choice writes nothing. */
function save(next: FilmLookContinuation, previous: FilmLookContinuation): boolean {
  return cockpitDb().prepare("UPDATE director_ledger SET action_json = ?, status = ?, updated_at = ? WHERE id = ? AND kind = ? AND action_json = ?")
    .run(JSON.stringify(next), ACTIVE.has(next.status) ? "approved" : next.status === "done" ? "executed" : "resolved", next.updatedAt, next.continuationId, KIND, JSON.stringify(previous)).changes === 1;
}

/** What the page and the conversation show for one continuation, in the artist's words. */
function reading(row: FilmLookContinuation): DirectorLookContinuationReading {
  const text = row.status === "stopped" ? row.reason!.text
    : row.status === "ended" ? `You chose another look, so I left ${row.look.title}.`
    : row.status === "writing" || row.status === "accepting" ? `I'm writing the visual style for ${row.look.title}, then your cast.`
    : `Your visual style is ready.${row.status === "next" || row.nextStage === CAST ? " Next, your cast." : ""}`;
  return { continuationId: row.continuationId, letter: row.look.letter, title: row.look.title, lookArtifactId: row.look.artifactId, lookContentSha: row.look.contentSha, status: row.status, text,
    reason: row.reason, stylePlanningJobId: row.stylePlanningJobId, styleArtifactId: row.styleArtifactId, styleAccepted: row.styleAcceptedAt !== null,
    nextPlanningJobId: row.nextPlanningJobId, createdAt: row.createdAt, updatedAt: row.updatedAt };
}
export function readFilmLookContinuations(projectId: string): DirectorLookContinuationReading[] {
  return records(projectId).map(reading);
}

/* ── the one successor ──────────────────────────────────────────────────────────────────────────────────────────── */

export interface FilmLookContinuationDependencies {
  readonly accept: typeof acceptPlanningStageArtifact;
  readonly queue: typeof queuePlanningRun;
  readonly stage: typeof readPlanningStage;
  /** The existing hand-off to the next text pass after the style. */
  readonly next: (projectId: string) => ReturnType<typeof import("./project-conversation-server").continueFilmPlanningAfterStyle>;
  readonly stopPass: (jobId: string) => Promise<unknown>;
  readonly previews: typeof authorizeFilmLookPreviews;
}
const DEFAULTS: FilmLookContinuationDependencies = {
  accept: acceptPlanningStageArtifact, queue: queuePlanningRun, stage: readPlanningStage,
  next: async (projectId) => (await import("./project-conversation-server")).continueFilmPlanningAfterStyle(projectId),
  stopPass: async (jobId) => (await import("@/lib/projects/queue-admin")).killQueueItem({ jobId }),
  previews: authorizeFilmLookPreviews,
};
const now = () => new Date().toISOString();
const stopped = (code: FilmLookStopCode, text: string, patch: Partial<FilmLookContinuation> = {}): Partial<FilmLookContinuation> => ({ ...patch, status: "stopped", reason: { code, text } });

function chosenLook(projectId: string) {
  const artifact = currentAcceptedPlanningArtifact(projectId, "film.look", ""), parsed = artifact ? parseFilmLookV1(artifact.content) : null;
  const pitch = parsed?.ok ? parsed.value.pitches.find((row) => row.letter === parsed.value.chosen) : null;
  return artifact && pitch ? { artifactId: artifact.id, version: artifact.version, contentSha: artifact.contentSha, letter: pitch.letter, title: pitch.title } : null;
}
/** The accepted story notes' own guidance, when its record still matches what the notes were read with. */
function notesGuidance(projectId: string): string | null {
  const notes = currentAcceptedPlanningArtifact(projectId, "film.notes", ""), job = notes?.planningJobId ? getPlanningJob(notes.planningJobId) : null;
  const guidance = notes && job?.artifactId === notes.id ? planningGuidanceInput("film-notes", notes.key, job.note) : null;
  return guidance && notes!.inputs[guidance.ref] === guidance.sha ? guidance.text : null;
}

/** The next change to one continuation, or null when it has to wait for a pass. */
async function step(row: FilmLookContinuation, deps: FilmLookContinuationDependencies): Promise<Partial<FilmLookContinuation> | null> {
  const { projectId, look } = row;
  if (!directorArtistTurnRecorded(projectId, row.userMessageId)) return stopped("refused", "I couldn't find the message where you chose this look, so I approved nothing. Choose the look again.");
  const same = () => chosenLook(projectId)?.contentSha === look.contentSha;
  if (!same()) return { status: "ended" };
  if (row.status === "next") {
    const active = activePlanningJob(projectId, CAST, "");
    if (active) return { status: "done", nextStage: CAST, nextPlanningJobId: active.id };
    const next = await deps.next(projectId);
    if (next.busy) return null;
    if (next.status === "queued") return { status: "done", nextStage: next.stage ?? null, nextPlanningJobId: next.planningJobId ?? null };
    if (next.needsCharacter) return stopped("character", `Your visual style is ready. ${look.title} needs someone who is not in your library yet, so make them before your cast.`);
    /* A cast already written waits for the artist; anything else that holds the cast is said. */
    return next.stage !== CAST || next.waitingForReview ? { status: "done", nextStage: next.stage ?? null }
      : stopped("next", "Your visual style is ready, but your cast can't start yet. Your story or your look may have changed; choose the look again to carry on.");
  }
  if (row.status === "accepting") {
    const result = await deps.accept(projectId, STYLE, { artifactId: row.styleArtifactId }, {
      decision: `accepted with the look you chose: ${look.letter}, ${look.title} (look version ${look.version}; your message ${row.userMessageId})`,
      stands: () => {
        if (record(row.continuationId, projectId)?.status !== "accepting" || !same() || !directorArtistTurnRecorded(projectId, row.userMessageId))
          throw new PlanningError("Another look was chosen.", 409);
      },
    });
    const styleAcceptedAt = row.styleAcceptedAt ?? now();
    if (result.body.projection.status === "failed") {
      return stopped("board", `Your visual style is approved, but it isn't on your board yet: ${result.body.projection.refusal}`, { styleAcceptedAt });
    }
    return { status: "next", styleAcceptedAt };
  }
  const [looks, styles] = [(await deps.stage(projectId, "film-look", "")).body, (await deps.stage(projectId, STYLE, "")).body];
  if (looks.versions.find((version) => version.status === "accepted")?.stale) {
    return stopped("inputs", "Your story or your cast changed after these looks were made, so I stopped before the visual style. Ask for new looks.");
  }
  const accepted = styles.versions.find((version) => version.status === "accepted");
  if (accepted && !accepted.stale) return { status: "next", styleArtifactId: accepted.id };
  if (styles.jobs.some((job) => job.status === "queued" || job.status === "running")) return null;
  if (accepted?.locked) return stopped("locked", "Your visual style is locked, so I left it as it is. Unlock it, then carry on with this look.");
  const draft = styles.versions.filter((version) => version.status === "draft" && !version.stale && version.id !== row.refusedStyleId).sort((a, b) => b.version - a.version)[0];
  if (draft) {
    const refused = { styleArtifactId: draft.id }, cast = planningFindings(draft.findings).filter((finding) => finding.severity === "block" && finding.code === "CAST");
    if (cast.length) return stopped("cast", `The visual style changes who is in your film, so I stopped: ${cast.map((finding) => finding.message).join(" ")}`, refused);
    const style = parseFilmDesignStyleV1(draft.content), hardware = style.ok && style.value.sketch ? storyboardSketchEngineHardwareRefusal(style.value.sketch.engine, currentRuntimePolicy().id) : null;
    if (hardware) return stopped("hardware", `This machine can't draw the sketches the visual style asks for: ${hardware}`, refused);
    const project = await getProjectReadOnly(projectId), confirm = project ? planningConfirmation(STYLE, "", draft.content, project) : null;
    if (confirm) return stopped("confirm", `I need your yes first. ${confirm.sentence}`, refused);
    return { status: "accepting", ...refused };
  }
  const job = row.stylePlanningJobId ? getPlanningJob(row.stylePlanningJobId) : null;
  if (job?.status === "failed") return stopped("failed", `I couldn't write the visual style: ${job.error ?? "the pass ended without an answer."}`);
  if (job?.status === "cancelled") return stopped("cancelled", "The visual style was stopped before it was finished.");
  if (job) return stopped("inputs", "Something the visual style is made from changed while I was writing it, so I didn't use it.");
  /* Missing, failed before, or written for another look: it is written now, for this one. */
  const queued = await deps.queue(projectId, STYLE, { key: "", note: notesGuidance(projectId), fresh: true });
  return { stylePlanningJobId: queued.body.planningJobId };
}

/* One at a time in this process: the runner's settle and the artist's press would otherwise step the same row twice. */
const host = globalThis as typeof globalThis & { __zerobandwidthLookContinuations?: Promise<void> };
/** Carry every active continuation as far as it can go now. Called when a planning pass settles and when the runner starts. */
export function advanceFilmLookContinuations(overrides: Partial<FilmLookContinuationDependencies> = {}): Promise<void> {
  const deps = { ...DEFAULTS, ...overrides };
  const run = (host.__zerobandwidthLookContinuations ?? Promise.resolve()).then(async () => {
    for (const row of records().filter((entry) => ACTIVE.has(entry.status))) await carry(row.continuationId, row.projectId, deps);
  });
  host.__zerobandwidthLookContinuations = run.catch(() => undefined);
  return run;
}
async function carry(id: string, projectId: string, deps: FilmLookContinuationDependencies): Promise<void> {
  for (let busy = 0; ;) {
    const row = record(id, projectId);
    if (!row || !ACTIVE.has(row.status)) return;
    let patch: Partial<FilmLookContinuation> | null;
    try { patch = await step(row, deps); }
    catch (error) {
      /* Another transaction on the shared connection: the same step again shortly, then at the next settled pass. */
      if (isTransientPlanningStoreError(error)) { if ((busy += 1) > 40) return; await new Promise((resolve) => setTimeout(resolve, 250)); continue; }
      patch = chosenLook(projectId)?.contentSha !== row.look.contentSha ? { status: "ended" }
        : stopped("refused", `I couldn't carry on with this look: ${refusalText(error, "something went wrong, and the detail is in the server log.", "Carrying on from a chosen look failed")}`);
    }
    /* Only a change of status or a newly queued pass is progress; waiting leaves the row as it is. */
    if (!patch || !save({ ...row, ...patch, updatedAt: now() }, row) || patch.status === undefined) return;
  }
}

/** The artist's turn this acts for: its project, its request and its recorded message. */
export interface FilmLookTurn { readonly projectId: string; readonly requestId: string; readonly userMessageId: string }

/**
 * Carry on from the look that is chosen now, under the artist's recorded turn. Asked again while it is carrying on, or once
 * it has, it answers the one already recorded. Any continuation for another look ends, and the style pass it queued stops.
 */
export async function carryOnFromFilmLook(turn: FilmLookTurn, overrides: Partial<FilmLookContinuationDependencies> = {}): Promise<{ readonly row: FilmLookContinuation; readonly reading: DirectorLookContinuationReading }> {
  const deps = { ...DEFAULTS, ...overrides };
  const style = (await deps.stage(turn.projectId, STYLE, "")).body.versions.find((version) => version.status === "accepted" && !version.stale) ?? null;
  /* From here to the row's write there is no await, so two presses cannot both start one. */
  const look = chosenLook(turn.projectId);
  if (!look) throw new PlanningError("Choose one of the three looks first.", 409);
  if (!directorArtistTurnRecorded(turn.projectId, turn.userMessageId)) throw new PlanningError("Only your own choice of a look can carry on from it.", 409);
  const id = `${KIND}-${createHash("sha256").update(`${turn.projectId}:${turn.requestId}`).digest("hex")}`;
  const rows = records(turn.projectId), last = rows.filter((row) => row.look.contentSha === look.contentSha).at(-1) ?? null;
  const lastNext = last?.nextPlanningJobId ? getPlanningJob(last.nextPlanningJobId)?.status : null;
  const standing = last && (ACTIVE.has(last.status) || last.status === "done" && style?.id === last.styleArtifactId && lastNext !== "failed" && lastNext !== "cancelled") ? last : null;
  const ended = rows.filter((row) => ACTIVE.has(row.status) && row !== standing);
  for (const row of ended) save({ ...row, status: "ended", updatedAt: now() }, row);
  if (!standing && !rows.some((row) => row.continuationId === id)) {
    const stamp = now(), retry = last?.status === "stopped" ? last : null;
    const unwritten = retry?.reason?.code === "board" && style?.id === retry.styleArtifactId;
    const row: FilmLookContinuation = { schema: SCHEMA, continuationId: id, ...turn, look, identitySha: identity({ ...turn, look }),
      status: unwritten ? "accepting" : "writing", stylePlanningJobId: null, styleArtifactId: unwritten ? retry!.styleArtifactId : null, styleAcceptedAt: unwritten ? retry!.styleAcceptedAt : null,
      refusedStyleId: retry && ["cast", "hardware"].includes(retry.reason!.code) ? retry.styleArtifactId : null,
      nextPlanningJobId: null, nextStage: null, reason: null, createdAt: stamp, updatedAt: stamp };
    writeLedger({ id, kind: KIND, projectId: turn.projectId, title: `Artist chose look ${look.letter} · ${look.title}`,
      thought: "Choosing a look also approves the visual style written from it, then the cast is written for the artist's review.",
      action: row, status: "approved", where: "design", evidence: [`artist turn ${turn.userMessageId}`, `planning artifact ${look.artifactId}`, `continuation sha ${row.identitySha}`] });
  }
  /* A pass still writing the other look's style would hold this one's up for minutes. */
  for (const row of ended) {
    const job = row.stylePlanningJobId && row.look.contentSha !== look.contentSha ? getPlanningJob(row.stylePlanningJobId) : null;
    if (job && (job.status === "queued" || job.status === "running")) await deps.stopPass(job.id);
  }
  await advanceFilmLookContinuations(overrides);
  const row = record(standing?.continuationId ?? id, turn.projectId);
  if (!row) throw new PlanningError("Your choice could not be read back. Reload and try again.", 409);
  return { row, reading: reading(row) };
}
/** The style version this continuation accepted, for the turn's own outcome. */
export const filmLookAcceptedStyle = (row: FilmLookContinuation) => row.styleAcceptedAt && row.styleArtifactId ? getPlanningArtifact(row.styleArtifactId) : null;

/* ── asking for looks ───────────────────────────────────────────────────────────────────────────────────────────── */

export const FILM_LOOK_PICTURES_WORDS = "I'll draw their pictures when they're ready.";
/**
 * The pictures of each look the artist just asked for (`authorizeFilmLookPreviews`). The looks are being written either way,
 * so pictures that could not be arranged are said and never fail the press.
 */
export async function arrangeFilmLookPictures(turn: FilmLookTurn, plannerJobId: string, overrides: Partial<FilmLookContinuationDependencies> = {}): Promise<{ readonly authorizationId: string | null; readonly text: string }> {
  try {
    const notes = currentAcceptedPlanningArtifact(turn.projectId, "film.notes", "");
    if (!notes) throw new PlanningError("your story notes are not accepted", 409);
    const { directorArtifactBinding } = await import("./project-conversation-server");
    const { authorizationId } = await (overrides.previews ?? DEFAULTS.previews)({ ...turn, notes: directorArtifactBinding(turn.projectId, "film-notes", notes), plannerJobId });
    return { authorizationId, text: FILM_LOOK_PICTURES_WORDS };
  } catch (error) {
    return { authorizationId: null, text: `I couldn't arrange their pictures (${refusalText(error, "the detail is in the server log", "Arranging the looks' pictures failed").replace(/[.!]$/, "")}), so draw them once the looks are ready.` };
  }
}
/**
 * THREE NEW LOOKS, AND THEIR PICTURES, FROM ONE PRESS (owner, 2026-12-04). One fresh look pass against the accepted
 * story notes; the look that is chosen stays chosen. Pressed again while the looks are being written, it answers the same pass.
 */
export async function startNewFilmLooks(turn: FilmLookTurn, overrides: Partial<FilmLookContinuationDependencies> = {}): Promise<{ readonly text: string; readonly planningJobId: string; readonly authorizationId: string | null }> {
  const deps = { ...DEFAULTS, ...overrides }, { projectId } = turn;
  if (!directorArtistTurnRecorded(projectId, turn.userMessageId)) throw new PlanningError("New looks are made only when you ask for them yourself.", 409);
  const notes = (await deps.stage(projectId, "film-notes", "")).body.versions.find((version) => version.status === "accepted");
  if (!notes || notes.stale) throw new PlanningError(notes ? "Your story changed since it was read. Read it again, then ask for new looks." : "Accept how I read your story first, then ask for looks.", 409);
  const chosen = currentAcceptedPlanningArtifact(projectId, "film.look", "");
  if (chosen?.locked) throw new PlanningError("Your chosen look is locked. Unlock it, then ask for new looks.", 409);
  const active = activePlanningJob(projectId, "film-look", "");
  const planningJobId = active?.id ?? (await deps.queue(projectId, "film-look", { key: "", note: notesGuidance(projectId), fresh: true })).body.planningJobId;
  if (!planningJobId) throw new PlanningError("New looks can't start yet. Try again in a moment.", 409);
  const pictures = await arrangeFilmLookPictures(turn, planningJobId, overrides);
  return { planningJobId, authorizationId: pictures.authorizationId,
    text: `I'm ${active ? "already " : ""}writing three new looks. ${pictures.text}${chosen ? " Your look stays chosen until you choose another." : ""}` };
}
