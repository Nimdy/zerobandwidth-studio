import "server-only";
import { createHash } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { listProjects, getProject } from "@/lib/projects/store";
import { getCharacter } from "@/lib/projects/character-store";
import { promptDescribesPerson, shotCastCharacterIds } from "@/lib/projects/prompt";
import { GATE_VERSION } from "@/lib/qa/render-gate";
import { currentFilmStillPeopleCheck, filmStillPeopleMismatch, filmStillPeopleWords, type FilmStillPeopleCheck } from "@/lib/projects/film-still-people";
import { filmStillPeopleChecks } from "@/lib/projects/film-still-people-server";
import type { Project, Shot } from "@/lib/projects/types";
import type { DirectorQualityReviewReading } from "@/lib/director/quality-review-types";
import { directorReadWithoutProvisionalText } from "@/lib/director/provisional-text";
import { directorEvidenceWithoutHeldWords, directorLeadWithoutHeldWords, directorReadWithoutHeldWords } from "@/lib/director/withheld-words";
import {
  DIRECTOR_EVIDENCE_EPOCH,
  DIRECTOR_EVIDENCE_MARKER,
} from "@/lib/director/authority";
import { ltxSlotSnapshot } from "@/lib/comfy/ltx-lock";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { projectKeyframeConditionedEligibility } from "@/lib/projects/project-keyframe-conditioned-policy";
import { readGenerationReceipt } from "@/lib/receipts/read";
import {
  lastTelemetryWriteAt,
  readDeadLetterAcknowledgements,
  readDeadLetterCounter,
  unacknowledgedDeadLetters,
} from "@/lib/qa/telemetry-dead-letter-history";
import {
  LTX25_MEASURED_SAFE_SECONDS,
  LTX25_UNMEASURED_WARN_SECONDS,
  LTX25_MAX_SECONDS,
} from "@/lib/comfy/ltx-timing";

/**
 * The AI Director's core: a checklist engine first, an LLM second.
 *
 * Every active check here is deterministic and limited to directly observable
 * wiring, coverage, job, and telemetry-health facts. Quality-causality checks
 * are quarantined until they bind to the current artifact and a calibrated
 * instrument. Each finding is written to the
 * director_ledger with the full 5W's: what (title), why (thought), the
 * evidence it looked at, and what it recommends. The local brain (when
 * online) narrates and converses; it does not decide whether a scene is
 * wired correctly — measurement decides that.
 *
 * Findings carry stable ids (hash of kind+subject) so re-reviews UPDATE the
 * same row instead of spamming the ledger; resolved findings get closed.
 */

/** WHERE in the workflow — the pipeline stage a ledger entry belongs to. */
export type WorkflowStage =
  | "audio"
  | "design"
  | "storyboard"
  | "keyframes"
  | "gate"
  | "animate"
  | "export"
  | "system";

export const STAGE_LABELS: Record<WorkflowStage, string> = {
  audio: "Audio",
  design: "Design",
  storyboard: "Storyboard",
  keyframes: "Keyframes",
  gate: "QA Gate",
  animate: "Animate",
  export: "Export",
  system: "System",
};

/**
 * Historical remediation descriptors retained on findings as structured
 * recommendations. Advisor mode never dispatches them.
 *
 * `acknowledge-dead-letters` is the one a producer can press: the Glass Box
 * offers "Mark as history" for each site it names, and the press goes to
 * POST /api/system/telemetry-dead-letters, which compares the named count and
 * last failure with the counter's own before recording anything. The Director
 * still dispatches nothing.
 */
export type DirectorAction =
  | { type: "clear-stale-inflight"; shots: { shotId: string; promptId: string }[] }
  | { type: "acknowledge-dead-letters"; sites: { site: string; count: number; lastAt: string }[] };

export interface DirectorFinding {
  id: string;
  severity: "block" | "warn" | "info";
  projectId: string | null;
  shotId: string | null;
  sceneNumber: number | null;
  title: string;
  thought: string;
  evidence: string[];
  recommendation: string | null;
  /** WHERE — which pipeline stage this belongs to. */
  where: WorkflowStage;
  /** Optional structured operator-control recommendation; the Director never executes it. */
  action?: DirectorAction;
}

export interface PipelineStage {
  id: WorkflowStage;
  label: string;
  state: "done" | "current" | "pending";
  findings: number;
  blocks: number;
  /** A word on what "done" means here, for a stage that is done without being checked (the optional review). */
  note?: string | null;
}

export interface DirectorLedgerRow {
  id: string;
  kind: string;
  severity: string | null;
  projectId: string | null;
  shotId: string | null;
  sceneNumber: number | null;
  title: string;
  thought: string | null;
  evidence: string[];
  recommendation: string | null;
  action: unknown;
  where: WorkflowStage | null;
  status: string;
  reward: number | null;
  rewardNote: string | null;
  outcome: unknown;
  createdAt: string;
  updatedAt: string;
}

const now = () => new Date().toISOString();
/** Finding identity is evidence-epoch scoped so legacy feedback/status cannot
 * silently attach itself to a finding emitted under the rebuilt contract. */
export const directorFindingId = (...parts: (string | number | null)[]) =>
  createHash("sha256")
    .update([DIRECTOR_EVIDENCE_EPOCH, ...parts].map(String).join("|"))
    .digest("hex")
    .slice(0, 24);
const fid = directorFindingId;

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

// ── validators: each answers ONE question with receipts ─────────────────────

type Validator = (project: Project) => Promise<DirectorFinding[]>;

/* Cast has one owner (#58): a shot requests a character iff it casts one. */
function shotRequestsCharacter(shot: Shot): boolean {
  return shotCastCharacterIds(shot).length > 0;
}

/** Exact declaration coverage used by both the validator and pipeline strip. */
export function directorShotCharacterCovered(project: Project, shot: Shot): boolean {
  /*
   * ONE OWNER (#58): a shot is covered when it casts someone, or when nobody in
   * the project is cast at all -- there is nothing for an uncast shot to be
   * inconsistent WITH until somebody is. The stranger-in-the-middle failure
   * needs a cast elsewhere to be a failure.
   */
  if (shotRequestsCharacter(shot)) return true;
  return !project.shots.some((other) => shotCastCharacterIds(other).length > 0);
}

/*
 * `directorShotLocationCovered` was deleted with #57 (2026-08-24). It mirrored
 * the prompt's three-level location precedence -- shot.locationId, the scene's
 * location, the project default -- and every level is gone.
 */
/**
 * Accept only the gate receipt persisted on the shot for this exact artifact
 * and current gate contract. Legacy telemetry rows are intentionally ignored.
 */
export function currentShotGateVerdict(shot: Shot): "pass" | "fail" | null {
  if (!shot.keyframe?.filename || !shot.qa) return null;
  if (shot.qa.gateVersion !== GATE_VERSION) return null;
  if (shot.qa.keyframeFilename !== shot.keyframe.filename) return null;
  if (!shot.qa.phash) return null;
  return shot.qa.verdict;
}

/*
 * The `checkSceneWiring` validator went with #57. It reported shots that
 * resolved to no declared location description -- a real wiring fact while a
 * location was an id attachment, and a meaningless one now that a place is
 * prompt words the producer writes directly. A validator that fires on every
 * shot forever is noise, not a finding.
 */

