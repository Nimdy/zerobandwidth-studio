import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingDirectorLedger } from "@/lib/director/read-store";

/**
 * A PRESS THAT WAITS FOR ITS PICTURE IS KEPT, AND STARTS BY ITSELF (wave 2 corr-9, 2026-11-24). A place design asks for
 * its picture's listing and a blocking for its places' readings; the reader does that in the background, and the pass
 * waits for it as a missing input. Until now the press was refused with 409 ("Listing what Lake Jetty's picture shows…
 * The place is designed once its picture is listed."), the card showed the same Fix again, and nothing queued the Fix
 * when the listing landed (the evaluation's F10: FIX-PLACE2b refused, the identical FIX-PLACE2c queued by hand five
 * minutes later).
 *
 * When every missing input of the run is a listing or a reading still to come (queued or being read, not failed, not
 * empty), the planning owner keeps the exact run here instead (`queuePlanningRun`, 202 with `waiting`), one row per
 * project, stage and key: a later press for the same stage and key replaces it. The reader, right after it records or
 * fails a listing or a reading, starts each run that waited on it through the same owner (`resumeDeferredPlanningRuns`),
 * which checks the lock, the base and the inputs again. A run whose base is no longer that stage's latest version, or
 * whose picture could not be read, is dropped with a line in the activity log. One immutable-by-purpose ledger row of
 * kind `planning-deferred-run`, with no evidence marker, so it never appears in the Director's feed.
 */
const KIND = "planning-deferred-run";
const SCHEMA = "planning-deferred-run@1";

export interface PlanningDeferredRunV1 {
  readonly schema: typeof SCHEMA;
  readonly projectId: string;
  readonly stage: string;
  readonly key: string;
  /** The run exactly as it was asked for, so it starts as the press would have. */
  readonly note: string | null;
  readonly fresh: boolean;
  readonly baseArtifactId: string | null;
  /** What it waits for: a place picture's listing (a place design) or the places' readings (a blocking). */
  readonly waitingFor: "listing" | "readings";
  /** The listing or reading request keys it waits on (any one landing re-checks it). */
  readonly keyShas: readonly string[];
  readonly placeNames: readonly string[];
  /** The listing's or reading's own words when the press was kept ("Listing what Lake Jetty's picture shows…"). */
  readonly words: string;
  readonly status: "waiting" | "started" | "dropped";
  readonly planningJobId: string | null;
  readonly reason: string | null;
  readonly requestedAt: string;
  readonly updatedAt: string;
}
const rowId = (projectId: string, stage: string, key: string) => `${KIND}:${projectId}:${stage}:${key}`;
function parse(text: string | null | undefined): PlanningDeferredRunV1 | null {
  try { const value = text ? JSON.parse(text) as PlanningDeferredRunV1 : null; return value?.schema === SCHEMA ? value : null; } catch { return null; }
}

/** Keep a run that waits for its pictures; a later run for the same stage and key replaces it. */
export function deferPlanningRun(value: Omit<PlanningDeferredRunV1, "schema" | "status" | "planningJobId" | "reason" | "updatedAt">): PlanningDeferredRunV1 {
  const row: PlanningDeferredRunV1 = { schema: SCHEMA, ...value, status: "waiting", planningJobId: null, reason: null, updatedAt: value.requestedAt };
  cockpitDb().prepare(`INSERT INTO director_ledger (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, '[]', ?, 'waiting', 'design', ?, ?)
    ON CONFLICT(id) DO UPDATE SET action_json = excluded.action_json, status = excluded.status, updated_at = excluded.updated_at`)
    .run(rowId(row.projectId, row.stage, row.key), KIND, row.projectId, `Start ${row.stage} once its pictures are read`, JSON.stringify(row), row.requestedAt, row.updatedAt);
  return row;
}
/** The run waiting for this stage and key, if one waits; read-only, so a GET may ask. */
/**
 * This project's kept presses written (kept, started or dropped) at or after `since`, from the rows' own write times: the
 * S1 refusal comparison's one read (`lib/director/refusal-digest.ts`). A kept press lives outside the project's records
 * sha, so a command that kept one and then threw must not read as having saved nothing. Null when the ledger is unreadable.
 */
