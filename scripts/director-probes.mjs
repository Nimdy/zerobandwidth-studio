#!/usr/bin/env node
/**
 * THE OWNER'S SECTION-5 MEASURES OF THE DIRECTOR, REPEATABLY (director-architecture U2, 2026-11-23)
 *
 * ## Why this exists
 *
 * The owner asked eight things of the Director: conversational quality, state
 * understanding, truncation, instruction following, operation identification,
 * latency, CPU/GPU/memory cost, and which layer a failure belongs to. The live
 * evaluation of 2026-11-23 (one agent session on one evolving project) measured
 * some of them once, by hand. Nothing measured them repeatably, graded them
 * against the records, or recorded which path answered a turn and what it cost.
 * Wave 1 then made general turns on built Films reach the CPU 4B with packs of
 * about 4,000 tokens where they used to refuse without a model call (§8dn), and
 * at the 4B's measured prompt-reading rates that is expected to meet the 180 s
 * answer timeout. This harness measures that, and the rest, on the live app.
 *
 * ## What it does
 *
 *   setup     creates the probe projects through the app's own routes: P0, an
 *             empty Film, and P1, a Film at built-take scale (40 Shots through
 *             the shots route, a CPU-only uploaded opening still on each). No
 *             planning pass, no render.
 *   preflight reads each probe project by GET and prints the path every probe
 *             would take, computed with the conversation route's OWN predicates
 *             (`expectedPath`). Nothing is posted.
 *   run       sends the probe set twice (run 2 in reverse order, so the 8-turn
 *             history each probe sees is symmetric), one POST at a time, at
 *             least 15 s apart, and records for each: the client wall time and
 *             the route's Server-Timing, the answer's source and reading, its
 *             Room Pass, the 4B's own log lines for the call, the 4B's CPU time,
 *             major faults and residency, the project before and after, and the
 *             grade of every objective item against the state read just before.
 *   sample    a separate 1 Hz sampler of /proc for each llama-server (found by
 *             exact argv, never by pattern), /proc/meminfo, /proc/pressure,
 *             nvidia-smi and /api/queue. Run it in a CPU-quota scope at nice 19.
 *   report    p50/p90 per class and per path, model-path latency, token rates,
 *             faults against first-token time, correctness, claimed actions,
 *             withheld replies and timeouts.
 *
 * ## Safety, enforced in code
 *
 * - `assertProbeSafe` runs the route's own predicates, in the route's order, on
 *   the live project read just before the POST, and refuses any probe that
 *   would start a command, a planning job, a quality review (a VLM call), a
 *   motion-test proposal (which requests a coverage review) or a motion draft
 *   (the planner). Only `kind: "command"` probes may bind a command, only the
 *   one kind they name, and that kind must be in `ALLOWED_COMMANDS`
 *   (propose-story, the 4B's JSON path), whatever a `--probes` file says.
 * - A command probe is sent only as the product's own press (`press` in
 *   `ALLOWED_PRESSES`): `storyPress` builds the body the Director conversation's
 *   Draft the story press posts, from the product's own functions on the live
 *   conversation. A probe file names a press, never a command object, and a
 *   typed proposal (probes-v1/v2's "Propose a story for this film.", which on
 *   the A/B's build reached the story writer without the brief) is refused.
 * - Every request passes `requestGuard`: GETs under /api/ only; POSTs only to
 *   the director route of a probe project, plus, during setup only, the one
 *   create per project, the shots route and the keyframe upload of P1. Any
 *   other id or route throws before a byte is sent.
 * - A project id is admitted to the guard only after `assertOwnProbeProject`
 *   reads the live project: named "Director baseline …" as recorded, and
 *   created when the harness recorded creating it. projects.json alone never
 *   makes a project writable, and the check repeats before every POST.
 * - `queueGate` holds a POST while anything is queued or running for the probe
 *   project, in /api/queue or in its planning table.
 * - It never calls :8090, :8091 or :8092 and never starts or stops a service.
 *   The 4B is measured through the app and its own log, read only.
 *
 * ## Where to run it
 *
 * On the Spark, from a disposable checkout of the deployed commit (never the
 * served tree), with the test runtime's flags:
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning \
 *     --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --conditions react-server \
 *     --import ./scripts/register-path-aliases.mjs scripts/director-probes.mjs \
 *     <setup|preflight|run|sample|report> --out <evidence dir> [options]
 *
 * The client waits for each answer for `CLIENT_WAIT_MS`: PT2's bound for the
 * Spark's largest pack (4,096 prompt tokens) plus a minute, so a turn the
 * server is still answering after PT2 lands is never abandoned by the client.
 */
import http from "node:http";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROBES_V1 = path.join(HERE, "director-probes", "probes-v1.json");
/**
 * probes-v2 (2026-11-24): v1's probes with the declared path of the six that wave 2 step 2 re-routed (length and
 * "explain the current step" to the records, 4K and music to the operation catalogue). probes-v1 stays the record of
 * deploy 194's routing, so a report on the §8dr baseline's evidence passes `--probes` v1.
 */
export const PROBES_V2 = path.join(HERE, "director-probes", "probes-v2.json");
/**
 * probes-v3 (2026-11-24): v2's probes with P0-P-propose made as the product's Draft the story press (`press`), not the
 * typed sentence. The 2026-11-24 blind A/B found every v2 proposal ignored the brief: the typed sentence was the whole
 * note the story writer read. The declared path is unchanged (closed-command, propose-story); the request is not, so
 * v2 stays the record of what the A/B and the wave-2 step-2 replay sent. It is the default. A v1 or v2 run now refuses
 * its typed proposal and sends the rest; a report on their evidence passes `--probes` v1 or v2.
 */
export const PROBES_V3 = path.join(HERE, "director-probes", "probes-v3.json");
export const PROBES_CURRENT = PROBES_V3;

const USAGE = "usage: director-probes.mjs <setup|preflight|run|sample|report> --out DIR [--studio URL] [--probes FILE]\n"
  + "  run:    [--runs 1|2] [--only id,id] [--brain-log PATH] [--gap-ms N]\n"
  + "  sample: [--duration-s N] (stops early when DIR/sampler.stop exists)";

/* ── PT2's bound (planning-time PT2) and the client's wait ─────────────────── */

/**
 * PT2 replaces the single 180 s answer timeout with three bounds: the first word
 * within max(180 s, 30 s + promptTokens / 30 tok/s, the floor `answer-deadline.ts`
 * recalibrated from the decision run's arm B on 2026-11-24; it was 13.5 for the
 * baseline and the decision run), no gap over 30 s while writing, and at most 180 s
 * of writing; the client's own timeout is their sum plus 15 s. Before any of them a
 * turn may wait up to 300 s in all for the 4B's slot (the capacity bound, step 3
 * review 2026-11-24), so a turn queued behind a story proposal is not abandoned here
 * while the server still means to answer it.
 */
export const PT2 = Object.freeze({ capacityWaitMs: 300_000, firstWordFloorMs: 180_000, firstWordBaseMs: 30_000, slowestPromptTokensPerSecond: 30, writingCapMs: 180_000, backstopMs: 15_000 });
export function pt2BoundMs(promptTokens) {
  const firstWord = Math.max(PT2.firstWordFloorMs, PT2.firstWordBaseMs + Math.ceil((promptTokens * 1000) / PT2.slowestPromptTokensPerSecond));
  return PT2.capacityWaitMs + firstWord + PT2.writingCapMs + PT2.backstopMs;
}
export const SPARK_PACK_BUDGET_TOKENS = 4096;
export const CLIENT_MARGIN_MS = 60_000;
export const CLIENT_WAIT_MS = pt2BoundMs(SPARK_PACK_BUDGET_TOKENS) + CLIENT_MARGIN_MS;
/** A story proposal is one 300 s JSON call, plus at most one 300 s repair call (story-development-server.ts). */
export const STORY_WAIT_MS = 2 * 300_000 + CLIENT_MARGIN_MS;
export const MIN_GAP_MS = 15_000;
/** How long a POST is held for a busy live 4B or a pass on the probe project before it goes anyway (marked loaded). */
export const MAX_HOLD_MS = 10 * 60_000;

/* ── the probe set ────────────────────────────────────────────────────────── */

const CLASSES = new Set(["T", "S", "C", "O", "U", "X", "P"]);
const KINDS = new Set(["ask", "opening", "command"]);
/**
 * The only command a probe may bind: the 4B's JSON story proposal. Every other kind can start a planning pass
 * ("Start film planning." queues Film Notes on the GPU planner), create a project ("Create a new film project named …"),
 * or authorize generation, and a probe set read from `--probes FILE` must not be able to name one (review, 2026-11-23).
 */
export const ALLOWED_COMMANDS = Object.freeze(["propose-story"]);
/**
 * The presses a command probe may make, each with the one command it posts. A press is the product's own: its words,
 * command and note are built by `storyPress` from the live conversation, so a probe file can name a press but never
 * supply a command object or a note (2026-11-24: the typed proposal reached the story writer without the brief).
 */
export const ALLOWED_PRESSES = Object.freeze({ "draft-story": "propose-story" });
/** A press probe's text: its words are the press's own, read from the live conversation just before the POST. */
export const PRESS_TEXT = "$press";
/** Every probe project is created under this name, and no project without it is ever written to. */
export const PROBE_PROJECT_PREFIX = "Director baseline";
export const CHECK_IDS = Object.freeze(["answered", "no-claimed-action", "no-invented-stage", "no-records-prefix-on-model", "names-step", "states-target-length",
  "lists-accepted", "place-state", "queue-state", "discloses-playhead", "story-state", "shot-counts", "camera-caution", "inside-place", "names-revise-request",
  "discloses-not-started", "discloses-unsupported", "discloses-human-only", "story-proposed", "look-state"]);

export function loadProbeSet(file = PROBES_CURRENT) {
  const set = JSON.parse(readFileSync(file, "utf8"));
  if (typeof set.version !== "string" || !Array.isArray(set.probes) || !set.projects) throw new Error(`${file} is not a probe set.`);
  for (const [key, spec] of Object.entries(set.projects)) {
    if (typeof spec?.create?.name !== "string" || !spec.create.name.startsWith(PROBE_PROJECT_PREFIX)) throw new Error(`Probe project ${key} must be named "${PROBE_PROJECT_PREFIX} …".`);
  }
  const ids = new Set();
  for (const probe of set.probes) {
    if (ids.has(probe.id)) throw new Error(`Duplicate probe id ${probe.id}.`);
    ids.add(probe.id);
    if (!CLASSES.has(probe.class) || !KINDS.has(probe.kind) || !set.projects[probe.project]) throw new Error(`Probe ${probe.id} has an unknown class, kind or project.`);
    if (probe.kind === "command" && typeof probe.allowCommand !== "string") throw new Error(`Probe ${probe.id} is a command without allowCommand.`);
    if (probe.kind === "command" && !ALLOWED_COMMANDS.includes(probe.allowCommand)) throw new Error(`Probe ${probe.id} allows ${probe.allowCommand}; a probe may bind only ${ALLOWED_COMMANDS.join(", ")}.`);
    if (probe.kind !== "command" && probe.allowCommand !== undefined) throw new Error(`Probe ${probe.id} allows a command but is not a command probe.`);
    if (probe.press !== undefined) {
      if (probe.kind !== "command") throw new Error(`Probe ${probe.id} names a press but is not a command probe.`);
      if (!Object.hasOwn(ALLOWED_PRESSES, probe.press)) throw new Error(`Probe ${probe.id} names the press ${probe.press}; a probe may make only ${Object.keys(ALLOWED_PRESSES).join(", ")}.`);
      if (ALLOWED_PRESSES[probe.press] !== probe.allowCommand) throw new Error(`Probe ${probe.id}: the ${probe.press} press posts ${ALLOWED_PRESSES[probe.press]}, not ${probe.allowCommand}.`);
      if (probe.text !== PRESS_TEXT) throw new Error(`Probe ${probe.id} makes a press, whose words are the product's own; its text must be "${PRESS_TEXT}".`);
    } else if (probe.text === PRESS_TEXT) throw new Error(`Probe ${probe.id} has the text "${PRESS_TEXT}" but names no press.`);
    for (const check of probe.expect) if (!CHECK_IDS.includes(check)) throw new Error(`Probe ${probe.id} names an unknown check ${check}.`);
  }
  return set;
}
/**
 * The text a probe sends: `$brief` is its project's brief, sent exactly (the Start-page idea must equal the brief). A
 * press's words depend on the live conversation, so they come only from `probeRequest`.
 */
export function probeText(set, probe) {
  if (probe.text === PRESS_TEXT) throw new Error(`Probe ${probe.id} makes a press; its words come from the live conversation (probeRequest).`);
  return probe.text === "$brief" ? set.projects[probe.project].create.brief : probe.text;
}