/** Character wiring: declaration coverage plus linked-library inventory facts. */
export const checkCharacter: Validator = async (project) => {
  const findings: DirectorFinding[] = [];
  const castShots = project.shots.filter(shotRequestsCharacter);
  if (!project.shots.length) return findings;

  /*
   * Since #58 (2026-09-01) cast has one owner, the shot's own list, so
   * "requests a character but resolves nobody" cannot happen per shot any
   * more. What remains are the two project-level states the comment below
   * describes: nobody cast anywhere (warn, once), and a project that HAS cast
   * someone while some shots cast nobody (block, those shots).
   */
  /*
   * A SHOT THAT CASTS NOBODY IS ONLY A PROBLEM IF ITS WORDS ASK FOR SOMEBODY.
   *
   * This used to flag every cast-less shot once the project had any cast, on the
   * reasoning below: a shot resolving nobody renders a stranger in the middle of
   * a scene that otherwise holds one face. That reasoning is right, and it is
   * only right when the shot's own words describe a person.
   *
   * Reported 2026-09-17: a twelve-shot scene was blocked over its establishing
   * shot ("Empty, with nothing in it but drifting light") and its closing shot
   * (two distant points of light receding). Both cast nobody deliberately, both
   * are written as PLACES, and neither can render a stranger because neither asks
   * for a person. Blocking them is noise, and this file's own header says a
   * finding that fires forever is noise rather than a finding.
   *
   * `promptDescribesPerson` is the same test the shot panel warns on
   * (`shot-card.tsx`; the bulk still-direction lane also refused on it until its
   * retirement on 2026-11-23), so the Director blocks exactly what the product
   * itself would flag -- one law, read in two places, instead of a stricter
   * opinion here than the thing it is advising about.
   */
  const uncovered = project.shots.filter(
    (shot) => !directorShotCharacterCovered(project, shot) && promptDescribesPerson(shot.prompt),
  );
  /**
   * Has this project cast ANYONE — anywhere?
   *
   * `includeCharacter` defaults to true on every new shot, so a brand-new
   * project raised a `block` on every one of its shots the moment they were
   * created, before the producer had done anything wrong. `block` is the
   * Director's most severe level, and making it the resting state of a fresh
   * project teaches producers that block means nothing — which costs the signal
   * exactly where it matters.
   *
   * The two situations are genuinely different and deserve different severities:
   *
   *   Nobody cast at all — the project simply has not reached casting yet, or is
   *   a landscape/abstract piece that never will. Shots naming a person will
   *   render a different stranger each time, which is worth SAYING, once, as a
   *   warning about the project.
   *
   *   Some shots covered and some not — this is the wiring bug the check was
   *   built for. The producer HAS cast someone, so a shot resolving nobody
   *   produces a stranger in the middle of a scene that otherwise has a
   *   consistent face. That stays a block.
   */
  const projectHasAnyCast = project.shots.some((shot) => shotCastCharacterIds(shot).length > 0);
  /*
   * NOBODY CAST IS WORTH SAYING ONLY WHEN A SHOT'S WORDS ASK FOR A PERSON (2026-11-12, owner: "if the AI director
   * is saying stuff ... the user will not know if it works or not"). It used to fire on every project with no
   * cast, whatever its shots said, and claimed each render invents a fresh stranger; opened on the owner's A/B
   * project, two keyframes from the same words and seed showed the SAME woman. The person changes with the seed
   * or the words, not with each render, so the finding now says exactly that and counts the shots that ask.
   */
  const asking = project.shots.filter((shot) => promptDescribesPerson(shot.prompt));
  if (uncovered.length || (!projectHasAnyCast && asking.length)) {
    const named = uncovered.length ? uncovered : asking;
    findings.push({
      id: fid("character-link", project.id, named.map((shot) => shot.id).sort().join(",")),
      where: "design" as const,
      severity: projectHasAnyCast ? "block" : "warn",
      projectId: project.id,
      shotId: named[0].id,
      sceneNumber: named[0].sceneNumber ?? null,
      title: projectHasAnyCast
        ? `${uncovered.length} shot(s) cast nobody while the rest of the project has a cast`
        : `No character is cast yet, and ${asking.length} of ${project.shots.length} shot(s) ask for a person`,
      thought: projectHasAnyCast
        ? "This project has cast someone, but these shots cast nobody, so they will render a stranger in the middle of scenes that otherwise hold one face. That inconsistency is the failure this check exists for."
        : "Nothing in this project declares a character, but these shots' words ask for a person, so each gets whoever the model draws from its words and seed. The same words and seed give the same person again; another seed or other words give someone else. That is fine for a test or a one-off; a film with a recurring person needs a cast character.",
      evidence: projectHasAnyCast
        ? named.slice(0, 8).map((shot) => `${shot.label}: scene=${shot.sceneNumber ?? "none"}`)
        : [
          `characters cast: 0`,
          `shots whose words ask for a person: ${asking.length} of ${project.shots.length}`,
          ...named.slice(0, 6).map((shot) => `${shot.label}: "${shot.prompt.trim().slice(0, 70)}${shot.prompt.trim().length > 70 ? "…" : ""}"`),
        ],
      recommendation: projectHasAnyCast
        ? "Cast the same character on each of these shots -- the cast strip on the shot card, or the scene band on the storyboard board before Build -- so every shot resolves the same face."
        : "If the same person should appear across shots, cast a character before rendering takes you intend to keep. For a test or a one-off, nothing to act on.",
    });
  }


  const linkedIds = [...new Set(castShots.flatMap((shot) => shotCastCharacterIds(shot)))];
  for (const characterId of linkedIds) {
    const character = await getCharacter(characterId).catch(() => null);
    if (!character) {
      findings.push({
        id: fid("character-missing", project.id, characterId),
        where: "design" as const,
        severity: "block",
        projectId: project.id,
        shotId: castShots.find((shot) => shotCastCharacterIds(shot).includes(characterId))?.id ?? null,
        sceneNumber: null,
        title: `Linked character ${characterId} no longer exists in the library`,
        thought: "At least one shot resolves to a character id that the current library cannot resolve.",
        evidence: [`characterId: ${characterId}`],
        recommendation: "Re-link an existing character or recreate the missing library record.",
      });
      continue;
    }
    const views = character.views ?? {};
    const missingViews = (["front", "side", "back", "headshot"] as const).filter((v) => !views[v]);
    if (missingViews.length) {
      findings.push({
        id: fid("character-views", project.id, characterId, missingViews.join(",")),
        where: "design" as const,
        severity: "warn",
        projectId: project.id,
        shotId: null,
        sceneNumber: null,
        title: `${character.name} turnaround inventory is missing: ${missingViews.join(", ")}`,
        thought:
          "One or more expected library reference slots is empty. Different workflows use different slots, so this is an inventory warning rather than a quality verdict.",
        evidence: [`views present: ${Object.keys(views).filter((v) => views[v as keyof typeof views]).join(", ") || "none"}`],
        recommendation: "Inspect which declared workflow slots need these views before generating anything new.",
      });
    }
  }
  return findings;
};

/** Shot completeness: prompt, duration, audio slice (music projects). */
const checkShotCompleteness: Validator = async (project) => {
  const findings: DirectorFinding[] = [];
  const noPrompt = project.shots.filter((s) => !s.prompt.trim());
  /*
   * A third check counted Shots with no audio slice, gated on the project having
   * a song. `Project.audio` was deleted on 2026-08-18 with the song lane, so the
   * gate was permanently false and the finding could never fire.
   *
   * `Shot.audioStart`/`audioEnd` themselves stay: they are the Shot's TIMELINE
   * slot, re-flowed by `shot-reorder.ts` with no song involved, and pinned inside
   * a hashed snapshot's exactKeys.
   */
  const noAudio: typeof project.shots = [];
  if (noPrompt.length) {
    findings.push({
      id: fid("shot-prompts", project.id, noPrompt.map((shot) => shot.id).sort().join(",")),
      where: "storyboard" as const,
      severity: "block",
      projectId: project.id,
      shotId: noPrompt[0].id,
      sceneNumber: noPrompt[0].sceneNumber ?? null,
      title: `${noPrompt.length} shot(s) have empty prompts`,
      thought: "Batches skip promptless shots silently, so the board completes with holes.",
      evidence: noPrompt.slice(0, 5).map((s) => `${s.label} (#${s.index})`),
      recommendation: "Write or generate prompts for the listed shots.",
    });
  }
  if (noAudio.length) {
    findings.push({
      id: fid("shot-audio", project.id, noAudio.map((shot) => shot.id).sort().join(",")),
      where: "audio" as const,
      severity: "warn",
      projectId: project.id,
      shotId: noAudio[0].id,
      sceneNumber: noAudio[0].sceneNumber ?? null,
      title: `${noAudio.length} shot(s) missing audio slices despite loaded audio`,
      thought: "These shots have no explicit start/end range into the loaded project audio. Any workflow that consumes a shot slice lacks that declared input.",
      evidence: noAudio.slice(0, 5).map((s) => s.label),
      recommendation: "Inspect the shot timing and assign the intended audio range through the normal shot controls.",
    });
  }
  return findings;
};