export function planningDeferredRunsWrittenSince(projectId: string, since: string): { readonly stage: string; readonly key: string; readonly status: string; readonly updatedAt: string }[] | null {
  const rows = readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE kind = ? AND project_id = ? AND updated_at >= ? ORDER BY id")
    .all(KIND, projectId, since) as { action_json: string }[]);
  if (!rows) return null;
  return rows.map(row => parse(row.action_json)).filter((row): row is PlanningDeferredRunV1 => !!row)
    .map(row => ({ stage: row.stage, key: row.key, status: row.status, updatedAt: row.updatedAt }));
}
export function waitingPlanningRun(projectId: string, stage: string, key: string): PlanningDeferredRunV1 | null {
  const row = readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND kind = ?").get(rowId(projectId, stage, key), KIND) as { action_json: string } | undefined);
  const value = parse(row?.action_json);
  return value?.status === "waiting" ? value : null;
}
/** Every run still waiting on this listing or reading key. */
export function waitingPlanningRunsFor(keySha: string): PlanningDeferredRunV1[] {
  const rows = readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE kind = ? AND status = 'waiting' ORDER BY created_at, id").all(KIND) as { action_json: string }[]) ?? [];
  return rows.flatMap((row) => { const value = parse(row.action_json); return value && value.keyShas.includes(keySha) ? [value] : []; });
}
/** Every run still waiting, in any project (the reconciliation's own reading). */
export function waitingPlanningRuns(): PlanningDeferredRunV1[] {
  const rows = readExistingDirectorLedger((db) => db.prepare("SELECT action_json FROM director_ledger WHERE kind = ? AND status = 'waiting' ORDER BY created_at, id").all(KIND) as { action_json: string }[]) ?? [];
  return rows.flatMap((row) => { const value = parse(row.action_json); return value?.status === "waiting" ? [value] : []; });
}
/** What a kept Fix's base is now: still its stage's newest version, and its status and currency (the Director's stale-question check). */
export interface PlanningDeferredBaseStanding { readonly latest: boolean; readonly status: string | null; readonly stale: boolean; readonly version: number | null }
export interface PlanningDeferredAccepted { readonly version: number; readonly decidedAt: string | null }
/** Whether a run's pictures are in hand, still being listed or read, or will not come (with why). */
export type PlanningDeferredPictures = { readonly kind: "ready" } | { readonly kind: "waiting" } | { readonly kind: "failed"; readonly why: string };
/** The kept row a resume starts, by its identity, so the planning owner can check it still stands right before it acts. */
export interface PlanningDeferredRunResume { readonly requestedAt: string }
export interface PlanningDeferredRunDependencies {
  readonly queue: (projectId: string, stage: string, body: unknown, resume: PlanningDeferredRunResume) => Promise<{ readonly body: { readonly planningJobId: string | null } }>;
  /** The id of the newest draft or accepted version of the run's stage and key, or null when it has none. */
  readonly latest: (projectId: string, stage: string, key: string) => string | null | Promise<string | null>;
  readonly standing: (projectId: string, stage: string, key: string, baseId: string) => Promise<PlanningDeferredBaseStanding>;
  /** The stage and key's accepted version and when it was accepted, or null when none is. */
  readonly accepted: (projectId: string, stage: string, key: string) => PlanningDeferredAccepted | null | Promise<PlanningDeferredAccepted | null>;
  /** The pass created for this stage and key at or after `since`, when one was. */
  readonly jobSince: (projectId: string, stage: string, key: string, since: string) => { readonly id: string } | null;
  readonly pictures: (run: PlanningDeferredRunV1) => PlanningDeferredPictures;
  readonly log: (projectId: string, message: string) => void;
  readonly now: () => Date;
}
async function defaultQueue(projectId: string, stage: string, body: unknown, resume: PlanningDeferredRunResume) {
  return (await import("./planning-route-server")).queuePlanningRun(projectId, stage, body, undefined, resume);
}
async function defaultAccepted(projectId: string, stage: string, key: string): Promise<PlanningDeferredAccepted | null> {
  const [{ planningPass }, { currentAcceptedPlanningArtifact }] = await Promise.all([import("./registry"), import("./artifact-store")]);
  const kind = planningPass(stage)?.kind, row = kind ? currentAcceptedPlanningArtifact(projectId, kind, key) : null;
  return row ? { version: row.version, decidedAt: row.decidedAt } : null;
}
async function defaultLatest(projectId: string, stage: string, key: string): Promise<string | null> {
  const [{ planningPass }, { listPlanningArtifactVersions }] = await Promise.all([import("./registry"), import("./artifact-store")]);
  const kind = planningPass(stage)?.kind;
  if (!kind) return null;
  return listPlanningArtifactVersions(projectId, kind, key).filter((row) => row.status === "draft" || row.status === "accepted").sort((a, b) => b.version - a.version)[0]?.id ?? null;
}
/** The base as the planning owner reads it (`readPlanningStage`): its status and whether what it was made from moved. */
async function defaultStanding(projectId: string, stage: string, key: string, baseId: string): Promise<PlanningDeferredBaseStanding> {
  const read = await (await import("./planning-route-server")).readPlanningStage(projectId, stage, key);
  const versions = read.body.versions as readonly { readonly id: string; readonly version: number; readonly status: string; readonly stale?: boolean }[];
  const base = versions.find((row) => row.id === baseId), newest = versions.filter((row) => row.status === "draft" || row.status === "accepted").sort((a, b) => b.version - a.version)[0];
  return { latest: !!base && newest?.id === base.id, status: base?.status ?? null, stale: !!base?.stale, version: base?.version ?? null };
}
/** The owner's own reads, unless a caller (a test) stubs one. */
async function dependencies(overrides: Partial<PlanningDeferredRunDependencies>): Promise<PlanningDeferredRunDependencies> {
  const { logActivity } = await import("@/lib/projects/activity");
  const jobSince = overrides.jobSince ?? null, pictures = overrides.pictures ?? null;
  const jobs = jobSince ? null : await import("./job-store");
  const [inventory, reading] = pictures ? [null, null] : await Promise.all([import("./film-place-inventory-server"), import("./film-place-reading-server")]);
  return {
    queue: defaultQueue, latest: defaultLatest, standing: defaultStanding, accepted: defaultAccepted,
    jobSince: jobSince ?? ((projectId, stage, key, since) => { const job = jobs!.listPlanningJobs(projectId, { stage, key, limit: 1 })[0]; return job && job.createdAt >= since ? { id: job.id } : null; }),
    pictures: pictures ?? ((run) => {
      const requests = run.keyShas.map((keySha) => run.waitingFor === "listing" ? inventory!.filmPlaceInventoryRequest(keySha) : reading!.filmPlaceReadingRequest(keySha));
      const failed = requests.find((request) => request?.status === "failed");
      if (failed) return { kind: "failed", why: failed.error ?? "it could not be read" };
      return requests.some((request) => !request || request.status === "queued") ? { kind: "waiting" } : { kind: "ready" };
    }),
    log: (projectId, message) => { void logActivity(projectId, "planning", message).catch(() => undefined); },
    now: () => new Date(),
    ...overrides,
  };
}