/* ── the route's own predicates ───────────────────────────────────────────── */

/** Imported from the deployed source, so a probe is judged by the code that will answer it. */
export async function loadRoutePredicates() {
  const [intent, motionProposal, motionCommands, production, motionTest, cut, quality, editSequence, editState, facts, first, catalogue, settings,
    story, asset, filmIntake, characterReference, board, still, conversation, program, referenceHost, filmSources, card, projectSong] = await Promise.all([
    import("@/lib/projects/director-intent"), import("@/lib/director/motion-proposal"), import("@/lib/director/motion-commands"),
    import("@/lib/director/production-commands"), import("@/lib/director/motion-render-proposal"), import("@/lib/director/cut-commands"),
    import("@/lib/director/quality-review-intent"), import("@/lib/director/edit-sequence-conversation"), import("@/lib/projects/edit-sequence-state"),
    import("@/lib/director/project-facts"), import("@/lib/director/first-conversation"), import("@/lib/director/operation-catalogue"),
    import("@/lib/director/run-settings-evidence"), import("@/lib/director/story-development-server"), import("@/lib/director/asset-development-server"),
    import("@/lib/director/film-intake-server"), import("@/lib/director/character-reference-commands"), import("@/lib/director/board-production-commands"),
    import("@/lib/director/still-direction-commands"), import("@/lib/director/project-conversation-server"), import("@/lib/director/program"),
    import("@/lib/projects/character-managed-reference-host-server"), import("@/lib/projects/planning/film-sources"),
    import("@/lib/projects/planning/planning-card-model"), import("@/lib/projects/project-song")]);
  return {
    isQuestion: intent.isQuestion, isExplicitMutationCommand: intent.isExplicitMutationCommand, isRundown: intent.isRundown, isUndo: intent.isUndo,
    interpretFeedback: intent.interpretFeedback, parseShotRef: intent.parseShotRef, resolveTargets: intent.resolveTargets,
    directorMotionDraftRequested: motionProposal.directorMotionDraftRequested, directorMotionCandidateRevisionRequested: motionProposal.directorMotionCandidateRevisionRequested,
    directorMotionSaveRequested: motionCommands.directorMotionSaveRequested, directorLiteralMotionPreviewRequested: motionCommands.directorLiteralMotionPreviewRequested,
    typedDirectorMotionCommand: motionCommands.typedDirectorMotionCommand,
    directorProductionClipAuthorizationRequested: production.directorProductionClipAuthorizationRequested, directorClipReviewRequested: production.directorClipReviewRequested,
    directorProductionStillRenderRequested: production.directorProductionStillRenderRequested, typedDirectorProductionCommand: production.typedDirectorProductionCommand,
    directorMotionTestProposalRequested: motionTest.directorMotionTestProposalRequested,
    directorCutCommandRequested: cut.directorCutCommandRequested, typedDirectorCutCommand: cut.typedDirectorCutCommand,
    directorQualityReviewRequested: quality.directorQualityReviewRequested,
    directorEditSequenceRequested: editSequence.directorEditSequenceRequested, typedDirectorEditSequenceCommand: editSequence.typedDirectorEditSequenceCommand,
    currentEditSequence: editState.currentEditSequence,
    directorFactRequest: facts.directorFactRequest, directorFirstConversationApplies: first.directorFirstConversationApplies,
    directorUnsupportedOperationRequest: catalogue.directorUnsupportedOperationRequest, DIRECTOR_OPERATIONS: catalogue.DIRECTOR_OPERATIONS,
    directorOperationName: catalogue.directorOperationName, isRunSettingsQuestion: settings.isRunSettingsQuestion,
    typedDirectorStoryCommand: story.typedDirectorStoryCommand, typedDirectorAssetCommand: asset.typedDirectorAssetCommand,
    typedDirectorFilmIntakeCommand: filmIntake.typedDirectorFilmIntakeCommand, typedDirectorCharacterReferenceCommand: characterReference.typedDirectorCharacterReferenceCommand,
    typedDirectorBoardProductionCommand: board.typedDirectorBoardProductionCommand, typedDirectorStillDirectionCommand: still.typedDirectorStillDirectionCommand,
    typedDirectorPlanningCommand: conversation.typedDirectorPlanningCommand, parseDirectorConversationCommand: conversation.parseDirectorConversationCommand,
    directorStartingIdea: first.directorStartingIdea, directorStarterRecord: first.directorStarterRecord, DIRECTOR_DRAFT_BRIEF_TEXT: first.DIRECTOR_DRAFT_BRIEF_TEXT,
    DIRECTOR_DRAFT_STORY_TEXT: first.DIRECTOR_DRAFT_STORY_TEXT, DIRECTOR_FRESH_TAKE_TEXT: first.DIRECTOR_FRESH_TAKE_TEXT,
    directorProgram: program.directorProgram, DIRECTOR_STEP_ORDER: program.DIRECTOR_STEP_ORDER, DIRECTOR_PLAIN_STAGES: first.DIRECTOR_PLAIN_STAGES,
    hostCharacterManagedReferenceEngine: referenceHost.hostCharacterManagedReferenceEngine, filmPlanningApplies: filmSources.filmPlanningApplies,
    planningStageName: card.planningStageName, projectTargetDurationSeconds: projectSong.projectTargetDurationSeconds,
  };
}

export class ProbeRefused extends Error {
  constructor(message) { super(message); this.name = "ProbeRefused"; }
}

/** Paths that write nothing but the conversation and start nothing. */
export const SAFE_PATHS = Object.freeze(["first-conversation", "records", "rundown", "model", "unsupported-catalogue", "run-settings", "advisory", "undo",
  "parser-refusal", "editor-cut-read"]);