/**
 * THE SHOTS THE LEGACY GATE COULD HAVE REVIEWED: drawn, and not Film shots. A Film still is drawn per shot and never
 * passes through the render batch's gate, by design (the gate re-drew a failing frame with a fresh seed on its own,
 * which would choose a picture for the artist); its check is the picture reader's people count
 * (`filmStillPeopleFindings`). Counting Film stills here reported every one as "no quality-gate receipt", reopening on
 * each draw (owner, 2026-12-07: "why is there no quality gate").
 */
export function gateCoverageShots(project: Pick<Project, "shots">): Shot[] {
  return project.shots.filter((shot) => shot.keyframe && !shot.film);
}

/**
 * A FILM STILL WHOSE PEOPLE COUNT DIFFERS FROM ITS PLAN, as a flight-check finding (a warning: the reader can
 * miscount, and only the artist decides to draw again). Reads only each shot's CURRENT still's check.
 */
export function filmStillPeopleFindings(project: Project, checks: Readonly<Record<string, FilmStillPeopleCheck>>): DirectorFinding[] {
  const off = project.shots.flatMap((shot, at) => {
    const check = shot.film && shot.keyframe ? currentFilmStillPeopleCheck(checks, shot) : null;
    return filmStillPeopleMismatch(check) ? [{ shot, at, check }] : [];
  });
  if (!off.length) return [];
  return [{
    id: fid("film-still-people", project.id, off.map(({ shot, check }) => `${shot.id}:${check.keyframeRunId}:${check.people}`).sort().join(",")),
    where: "gate" as const,
    severity: "warn",
    projectId: project.id,
    shotId: off[0].shot.id,
    sceneNumber: off[0].shot.sceneNumber ?? null,
    title: `${off.length} Film still${off.length === 1 ? "" : "s"}: the picture reader counted different people than the shot plans`,
    thought: "After each Film still is drawn, the picture reader counts the people in it. A different count is usually a second person drawn from a word (a carried thing on an invisible carrier, a reflection) or a person missing. The reader can miscount, so look at the still.",
    evidence: off.map(({ check, at }) => filmStillPeopleWords(check, at + 1)),
    recommendation: "Open the shot in Still, look at the picture, and if the count is right, change the words that drew the extra person and draw it again.",
  }];
}

const checkFilmStillPeople: Validator = async (project) => {
  if (!project.shots.some((shot) => shot.film && shot.keyframe)) return [];
  return filmStillPeopleFindings(project, filmStillPeopleChecks(project));
};

/** Receipt-backed: gate coverage — shots that were never reviewed. */
const checkGateCoverage: Validator = async (project) => {
  const rendered = gateCoverageShots(project);
  if (!rendered.length) return [];
  // Coverage means THIS keyframe was reviewed — matching on shot_id alone let
  // last week's reviews vouch for today's re-rendered frames, which is
  // exactly how a dead gate hides on any previously-gated board (review
  // finding, 2026-07-05).
  const unreviewed = rendered.filter((shot) => currentShotGateVerdict(shot) == null);
  const failed = rendered.filter((shot) => currentShotGateVerdict(shot) === "fail");
  const findings: DirectorFinding[] = [];
  if (unreviewed.length) {
    findings.push({
      id: fid(
        "gate-coverage",
        project.id,
        unreviewed
          .map((shot) => `${shot.id}:${shot.keyframe?.filename ?? "missing-ref"}`)
          .sort()
          .join(","),
      ),
      where: "gate" as const,
      // Never blocks. A review is optional by design, so an unreviewed take is
      // an invitation, not a defect.
      severity: "info",
      projectId: project.id,
      shotId: unreviewed[0].id,
      sceneNumber: null,
      title: `${unreviewed.length}/${rendered.length} rendered keyframes have no quality-gate receipt for their current frame`,
      /*
       * THE CAUSE IS KNOWABLE, SO SAY IT (2026-11-12 audit). The only writer of `shot.qa` is the render batch's
       * gate (render-batch-server.ts); a keyframe rendered or redone on its own shot never passes through it.
       * This finding used to call the cause "unknown" and send the producer to dead letters.
       *
       * Render batches are paused since 2026-11-23 (`lib/recovery/authority.ts`), so this no longer tells the
       * producer to render as a batch for a receipt: that request is refused, and nothing else writes one.
       */
      thought:
        "The quality gate wrote its receipt only for keyframes the legacy render batch drew, and render batches are paused (2026-11-23), so a new keyframe gets none. A keyframe rendered on its own shot or by Generate all stills never goes through the gate; an older review cannot vouch for a new frame. A review is optional: this is an invitation, not a defect.",
      evidence: [
        `current-contract receipts recorded: ${rendered.length - unreviewed.length}`,
        `rendered keyframes: ${rendered.length}`,
        `required gate version: ${GATE_VERSION}`,
      ],
      recommendation: "Look at each of these keyframes at full size before animating it.",
    });
  }
  if (failed.length) {
    findings.push({
      id: fid(
        "gate-failed",
        project.id,
        failed
          .map((shot) => `${shot.id}:${shot.keyframe?.filename ?? "missing-ref"}`)
          .sort()
          .join(","),
      ),
      where: "gate",
      severity: "block",
      projectId: project.id,
      shotId: failed[0].id,
      sceneNumber: failed[0].sceneNumber ?? null,
      title: `${failed.length}/${rendered.length} current keyframes have a latest gate verdict of fail`,
      thought:
        "A recorded fail is not approval. This finding reports the latest receipt for the exact current artifact; it does not infer the cause or prescribe a render change.",
      evidence: failed.slice(0, 5).map((shot) => `${shot.label}: ${shot.keyframe?.filename}`),
      recommendation:
        "Inspect each failed receipt and artifact, then use an explicit guarded control if you decide to change or accept the frame.",
    });
  }
  return findings;
};

/** Stale in-flight markers: queued/rendering shots whose job is terminal. */
const checkStaleInFlight: Validator = async (project) => {
  const stuck: Shot[] = [];
  for (const s of project.shots) {
    if ((s.status === "queued" || s.status === "rendering") && s.promptId) {
      const job = cockpitDb()
        .prepare(`SELECT status FROM cockpit_jobs WHERE id = ?`)
        .get(s.promptId) as { status?: string } | undefined;
      if (job && ["failed", "stopped", "succeeded"].includes(job.status ?? "")) stuck.push(s);
    }
  }
  if (!stuck.length) return [];
  return [
    {
      id: fid(
        "stale-inflight",
        project.id,
        stuck.map((shot) => `${shot.id}:${shot.promptId ?? "missing-job"}`).sort().join(","),
      ),
      where: "keyframes" as const,
      severity: "warn",
      projectId: project.id,
      shotId: stuck[0].id,
      sceneNumber: null,
      title: `${stuck.length} shot(s) stuck 'in flight' on terminal jobs`,
      thought:
        "The stored shot state is queued/rendering while its recorded job is terminal. Batch targeting excludes in-flight shot states, so this mismatch changes eligibility.",
      evidence: stuck.slice(0, 5).map((s) => `${s.label}: shot=${s.status} job=terminal`),
      recommendation: "Clear each through the shot's normal render-failed control after verifying the prompt is genuinely stale.",
      action: {
        type: "clear-stale-inflight",
        shots: stuck.map((sh) => ({ shotId: sh.id, promptId: sh.promptId ?? "" })),
      },
    },
  ];
};

/** Telemetry health: dead letters mean the operational signal stream is lossy. */
/*
 * The most recent known telemetry write (`lastTelemetryWriteAt`) lives in
 * lib/qa/telemetry-dead-letter-history.ts, beside the counter's reader, because
 * the acknowledgement route refuses a site telemetry has not written past with
 * the same rule this finding uses to call a failure historical.
 */