/**
 * WHAT A KEPT RUN IS, IN THE ARTIST'S WORDS (fix round 3, part 2 A): a fix (it revises a version it names), a new take, or
 * a refresh. Every kept run, whichever it is, is dropped when the artist accepts its stage and key.
 */
export type PlanningDeferredRunWhat = "fix" | "new take" | "refresh";
export const deferredRunWhat = (run: Pick<PlanningDeferredRunV1, "baseArtifactId" | "fresh">): PlanningDeferredRunWhat =>
  run.baseArtifactId ? "fix" : run.fresh ? "new take" : "refresh";
/** A kept run in the artist's words: "Place design · Lake Jetty", "Blocking for Stone Farmhouse and Lake Jetty". */
export function deferredRunWords(run: Pick<PlanningDeferredRunV1, "stage" | "placeNames" | "waitingFor">, stageName: (stage: string) => string): string {
  const places = run.placeNames.length <= 1 ? run.placeNames.join("") : `${run.placeNames.slice(0, -1).join(", ")} and ${run.placeNames.at(-1)}`;
  return `${stageName(run.stage)}${places ? run.waitingFor === "listing" ? ` · ${places}` : ` for ${places}` : ""}`;
}
async function runWords(run: PlanningDeferredRunV1): Promise<string> {
  return deferredRunWords(run, (await import("./planning-card-model")).planningStageName);
}
/**
 * THE OWNER'S REFUSAL, SAID IN THE ARTIST'S WORDS (fix round 3, part 2 E). A refusal can carry a stage id and a raw key
 * ("film-design-place has no key "hall" now", "film.design.place:hall version 3 is locked"); the ledger row keeps it as it
 * was, and the activity line says it through the stage's name and the place's. A refusal that still holds an id after
 * that is said as the owner's refusal, never shown.
 */