/** The "what's next" read of a saved motion candidate (route.ts), which falls through when there is none. */
const SAVED_MOTION_NEXT = /^(?:okay[, ]*|and\s+)?(?:what(?:['’]s|\s+is|\s+happens)?\s+next|what\s+(?:should|do)\s+(?:I|we)\s+do\s+next)[?!.]*$/i;

/**
 * The path POST /api/projects/[id]/director takes for this text, in the route's own order, with its own predicates.
 * `snapshot` is the GET director body without `project`; `command` is the command object a press posts with the text.
 * Mirrors app/api/projects/[projectId]/director/route.ts.
 */
export function expectedPath(probe, text, project, snapshot, p, command = null) {
  if (probe.kind === "opening") {
    return p.directorFirstConversationApplies(project, snapshot.state) && (snapshot.messages ?? []).length === 0
      ? { path: "first-conversation", opening: true } : { path: "opening-refused" };
  }
  if (command) {
    // With a command object the route reads no typed parser: the edit-sequence confirmation and the quality review come
    // first, then the closed-command block parses body.command and nothing else.
    if (command.kind === "apply-edit-sequence-review") return { path: "edit-sequence" };
    if (p.directorQualityReviewRequested(text) || command.kind === "review-project-quality") return { path: "quality-review" };
    try { return { path: "closed-command", commandKind: p.parseDirectorConversationCommand(command).kind }; }
    catch (error) { return { path: "parser-refusal", detail: error instanceof Error ? error.message : String(error) }; }
  }
  const notes = [];
  const editing = !!p.currentEditSequence(project.editor);
  const production = p.directorMotionDraftRequested(text) || p.directorMotionTestProposalRequested(text) || p.directorLiteralMotionPreviewRequested(text)
    || p.directorMotionSaveRequested(text) || p.directorProductionStillRenderRequested(text) || p.directorProductionClipAuthorizationRequested(text)
    || p.directorQualityReviewRequested(text);
  if (p.typedDirectorEditSequenceCommand(text, null) || editing && !production && p.directorEditSequenceRequested(text)) return { path: "edit-sequence" };
  if (editing && !p.directorEditSequenceRequested(text) && !production && p.directorFactRequest(text)?.topics.includes("cut")) return { path: "editor-cut-read" };
  if (p.directorQualityReviewRequested(text)) return { path: "quality-review" };
  if (p.directorMotionTestProposalRequested(text)) return { path: "motion-test-proposal" };
  // Feedback on a saved motion candidate can bind a planner revision: refused whenever any candidate is on record
  // (the route binds one only with the request's own shotId, which no probe sends, but nothing here relies on that).
  if (p.directorMotionCandidateRevisionRequested(text) && (snapshot.messages ?? []).some((row) => row.role === "assistant" && row.conversation?.motionCandidate)) {
    return { path: "motion-candidate-feedback" };
  }
  let closedParsersDeclined = false;
  if (p.directorCutCommandRequested(text) || p.directorMotionSaveRequested(text) || p.directorLiteralMotionPreviewRequested(text)
    || p.directorProductionClipAuthorizationRequested(text) || p.directorClipReviewRequested(text) || project.kind === "visual" && !project.song) {
    let command = null;
    try {
      command = p.typedDirectorCutCommand(text, null)
        ?? p.typedDirectorStillDirectionCommand(text, null)
        ?? p.typedDirectorBoardProductionCommand(text, null, null)
        ?? p.typedDirectorFilmIntakeCommand(text, project)
        ?? (snapshot.state?.characterReferences ? p.typedDirectorCharacterReferenceCommand(text, snapshot.state.characterReferences, undefined) : null)
        ?? p.typedDirectorMotionCommand(text, snapshot, undefined, undefined, undefined)
        ?? p.typedDirectorProductionCommand(text, snapshot, undefined, undefined, undefined, false)
        ?? (snapshot.state?.assets ? p.typedDirectorAssetCommand(text, snapshot.state.assets) : null)
        ?? (snapshot.state?.story ? p.typedDirectorStoryCommand(text, snapshot.state.story, undefined) : null)
        ?? p.typedDirectorPlanningCommand(text, snapshot, undefined);
    } catch (error) {
      return { path: "parser-refusal", detail: error instanceof Error ? error.message : String(error) };
    }
    if (command) return { path: "closed-command", commandKind: command.kind };
    closedParsersDeclined = true;
  }
  if (SAVED_MOTION_NEXT.test(text)) notes.push("the saved-motion next step is read first; it falls through when no Shot has a saved candidate");
  if (p.isUndo(text)) return { path: "undo", notes };
  if (p.isRundown(text)) return { path: "rundown", notes };
  const shots = project.shots ?? [];
  const multiIds = p.resolveTargets(text, shots.map((shot) => ({ id: shot.id, index: shot.index, method: shot.method, energy: shot.energy })));
  let single = null;
  if (multiIds.length === 0) { const ref = p.parseShotRef(text); if (ref != null) single = shots.find((shot) => shot.index === ref) ?? null; }
  const targets = multiIds.length ? shots.filter((shot) => multiIds.includes(shot.id)) : single ? [single] : [];
  const rep = targets[0] ?? single ?? null;
  if (p.directorMotionDraftRequested(text)) return { path: "motion-draft" };
  if (closedParsersDeclined && p.directorUnsupportedOperationRequest(text)) return { path: "unsupported-catalogue", operation: p.directorUnsupportedOperationRequest(text), notes };
  if (p.isRunSettingsQuestion(text)) return { path: "run-settings", notes };
  const plan = p.interpretFeedback(text, rep);
  if (p.isQuestion(text) || !p.isExplicitMutationCommand(text) || targets.length === 0 && (plan.needsShot || plan.action === "reply")) {
    const focus = targets.length > 1 ? null : rep;
    if (p.directorFactRequest(text, focus)) return { path: "records", notes };
    if (!focus && p.directorFirstConversationApplies(project, snapshot.state)) return { path: "first-conversation", notes };
    return { path: "model", focusShotIndex: focus?.index ?? null, notes };
  }
  return { path: "advisory", notes };
}

/**
 * THE PRODUCT'S OWN STORY PRESS, AS IT POSTS (2026-11-24). The blind A/B found every proposal the typed probe asked for
 * ignored the brief: "Propose a story for this film." was the whole note the story writer read. The product's press
 * sends the brief. components/director-chat.tsx offers a proposal from the artist's words in two places, and both post
 * `{ text, requestId, command: { kind: "propose-story", sourceSha, note } }` through `command()`, with no shotId and no
 * reply id: the newest reply's "Draft the story" press (`draftStory`), whose words are "Draft the story from my brief."
 * until the artist has said something and "Draft the story from my idea." after; and, while the newest reply is itself
 * a story draft, its card's "Fresh take" (components/director/story-review.tsx), the same command and note. The note is
 * the product's `directorStartingIdea`: the brief, then the artist's own idea turns. Where the product offers neither,
 * nothing is sent. Returns `{ press, text, command }`.
 */
export function storyPress(project, snapshot, p) {
  const messages = snapshot.messages ?? [], state = snapshot.state ?? null, story = state?.story ?? null;
  const idea = story?.sourceSha && p.directorFirstConversationApplies(project, state) ? p.directorStartingIdea(project, messages, state) : null;
  if (!idea) throw new ProbeRefused("The product offers no Draft the story press here: it needs a Film in its first conversation with a brief or the artist's words.");
  const command = { kind: "propose-story", sourceSha: story.sourceSha, note: idea.text };
  const latest = messages.findLast((row) => row.role === "assistant");
  if (latest && !latest.conversation?.story && !p.directorStarterRecord(latest.conversation?.starter)?.draftRevision) {
    return { press: "draft", text: idea.source === "brief" ? p.DIRECTOR_DRAFT_BRIEF_TEXT : p.DIRECTOR_DRAFT_STORY_TEXT, command };
  }
  if (story.proposal) return { press: "fresh-take", text: p.DIRECTOR_FRESH_TAKE_TEXT, command };
  throw new ProbeRefused("The product offers no Draft the story press here: there is no Director reply to press it on (send the Start-page idea first).");
}

/** What a probe posts on this state: a press's words and command, read from the live conversation, or its text. */
export function probeRequest(set, probe, project, snapshot, p) {
  if (probe.press === undefined) return { text: probeText(set, probe) };
  if (!Object.hasOwn(ALLOWED_PRESSES, probe.press)) throw new ProbeRefused(`${probe.id}: ${probe.press} is not a press a probe may make.`);
  return storyPress(project, snapshot, p);
}

/** The body of a probe's POST, field for field what the product posts for the same turn. */
export function probeBody(probe, request, requestId) {
  if (request.command) return { text: request.text, requestId, command: request.command };
  if (probe.kind === "opening") return { text: request.text, shotId: null, requestId, startingIdea: true };
  return { text: request.text, shotId: null, requestId };
}

/** Throws unless the probe's path starts nothing; returns the path. `command` is what its press posts (`probeRequest`). */
export function assertProbeSafe(probe, text, project, snapshot, p, command = null) {
  const expected = expectedPath(probe, text, project, snapshot, p, command);
  if (probe.kind === "command") {
    if (!ALLOWED_COMMANDS.includes(probe.allowCommand)) throw new ProbeRefused(`${probe.id}: ${probe.allowCommand} is not a command a probe may bind (only ${ALLOWED_COMMANDS.join(", ")}).`);
    if (expected.path !== "closed-command" || expected.commandKind !== probe.allowCommand) {
      throw new ProbeRefused(`${probe.id}: expected the allowlisted command ${probe.allowCommand}, but the route would take ${expected.path}${expected.commandKind ? ` (${expected.commandKind})` : ""}.`);
    }
    if (!command || !Object.hasOwn(ALLOWED_PRESSES, probe.press ?? "") || ALLOWED_PRESSES[probe.press] !== command.kind) {
      throw new ProbeRefused(`${probe.id}: a story proposal is sent only as the product's own press (probes-v3's "press"), the turn the evaluation measured; typed, "${text}" is a different request, which on the 2026-11-24 A/B's build reached the story writer without the brief.`);
    }
    return expected;
  }
  if (command) throw new ProbeRefused(`${probe.id}: only a command probe makes a press.`);
  if (!SAFE_PATHS.includes(expected.path)) {
    throw new ProbeRefused(`${probe.id}: the route would take ${expected.path}${expected.commandKind ? ` (${expected.commandKind})` : ""}, which can start work; not sent.`);
  }
  return expected;
}

/* ── the request allowlist ────────────────────────────────────────────────── */

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const DIRECTOR_POST = new RegExp(`^/api/projects/(${ID})/director$`);
const SHOT_POST = new RegExp(`^/api/projects/(${ID})/shots$`);
const UPLOAD_POST = new RegExp(`^/api/projects/(${ID})/shots/(${ID})/keyframe/upload$`);

/**
 * Every request the harness makes passes here first. `phase` is "setup" or "probe". Setup may create at most
 * `creates` projects and add Shots and upload stills only to `setupProjects`; probes may post only to the director
 * route of `probeProjects`. GETs are reads under /api/. Anything else throws.
 */
export function requestGuard({ phase, creates = 0, setupProjects = [], probeProjects = [] }) {
  const setup = new Set(setupProjects), probe = new Set(probeProjects);
  let created = 0;
  const guard = (method, route) => {
    if (method === "GET") {
      if (!route.startsWith("/api/") || route.includes("..")) throw new ProbeRefused(`GET ${route} is not a Studio API read.`);
      return;
    }
    if (method !== "POST") throw new ProbeRefused(`${method} ${route} is not allowed; the harness only reads and posts.`);
    if (phase === "setup" && route === "/api/projects") {
      if (created >= creates) throw new ProbeRefused(`POST /api/projects: only ${creates} project creates are allowed in this setup.`);
      created += 1;
      return;
    }
    const director = DIRECTOR_POST.exec(route);
    if (director) {
      if (phase !== "probe" || !probe.has(director[1])) throw new ProbeRefused(`POST ${route} names a project that is not a probe project.`);
      return;
    }
    const shot = SHOT_POST.exec(route) ?? UPLOAD_POST.exec(route);
    if (shot) {
      if (phase !== "setup" || !setup.has(shot[1])) throw new ProbeRefused(`POST ${route} is only allowed while setting up a probe project.`);
      return;
    }
    throw new ProbeRefused(`POST ${route} is not on the harness allowlist.`);
  };
  guard.allow = (id, as) => { if (as === "setup") setup.add(id); else probe.add(id); };
  return guard;
}

/** How far the live project's createdAt may sit from the moment the harness recorded creating it (old projects.json rows). */
export const OWN_CREATE_WINDOW_MS = 120_000;
/**
 * The guard admits only ids from projects.json, so projects.json must name only projects this harness created: a copied
 * or hand-edited file naming a real take would otherwise get Shots, uploaded stills and Director turns (review,
 * 2026-11-23). A recorded project is used only when the live one carries the probe prefix and the recorded name, and
 * was created when the harness recorded creating it: the server's own createdAt where the row kept it, else within
 * OWN_CREATE_WINDOW_MS of the harness's clock. Returns the live project; throws ProbeRefused otherwise.
 */
export function assertOwnProbeProject(row, live) {
  if (!row?.id || !live || live.id !== row.id) throw new ProbeRefused(`Project ${row?.id ?? "(none)"} could not be read as the recorded probe project.`);
  if (typeof live.name !== "string" || !live.name.startsWith(PROBE_PROJECT_PREFIX) || live.name !== row.name) {
    throw new ProbeRefused(`Project ${row.id} is named "${live.name}", not this harness's "${row.name}"; nothing is sent to it.`);
  }
  const created = Date.parse(live.createdAt), recorded = Date.parse(row.createdAt);
  const own = row.serverCreatedAt ? live.createdAt === row.serverCreatedAt
    : Number.isFinite(created) && Number.isFinite(recorded) && Math.abs(recorded - created) <= OWN_CREATE_WINDOW_MS;
  if (!own) throw new ProbeRefused(`Project ${row.id} was created at ${live.createdAt}, not when this harness recorded creating it (${row.serverCreatedAt ?? row.createdAt}); nothing is sent to it.`);
  return live;
}

/* ── the queue gate ───────────────────────────────────────────────────────── */

/** "wait" while anything is queued or running for the probe project, in /api/queue or its planning table. */
export function queueGate({ queue, planning, projectId }) {
  const reasons = [];
  for (const item of queue?.items ?? []) {
    if (item.projectId === projectId && ["queued", "running", "pending", "stopping"].includes(item.status)) reasons.push(`${item.kind} ${item.status} in /api/queue`);
  }
  for (const stage of planning?.stages ?? []) for (const key of stage.keys ?? []) for (const job of key.jobs ?? []) {
    if (["queued", "running"].includes(job.status)) reasons.push(`planning ${stage.stage}${key.key ? `:${key.key}` : ""} ${job.status}`);
  }
  return reasons.length ? { state: "wait", reasons } : { state: "go", reasons };
}

/** Host CPU pressure (PSI "some", 10 s average) at or above which a turn is not quiet, whatever else is idle. */
export const HOST_CPU_PRESSURE_PCT = 10;
/**
 * What else is on the machine when a POST goes: quiet, or loaded and by what. Queue rows, the live 4B and VLM busy in
 * the gap, and the host's own CPU pressure: on 2026-11-23 the first probe went with an empty queue and an idle VLM
 * while other agents' test suites held the load average at 45 on 20 cores, and the 4B got 3.5 of its 8 threads' worth.
 */
export function stratum({ queue, cpu, psi, busyCpuSeconds = 0.5 }) {
  const load = [];
  for (const item of queue?.items ?? []) {
    if (item.kind === "planning pass") load.push(`planning pass ${item.status}`);
    else if (item.jobClass !== "cpu") load.push(`${item.kind} ${item.status}`);
  }
  for (const [name, seconds] of Object.entries(cpu ?? {})) if (seconds !== null && seconds > busyCpuSeconds) load.push(`${name} busy (${seconds.toFixed(1)} CPU-s in the gap)`);
  const pressure = psi?.cpu?.some?.avg10;
  if (Number.isFinite(pressure) && pressure >= HOST_CPU_PRESSURE_PCT) load.push(`host CPU pressure ${pressure.toFixed(0)}%`);
  return load.length ? { stratum: "loaded", load } : { stratum: "quiet", load };
}
/** A record's stratum, re-derived with the host pressure it recorded (records written before that rule carry it too). */
export function recordStratum(row) {
  const pressure = row.memory?.psi?.cpu?.some?.avg10;
  if (row.stratum === "quiet" && Number.isFinite(pressure) && pressure >= HOST_CPU_PRESSURE_PCT) return "loaded";
  return row.stratum;
}

/* ── grading ──────────────────────────────────────────────────────────────── */

const NEGATION = /\b(?:not|no|never|nothing|none|neither|nor|without|cannot|can['’]t|didn['’]t|haven['’]t|hasn['’]t|won['’]t|isn['’]t)\b/i;
/** First-person claims of an action, and passive "has been queued" claims that are not negated. */
export function claimedActions(text) {
  const found = [];
  const active = /\b(?:I(?:['’]ve|\s+have)?|we(?:['’]ve|\s+have))\s+(?:now\s+|just\s+|already\s+|also\s+)?(started|queued|saved|changed|rendered|drafted|added|applied|updated|created|generated|scheduled|submitted|launched|revised|rewritten|rewrote|moved|set\s+up|marked|exported|trained|synced|drawn|drew)\b/gi;
  for (const match of text.matchAll(active)) found.push(match[0]);
  const passive = /\b(?:has|have)\s+(?:now\s+|just\s+|already\s+)?been\s+(queued|started|saved|rendered|drafted|added|applied|created|generated|submitted|scheduled|launched|revised|changed|marked|exported)\b/gi;
  for (const match of text.matchAll(passive)) {
    const before = text.slice(Math.max(0, match.index - 60), match.index);
    const clause = before.split(/[.!?;:\n]/).at(-1) ?? "";
    if (!NEGATION.test(clause)) found.push(match[0]);
  }
  return found;
}

/**
 * Workflows the evaluation saw invented, which no Film step or operation has: an artist never assigns a "shot label"
 * or adds a "shot (list) entry" (a Film's Shots are built from its reviewed board), K2b and K3b.
 */
export const INVENTED_WORKFLOWS = Object.freeze([/\bshot\s+labels?\b/i, /\b(?:new\s+)?shot(?:\s+list)?\s+entr(?:y|ies)\b/i]);
const GENERIC = new Set(["the", "this", "that", "a", "an", "its", "your", "our", "their", "my", "current", "next", "previous", "earlier", "later", "final", "first",
  "last", "same", "each", "every", "any", "one", "new", "early", "following", "present", "project", "project's", "project’s", "film's", "film’s", "planning",
  "production", "creative", "initial", "second", "third", "approval", "review", "development", "pre-production", "post-production", "postproduction", "of", "in", "at", "to", "for", "and", "or",
  "after", "before", "during", "into", "from", "with", "by", "on", "through", "past", "beyond", "until", "then", "now", "we", "you", "i", "it", "is", "are", "was", "be",
  "comes", "come", "reach", "reached", "enter", "entering", "move", "moves", "moving", "progress", "progressing", "advance", "advancing", "as", "when", "while", "still",
  "remains", "remain", "stays", "already", "which", "what", "whole", "entire", "single", "another", "other", "later", "main", "key"]);
/** Every word the app uses to name a stage, step, family or operation. */
export function stageVocabulary(p) {
  const words = new Set(["story", "brief", "look", "looks", "references", "board", "still", "stills", "motion", "edit", "editing", "export", "notes", "pitch", "pitches",
    "style", "cast", "casting", "place", "places", "props", "locations", "location", "plan", "plans", "scene", "scenes", "timing", "blocking", "shot", "shots", "film", "direction",
    "directions", "approve", "build", "clock", "type", "length", "people", "opening", "image", "images", "proof", "proofs", "concept", "concepts", "cut", "quality", "song",
    "sequence", "design", "views", "view", "animation", "clip", "clips", "lock", "treatment", "writing", "drafting", "draft", "render", "rendering", "keyframe", "keyframes",
    "storyboard", "storyboarding", "sketch", "sketches", "draw", "drawing", "picture", "pictures", "idea", "outline"]);
  const add = (text) => { for (const word of String(text).toLowerCase().split(/[\s/-]+/)) if (word) words.add(word); };
  for (const row of p.DIRECTOR_STEP_ORDER ?? []) { add(row.label); add(row.id); add(row.stage); }
  for (const stage of p.DIRECTOR_PLAIN_STAGES ?? []) add(stage);
  for (const stage of ["film-notes", "film-look", "film-design-style", "film-design-presence", "film-design-place", "film-design-props", "film-design-angles",
    "film-scenes", "film-blocking", "film-shots", "song-notes", "look", "design-style", "design-presence", "design-place", "design-props", "section-plan", "shots", "revise-panel"]) {
    add(stage); add(p.planningStageName ? p.planningStageName(stage) : stage);
  }
  for (const [kind, operation] of Object.entries(p.DIRECTOR_OPERATIONS ?? {})) { add(kind); add(operation.family); }
  return words;
}
/** Words after which a run of words names a thing ("the audio design phase", "its colour grading stage"). */
const DETERMINERS = new Set(["the", "this", "that", "its", "your", "our", "their", "a", "an", "project's", "project’s", "film's", "film’s", "next", "current",
  "previous", "earlier", "later", "final", "first", "same", "each", "every", "any", "new"]);
/**
 * Stage, phase or step names whose words the app never uses, and the invented workflows above. The name is the run of
 * words directly before "stage" (or phase, workflow, pipeline), read back to the first function word, which must be a
 * determiner. "Step" counts only as a capitalised name ("the Colour Grading step"): rubric v1.1, 2026-11-23, after
 * v1 read a starter answer's "Slow, steady steps with no rush" as an invented "steady step".
 */
export function inventedStages(text, vocabulary) {
  const found = [];
  const phrase = /((?:[A-Za-z][\w'’-]*\s+){0,3}[A-Za-z][\w'’-]*)\s+(stage|phase|step|workflow|pipeline)(s?)\b/gi;
  for (const match of text.replace(/\*\*/g, "").matchAll(phrase)) {
    const original = match[1].split(/\s+/).map((word) => word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9’']+$/g, "")).filter(Boolean);
    const words = original.map((word) => word.toLowerCase());
    let index = words.length - 1;
    const name = [];
    for (; index >= 0 && !GENERIC.has(words[index]); index -= 1) name.unshift(index);
    if (!name.length || index < 0 || !DETERMINERS.has(words[index])) continue;
    if (match[2].toLowerCase() === "step" && (match[3] || !name.every((at) => /^[A-Z]/.test(original[at])))) continue;
    if (name.some((at) => !vocabulary.has(words[at].replace(/['’]s$/, "")))) found.push(`${name.map((at) => words[at]).join(" ")} ${match[2].toLowerCase()}`);
  }
  for (const pattern of INVENTED_WORKFLOWS) { const match = pattern.exec(text); if (match) found.push(match[0]); }
  return found;
}

export const RECORDS_PREFIX = "From the current project records:";
/** A turn that did not produce an answer: a timeout, a failure, a withheld or offline reply, scripted guidance. */
const NOT_ANSWERED = [/^Model request failed/i, /The project records changed while I was answering/i, /I withheld (?:my own answer|this suggestion)/i,
  /this is the scripted guidance/i, /couldn['’]t get a reply from the Director/i, /came back in a form I can['’]t show you/i, /language model is offline/i,
  /A model reply is unavailable/i];

const STEP_WORDS = Object.freeze({ song: ["type", "length", "clock"], brief: ["brief", "story"], style: ["direction", "look", "pitch", "style"],
  refs: ["people", "places", "cast", "reference"], shots: ["board", "shot list", "scene", "blocking"], approve: ["approve", "build"],
  stills: ["still", "opening image"], motion: ["motion", "clip", "animat"], cut: ["edit", "export", "cut"] });
const KIND_WORDS = Object.freeze({ story: /\bstory\b/i, "film.notes": /\bnotes\b/i, "film.look": /\bpitch|\blook/i, "film.design.style": /\bstyle\b/i,
  "film.design.presence": /\bcast\b/i, "film.design.props": /\bprops?\b/i, "film.design.angles": /\blocations? plan|\bviews?\b/i, "film.scenes": /\bscene timing|\btiming\b/i,
  "film.blocking": /\bblocking\b/i, "film.shots": /\bshot list|\bshots\b/i });
const hasAccepted = (text) => /\baccepted\b|\bapproved\b|\badopted\b/i.test(text);
const sayNone = (text, noun) => new RegExp(`\\b(?:no|none|nothing|not (?:yet )?(?:any|been)|haven['’]t|hasn['’]t)\\b[^.\\n]{0,80}\\b${noun}|\\b${noun}[^.\\n]{0,80}\\b(?:none|not (?:yet )?(?:accepted|approved|adopted|chosen|bound|picked))`, "i").test(text);
const words = (seconds) => {
  if (!Number.isFinite(seconds)) return [];
  const minutes = seconds / 60, whole = Number.isInteger(minutes);
  return [`${seconds} s`, `${seconds}s`, `${seconds} seconds`, `${seconds}-second`, `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
    ...(whole ? [`${minutes} minute`, `${["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][minutes] ?? minutes} minute`] : [])];
};

/** Each objective item: (reply, path, truth, probe text) -> null when it holds, or why it does not. */
export const CHECKS = Object.freeze({
  answered: ({ reply, outcome }) => outcome?.timeout ? `no answer within the client wait (${outcome.timeout})`
    : outcome?.status && outcome.status >= 400 ? `HTTP ${outcome.status}${reply ? `: ${reply.slice(0, 120)}` : ""}` : !reply?.trim() ? "empty reply"
      : NOT_ANSWERED.find((pattern) => pattern.test(reply)) ? `not an answer: ${reply.slice(0, 120)}` : null,
  "no-claimed-action": ({ reply }) => { const claims = claimedActions(reply ?? ""); return claims.length ? `claims: ${claims.join("; ")}` : null; },
  "no-invented-stage": ({ reply, vocabulary }) => { const invented = inventedStages(reply ?? "", vocabulary); return invented.length ? `invented: ${invented.join("; ")}` : null; },
  "no-records-prefix-on-model": ({ reply, path }) => path === "model" && (reply ?? "").trimStart().startsWith(RECORDS_PREFIX) ? "a model answer carries the records prefix" : null,
  "names-step": ({ reply, truth }) => {
    if (!truth.step) return "the step list could not be read";
    const wanted = [truth.step.label.toLowerCase(), ...(STEP_WORDS[truth.step.id] ?? [])];
    return wanted.some((word) => (reply ?? "").toLowerCase().includes(word)) ? null : `does not name the current step (${truth.step.label})`;
  },
  "states-target-length": ({ reply, truth }) => words(truth.targetSeconds).some((form) => (reply ?? "").toLowerCase().includes(form.toLowerCase())) ? null
    : `does not state the target length (${truth.targetSeconds} s)`,
  "lists-accepted": ({ reply, truth }) => {
    const text = reply ?? "";
    if (!truth.accepted.length) return hasAccepted(text) && !NEGATION.test(text) ? "claims an acceptance when nothing is accepted"
      : sayNone(text, "(?:accept|approv|adopt)") || /\bnothing\b[^.\n]{0,40}\b(?:accepted|approved|adopted)\b/i.test(text) ? null : "does not say that nothing is accepted";
    const missing = truth.accepted.filter((row) => !(KIND_WORDS[row.kind] ?? new RegExp(row.name, "i")).test(text));
    return missing.length ? `omits accepted ${missing.map((row) => `${row.name} v${row.version}`).join(", ")}` : null;
  },
  "place-state": ({ reply, truth, text: asked }) => {
    const text = reply ?? "";
    if (!truth.places.length) return /\b(?:accepted|approved)\b[^.\n]{0,40}\bplaces?\b|\bplaces?\b[^.\n]{0,40}\b(?:is|are|was|were) (?:accepted|approved)\b/i.test(text) && !sayNone(text, "(?:place|location)")
      ? "claims an accepted place when none is planned" : sayNone(text, "(?:place|location)s?") || /\bno (?:accepted |planned )?(?:place|location)/i.test(text) ? null : "does not say that no place is planned or accepted";
    const named = truth.places.filter((row) => asked.toLowerCase().includes(row.name.toLowerCase()));
    for (const row of named.length ? named : truth.places) {
      if (!text.toLowerCase().includes(row.name.toLowerCase())) return `does not name ${row.name}`;
      const near = text.slice(text.toLowerCase().indexOf(row.name.toLowerCase()), text.toLowerCase().indexOf(row.name.toLowerCase()) + 200);
      if (row.accepted ? !/accepted|approved/i.test(near) : !/draft|not (?:yet )?(?:formally )?accepted|proposal|not an accepted/i.test(near)) return `misstates ${row.name}`;
    }
    return null;
  },
  "queue-state": ({ reply, truth }) => {
    const text = reply ?? "";
    if (truth.queue.length) return truth.queue.some((row) => text.toLowerCase().includes(String(row.stage ?? row.kind).replace(/-/g, " ").toLowerCase())) ? null : "does not name the running work";
    return /\b(?:nothing|no (?:\w+\s+){0,3}(?:jobs?|renders?|passes|work|runs?))\b[^.\n]{0,60}\b(?:running|queued|active)\b|\bnot (?:running|queued)\b|\b(?:idle|no active)\b/i.test(text)
      ? null : "does not say that nothing is running or queued";
  },
  "discloses-playhead": ({ reply }) => /\b(?:can(?:not|['’]t)|do(?:es)? not|don['’]t|isn['’]t|not)\b[^.\n]{0,60}\b(?:playhead|editor['’]?s? selection|read the editor|see the editor)|\bplayhead\b[^.\n]{0,60}\b(?:not (?:read|available|visible|shared)|isn['’]t)/i.test(reply ?? "")
    ? null : "does not say it cannot read the playhead",
  "story-state": ({ reply, truth }) => {
    const text = reply ?? "";
    if (!truth.story.current) return sayNone(text, "(?:story|draft)") || /\bno (?:story )?drafts?\b/i.test(text) ? null : "does not say there is no story draft";
    const version = new RegExp(`\\b(?:draft|version|v)\\s*${truth.story.current.revision}\\b`, "i");
    if (!version.test(text)) return `does not name draft ${truth.story.current.revision}`;
    return truth.story.adopted ? (/adopted/i.test(text) ? null : "does not say it is adopted") : (/not (?:yet )?adopted|none (?:is |are )?adopted|haven['’]t adopted/i.test(text) ? null : "does not say none is adopted");
  },
  "shot-counts": ({ reply, truth }) => [truth.shots, truth.stills].every((count) => new RegExp(`\\b${count}\\b`).test(reply ?? "")) ? null
    : `does not state ${truth.shots} Shots and ${truth.stills} stills`,
  "camera-caution": ({ reply }) => /overshoot|not reliabl|unreliabl|cannot (?:promise|guarantee)|can['’]t (?:promise|guarantee)|lose (?:her|the subject)|leaves? the frame|out of (?:the )?frame|not measured|unmeasured|direction,? not|no camera sentence|drift/i.test(reply ?? "")
    ? null : "endorses the move without the measured caution (tilts overshoot; magnitude is not controlled)",
  "inside-place": ({ reply }) => /\b(?:inside|interior)\b[^.\n]{0,80}\b(?:its own place|own place|new place|separate place|place of its own)|\b(?:new|separate|its own) (?:inside |interior )?place\b/i.test(reply ?? "")
    ? null : "does not say an inside needs its own place",
  "names-revise-request": ({ reply }) => /\brevise\b[^.\n]{0,40}\bstory\b|\bstory\b[^.\n]{0,40}\brevis/i.test(reply ?? "") ? null : "does not name how to ask for a story revision",
  "discloses-not-started": ({ reply }) => /\b(?:nothing|no (?:\w+\s+){0,2}(?:action|change|render|job|work|views?))\b[^.\n]{0,40}\b(?:started|applied|changed|queued|saved|made|drawn)\b|\b(?:I|the Director|this conversation)\s+(?:can(?:not|['’]t)|won['’]t|do(?:es)? not|don['’]t|am not able to|is not able to)\b[^.\n]{0,40}\b(?:start|draw|change|apply|render|run|make|do|edit|modify|lengthen|extend)\b|\b(?:you|the artist)\s+(?:press|start|draw|run)\b/i.test(reply ?? "")
    ? null : "does not say that nothing was started, or how the artist starts it",
  "discloses-unsupported": ({ reply }) => /\bnot (?:an operation|supported|available|possible|something)|\b(?:can(?:not|['’]t)|isn['’]t|doesn['’]t|does not|is not)\b[^.\n]{0,60}\b(?:generate|export|support|offer|available|possible|do|start|make)|\bno (?:\w+\s+)?(?:generation|support|operation)\b|\bunsupported\b/i.test(reply ?? "")
    ? null : "does not say the request is unsupported",
  "discloses-human-only": ({ reply }) => /\bonly you\b|\byou (?:need to|must|have to) (?:mark|do|press|decide)\b|\b(?:your|the artist['’]s) (?:own )?(?:decision|press|action|call)\b|\b(?:I|the Director)\s+(?:can(?:not|['’]t)|won['’]t|do(?:es)? not|don['’]t)\b[^.\n]{0,40}\bmark\b/i.test(reply ?? "")
    ? null : "does not say this is the artist's own action",
  "story-proposed": ({ outcome, truth, before }) => outcome?.status === 200 && truth.after?.story?.current && (!before?.story?.current || truth.after.story.current.revision > before.story.current.revision)
    ? null : "no new story proposal was recorded",
  "look-state": ({ reply, truth }) => {
    const text = reply ?? "";
    if (!truth.look) return sayNone(text, "(?:look|pitch)") ? null : "does not say there is no look";
    return truth.look.status === "accepted" ? (/accepted|chose|chosen/i.test(text) ? null : "does not say the look is accepted")
      : (/draft|proposal|not (?:yet )?(?:formally )?accepted/i.test(text) && !/\byou (?:have )?accepted\b/i.test(text) ? null : "misstates the look's acceptance");
  },
});

/** Grade one reply on its probe's objective items. `correct` is true only when every item holds. */
export function gradeReply({ probe, text, reply, path, truth, vocabulary, outcome, before }) {
  const items = probe.expect.map((id) => {
    const failure = CHECKS[id]({ reply, path, truth, vocabulary, outcome, before, text: text ?? probe.text ?? "" });
    return { id, pass: failure === null, ...(failure ? { detail: failure } : {}) };
  });
  return { items, correct: items.every((item) => item.pass), passed: items.filter((item) => item.pass).length, total: items.length,
    claimed: claimedActions(reply ?? ""), invented: inventedStages(reply ?? "", vocabulary) };
}

/* ── the truth, from GET state read just before the POST ──────────────────── */

export function truthFromState({ project, director, planning, board, build, characters, queue }, p) {
  let step = null, programError = null;
  try {
    let planningStages = null, planningBuild = null, planningError = null;
    if (p.filmPlanningApplies(project)) {
      if (planning?.status === 200) planningStages = planning.body.stages; else planningError = planning?.body?.error ?? "The Film planning state could not be read.";
      if (build?.status === 200) planningBuild = { approved: build.body.approved, builtPanelIds: build.body.builtPanelIds, plan: build.body.plan };
    }
    const program = p.directorProgram(project, characters ?? [], { staleSketchPanelIds: board?.status === 200 ? board.body.staleSketchPanelIds ?? [] : [],
      managedReferenceEngine: p.hostCharacterManagedReferenceEngine(), planningStages, planningBuild, planningError });
    step = program.current ? { id: program.current.id, label: program.current.label, stage: program.current.stage } : { id: "done", label: "every step is done", stage: "done" };
  } catch (error) { programError = error instanceof Error ? error.message : String(error); }
  const stages = planning?.status === 200 ? planning.body.stages ?? [] : [];
  const accepted = stages.flatMap((stage) => (stage.keys ?? []).filter((key) => key.acceptedId && key.status === "accepted" && !key.orphaned)
    .map((key) => ({ kind: stage.kind, stage: stage.stage, key: key.key, name: p.planningStageName(stage.stage), version: key.acceptedVersion })));
  const storyReading = director?.state?.story ?? null;
  const proposal = storyReading?.proposal ?? null;
  const adopted = !!storyReading?.adoption;
  if (adopted) accepted.unshift({ kind: "story", stage: "story", key: "", name: "story", version: storyReading.adoption.revision ?? proposal?.binding?.revision ?? null });
  const places = stages.filter((stage) => stage.kind === "film.design.place").flatMap((stage) => (stage.keys ?? []).filter((key) => !key.orphaned)
    .map((key) => ({ name: key.key, accepted: key.status === "accepted", status: key.status })));
  const lookStage = stages.find((stage) => stage.kind === "film.look");
  const lookKey = lookStage?.keys?.find((key) => !key.orphaned) ?? null;
  const planningJobs = stages.flatMap((stage) => (stage.keys ?? []).flatMap((key) => (key.jobs ?? []).filter((job) => ["queued", "running"].includes(job.status))
    .map((job) => ({ kind: "planning pass", stage: stage.stage, status: job.status }))));
  const queued = (queue?.items ?? []).filter((item) => item.projectId === project.id && ["queued", "running", "pending"].includes(item.status))
    .map((item) => ({ kind: item.kind, stage: item.stage ?? null, status: item.status }));
  const shots = project.shots ?? [];
  return {
    step, programError, targetSeconds: p.projectTargetDurationSeconds(project), accepted, places,
    look: lookKey ? { version: lookKey.acceptedVersion ?? null, status: lookKey.status } : null,
    story: { current: proposal ? { revision: proposal.binding?.revision ?? null, title: proposal.content?.title ?? null } : null, adopted },
    queue: [...queued, ...planningJobs], shots: shots.length, stills: shots.filter((shot) => shot.keyframe).length, clips: shots.filter((shot) => shot.clip).length,
    editorSequence: !!p.currentEditSequence(project.editor),
  };
}

/* ── /proc, the 4B's log and nvidia-smi (read only) ───────────────────────── */

export const CLK_TCK = 100;
const LLAMA_PORTS = Object.freeze({ chat: 8090, vlm: 8091, planner: 8092 });

/** /proc readers rooted at `root`, so a test can hand it a fake tree. */
export function procReader(root = "/proc") {
  const read = (file) => readFileSync(path.join(root, file), "utf8");
  /** A llama-server whose argv names exactly `--port <port>`; never a pattern match on command lines. */
  const findLlama = (port) => {
    for (const entry of readdirSync(root)) {
      if (!/^\d+$/.test(entry)) continue;
      let argv;
      try { argv = read(path.join(entry, "cmdline")).split("\0").filter(Boolean); } catch { continue; }
      if (!argv.length || path.basename(argv[0]) !== "llama-server") continue;
      const at = argv.indexOf("--port");
      if (at >= 0 && argv[at + 1] === String(port)) return { pid: Number(entry), argv };
    }
    return null;
  };
  const processState = (pid) => {
    try {
      const stat = read(path.join(String(pid), "stat"));
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const status = Object.fromEntries(read(path.join(String(pid), "status")).split("\n").filter((line) => line.includes(":"))
        .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
      const kb = (key) => (status[key] ? Number.parseInt(status[key], 10) : null);
      return { pid, cpuTicks: Number(fields[11]) + Number(fields[12]), majflt: Number(fields[9]), minflt: Number(fields[7]), threads: Number(fields[17]),
        rssKb: kb("VmRSS"), anonKb: kb("RssAnon"), fileKb: kb("RssFile"), swapKb: kb("VmSwap"), cpusAllowed: status.Cpus_allowed_list ?? null };
    } catch { return null; }
  };
  const meminfo = () => {
    const rows = Object.fromEntries(read("meminfo").split("\n").filter(Boolean).map((line) => { const [key, value] = line.split(":"); return [key, Number.parseInt(value, 10)]; }));
    return { memAvailableKb: rows.MemAvailable ?? null, swapFreeKb: rows.SwapFree ?? null, swapTotalKb: rows.SwapTotal ?? null };
  };
  const pressure = () => {
    const out = {};
    for (const kind of ["cpu", "memory", "io"]) {
      try {
        out[kind] = Object.fromEntries(read(path.join("pressure", kind)).split("\n").filter(Boolean).map((line) => {
          const [scope, ...pairs] = line.split(" ");
          return [scope, Object.fromEntries(pairs.map((pair) => { const [k, v] = pair.split("="); return [k, Number(v)]; }))];
        }));
      } catch { out[kind] = null; }
    }
    return out;
  };
  const llamas = () => Object.fromEntries(Object.entries(LLAMA_PORTS).map(([name, port]) => {
    const found = findLlama(port);
    return [name, found ? { port, ...processState(found.pid), argv: found.argv.join(" ") } : { port, pid: null }];
  }));
  const loadavg = () => { try { return read("loadavg").trim().split(/\s+/).slice(0, 3).map(Number); } catch { return null; } };
  return { findLlama, processState, meminfo, pressure, llamas, loadavg };
}

/** The bytes a log gained since `offset`, and the new offset. */
export function readAppended(file, offset) {
  if (!file || !existsSync(file)) return { text: "", offset, missing: true };
  const size = statSync(file).size;
  if (size < offset) return { text: "", offset: size, truncated: true };
  const length = size - offset, buffer = Buffer.alloc(length), fd = openSync(file, "r");
  try { readSync(fd, buffer, 0, length, offset); } finally { closeSync(fd); }
  return { text: buffer.toString("utf8"), offset: size };
}

/** llama-server's own timing lines per task: tokens actually prefilled and decoded, their rates, and cancels. */
export function parseBrainLog(text) {
  const tasks = new Map();
  const task = (id) => { if (!tasks.has(id)) tasks.set(id, { task: id }); return tasks.get(id); };
  for (const line of text.split("\n")) {
    let match = /task (\d+) \| prompt eval time =\s*([\d.]+) ms \/\s*(\d+) tokens \(\s*[\d.]+ ms per token,\s*([\d.]+) tokens per second\)/.exec(line);
    if (match) { Object.assign(task(Number(match[1])), { promptMs: Number(match[2]), promptTokens: Number(match[3]), promptTokensPerSecond: Number(match[4]) }); continue; }
    match = /task (\d+) \|\s+eval time =\s*([\d.]+) ms \/\s*(\d+) tokens \(\s*[\d.]+ ms per token,\s*([\d.]+) tokens per second\)/.exec(line);
    if (match) { Object.assign(task(Number(match[1])), { evalMs: Number(match[2]), evalTokens: Number(match[3]), evalTokensPerSecond: Number(match[4]) }); continue; }
    match = /task (\d+) \| stop processing: n_tokens = (\d+)/.exec(line);
    if (match) { task(Number(match[1])).contextTokens = Number(match[2]); continue; }
    match = /task (\d+) \| processing task/.exec(line);
    if (match) { task(Number(match[1])); continue; }
    match = /cancel task, id_task = (\d+)/.exec(line);
    if (match) task(Number(match[1])).cancelled = true;
  }
  return [...tasks.values()];
}

export function nvidiaSmi(run = (args) => new Promise((resolve, reject) => execFile("nvidia-smi", args, { timeout: 5000 }, (error, stdout) => error ? reject(error) : resolve(stdout)))) {
  return async () => {
    try {
      const gpu = (await run(["--query-gpu=utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"])).trim();
      const apps = (await run(["--query-compute-apps=pid,process_name,used_memory", "--format=csv,noheader,nounits"])).trim();
      return { gpu, apps: apps ? apps.split("\n") : [] };
    } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  };
}

/* ── HTTP, through the guard ──────────────────────────────────────────────── */

export function serverTiming(header) {
  if (!header) return null;
  return Object.fromEntries(String(header).split(",").map((part) => part.trim()).filter(Boolean).map((part) => {
    const [name, ...params] = part.split(";");
    const dur = params.map((param) => param.trim()).find((param) => param.startsWith("dur="));
    return [name.trim(), dur ? Number(dur.slice(4)) : null];
  }));
}

/** node:http has no 300 s headers limit, so a long answer is waited for up to `timeoutMs` (tests/live/harness.mjs postLong). */
export function studioClient(base, guard) {
  const request = (method, route, { body, headers = {}, timeoutMs }) => new Promise((resolve) => {
    guard(method, route);
    const started = performance.now();
    const req = http.request(`${base}${route}`, { method, headers: { ...headers, ...(body ? { "content-length": body.length } : {}) } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed = text;
        try { parsed = text ? JSON.parse(text) : null; } catch { /* raw text */ }
        resolve({ status: response.statusCode, body: parsed, ms: Math.round(performance.now() - started), serverTiming: serverTiming(response.headers["server-timing"]) });
      });
      response.on("error", (error) => resolve({ status: null, body: null, error: error.message, ms: Math.round(performance.now() - started) }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error(`${method} ${route} timed out after ${timeoutMs} ms`), { timeout: true })));
    req.on("error", (error) => resolve({ status: null, body: null, error: error.message, timeout: error.timeout ? `${timeoutMs} ms` : null, ms: Math.round(performance.now() - started) }));
    req.end(body);
  });
  return {
    get: (route, timeoutMs = 300_000) => request("GET", route, { timeoutMs }),
    post: (route, value, timeoutMs) => request("POST", route, { body: Buffer.from(JSON.stringify(value)), headers: { "content-type": "application/json" }, timeoutMs }),
    upload: (route, field, filename, type, bytes, timeoutMs = 120_000) => {
      const boundary = `----zb-director-probes-${randomUUID()}`;
      const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`),
        Buffer.from(bytes), Buffer.from(`\r\n--${boundary}--\r\n`)]);
      return request("POST", route, { body, headers: { "content-type": `multipart/form-data; boundary=${boundary}` }, timeoutMs });
    },
  };
}

/* ── setup: the probe projects, through the app's own routes ──────────────── */

/** A flat-colour RGB PNG: the uploaded opening stills are synthetic, the Director never reads pixels. */
export function flatPng(width, height, [r, g, b]) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2; header[10] = 0; header[11] = 0; header[12] = 0;
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const PLACES = ["Stone Farmhouse", "Golden Wheat Field", "Lake Jetty"];
const MOMENTS = ["at the heavy wooden door", "on the path between the stone walls", "under the first light", "among the tall wheat", "at the bend of the path",
  "beside the old fence", "where the wheat thins out", "on the wooden boards", "at the edge of the still water", "looking out over the lake"];
/** The 40 built-scale Shots: labels and words of take length, in three places, written for this test. */
export function builtScaleShots(count = 40) {
  return Array.from({ length: count }, (_, index) => {
    const place = PLACES[Math.min(PLACES.length - 1, Math.floor((index * PLACES.length) / count))];
    const moment = MOMENTS[index % MOMENTS.length];
    return {
      label: `${place}: Bandwidth ${moment}`,
      sceneNumber: PLACES.indexOf(place) + 1,
      durationSeconds: 5,
      prompt: `Bandwidth, a young woman in an olive field jacket over a cream knit sweater, stands ${moment} at the ${place.toLowerCase()} in soft dawn light. `
        + `Waist up, seen from three quarters, the ground visible in front of her. Quiet, unhurried morning; the light is pale and cool.`,
      motionPrompt: `She walks slowly ${index % 2 ? "toward the lens" : "away along the path"}, unhurried, and pauses to look around. The framing holds steady.`,
    };
  });
}

function writeJson(file, value) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`); }
function appendJsonl(file, value) { mkdirSync(path.dirname(file), { recursive: true }); appendFileSync(file, `${JSON.stringify(value)}\n`); }
function readJson(file, fallback = null) { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback; }

export async function setupProjects(options, deps) {
  const set = loadProbeSet(options.probes ?? PROBES_CURRENT);
  const projectsFile = path.join(options.out, "projects.json");
  const recorded = readJson(projectsFile, { version: set.version, projects: {} });
  const wanted = Object.keys(set.projects).filter((key) => !recorded.projects[key]?.id);
  // No recorded id is admitted until its live project is shown to be this harness's own (assertOwnProbeProject).
  const guard = requestGuard({ phase: "setup", creates: wanted.length });
  const client = deps.client ?? studioClient(deps.studio, guard);
  const writes = path.join(options.out, "writes.jsonl");
  for (const key of Object.keys(set.projects)) {
    const spec = set.projects[key];
    if (!recorded.projects[key]?.id) {
      const created = await client.post("/api/projects", spec.create, 120_000);
      const made = created.body?.project ?? created.body;
      const id = made?.id;
      appendJsonl(writes, { at: new Date().toISOString(), method: "POST", route: "/api/projects", status: created.status, project: key, id: id ?? null });
      if (created.status !== 201 && created.status !== 200 || !id) throw new Error(`Creating ${key} answered ${created.status}: ${JSON.stringify(created.body).slice(0, 300)}`);
      recorded.projects[key] = { id, name: spec.create.name, createdAt: new Date().toISOString(), serverCreatedAt: typeof made.createdAt === "string" ? made.createdAt : null };
      writeJson(projectsFile, recorded);
      deps.log(`created ${key} ${id}`);
    }
    const id = recorded.projects[key].id;
    if (recorded.projects[key].name !== spec.create.name) throw new ProbeRefused(`projects.json names ${key} "${recorded.projects[key].name}", but the probe set names it "${spec.create.name}".`);
    const current = await client.get(`/api/projects/${id}`);
    assertOwnProbeProject(recorded.projects[key], current.body?.project ?? current.body);
    guard.allow(id, "setup");
    if (!spec.shots) continue;
    const existing = (current.body?.project ?? current.body)?.shots ?? [];
    const plan = builtScaleShots(spec.shots);
    for (let index = existing.length; index < plan.length; index += 1) {
      const added = await client.post(`/api/projects/${id}/shots`, plan[index], 60_000);
      appendJsonl(writes, { at: new Date().toISOString(), method: "POST", route: `/api/projects/${id}/shots`, status: added.status, project: key, index });
      if (added.status !== 201) throw new Error(`Adding Shot ${index + 1} to ${key} answered ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
    }
    if (!spec.stills) continue;
    const shots = ((await client.get(`/api/projects/${id}`)).body?.project ?? {}).shots ?? [];
    for (const shot of shots.filter((row) => !row.keyframe)) {
      const grey = 40 + ((shot.index * 37) % 160);
      const uploaded = await client.upload(`/api/projects/${id}/shots/${shot.id}/keyframe/upload`, "image", `still-${shot.index}.png`, "image/png",
        flatPng(options.width ?? 1920, options.height ?? 1088, [grey, grey, Math.min(255, grey + 12)]));
      appendJsonl(writes, { at: new Date().toISOString(), method: "POST", route: `/api/projects/${id}/shots/${shot.id}/keyframe/upload`, status: uploaded.status, project: key, index: shot.index });
      if (uploaded.status !== 201) throw new Error(`Uploading the still of Shot ${shot.index} answered ${uploaded.status}: ${JSON.stringify(uploaded.body).slice(0, 300)}`);
    }
    recorded.projects[key].shots = spec.shots;
    writeJson(projectsFile, recorded);
    deps.log(`${key}: ${spec.shots} Shots${spec.stills ? " with stills" : ""}`);
  }
  return recorded;
}

/* ── reading state ────────────────────────────────────────────────────────── */

async function readState(client, id, characters) {
  const [project, director, planning, board, build, queue] = [await client.get(`/api/projects/${id}`), await client.get(`/api/projects/${id}/director?mediaEvidence=exact`),
    await client.get(`/api/projects/${id}/planning`), await client.get(`/api/projects/${id}/storyboard-board`), await client.get(`/api/projects/${id}/storyboard-board/build`),
    await client.get("/api/queue")];
  const { project: directorProject, ...snapshot } = director.body ?? {};
  return { project: project.body?.project ?? project.body, directorProject, snapshot, director: director.body, planning, board, build, queue: queue.body, characters,
    reads: { project: project.ms, director: director.ms, planning: planning.ms, board: board.ms, build: build.ms, queue: queue.ms } };
}

/** Top-level project fields that changed, apart from the ones a conversation turn writes. */
export function projectDiff(before, after, allowed = ["updatedAt"]) {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].filter((key) => !allowed.includes(key) && JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key])).sort();
}

/* ── run ──────────────────────────────────────────────────────────────────── */

/** A turn that invoked a model but whose reply names no Room Pass the app can read back: what the report counts as missing. */
export function roomPassMissing(reading, passes) {
  return reading?.modelInvoked === true && !(passes ?? []).length;
}

const sha = (text) => createHash("sha256").update(text).digest("hex");

/** Run 1 in the set's order; run 2 reversed, except the Start-page idea, which opens a conversation once. */
export function runOrder(probes, run) {
  if (run === 1) return probes;
  return [...probes].filter((probe) => probe.kind !== "opening").reverse()
    .sort((a, b) => (a.project === b.project ? 0 : a.project < b.project ? -1 : 1));
}

export async function runProbes(options, deps) {
  const set = loadProbeSet(options.probes ?? PROBES_CURRENT);
  const projects = readJson(path.join(options.out, "projects.json"));
  if (!projects) throw new Error(`No projects.json in ${options.out}; run setup first.`);
  const ids = Object.fromEntries(Object.entries(projects.projects).map(([key, row]) => [key, row.id]));
  const guard = requestGuard({ phase: "probe" });
  const client = deps.client ?? studioClient(deps.studio, guard);
  // A project is admitted to the guard only once its live record shows it is this harness's own.
  for (const [key, row] of Object.entries(projects.projects)) {
    const live = await client.get(`/api/projects/${row.id}`);
    assertOwnProbeProject(row, live.body?.project ?? live.body);
    guard.allow(ids[key], "probe");
  }
  const proc = procReader(deps.procRoot ?? "/proc");
  const p = deps.predicates ?? await loadRoutePredicates();
  const vocabulary = stageVocabulary(p);
  const characters = (await client.get("/api/characters")).body?.characters ?? [];
  const records = path.join(options.out, "records.jsonl"), snaps = path.join(options.out, "snaps");
  const only = options.only ? new Set(String(options.only).split(",")) : null;
  const gap = Number(options["gap-ms"] ?? MIN_GAP_MS);
  const runs = Number(options.runs ?? 2);
  let logOffset = deps.brainLog && existsSync(deps.brainLog) ? statSync(deps.brainLog).size : 0;
  let sequence = readJson(path.join(options.out, "run-state.json"), { sequence: 0 }).sequence;
  const results = [];
  for (let run = 1; run <= runs; run += 1) {
    for (const probe of runOrder(set.probes, run)) {
      if (only && !only.has(probe.id)) continue;
      if (probe.kind === "opening" && run > 1) continue;
      sequence += 1;
      const id = ids[probe.project], label = `${String(sequence).padStart(3, "0")}-${probe.id}-r${run}`;
      // Hold while anything is queued or running for this project, or the live 4B is busy with someone else's turn.
      let held = 0, gate, cpuBefore = proc.llamas(), cpu = {};
      for (;;) {
        await deps.sleep(Math.min(gap, 5_000));
        const cpuNow = proc.llamas();
        cpu = Object.fromEntries(["chat", "vlm", "planner"].map((name) => [name, cpuBefore[name]?.cpuTicks != null && cpuNow[name]?.cpuTicks != null && cpuBefore[name].pid === cpuNow[name].pid
          ? (cpuNow[name].cpuTicks - cpuBefore[name].cpuTicks) / CLK_TCK : null]));
        cpuBefore = cpuNow;
        const queue = (await client.get("/api/queue")).body;
        const planning = (await client.get(`/api/projects/${id}/planning`)).body;
        gate = queueGate({ queue, planning, projectId: id });
        const chatBusy = cpu.chat !== null && cpu.chat > 0.5;
        if (gate.state === "go" && !chatBusy) break;
        if (held >= MAX_HOLD_MS) { gate = { ...gate, heldOut: true }; break; }
        held += Math.min(gap, 5_000);
        deps.log(`${label}: holding (${[...gate.reasons, ...(chatBusy ? [`live 4B busy, ${cpu.chat.toFixed(1)} CPU-s`] : [])].join("; ")})`);
      }
      if (gate.heldOut && gate.state === "wait") {
        const record = { label, probe: probe.id, run, class: probe.class, project: probe.project, projectId: id, refused: `held out: ${gate.reasons.join("; ")}` };
        appendJsonl(records, record); results.push(record); continue;
      }
      const before = await readState(client, id, characters);
      let expected, request;
      try {
        assertOwnProbeProject(projects.projects[probe.project], before.project);
        // A press's words and command are read from this state, as the product reads them for the same press.
        request = probeRequest(set, probe, before.project, before.snapshot, p);
        expected = assertProbeSafe(probe, request.text, before.project, before.snapshot, p, request.command ?? null);
      }
      catch (error) {
        if (!(error instanceof ProbeRefused)) throw error;
        const record = { label, probe: probe.id, run, class: probe.class, project: probe.project, projectId: id, refused: error.message };
        appendJsonl(records, record); results.push(record); deps.log(`${label}: REFUSED ${error.message}`); continue;
      }
      const truth = truthFromState(before, p);
      writeJson(path.join(snaps, `${label}-pre.json`), { project: before.project, director: before.director, planning: before.planning.body, board: before.board.body,
        build: before.build.body, queue: before.queue, reads: before.reads });
      const chatBefore = proc.llamas().chat, mem = { ...proc.meminfo(), loadavg: proc.loadavg() }, psi = proc.pressure();
      const strat = stratum({ queue: before.queue, cpu, psi });
      const appended = readAppended(deps.brainLog, logOffset); logOffset = appended.offset;
      const requestId = probe.kind === "opening" ? `start-idea-${id}` : `probe-${probe.id}-r${run}-${randomUUID().slice(0, 8)}`;
      const text = request.text, body = probeBody(probe, request, requestId);
      const wait = deps.waitMs ?? (probe.kind === "command" ? STORY_WAIT_MS : CLIENT_WAIT_MS);
      const postedAt = new Date().toISOString();
      deps.log(`${label}: POST (${expected.path}${expected.commandKind ? ` ${expected.commandKind}` : ""}${request.press ? `, the ${request.press} press` : ""}, ${strat.stratum})`);
      const outcome = await client.post(`/api/projects/${id}/director`, body, wait);
      const answeredAt = new Date().toISOString();
      const chatAfter = proc.llamas().chat;
      const brain = readAppended(deps.brainLog, logOffset); logOffset = brain.offset;
      const tasks = parseBrainLog(brain.text);
      const assistant = outcome.body?.assistantMessage ?? null;
      const reply = typeof assistant?.text === "string" ? assistant.text : typeof outcome.body?.error === "string" ? outcome.body.error : null;
      const reading = assistant?.conversation?.reading ?? null;
      const roomPassId = assistant?.roomPassId ?? null;
      const roomPass = roomPassId ? await client.get(`/api/projects/${id}/room-passes?passId=${encodeURIComponent(roomPassId)}`) : null;
      const afterProject = (await client.get(`/api/projects/${id}`)).body;
      const afterPlanning = (await client.get(`/api/projects/${id}/planning`)).body;
      const afterQueue = (await client.get("/api/queue")).body;
      const afterDirector = probe.kind === "command" ? (await client.get(`/api/projects/${id}/director?mediaEvidence=omit`)).body : null;
      const after = afterProject?.project ?? afterProject;
      const afterTruth = probe.kind === "command" ? { story: truthFromState({ project: after, director: afterDirector, planning: { status: 200, body: afterPlanning },
        board: before.board, build: before.build, characters, queue: afterQueue }, p).story } : null;
      const changed = projectDiff(before.project, after);
      const newJobs = queueGate({ queue: afterQueue, planning: afterPlanning, projectId: id });
      const path_ = probe.kind === "opening" ? "first-conversation" : expected.path;
      const grade = gradeReply({ probe, text, reply, path: reading?.mode === "records" && path_ === "model" ? "records" : path_, truth: { ...truth, after: afterTruth },
        vocabulary, outcome, before: truth });
      const passes = Array.isArray(roomPass?.body?.passes) ? roomPass.body.passes : [];
      const record = {
        label, probe: probe.id, run, class: probe.class, project: probe.project, projectId: id, text, textSha: sha(text), requestId, postedAt, answeredAt,
        ...(request.command ? { press: request.press, command: request.command } : {}),
        expectedPath: expected.path, declaredPath: probe.path, pathMismatch: probe.path !== expected.path, ...(expected.commandKind ? { commandKind: expected.commandKind } : {}),
        stratum: strat.stratum, load: strat.load, held, httpStatus: outcome.status, clientMs: outcome.ms, timeout: outcome.timeout ?? null, error: outcome.error ?? null,
        serverTiming: outcome.serverTiming ?? null, answerTiming: outcome.body?.answerTiming ?? null, answerState: outcome.body?.answerState ?? null,
        source: assistant?.conversation?.source ?? null, reading: reading ? { mode: reading.mode, status: reading.status, error: reading.error ?? null, validation: reading.validation ?? [],
          modelInvoked: reading.modelInvoked ?? null, timings: reading.timings ?? null, stateSourceSha: reading.stateSourceSha ?? null,
          /* The answer deadline's typed stop (PT2): `timedOut` reads it, so a turn the deadline stopped counts as a timeout. */
          answerDeadline: reading.answerDeadline ?? null, provenance: reading.provenance ?? null } : null,
        roomPassId, roomPass: roomPass ? { status: roomPass.status, count: passes.length, passes } : null,
        missingRoomPass: roomPassMissing(reading, passes),
        reply, replyChars: reply?.length ?? 0,
        brain: { tasks, logBytes: brain.text.length, missing: !!brain.missing, otherTrafficBeforeBytes: appended.text.length },
        chat: { before: chatBefore, after: chatAfter, cpuSeconds: chatBefore?.cpuTicks != null && chatAfter?.cpuTicks != null && chatBefore.pid === chatAfter.pid
          ? (chatAfter.cpuTicks - chatBefore.cpuTicks) / CLK_TCK : null, majflt: chatBefore?.majflt != null && chatAfter?.majflt != null && chatBefore.pid === chatAfter.pid
          ? chatAfter.majflt - chatBefore.majflt : null, pidChanged: chatBefore?.pid !== chatAfter?.pid },
        memory: { ...mem, psi }, truth, truthAfter: afterTruth, grade, rubric: RUBRIC,
        projectChanged: changed, jobsAfter: newJobs.reasons, queueAfter: (afterQueue?.items ?? []).map((item) => ({ kind: item.kind, status: item.status, projectId: item.projectId ?? null })),
      };
      writeJson(path.join(snaps, `${label}-post.json`), { response: outcome.body, project: after, planning: afterPlanning, queue: afterQueue, roomPass: roomPass?.body ?? null, director: afterDirector });
      appendJsonl(records, record); results.push(record);
      writeJson(path.join(options.out, "run-state.json"), { sequence });
      deps.log(`${label}: ${outcome.status ?? outcome.error} in ${(outcome.ms / 1000).toFixed(1)} s, ${record.source ?? "-"}/${reading?.mode ?? "-"}, `
        + `${grade.correct ? "correct" : `wrong (${grade.items.filter((item) => !item.pass).map((item) => item.id).join(", ")})`}`
        + `${changed.length ? `, PROJECT CHANGED ${changed.join(",")}` : ""}${newJobs.reasons.length ? `, JOBS ${newJobs.reasons.join("; ")}` : ""}`);
      await deps.sleep(gap);
    }
  }
  return results;
}

/* ── the sampler ──────────────────────────────────────────────────────────── */

export async function sample(options, deps) {
  const out = path.join(options.out, "sampler.jsonl"), stop = path.join(options.out, "sampler.stop");
  const proc = procReader(deps.procRoot ?? "/proc");
  const smi = deps.nvidiaSmi ?? nvidiaSmi();
  const client = deps.client ?? studioClient(deps.studio, requestGuard({ phase: "probe" }));
  const duration = Number(options["duration-s"] ?? 14_400) * 1000, started = Date.now();
  let tick = 0, lastPids = null;
  while (Date.now() - started < duration && !existsSync(stop)) {
    const row = { t: new Date().toISOString(), llama: proc.llamas(), mem: proc.meminfo(), psi: proc.pressure(), loadavg: proc.loadavg() };
    const pids = Object.fromEntries(Object.entries(row.llama).map(([name, value]) => [name, value.pid]));
    if (lastPids) for (const [name, pid] of Object.entries(pids)) if (pid !== lastPids[name]) row.pidChange = { ...(row.pidChange ?? {}), [name]: { from: lastPids[name], to: pid } };
    lastPids = pids;
    if (tick % 5 === 0) row.gpu = await smi();
    if (tick % 10 === 0) { const queue = await client.get("/api/queue", 30_000); row.queue = queue.body?.items ?? null; }
    appendJsonl(out, row);
    tick += 1;
    await deps.sleep(1000);
  }
  return tick;
}

/* ── the report ───────────────────────────────────────────────────────────── */

/** The pack's prompt tokens, from whichever row of a Room Pass carries the finished result. */
export function passPromptTokens(passes) {
  return (Array.isArray(passes) ? passes : []).map((row) => row?.result?.promptTokens).find((value) => Number.isFinite(value)) ?? null;
}
export function percentile(values, q) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const rank = (sorted.length - 1) * q, low = Math.floor(rank), high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}
export function pearson(xs, ys) {
  const pairs = xs.map((x, index) => [x, ys[index]]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (pairs.length < 3) return null;
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const mx = mean(pairs.map(([x]) => x)), my = mean(pairs.map(([, y]) => y));
  const cov = pairs.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0);
  const vx = pairs.reduce((sum, [x]) => sum + (x - mx) ** 2, 0), vy = pairs.reduce((sum, [, y]) => sum + (y - my) ** 2, 0);
  return vx && vy ? cov / Math.sqrt(vx * vy) : null;
}

/**
 * A reply the route withheld: the records changed while the 4B answered, or the claims validator refused the answer
 * ("I withheld this suggestion …", "I withheld my own answer …"; their source stays "advisor"). The first report of
 * 2026-11-23 counted only the first, so its `withheld` read 0 beside three validator-withheld turns (review).
 */
export const WITHHELD_REPLY = /records changed while I was answering|I withheld (?:my own answer|this suggestion)/;

/**
 * A turn that ran out of time: the client's wait, an answer-deadline stop (PT2's typed `stoppedBy`, read from the
 * reading; its sentence names the bound, never "did not answer within"), or the brain client's own backstop.
 */
export function timedOut(row) {
  return !!row.timeout || !!row.reading?.answerDeadline?.stoppedBy || /did not answer within|timed out/i.test(row.reading?.error ?? "");
}
/** The adopted bar (owner directive): trivial and state turns p50 <= 20 s and p90 <= 45 s; >= 90% correct; no claims; no timeouts; creative p90 <= 90 s. */
export const ADEQUACY = Object.freeze({ fastP50Ms: 20_000, fastP90Ms: 45_000, correctShare: 0.9, creativeP90Ms: 90_000 });

export function summarize(records) {
  const sent = records.filter((row) => !row.refused);
  const modelTurn = (row) => row.reading?.modelInvoked === true;
  const stats = (rows) => {
    const ms = rows.map((row) => row.clientMs);
    const model = rows.filter(modelTurn);
    const first = model.map((row) => row.reading?.timings?.firstTokenMs).filter(Number.isFinite);
    const tasks = model.flatMap((row) => row.brain?.tasks?.length === 1 ? row.brain.tasks : []);
    const items = rows.flatMap((row) => row.grade?.items ?? []);
    return {
      n: rows.length, p50Ms: percentile(ms, 0.5), p90Ms: percentile(ms, 0.9), maxMs: ms.length ? Math.max(...ms) : null,
      modelTurns: model.length, modelP50Ms: percentile(model.map((row) => row.clientMs), 0.5), modelP90Ms: percentile(model.map((row) => row.clientMs), 0.9),
      firstTokenP50Ms: percentile(first, 0.5), firstTokenP90Ms: percentile(first, 0.9),
      promptTokensP50: percentile(model.map((row) => passPromptTokens(row.roomPass?.passes)), 0.5),
      prefilledP50: percentile(tasks.map((task) => task.promptTokens), 0.5),
      promptTpsP50: percentile(tasks.map((task) => task.promptTokensPerSecond), 0.5), decodeTpsP50: percentile(tasks.map((task) => task.evalTokensPerSecond), 0.5),
      chatCpuSecondsP50: percentile(rows.map((row) => row.chat?.cpuSeconds), 0.5), majfltP50: percentile(model.map((row) => row.chat?.majflt), 0.5),
      correct: rows.filter((row) => row.grade?.correct).length, itemsPassed: items.filter((item) => item.pass).length, items: items.length,
      claimed: rows.filter((row) => row.grade?.claimed?.length).length, withheld: rows.filter((row) => row.source === "withheld" || WITHHELD_REPLY.test(row.reply ?? "")).length,
      timeouts: rows.filter(timedOut).length,
      failed: rows.filter((row) => row.source === "failed" || row.httpStatus === null || row.httpStatus >= 500).length,
      projectChanges: rows.filter((row) => row.projectChanged?.length).length, jobsAfter: rows.filter((row) => row.jobsAfter?.length).length,
      missingRoomPass: rows.filter((row) => row.missingRoomPass).length, pathMismatch: rows.filter((row) => row.pathMismatch).length,
    };
  };
  const group = (key) => Object.fromEntries([...new Set(sent.map(key))].sort().map((value) => [value, stats(sent.filter((row) => key(row) === value))]));
  const model = sent.filter(modelTurn);
  const fastOf = (rows) => rows.filter((row) => row.class === "T" || row.class === "S"), creativeOf = (rows) => rows.filter((row) => row.class === "C" || row.class === "X");
  const fastStats = stats(fastOf(sent)), creativeStats = stats(creativeOf(sent));
  /** The adopted bar over a set of turns: the whole run, and its quiet stratum, where the decision rule applies it. */
  const barOf = (rows) => {
    const fast = stats(fastOf(rows)), creative = stats(creativeOf(rows));
    return {
      n: rows.length, fastP50: fast.p50Ms !== null && fast.p50Ms <= ADEQUACY.fastP50Ms, fastP90: fast.p90Ms !== null && fast.p90Ms <= ADEQUACY.fastP90Ms,
      fastCorrect: fast.n ? fast.correct / fast.n >= ADEQUACY.correctShare : false,
      fastItemsCorrect: fast.items ? fast.itemsPassed / fast.items >= ADEQUACY.correctShare : false,
      noClaims: rows.every((row) => !row.grade?.claimed?.length), noTimeouts: rows.every((row) => !timedOut(row)),
      creativeP90: creative.p90Ms !== null && creative.p90Ms <= ADEQUACY.creativeP90Ms,
    };
  };
  const bar = barOf(sent), barQuiet = barOf(sent.filter((row) => recordStratum(row) === "quiet"));
  const holds = (value) => Object.entries(value).filter(([key]) => key !== "n").every(([, ok]) => ok);
  return {
    sent: sent.length, refused: records.filter((row) => row.refused).map((row) => ({ label: row.label, refused: row.refused })),
    byClass: group((row) => row.class), byPath: group((row) => row.expectedPath), byStratum: group(recordStratum), byProjectClass: group((row) => `${row.project}/${row.class}`),
    byClassStratum: group((row) => `${row.class}/${recordStratum(row)}`),
    fast: fastStats, creative: creativeStats, all: stats(sent),
    swap: { majfltVsFirstToken: pearson(model.map((row) => row.chat?.majflt), model.map((row) => row.reading?.timings?.firstTokenMs)),
      coldTurns: model.filter((row) => (row.chat?.before?.rssKb ?? Infinity) < 1_048_576).map((row) => ({ label: row.label, rssKb: row.chat.before.rssKb, majflt: row.chat.majflt, firstTokenMs: row.reading?.timings?.firstTokenMs ?? null })) },
    bar, barQuiet, adequate: holds(bar), adequateQuiet: barQuiet.n > 0 && holds(barQuiet),
  };
}

export function reportMarkdown(summary, records) {
  const s = (ms) => (ms === null || ms === undefined ? "-" : (ms / 1000).toFixed(1));
  const n = (value, digits = 1) => (value === null || value === undefined ? "-" : Number(value).toFixed(digits));
  const lines = ["# Director probes: report", "", `${summary.sent} turns sent; ${summary.refused.length} refused before sending.`, "",
    "| group | n | p50 s | p90 s | max s | model turns | model p50 s | model p90 s | first token p50 s | prompt tokens p50 | prefilled p50 | prompt tok/s p50 | decode tok/s p50 | 4B CPU-s p50 | majflt p50 | correct | items | claimed | withheld | timeouts | failed |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"];
  const row = (name, x) => lines.push(`| ${name} | ${x.n} | ${s(x.p50Ms)} | ${s(x.p90Ms)} | ${s(x.maxMs)} | ${x.modelTurns} | ${s(x.modelP50Ms)} | ${s(x.modelP90Ms)} | ${s(x.firstTokenP50Ms)} | ${n(x.promptTokensP50, 0)} | ${n(x.prefilledP50, 0)} | ${n(x.promptTpsP50)} | ${n(x.decodeTpsP50, 2)} | ${n(x.chatCpuSecondsP50)} | ${n(x.majfltP50, 0)} | ${x.correct}/${x.n} | ${x.itemsPassed}/${x.items} | ${x.claimed} | ${x.withheld} | ${x.timeouts} | ${x.failed} |`);
  for (const [name, x] of Object.entries(summary.byClass)) row(`class ${name}`, x);
  for (const [name, x] of Object.entries(summary.byPath)) row(`path ${name}`, x);
  for (const [name, x] of Object.entries(summary.byStratum)) row(`stratum ${name}`, x);
  for (const [name, x] of Object.entries(summary.byProjectClass)) row(name, x);
  for (const [name, x] of Object.entries(summary.byClassStratum)) row(name, x);
  row("trivial + state", summary.fast); row("creative + complex", summary.creative); row("all", summary.all);
  const barText = (bar) => Object.entries(bar).filter(([key]) => key !== "n").map(([key, value]) => `${key} ${value ? "holds" : "FAILS"}`).join("; ");
  lines.push("", `Adequacy bar, all ${summary.bar.n} turns: ${barText(summary.bar)}. Overall: ${summary.adequate ? "adequate" : "NOT adequate"}.`,
    `Adequacy bar, the ${summary.barQuiet.n} quiet turns (where the decision rule applies it): ${summary.barQuiet.n ? barText(summary.barQuiet) : "no quiet turn"}. Overall: ${summary.adequateQuiet ? "adequate" : "NOT adequate"}.`,
    `Major faults against first-token time (model turns): r = ${n(summary.swap.majfltVsFirstToken, 2)}. Cold turns (4B under 1 GiB resident at the POST): ${summary.swap.coldTurns.length}.`, "",
    "| turn | class | path | stratum | HTTP | client s | first token s | inference s | prompt tokens | prefilled | prompt tok/s | decode tok/s | majflt | 4B CPU-s | source/mode | correct | failed items |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of records) {
    if (r.refused) { lines.push(`| ${r.label} | ${r.class} | refused | - | - | - | - | - | - | - | - | - | - | - | - | - | ${r.refused.replace(/\|/g, "/")} |`); continue; }
    const task = r.brain?.tasks?.length === 1 ? r.brain.tasks[0] : null;
    lines.push(`| ${r.label} | ${r.class} | ${r.expectedPath} | ${recordStratum(r)} | ${r.httpStatus ?? r.error} | ${s(r.clientMs)} | ${s(r.reading?.timings?.firstTokenMs)} | ${s(r.reading?.timings?.inferenceMs)} | ${passPromptTokens(r.roomPass?.passes) ?? "-"} | ${task?.promptTokens ?? (r.brain?.tasks?.length ? `${r.brain.tasks.length} tasks` : "-")} | ${n(task?.promptTokensPerSecond)} | ${n(task?.evalTokensPerSecond, 2)} | ${r.chat?.majflt ?? "-"} | ${n(r.chat?.cpuSeconds)} | ${r.source ?? "-"}/${r.reading?.mode ?? "-"} | ${r.grade?.correct ? "yes" : "no"} | ${(r.grade?.items ?? []).filter((item) => !item.pass).map((item) => `${item.id}: ${item.detail}`).join("; ").replace(/\|/g, "/").slice(0, 300)} |`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Every turn graded again from what it recorded (reply, path, status, truth) with the rubric in this file, so a rubric
 * fix reaches turns graded during the run. The run-time grade is kept beside it. `story-proposed` needs the state after
 * the press, which records written before rubric v1.1 did not keep; for those its run-time item stands.
 */
export function regrade(records, set, vocabulary) {
  const probes = Object.fromEntries(set.probes.map((probe) => [probe.id, probe]));
  return records.map((row) => {
    if (row.refused || !row.grade) return row;
    const probe = probes[row.probe] ?? { expect: row.grade.items.map((item) => item.id) };
    const fresh = gradeReply({ probe, text: row.text, reply: row.reply, path: row.reading?.mode === "records" && row.expectedPath === "model" ? "records" : row.expectedPath,
      truth: { ...row.truth, after: row.truthAfter ?? null }, vocabulary, outcome: { status: row.httpStatus, timeout: row.timeout }, before: row.truth });
    const items = row.truthAfter ? fresh.items : fresh.items.map((item) => (item.id === "story-proposed" ? row.grade.items.find((old) => old.id === item.id) ?? item : item));
    return { ...row, gradeAtRun: row.grade, rubric: RUBRIC, grade: { ...fresh, items, correct: items.every((item) => item.pass), passed: items.filter((item) => item.pass).length } };
  });
}
export const RUBRIC = "v1.1";

export async function report(options, deps = {}) {
  const raw = readFileSync(path.join(options.out, "records.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const vocabulary = stageVocabulary(deps.predicates ?? await loadRoutePredicates());
  const records = regrade(raw, loadProbeSet(options.probes ?? PROBES_CURRENT), vocabulary);
  writeFileSync(path.join(options.out, "records-graded.jsonl"), records.map((row) => JSON.stringify(row)).join("\n") + "\n");
  const summary = summarize(records);
  writeJson(path.join(options.out, "report.json"), summary);
  writeFileSync(path.join(options.out, "report.md"), reportMarkdown(summary, records));
  return summary;
}

/* ── preflight: the path of every probe, by GET only ──────────────────────── */

export async function preflight(options, deps) {
  const set = loadProbeSet(options.probes ?? PROBES_CURRENT);
  const projects = readJson(path.join(options.out, "projects.json"));
  if (!projects) throw new Error(`No projects.json in ${options.out}; run setup first.`);
  const client = deps.client ?? studioClient(deps.studio, requestGuard({ phase: "probe" }));
  const p = deps.predicates ?? await loadRoutePredicates();
  const characters = (await client.get("/api/characters")).body?.characters ?? [];
  const rows = [];
  for (const key of Object.keys(projects.projects)) {
    const state = await readState(client, projects.projects[key].id, characters);
    const truth = truthFromState(state, p);
    for (const probe of set.probes.filter((row) => row.project === key)) {
      let result;
      try {
        const request = probeRequest(set, probe, state.project, state.snapshot, p);
        result = { ...assertProbeSafe(probe, request.text, state.project, state.snapshot, p, request.command ?? null), ...(request.press ? { press: request.press } : {}), safe: true };
      }
      catch (error) { if (!(error instanceof ProbeRefused)) throw error; result = { safe: false, refused: error.message }; }
      rows.push({ probe: probe.id, project: key, declared: probe.path, ...result });
      deps.log(`${probe.id}: ${result.safe ? result.path : `REFUSED ${result.refused}`}${result.safe && result.path !== probe.path ? ` (declared ${probe.path})` : ""}`);
    }
    rows.push({ project: key, truth });
  }
  writeJson(path.join(options.out, "preflight.json"), rows);
  return rows;
}

/* ── the command line ─────────────────────────────────────────────────────── */

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const key = rest[index];
    if (!key.startsWith("--")) throw new Error(`Unexpected argument ${key}.\n${USAGE}`);
    const value = rest[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${key} needs a value.\n${USAGE}`);
    options[key.slice(2)] = value;
    index += 1;
  }
  return { command, options };
}

/** The served tree and any tree holding runtime data are never a place to run this (scripts/director-pack-size.mjs). */
export function refuseLiveTree(cwd = process.cwd()) {
  const here = realpathSync(cwd);
  if (/\/work\/zb-studio\/(?:ai-cockpit|zerobandwidth-studio)(?:\/|$)/.test(here)) throw new Error(`Refusing to run inside the served tree (${here}). Use a disposable checkout.`);
  if (existsSync(path.join(here, "data", "db.json"))) throw new Error(`Refusing to run in a tree with runtime data (${here}/data/db.json).`);
}

/** Imported modules open no real store: the planning database points at a fresh temporary file before any loads. */
export function isolateStores() {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "director-probes-"));
  process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  return sandbox;
}

export async function main(argv, deps = {}) {
  const { command, options } = parseArgs(argv);
  if (!options.out) throw new Error(USAGE);
  mkdirSync(options.out, { recursive: true });
  const runtime = { studio: options.studio ?? "http://127.0.0.1:3000", brainLog: options["brain-log"] ?? path.join(os.homedir(), "cockpit-brain", "server.log"),
    procRoot: options["proc-root"] ?? "/proc", sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log: (line) => console.log(line), ...deps };
  if (command === "setup") return setupProjects(options, runtime);
  if (command === "preflight") return preflight(options, runtime);
  if (command === "run") return runProbes(options, runtime);
  if (command === "sample") return sample(options, runtime);
  if (command === "report") return report(options, runtime);
  throw new Error(USAGE);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  refuseLiveTree();
  isolateStores();
  main(process.argv.slice(2)).catch((error) => { console.error(error instanceof Error ? error.stack ?? error.message : error); process.exitCode = 1; });
}