/*
 * A telemetry write that failed, and WHETHER IT IS STILL FAILING.
 *
 * This finding used to be permanent. Its own thought admitted the gap -- "it
 * does not establish whether failures continue now" -- and its recommendation
 * asked the producer to "verify a current telemetry write" by hand. That is a
 * SQL query the validator is holding the database to run, so the checklist was
 * asking a person to do the checklist's job.
 *
 * The cost, measured 2026-08-30 on the live database: one dead letter from
 * 2026-08-25, `NOT NULL constraint failed: telemetry_render_attempts.
 * design_assets_json`. That was a real #57 casualty -- the column stayed NOT
 * NULL after the concept behind it was deleted -- and it was FIXED the same day;
 * `intelligence.ts` now writes '[]' and carries the diagnosis in a comment. Since
 * that failure, 227 telemetry rows have been written. The Director was still
 * reporting it as a live system warning four days later, on every single review.
 *
 * A checklist that keeps reporting a fixed problem is how a checklist stops
 * being read, which is the reasoning this file already applies to counting
 * findings by cause rather than listing forty of them.
 *
 * WHAT IT CAN AND CANNOT SAY. It can say the site has not failed again, and that
 * telemetry as a whole has written since. It CANNOT say this particular site
 * recovered, because a site that is never exercised also never fails again. Both
 * halves are in the evidence, and the severity drops to info rather than
 * vanishing, because the counter is still there and still means something.
 *
 * AND THE PRODUCER CAN SAY IT IS HISTORY (2026-11-23). The recovered form
 * carries an `acknowledge-dead-letters` action naming each site's count and last
 * failure, and the Glass Box offers "Mark as history" on it, which records an
 * acknowledgement beside the counter (lib/qa/telemetry-dead-letter-history.ts)
 * and never touches the counter. A site whose current count AND last failure
 * both equal its acknowledged ones is left out here; a new failure moves the last
 * failure, so it comes back as a new finding. Only the recovered form carries the
 * action: a failure telemetry has not written past may be current, and is never
 * offered as history.
 */
export const checkDeadLetters: Validator = async () => {
  const { letters, updatedAt } = readDeadLetterCounter();
  const acknowledgements = readDeadLetterAcknowledgements();
  const entries = unacknowledgedDeadLetters(letters, acknowledgements);
  if (!entries.length) return [];
  const leftOut = Object.keys(letters).length - entries.length;
  const total = entries.reduce((a, [, e]) => a + e.count, 0);
  const stampOf = (e: { lastAt?: string }) => e.lastAt ?? updatedAt ?? "unknown";
  const newestFailure = entries.map(([, e]) => stampOf(e)).sort().at(-1) ?? "unknown";

  const writes = lastTelemetryWriteAt();
  const recovered =
    newestFailure !== "unknown" && writes.at != null && writes.at > newestFailure;
  const writesSince = recovered ? writes.since(newestFailure) : 0;

  const fingerprint = entries
    .map(([site, entry]) => `${site}:${entry.count}:${stampOf(entry)}`)
    .sort()
    .join("|");
  const acknowledgeable = entries
    .filter(([, e]) => typeof e.lastAt === "string" && e.lastAt.length > 0)
    .map(([site, e]) => ({ site, count: e.count, lastAt: e.lastAt }));

  return [
    {
      // The recovered state is part of the id, so a site that starts failing
      // again reopens as a NEW finding rather than reusing a resolved one.
      id: fid("dead-letters", fingerprint, recovered ? "recovered" : "current"),
      where: "system" as const,
      severity: recovered ? ("info" as const) : ("warn" as const),
      projectId: null,
      shotId: null,
      sceneNumber: null,
      title: recovered
        ? `${total} historical telemetry write failure(s), none since ${newestFailure.slice(0, 10)}`
        : `Telemetry recorded ${total} dead-letter write failure(s) across ${entries.length} site(s)`,
      thought: recovered
        ? "The counter is persistent and never clears itself, so a fixed failure keeps being reported. Telemetry has written successfully since the most recent recorded failure, which proves the subsystem is not down. It does not prove this particular site recovered, because a site that is never exercised also never fails again -- read the site name and decide whether that path has run."
        : "The persisted counter proves telemetry writes failed at the recorded times, and nothing has been written since, so these may be current.",
      evidence: [
        ...entries.slice(0, 5).map(([site, e]) => `${site} ×${e.count} · last=${stampOf(e)}: ${e.lastError.slice(0, 80)}`),
        ...(recovered
          ? [
              `most recent telemetry write: ${writes.at}`,
              `${writesSince} telemetry row(s) written since the last failure`,
            ]
          : [`no telemetry row has been written since ${newestFailure}`]),
        ...(leftOut > 0 ? [`${leftOut} other site(s) marked as history at their current count and left out`] : []),
      ],
      recommendation: recovered
        ? "Read the site name and confirm that path has run since. If it has, this is history: Mark as history records that beside the counter, never in it, and a new failure at the site brings the finding back. If the site has NOT run since, nothing here says it is fixed -- exercise it and look again."
        : "Inspect the recorded sites and verify a current telemetry write before deciding whether an explicit dead-letter reset is justified; no automatic reset exists.",
      ...(recovered && acknowledgeable.length
        ? { action: { type: "acknowledge-dead-letters" as const, sites: acknowledgeable } }
        : {}),
    },
  ];
};


/**
 * A held GPU slot whose job is already terminal.
 *
 * This is the failure that wedged a render for 59 attempts: a worker threw
 * while writing its submission receipt, returned without releasing, and its
 * heartbeat died. The lease lapsed, a successor re-claimed, and the cycle
 * repeated with `last_error` null — nothing in the UI ever said the GPU was
 * held by a dead run. The lock is the single most consequential piece of state
 * in the app (two heavies resident = a WSL freeze), and until now the Director
 * could not see it at all.
 *
 * Severity is `block`: an orphaned slot does not clear itself, and every heavy
 * render queued behind it will be refused.
 */
export const checkHeavySlotOrphaned: Validator = async () => {
  const slot = ltxSlotSnapshot();
  if (!slot?.promptId) return [];
  const job = cockpitDb()
    .prepare(`SELECT status, attempts, last_error FROM cockpit_jobs WHERE id = ?`)
    .get(slot.promptId) as
    | { status?: string; attempts?: number; last_error?: string | null }
    | undefined;
  if (!job || !["failed", "stopped", "succeeded"].includes(job.status ?? "")) return [];
  return [
    {
      id: fid("heavy-slot-orphaned", slot.promptId, job.status ?? "unknown"),
      where: "system" as const,
      severity: "block",
      projectId: null,
      shotId: null,
      sceneNumber: null,
      title: `The heavy GPU slot is held by a ${job.status} run`,
      thought:
        "The LTX slot is the mutual exclusion that keeps two heavy models off a 32GB card. It is claimed by a job that has already reached a terminal state, so no heartbeat is renewing it and no completion will release it. Every heavy render is refused until it clears.",
      evidence: [
        `slot holder: ${slot.promptId}${slot.label ? ` (${slot.label})` : ""}`,
        `job status: ${job.status} · attempts: ${job.attempts ?? "?"}`,
        `job last_error: ${job.last_error ?? "none recorded: a silent failure, not a reported one"}`,
      ],
      recommendation:
        "Confirm ComfyUI is idle, then release the slot. A null last_error on a stopped job means the worker died without reporting; check the server log for the throw rather than assuming the render simply failed.",
    },
  ];
};