export function deferredRunRefusalWords(raw: string, run: Pick<PlanningDeferredRunV1, "stage" | "key" | "placeNames">,
  words: { readonly stageName: (stage: string) => string; readonly inputWords: (ref: string) => string }): string {
  const text = raw.trim().replace(/[.!]$/, "");
  const stage = words.stageName(run.stage), place = run.placeNames.length === 1 ? run.placeNames[0] : null, here = place ? `${stage} · ${place}` : stage;
  if (/\bhas no key "[^"]*" now\b/.test(text)) return `${place ?? `this part of ${stage}`} is no longer part of the plan`;
  if (/\bhas nothing to run for yet\b/.test(text)) return `${stage} has nothing to run for yet: accept what it is made from first`;
  const locked = /\bversion (\d+) is locked\b/.exec(text);
  if (locked) return `${here} version ${locked[1]} is locked; unlock it before pressing again`;
  const gone = /\bversion (\d+) was (superseded|rejected)\b/.exec(text);
  if (gone) return `version ${gone[1]} was ${gone[2] === "rejected" ? "set aside" : "replaced by a newer one"}`;
  /* Any other refusal: a recorded ref through the stage table, a stage id by its name, this run's key by its place. */
  const said = text.replace(/\b[a-z]+(?:\.[a-z-]+)+:[\w-]*|\b[a-z]+(?:\.[a-z-]+)+\b/g, (ref) => words.inputWords(ref))
    .replace(/\b[a-z]+(?:-[a-z]+)+\b/g, (id) => words.stageName(id))
    .split(`"${run.key}"`).join(place ?? "this part");
  return /\b[a-z]+\.[a-z]|\b[a-z]+[A-Z]\w*\b|\b[0-9a-f]{8}-[0-9a-f]{4}-|\b(?:film|song|design|plan)-[a-z-]+\b|"/.test(said) ? "the planning owner refused it" : said;
}
/** Drop a waiting run with why: the ledger row keeps `reason` as it was; the activity log says `said` in the artist's words. */
async function dropRun(run: PlanningDeferredRunV1, reason: string, deps: Pick<PlanningDeferredRunDependencies, "log" | "now">, said: string = reason): Promise<boolean> {
  if (!settleDeferredPlanningRun(run, { status: "dropped", reason }, deps.now().toISOString())) return false;
  deps.log(run.projectId, `Your earlier ${await runWords(run)} press was not started: ${said}.`);
  return true;
}
/**
 * Start one kept run through the planning owner, or drop it. A kept Fix runs only against a base that is still its
 * stage's newest version, still a draft and still current (the Director's own stale-question check): accepting it,
 * setting it aside, a newer version or a moved input each drop the Fix with that reason. A kept new take or refresh is
 * dropped when the artist accepted a version of its stage and key after pressing it (fix round 3, part 2 A). The owner
 * is handed the row's identity and checks it again, with no await, right before it creates the pass (part 2 B).
 * `ready`: the caller found every picture in hand, so the owner keeping it again means its record could not be read,
 * and the row is dropped once with that said, never kept and resumed in a loop (part 2 F).
 */
async function startOrDrop(run: PlanningDeferredRunV1, deps: PlanningDeferredRunDependencies, ready = false): Promise<string | null> {
  if (!run.baseArtifactId) {
    const accepted = await deps.accepted(run.projectId, run.stage, run.key);
    if (accepted?.decidedAt && accepted.decidedAt > run.requestedAt) { await dropRun(run, `you accepted version ${accepted.version} after you pressed it`, deps); return null; }
  }
  if (run.baseArtifactId) {
    const latest = await deps.latest(run.projectId, run.stage, run.key);
    const standing = await deps.standing(run.projectId, run.stage, run.key, run.baseArtifactId);
    const which = standing.version !== null ? `version ${standing.version}` : "the version it would correct";
    const reason = latest !== run.baseArtifactId ? "a newer version was written since"
      : standing.status === "accepted" ? `you accepted ${which}, so there is no draft left for it to correct`
      : standing.status !== "draft" ? `${which} was set aside`
      : standing.stale ? `${which} is out of date: something it was made from changed` : null;
    if (reason) { await dropRun(run, reason, deps); return null; }
  }
  try {
    const queued = await deps.queue(run.projectId, run.stage, { key: run.key, note: run.note, fresh: run.fresh, ...(run.baseArtifactId ? { baseArtifactId: run.baseArtifactId } : {}) },
      { requestedAt: run.requestedAt });
    /*
     * Still waiting on another picture: the owner kept the same press again, under its own identity. When every picture
     * was in hand that cannot be a wait (the request is settled but its record unreadable), so it is dropped, once.
     */
    if (queued.body.planningJobId === null) {
      if (ready && waitingPlanningRun(run.projectId, run.stage, run.key)?.requestedAt === run.requestedAt) {
        await dropRun(run, "its picture's record could not be read, so it could not start; press it again", deps);
      }
      return null;
    }
    /* The owner settles a waiting row when it queues its stage and key (`queuePlanningRun`); this settles a stubbed owner's. */
    settleDeferredPlanningRun(run, { status: "started", planningJobId: queued.body.planningJobId }, deps.now().toISOString());
    deps.log(run.projectId, `Your earlier ${await runWords(run)} press started by itself now its pictures are read.`);
    return queued.body.planningJobId;
  } catch (error) {
    const [{ refusalText }, { planningStageName, planningInputWords }] = await Promise.all([import("@/lib/server/refusal-text"), import("./planning-card-model")]);
    const raw = refusalText(error, "the planning owner refused it", "Resuming a kept planning press failed").replace(/[.!]$/, "");
    /* The ledger row keeps the owner's refusal as it was; the log says it in the artist's words (part 2 E). */
    await dropRun(run, raw, deps, deferredRunRefusalWords(raw, run, { stageName: planningStageName, inputWords: planningInputWords }));
    return null;
  }
}