/**
 * A shot asking for a take longer than anything measured on this rig.
 *
 * CORRECTED 2026-08-23. This asserted "sampler peak grows ~0.80 GiB/s of take …
 * which puts the 32GB wall near 14s", fitted to two renders at the old 960x512
 * geometry. Five takes at 960x544 refuted it: 6.04s three times (24,941 /
 * 25,431 / 25,614 MiB), 10.04s (24,873) and 16.04s (26,014). The longest take
 * peaked BELOW two of the shortest, and three renders at an identical 6.04s span
 * 673 MiB — most of the 1,141 MiB spread across the whole range. There is no
 * duration slope to fit here.
 *
 * So this finding is no longer about VRAM at all. What survives is narrower and
 * still worth telling a producer: the model's own RoPE horizon is 20s, the app
 * permits durations nobody has rendered here, and an OOM on this box corrupts
 * the allocator and needs a ComfyUI restart. That makes an unmeasured long take
 * a KNOWN choice rather than a surprise — which is why the remedy is still
 * "render the longest one alone and watch", the same procedure that turned
 * 16.04s from unmeasured into measured.
 */
export const checkTakeHeadroom: Validator = async (project) => {
  const long = project.shots.filter(
    (s) => (s.durationSeconds ?? 0) > LTX25_UNMEASURED_WARN_SECONDS,
  );
  if (!long.length) return [];
  const longest = long.reduce((a, b) =>
    (b.durationSeconds ?? 0) > (a.durationSeconds ?? 0) ? b : a,
  );
  /*
   * ON THE DGX SPARK THE RESTART IS THE GUARDIAN'S (2026-11-23): a hand
   * restart beside the orchestrator is what the owner forbade, so there the
   * finding names the System page's ComfyUI Restart. The 5090's words are
   * unchanged, and so are its numbers, which are this finding's history.
   */
  const spark = currentRuntimePolicy().id === "dgx-spark";
  const oomCost = spark
    ? "need the guardian to restart ComfyUI empty (System, ComfyUI, Restart)"
    : "require restarting ComfyUI";
  const oomRemedy = spark
    ? "let the guardian restart ComfyUI empty (System, ComfyUI, Restart; it runs only while nothing renders) before retrying"
    : "restart ComfyUI before retrying";
  return [
    {
      id: fid(
        "take-headroom",
        project.id,
        long.map((s) => `${s.id}:${s.durationSeconds}`).sort().join(","),
      ),
      where: "animate" as const,
      severity: "warn",
      projectId: project.id,
      shotId: longest.id,
      sceneNumber: longest.sceneNumber ?? null,
      title: `${long.length} shot(s) request a take longer than ${LTX25_UNMEASURED_WARN_SECONDS}s, past anything measured here`,
      thought:
        `Five takes from 6.04s to ${LTX25_MEASURED_SAFE_SECONDS}s peaked between 24,873 and 26,014 MiB of 32,768. VRAM does not scale with duration here, and the ${LTX25_MEASURED_SAFE_SECONDS}s take used less than two of the 6.04s ones. So there is no projected VRAM wall to warn about. What is true is narrower: nothing above ${LTX25_UNMEASURED_WARN_SECONDS}s has been rendered on this rig, so these takes are unmeasured rather than known-bad. A CUDA OOM would still corrupt the allocator and ${oomCost}, which is why the advice below is to render the longest one alone and watch.`,
      evidence: [
        ...long.slice(0, 5).map((s) => `${s.label}: ${s.durationSeconds}s`),
        `measured safe: ${LTX25_MEASURED_SAFE_SECONDS}s · model horizon: ${LTX25_MAX_SECONDS}s`,
      ],
      recommendation:
        `Render the longest one first, alone, and watch peak VRAM. That is how ${LTX25_MEASURED_SAFE_SECONDS}s became measured. If it holds, the rest are safe; if it OOMs, ${oomRemedy} and keep takes at or under ${LTX25_MEASURED_SAFE_SECONDS}s.`,
    },
  ];
};

/**
 * An adopted clip with no executed-graph receipt.
 *
 * A receipt is what makes a clip's provenance checkable: which graph ran, which
 * slots were bound, which model files were verified. A clip adopted without one
 * looks identical in the timeline and is worth strictly less — you cannot prove
 * what produced it. This is silent by construction, so it needs a watcher.
 */
export const checkReceiptCompleteness: Validator = async (project) => {
  const missing: { shot: Shot; runId: string }[] = [];
  for (const shot of project.shots) {
    const runId = shot.clipRunId;
    if (!shot.clip || !runId) continue;
    try {
      const receipt = readGenerationReceipt(runId);
      if (!receipt.run) missing.push({ shot, runId });
    } catch {
      missing.push({ shot, runId });
    }
  }
  if (!missing.length) return [];
  return [
    {
      id: fid(
        "receipt-missing",
        project.id,
        missing.map((m) => `${m.shot.id}:${m.runId}`).sort().join(","),
      ),
      where: "animate" as const,
      severity: "warn",
      projectId: project.id,
      shotId: missing[0].shot.id,
      sceneNumber: missing[0].shot.sceneNumber ?? null,
      title: `${missing.length} adopted clip(s) have no execution receipt`,
      thought:
        "The clip is adopted and playable, but the run it names has no receipt, so the graph, bound slots and verified model files that produced it cannot be reconstructed. The clip is not necessarily wrong; it is unprovable, which is a different and quieter problem.",
      evidence: missing.slice(0, 5).map((m) => `${m.shot.label}: run ${m.runId} has no receipt row`),
      recommendation:
        "Treat these as drafts. If a take matters, re-render it so it carries a receipt rather than backfilling one.",
    },
  ];
};


/**
 * Cast a character, and find out at PLAN time whether its face can actually be
 * held — not after rendering seventy shots.
 *
 * Identity has exactly one channel into a clip: the keyframe image. The active
 * LTX package declares a single `LoadImage`, and the character DESCRIPTION is
 * woven by `composeShotPrompt`, which that lane never calls. So a face is held
 * only when the keyframe itself was image-conditioned on the character's Source
 * Artifact — which means the shot must pass
 * `projectKeyframeConditionedEligibility`.
 *
 * That gate refuses more than a producer expects: two cast members, any
 * location, a camera move, a pose, a look, Canvas items. A shot of two
 * characters in a place — the ordinary case in a narrative film — is refused by
 * two of those at once, and nothing says so until the render is already done and
 * the faces are wrong.
 *
 * This is `warn`, not `block`. The shots still render, and for a wide shot where
 * a face is thirty pixels it may not matter. What is not acceptable is finding
 * out afterwards.
 */
export const checkIdentityCoverage: Validator = async (project) => {
  const cast = project.shots.filter((shot) => shotCastCharacterIds(shot).length > 0);
  if (!cast.length) return [];

  const unlocked = cast.filter(
    (shot) => !projectKeyframeConditionedEligibility(project, shot).eligible,
  );
  if (!unlocked.length) return [];

  // Which gate is doing the refusing, counted, so the producer learns the SHAPE
  // of the problem rather than a list of shot names. "Every shot has a location"
  // is one fact to act on; forty identical findings are noise.
  const reasons = new Map<string, number>();
  for (const shot of unlocked) {
    for (const blocker of projectKeyframeConditionedEligibility(project, shot).blockers) {
      reasons.set(blocker.code, (reasons.get(blocker.code) ?? 0) + 1);
    }
  }
  const ranked = [...reasons].sort((a, b) => b[1] - a[1]);

  return [
    {
      id: fid(
        "identity-coverage",
        project.id,
        unlocked.map((shot) => shot.id).sort().join(","),
        ranked.map(([code, n]) => `${code}:${n}`).join(","),
      ),
      where: "design" as const,
      severity: "warn",
      projectId: project.id,
      shotId: unlocked[0].id,
      sceneNumber: unlocked[0].sceneNumber ?? null,
      title: `${unlocked.length} of ${cast.length} cast shot(s) cannot hold the character's face`,
      thought:
        "A clip inherits identity only from its keyframe, and only an image-conditioned keyframe carries a specific face. These shots cannot use that lane, so their keyframes are generated from text, which produces a similar person each time, not the same one. Across a film that reads as the character changing.",
      evidence: [
        ...ranked.map(([code, n]) => `${code}: refuses ${n} shot(s)`),
        `eligible for image-conditioned identity: ${cast.length - unlocked.length}/${cast.length}`,
      ],
      /*
       * The remedies must name blockers the policy ACTUALLY raises. This said
       * "no location", which stopped being a blocker with #57 (the code union in
       * `project-keyframe-conditioned-policy.ts` is closed and has no location
       * member), and closed with "Two characters in a place cannot be
       * identity-locked today" -- which reads as a limitation of the identity
       * lane when the truth is simpler and earlier: a shot cannot carry two cast
       * members at all, and the store refuses it before any lane is chosen.
       */
      recommendation:
        "For takes whose identity matters, either clear what the conditioned lane refuses (exactly one cast member with a hash-bound source image, no camera move, no prompt enhancement, no reference image) or accept text-level likeness and keep faces small in frame. A place and a prop are prompt words now, so they never block this lane. A shot holds one person: put a second character in their own shot.",
    },
  ];
};

/*
 * A CAST CHANGE INSIDE ONE SCENE, computed rather than inferred.
 *
 * Found 2026-08-30 by asking the live Director whether scene 2's cast was
 * consistent. It said yes. Scene 2's three shots carry two DIFFERENT character
 * ids -- two on one, one on another -- and the pack showed it plainly. A 4B
 * model at temperature will not reliably cross-reference three ids, and a
 * confident wrong answer about WHO IS IN A SHOT is the worst kind here: it is
 * specific, plausible, and it is the one thing this whole app exists to keep
 * stable.
 *
 * So it becomes a finding. That is this project's own pattern -- the checklist
 * computes, the brain narrates -- and it is the reason the checklist runs first.
 * The alternative, more instructions telling the model to look harder, is a
 * request rather than a check.
 *
 * NOT a block. Two characters across one scene is ordinary coverage: a wide of
 * one person and a reverse on another is a scene, not a defect. What the
 * producer needs is to KNOW, because the failure it usually indicates -- a
 * shot cast from the wrong library entry after a rebuild -- looks identical.
 */
export const checkSceneCastDrift: Validator = async (project) => {
  const scenes = new Map<number, Map<string, string[]>>();
  for (const shot of project.shots) {
    if (shot.sceneNumber == null) continue;
    const cast = shotCastCharacterIds(shot);
    if (!cast.length) continue;
    const key = [...cast].sort().join("+");
    const bySignature = scenes.get(shot.sceneNumber) ?? new Map<string, string[]>();
    bySignature.set(key, [...(bySignature.get(key) ?? []), shot.label || `#${shot.index}`]);
    scenes.set(shot.sceneNumber, bySignature);
  }

  const drifting = [...scenes].filter(([, bySignature]) => bySignature.size > 1);
  if (!drifting.length) return [];

  return drifting.map(([sceneNumber, bySignature]) => {
    const groups = [...bySignature].sort((a, b) => b[1].length - a[1].length);
    const shots = project.shots.filter((shot) => shot.sceneNumber === sceneNumber);
    return {
      id: fid(
        "scene-cast-drift",
        project.id,
        String(sceneNumber),
        groups.map(([signature]) => signature).sort().join("|"),
      ),
      where: "design" as const,
      severity: "warn" as const,
      projectId: project.id,
      shotId: shots[0]?.id ?? null,
      sceneNumber,
      title: `Scene ${sceneNumber} casts ${groups.length} different sets of people across its shots`,
      thought:
        "Every shot in a scene normally holds the same person or people. When one shot in a scene is cast from a different library entry, the keyframe lane conditions on a different face and the scene reads as the character changing mid-beat. This is legitimate for a genuine two-hander or a reverse onto someone else, so it is reported rather than refused -- but it is also exactly what a mis-cast shot looks like after a rebuild, and the two are indistinguishable without checking.",
      evidence: groups.map(
        ([signature, labels]) =>
          `${labels.length} shot(s) cast ${signature.split("+").map((id) => `~${id.slice(-6)}`).join(" + ")}: ${labels.join(", ")}`,
      ),
      recommendation:
        "Open each shot in the scene and confirm the cast is who you meant. If the scene is deliberately two people in separate shots, nothing needs changing. If one shot was cast from the wrong library entry, re-cast it and re-render its keyframe, because the clip inherits identity from that frame and nothing downstream can correct it.",
    };
  });
};

const VALIDATORS: Validator[] = [
  checkCharacter,
  checkShotCompleteness,
  checkGateCoverage,
  checkFilmStillPeople,
  checkStaleInFlight,
  checkDeadLetters,
  // Operational watchers: the GPU slot, the VRAM envelope, and receipt
  // completeness. Each covers a failure this app has actually suffered and
  // could not previously see.
  checkHeavySlotOrphaned,
  checkTakeHeadroom,
  checkReceiptCompleteness,
  checkIdentityCoverage,
  checkSceneCastDrift,
];

// ── ledger ────────────────────────────────────────────────────────────────────

export function writeLedger(entry: {
  id?: string;
  kind: string;
  severity?: string | null;
  projectId?: string | null;
  shotId?: string | null;
  sceneNumber?: number | null;
  title: string;
  thought?: string | null;
  evidence?: string[];
  recommendation?: string | null;
  action?: unknown;
  status?: string;
  where?: WorkflowStage | null;
}): string {
  const id = entry.id ?? fid(entry.kind, entry.title, Date.now(), Math.random());
  const ts = now();
  const evidence = [
    DIRECTOR_EVIDENCE_MARKER,
    ...(entry.evidence ?? []).filter((item) => item !== DIRECTOR_EVIDENCE_MARKER),
  ];
  cockpitDb()
    .prepare(
      `INSERT INTO director_ledger (id, kind, severity, project_id, shot_id, scene_number, title, thought,
         evidence_json, recommendation, action_json, status, where_stage, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title, thought = excluded.thought, evidence_json = excluded.evidence_json,
         recommendation = excluded.recommendation, severity = excluded.severity,
         project_id = excluded.project_id, shot_id = excluded.shot_id, scene_number = excluded.scene_number,
         where_stage = excluded.where_stage, action_json = excluded.action_json,
         -- Validator state owns finding liveness. A repeated finding reopens;
         -- feedback must never make unresolved evidence disappear.
         status = excluded.status,
         updated_at = excluded.updated_at`,
    )
    .run(
      id,
      entry.kind,
      entry.severity ?? null,
      entry.projectId ?? null,
      entry.shotId ?? null,
      entry.sceneNumber ?? null,
      entry.title,
      entry.thought ?? null,
      JSON.stringify(evidence),
      entry.recommendation ?? null,
      entry.action != null ? JSON.stringify(entry.action) : null,
      entry.status ?? "open",
      entry.where ?? null,
      ts,
      ts,
    );
  return id;
}

/*
 * Ledger kinds that hold a CONVERSATION rather than a rig-wide fact.
 *
 * A row with no project_id is normally a rig-wide finding -- the dead-letter
 * counter, the GPU slot, telemetry health -- and belongs in every piece's
 * ledger, which is what the `OR project_id IS NULL` arm below is for.
 *
 * The HEADER chat is the exception, and it was slipping through. Its turns are
 * written with project_id NULL by /api/director/chat, so 16 of them appeared in
 * every project's advisor ledger, naming eight pieces the owner has deleted --
 * "Flight check: zb-live-e2e-director-33894 · 0 block · 2 warn". That is not a
 * rig fact a producer should read beside their own; it is a different
 * conversation. The scoped turns (`project-chat-*`) always carry an id and so
 * never reach the NULL arm, but they are named here anyway so the intent is
 * explicit rather than depending on how a writer happens to behave.
 */
const CONVERSATION_LEDGER_KINDS = [
  "chat-user",
  "chat-director",
  "project-chat-user",
  "project-chat-director",
] as const;