/**
 * THE READER, RIGHT AFTER A LISTING OR A READING SETTLES (corr-9): each run that waited on it starts through the planning
 * owner, which checks the lock, the base and the inputs again, so it either queues (exactly once: the row is then
 * settled), waits on (another picture is still being read: the owner keeps it again), or is refused (dropped with its
 * words). A picture that could not be read drops the runs that waited on it; each is said in the activity log. Returns
 * the passes it queued.
 */
export async function resumeDeferredPlanningRuns(keySha: string, settled: { readonly kind: "done" } | { readonly kind: "failed"; readonly why: string },
  overrides: Partial<PlanningDeferredRunDependencies> = {}): Promise<string[]> {
  const deps = await dependencies(overrides), started: string[] = [];
  for (const run of waitingPlanningRunsFor(keySha)) {
    if (settled.kind === "failed") { await dropRun(run, `its picture could not be read (${settled.why.replace(/[.!]$/, "")})`, deps); continue; }
    const job = await startOrDrop(run, deps);
    if (job) started.push(job);
  }
  return started;
}

/**
 * RECONCILIATION, EVERY PASS OF THE READER (fix round, finding 1). Two cut-short moments left a run waiting forever with
 * the card saying "starts by itself": the picture was recorded but the resume never ran, or the owner created the pass
 * but never settled the row. On the reader's start and each of its passes, through the same owner: a run whose stage and
 * key got a pass since it was kept is settled to it (never queued twice); a run whose pictures are all in hand starts or
 * drops exactly as its resume would have; a run whose picture failed is dropped; a run still waiting stays.
 */
export async function reconcileDeferredPlanningRuns(overrides: Partial<PlanningDeferredRunDependencies> = {}): Promise<{ readonly settled: string[]; readonly started: string[] }> {
  const deps = await dependencies(overrides), settled: string[] = [], started: string[] = [];
  for (const run of waitingPlanningRuns()) {
    const job = deps.jobSince(run.projectId, run.stage, run.key, run.requestedAt);
    if (job) { if (settleDeferredPlanningRun(run, { status: "started", planningJobId: job.id }, deps.now().toISOString())) settled.push(job.id); continue; }
    const pictures = deps.pictures(run);
    if (pictures.kind === "waiting") continue;
    if (pictures.kind === "failed") { await dropRun(run, `its picture could not be read (${pictures.why.replace(/[.!]$/, "")})`, deps); continue; }
    const queued = await startOrDrop(run, deps, true);
    if (queued) started.push(queued);
  }
  return { settled, started };
}

/**
 * ACCEPTING A STAGE AND KEY DROPS EVERY RUN KEPT FOR IT (fix round, finding 3; fix round 3, part 2 A): a fix would correct
 * a version that is no longer a draft, and a new take or a refresh would be written after the artist chose. Setting a
 * fix's base aside drops the fix. Called by the planning owner right after a decision; returns what was dropped, in the
 * artist's words, so the accept reply and the card can say it.
 */