export function readLedger(limit = 120, projectId?: string | null, detail: "full" | "badge" = "full"): DirectorLedgerRow[] {
  const conversationPlaceholders = CONVERSATION_LEDGER_KINDS.map(() => "?").join(", ");
  const scope = projectId
    ? `AND (project_id = ? OR (project_id IS NULL AND kind NOT IN (${conversationPlaceholders})))`
    : "";
  const marker = `%${DIRECTOR_EVIDENCE_MARKER}%`;
  // A closed header needs current counts and timestamps, not the historical
  // request/response snapshots stored in action_json and outcome_json. Select
  // their absence in SQLite so polling never loads or parses those large bodies.
  const columns = detail === "badge"
    ? "id, kind, severity, project_id, shot_id, scene_number, title, thought, evidence_json, recommendation, NULL AS action_json, status, reward, reward_note, NULL AS outcome_json, where_stage, created_at, updated_at"
    : "*";
  const rows = readExistingDirectorLedger((db) =>
    db.prepare(
      `SELECT ${columns} FROM director_ledger
       WHERE evidence_json LIKE ? ${scope}
       ORDER BY updated_at DESC LIMIT ?`,
    ).all(
      ...(projectId
        ? [marker, projectId, ...CONVERSATION_LEDGER_KINDS, limit]
        : [marker, limit]),
    ) as Record<string, unknown>[],
  ) ?? [];
  return rows.map(mapLedgerRow);
}