export async function dropDeferredRunsForDecision(projectId: string, stage: string, key: string, decidedIds: readonly string[], decision: "accepted" | "set aside", version: number,
  overrides: Partial<Pick<PlanningDeferredRunDependencies, "log" | "now">> = {}): Promise<string | null> {
  const run = waitingPlanningRun(projectId, stage, key);
  if (!run || !run.baseArtifactId && decision !== "accepted") return null;
  const { logActivity } = await import("@/lib/projects/activity");
  const deps = { log: (id: string, message: string) => { void logActivity(id, "planning", message).catch(() => undefined); }, now: () => new Date(), ...overrides };
  const reason = !run.baseArtifactId ? `you accepted version ${version}`
    : decidedIds.includes(run.baseArtifactId)
      ? decision === "accepted" ? `you accepted version ${version}, so there is no draft left for it to correct` : `version ${version} was set aside`
      : `you ${decision === "accepted" ? "accepted" : "set aside"} version ${version} instead of the one it would correct`;
  return await dropRun(run, reason, deps) ? deferredRunDroppedWords(run, reason) : null;
}
/** The accept's own sentence for a dropped kept run: the Director's reply, the card and the planning card say it alike. */
export function deferredRunDroppedWords(run: Pick<PlanningDeferredRunV1, "baseArtifactId" | "fresh" | "waitingFor" | "placeNames">, reason: string): string {
  const pictures = run.waitingFor === "readings" && run.placeNames.length > 1 ? "its pictures" : "its picture";
  return `The ${deferredRunWhat(run)} you asked for, waiting for ${pictures}, was dropped: ${reason}.`;
}

/**
 * THE KEPT PRESS'S LAST CHECK, RIGHT BEFORE THE OWNER ACTS ON IT (fix round 3, part 2 B). Synchronous: the planning owner
 * calls it with no await between it and its create (or its keeping the press again), so an accept that landed while the
 * resume awaited has either dropped the row or accepted its base, and either refuses here. Null when the press still
 * stands: the row still waits under this identity, a fix's base is still the newest version and still a draft, and no
 * version was accepted after a new take or refresh was pressed. Otherwise why not, in the artist's words, having settled
 * the row as dropped when it was still waiting (`settled`).
 */
export function deferredRunStillStands(projectId: string, stage: string, key: string, requestedAt: string,
  versions: () => readonly { readonly id: string; readonly version: number; readonly status: string; readonly decidedAt: string | null }[], now: string):
  { readonly reason: string; readonly settled: boolean; readonly run: PlanningDeferredRunV1 | null } | null {
  const run = waitingPlanningRun(projectId, stage, key);
  if (!run || run.requestedAt !== requestedAt) return { reason: "it was dropped or replaced before it could start", settled: false, run: null };
  const rows = versions(), current = rows.filter((row) => row.status === "draft" || row.status === "accepted").sort((a, b) => b.version - a.version)[0];
  let reason: string | null = null;
  if (run.baseArtifactId) {
    const base = rows.find((row) => row.id === run.baseArtifactId);
    reason = !base || current?.id !== base.id ? "a newer version was written since"
      : base.status === "accepted" ? `you accepted version ${base.version}, so there is no draft left for it to correct`
      : base.status !== "draft" ? `version ${base.version} was set aside` : null;
  } else {
    const accepted = rows.find((row) => row.status === "accepted");
    if (accepted?.decidedAt && accepted.decidedAt > run.requestedAt) reason = `you accepted version ${accepted.version} after you pressed it`;
  }
  if (!reason) return null;
  return { reason, settled: settleDeferredPlanningRun(run, { status: "dropped", reason }, now), run };
}

/** Settle a waiting run: started (with its pass), or dropped (with why). A run that is no longer waiting is left alone. */
export function settleDeferredPlanningRun(value: PlanningDeferredRunV1, outcome: { readonly status: "started"; readonly planningJobId: string } | { readonly status: "dropped"; readonly reason: string }, now: string): boolean {
  const current = waitingPlanningRun(value.projectId, value.stage, value.key);
  if (!current || current.requestedAt !== value.requestedAt) return false;
  const row: PlanningDeferredRunV1 = { ...current, status: outcome.status, planningJobId: outcome.status === "started" ? outcome.planningJobId : null,
    reason: outcome.status === "dropped" ? outcome.reason : null, updatedAt: now };
  cockpitDb().prepare("UPDATE director_ledger SET action_json = ?, status = ?, updated_at = ? WHERE id = ? AND kind = ?")
    .run(JSON.stringify(row), row.status, now, rowId(row.projectId, row.stage, row.key), KIND);
  return true;
}