/* The ledger rows that carry a Director turn's withheld words (S1 disclosure audit): its messages, its request, the header chat's turns. */
const HELD_WORDS_LEDGER_KINDS = new Set(["project-chat-director", "chat-director", "project-conversation-request"]);
function mapLedgerRow(r: Record<string, unknown>): DirectorLedgerRow {
  /* A conversation request is read without provisional text (S1 delivery): an older record's cannot resurface here. */
  const request = r.kind === "project-conversation-request";
  /*
   * A WITHHELD ANSWER'S WORDS ARE READ BY KIND AND HASH (S1 boundary disclosure audit, `withheld-words.ts`): what its checks
   * found, an older lead that repeated them, the evidence line naming them, and a Director Room Pass's dropped records. The
   * stored row keeps them for audit; every read of the ledger (GET /api/director, the header badge's transcript) is this one.
   */
  const conversation = HELD_WORDS_LEDGER_KINDS.has(String(r.kind));
  /* A Director Room Pass's row, by its fixed title (`PASS_TITLE.director`): the badge read selects no action column. */
  const directorPass = r.kind === "room-pass" && String(r.title).startsWith("Director conversation: ");
  const json = (column: unknown) => {
    const parsed = request ? directorReadWithoutProvisionalText(column as string, parseJson(column as string, null)) : parseJson(column as string, null);
    return conversation ? directorReadWithoutHeldWords(column as string, parsed) : parsed;
  };
  const evidence = parseJson<string[]>(r.evidence_json as string, []);
  const thought = (r.thought as string) ?? null, title = String(r.title);
  const heldThought = conversation && thought !== null ? directorLeadWithoutHeldWords(thought) : thought;
  return {
    id: String(r.id),
    kind: String(r.kind),
    severity: (r.severity as string) ?? null,
    projectId: (r.project_id as string) ?? null,
    shotId: (r.shot_id as string) ?? null,
    sceneNumber: (r.scene_number as number) ?? null,
    /* A turn's title is the first 300 characters of its words: cut from the words as read, so no cut-off quote survives. */
    title: heldThought !== thought && thought !== null && title === thought.slice(0, 300) ? heldThought!.slice(0, 300) : title,
    thought: heldThought,
    evidence: conversation || directorPass ? evidence.map(line => typeof line === "string" ? directorEvidenceWithoutHeldWords(line, directorPass) : line) : evidence,
    recommendation: (r.recommendation as string) ?? null,
    action: json(r.action_json),
    where: ((r.where_stage as string) ?? null) as WorkflowStage | null,
    status: String(r.status),
    reward: (r.reward as number) ?? null,
    rewardNote: (r.reward_note as string) ?? null,
    outcome: json(r.outcome_json),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function readOpenFindings(projectId?: string | null): DirectorLedgerRow[] {
  const where = projectId
    ? "AND (project_id = ? OR project_id IS NULL)"
    : "";
  const marker = `%${DIRECTOR_EVIDENCE_MARKER}%`;
  const rows = readExistingDirectorLedger((db) =>
    db.prepare(
      `SELECT * FROM director_ledger
       WHERE kind = 'finding' AND status = 'open' AND evidence_json LIKE ? ${where}
       ORDER BY CASE severity WHEN 'block' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, updated_at DESC LIMIT 60`,
    ).all(...(projectId ? [marker, projectId] : [marker])) as Record<string, unknown>[],
  ) ?? [];
  return rows.map(mapLedgerRow);
}

export function setLedgerFeedback(id: string, reward: 1 | -1 | 0, note?: string): boolean {
  const marker = `%${DIRECTOR_EVIDENCE_MARKER}%`;
  const res = cockpitDb()
    .prepare(
      `UPDATE director_ledger SET reward = ?, reward_note = ?, updated_at = ?
       WHERE id = ? AND evidence_json LIKE ?`,
    )
    .run(reward === 0 ? null : reward, note ?? null, now(), id, marker);
  return Number(res.changes) > 0;
}

export function setLedgerStatus(id: string, status: string): boolean {
  const marker = `%${DIRECTOR_EVIDENCE_MARKER}%`;
  const res = cockpitDb()
    .prepare(
      `UPDATE director_ledger SET status = ?, updated_at = ?
       WHERE id = ? AND evidence_json LIKE ?`,
    )
    .run(status, now(), id, marker);
  return Number(res.changes) > 0;
}

// ── the review ────────────────────────────────────────────────────────────────

/**
 * WHERE the project is in the workflow: each stage's state plus how many
 * open findings sit on it. "First stage that isn't done" is the current one —
 * the coach strip points there so nobody is left guessing what to do next.
 */
export function projectPipeline(
  project: Project | null,
  findings: { where: WorkflowStage | null; severity: string | null }[],
): PipelineStage[] {
  const shots = project?.shots ?? [];
  const withPrompt = shots.filter((sh) => sh.prompt.trim());
  const keyframed = withPrompt.filter((sh) => sh.keyframe);
  // Gate pass coverage: the latest receipt for every exact current keyframe is
  // a pass. Merely having a receipt is not approval and a fail cannot advance.
  let passed = 0;
  if (project && keyframed.length) {
    passed = keyframed.filter((shot) => currentShotGateVerdict(shot) === "pass").length;
  }
  const clipped = withPrompt.filter((sh) => sh.clip).length;

  const doneByStage: Record<Exclude<WorkflowStage, "system">, boolean> = {
    // Always done: the project song lane was deleted on 2026-08-18, so there is
    // nothing for a producer to supply at this stage. The STAGE stays in the
    // union because DirectorReport rows are persisted whole into the ledger.
    audio: true,
    design: project ? shots.every((shot) => directorShotCharacterCovered(project, shot)) : false,
    storyboard: shots.length > 0 && withPrompt.length === shots.length,
    keyframes: withPrompt.length > 0 && keyframed.length === withPrompt.length,
    /**
     * REVIEW is optional, so this stage never holds the pipeline.
     *
     * It used to be `passed === keyframed.length`, a mandatory automated gate
     * from the period when every 2.3 take had to be scored against a WAN one.
     * `shot.qa` has had no live writer since render batches were paused, so the
     * condition was unsatisfiable and every project sat frozen here showing a
     * permanent red BLOCK.
     *
     * Producer remarks are now an annotation, not a gate: reaching the stage is
     * enough, and what a producer writes there feeds the preference ledger.
     */
    gate: keyframed.length > 0,
    animate: withPrompt.length > 0 && clipped === withPrompt.length,
    export: Boolean(project?.finalCut?.ref?.filename),
  };

  const order: Exclude<WorkflowStage, "system">[] = ["audio", "design", "storyboard", "keyframes", "gate", "animate", "export"];
  const currentIdx = order.findIndex((st) => !doneByStage[st]);
  return order.map((st, i) => {
    const onStage = findings.filter((f) => f.where === st);
    return {
      id: st,
      label: STAGE_LABELS[st],
      state: doneByStage[st] ? "done" : i === currentIdx ? "current" : "pending",
      findings: onStage.length,
      blocks: onStage.filter((f) => f.severity === "block").length,
      /* "Done" at the review means reached, never reviewed: say how many current frames the gate actually passed. */
      note: st === "gate" && keyframed.length ? `optional · ${passed}/${keyframed.length} gated` : null,
    };
  });
}

/** A review is current only while it is at least as new as project state. */
export function directorReviewIsCurrent(
  projectUpdatedAt: string | null | undefined,
  checkpointUpdatedAt: string | null | undefined,
): boolean {
  if (!projectUpdatedAt || !checkpointUpdatedAt) return false;
  const projectTime = Date.parse(projectUpdatedAt);
  const checkpointTime = Date.parse(checkpointUpdatedAt);
  return (
    Number.isFinite(projectTime) &&
    Number.isFinite(checkpointTime) &&
    checkpointTime >= projectTime
  );
}

/** One call for the glass box: ledger + open findings + pipeline + stats. */
export async function directorOverview(projectId?: string | null, detail: "full" | "badge" = "full"): Promise<{
  ledger: DirectorLedgerRow[];
  findings: DirectorLedgerRow[];
  pipeline: PipelineStage[];
  /** `film`: the project is planned as a Film (`filmPlanningApplies`), so its Glass Box shows the Film's seven steps (FR6). */
  project: { id: string; name: string; film: boolean } | null;
  stats: { open: number; blocks: number; rewarded: number; corrected: number };
  evidenceEpoch: string;
  review: { state: "complete" | "not-run"; completedAt: string | null };
  qualityReview: DirectorQualityReviewReading | null;
}> {
  const project = projectId
    ? await getProject(projectId)
    : (await listProjects()).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0] ?? null;
  /*
   * "THIS PIECE IS NOT HERE" IS NOT "SHOW ME EVERYTHING". Found 2026-08-30.
   *
   * This read `readLedger(150, project?.id ?? null)`, which collapsed two
   * different answers into one. When no id is asked for, the fallback above
   * picks the most recently updated LIVE project, and a null scope never
   * happens. When an id IS asked for and does not resolve -- a bookmarked
   * deleted piece, or the literal "new" that the badge's path regex used to
   * produce on /projects/new -- `?? null` turned that into an UNSCOPED read.
   *
   * Measured on the live database: readLedger(150, null) returns 150 rows of
   * which 108 belong to deleted projects, and readOpenFindings(null) returns 47
   * of which 40 do. The producer saw those in the glass box's advisor ledger,
   * each expandable to a full 5W panel with a live thumbs control, while the
   * overlay header simultaneously printed "no project". The reward tally read 4
   * against a true 3.
   *
   * The unscoped read was never the design -- the fallback three lines up proves
   * the contract is per-piece -- so it was a fallthrough, not a global mode.
   */
  const unresolved = Boolean(projectId && !project);
  const ledger = unresolved ? [] : readLedger(150, project?.id ?? null, detail);
  const recordedFindings = unresolved ? [] : readOpenFindings(project?.id ?? null);
  const reviewCheckpoint = project
    ? ledger.find((row) => row.kind === "review-checkpoint" && row.projectId === project.id)
    : null;
  const reviewCurrent = Boolean(
    project &&
      reviewCheckpoint &&
      directorReviewIsCurrent(project.updatedAt, reviewCheckpoint.updatedAt),
  );
  // Old findings remain in the ledger as history, but they are not active facts
  // after the project changes. A new check must re-emit them against new state.
  const findings = reviewCurrent ? recordedFindings : [];
  // Quality evidence has its own source-bound record in the SAME ledger. A
  // wiring flight check cannot resolve it or turn it into artistic acceptance.
  const qualityReview = project && detail === "full" ? await (await import("./quality-review-server")).readDirectorQualityReview(project.id) : null;
  return {
    ledger,
    findings,
    pipeline: projectPipeline(project, findings),
    project: project ? { id: project.id, name: project.name, film: filmPlanningApplies(project) } : null,
    evidenceEpoch: DIRECTOR_EVIDENCE_EPOCH,
    review: reviewCurrent && reviewCheckpoint
      ? { state: "complete", completedAt: reviewCheckpoint.updatedAt }
      : { state: "not-run", completedAt: null },
    qualityReview,
    stats: {
      open: findings.length,
      blocks: findings.filter((f) => f.severity === "block").length,
      rewarded: ledger.filter((r) => r.reward === 1).length,
      corrected: ledger.filter((r) => r.reward === -1).length,
    },
  };
}

export async function runDirectorReview(
  projectId?: string | null,
  opts: { quiet?: boolean } = {},
): Promise<{
  findings: DirectorFinding[];
  resolved: number;
  projectName: string | null;
}> {
  const project = projectId
    ? await getProject(projectId)
    : (await listProjects()).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0] ?? null;
  if (!project) {
    // No project = nothing to validate. Don't log it: the header widget AND the
    // heartbeat both call this every ~30s, so writing here just spams the ledger
    // with valueless identical rows on a fresh/empty install. The UI already
    // shows the "no project" state.
    return { findings: [], resolved: 0, projectName: null };
  }

  const findings: DirectorFinding[] = [];
  let crashed = false;
  for (const validator of VALIDATORS) {
    try {
      findings.push(...(await validator(project)));
    } catch (error) {
      crashed = true;
      const errorText = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
      findings.push({
        id: fid("validator-error", project.id, validator.name, errorText),
        where: "system" as const,
        severity: "warn",
        projectId: project.id,
        shotId: null,
        sceneNumber: null,
        title: `Validator ${validator.name} crashed`,
        thought: "A dead validator is a blind spot; the Director must report its own failures, not hide them.",
        evidence: [errorText],
        recommendation: "Check the validator implementation.",
      });
    }
  }

  // Persist findings (stable ids → re-reviews update, not spam). Only an open
  // finding emitted inside this evidence epoch may be auto-resolved. Historical
  // quality claims are quarantined/unknown, not silently rewritten as fixed;
  // operator acknowledgements and dismissals also remain historical facts.
  const openIds = new Set(findings.map((f) => f.id));
  const previouslyOpen = cockpitDb()
    .prepare(
      `SELECT id FROM director_ledger
       WHERE kind = 'finding'
         AND status <> 'resolved'
         AND evidence_json LIKE ?
         AND (project_id = ? OR project_id IS NULL)`,
    )
    .all(`%${DIRECTOR_EVIDENCE_MARKER}%`, project.id) as { id: string }[];
  let resolved = 0;
  // A crashed validator can't vouch for absence — skip auto-resolution rather
  // than "resolving" findings its blind spot merely failed to re-emit.
  if (!crashed) {
    for (const row of previouslyOpen) {
      if (!openIds.has(row.id)) {
        setLedgerStatus(row.id, "resolved");
        resolved += 1;
      }
    }
  }
  for (const f of findings) {
    writeLedger({ ...f, kind: "finding", status: "open", action: f.action ?? null });
  }
  writeLedger({
    id: fid("review-checkpoint", project.id),
    kind: "review-checkpoint",
    where: "system",
    projectId: project.id,
    title: `Evidence-epoch check completed for ${project.name}`,
    thought: `Ran ${VALIDATORS.length} fail-closed validators. This checkpoint establishes that the checks ran; it is not a quality verdict.`,
    evidence: [
      `validators: ${VALIDATORS.length}`,
      `findings emitted: ${findings.length}`,
      `validator crash: ${crashed ? "yes" : "no"}`,
    ],
    status: "executed",
  });
  if (!opts.quiet) {
    writeLedger({
      kind: "review",
      where: "system",
      projectId: project.id,
      title: `Flight check: ${project.name} · ${findings.filter((f) => f.severity === "block").length} block · ${findings.filter((f) => f.severity === "warn").length} warn · ${resolved} resolved`,
      thought: `Ran ${VALIDATORS.length} fail-closed validators over observable wiring, current-frame gate coverage, job state, and telemetry write health. This is not a quality verdict.`,
      evidence: [`shots: ${project.shots.length}`, `keyframes: ${project.shots.filter((s) => s.keyframe).length}`],
      status: "executed",
    });
  }

  return { findings, resolved, projectName: project.name };
}
