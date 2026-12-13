import "server-only";
/**
 * THE DIRECTOR BRAIN'S ROUTING EXPLORER, READ (2026-11-30). Every fact is derived from the Director's own sources; this
 * module keeps no list of operations of its own:
 *  - the operations, their families, example wording, prerequisites and generation flag: `operation-catalogue.ts`;
 *  - which kinds the semantic reading may name, and which a planning-phase reading may: `semantic-shot-intent.ts`;
 *  - what each adapter says, whether it is available in a project's state and why not, direct or card, whether it has a
 *    card: `semantic-studio.ts` (`DIRECTOR_SEMANTIC_DIRECT_KINDS` behind `directorStudioMode`);
 *  - deciding and running kinds: `semantic-intent.ts`; the typed-words exceptions and the typed parsers: `typed-authority.ts`;
 *  - the outcome family: `command-outcome-server.ts`; which owner runs a kind: the route's own dispatch predicates, asked
 *    in the route's order (`ownerOf`).
 * The one table here, `OWNERS`, names each owner's executor and validators by module and function; the test imports every
 * one of them and finds every executor in the route's source, so it cannot drift silently.
 *
 * READ-ONLY: it reads the project, its conversation and its messages with the existing readers, and asks each adapter's
 * `available(ctx)`. It calls no model, writes nothing, queues nothing and presses nothing.
 */
import type { Project } from "@/lib/projects/types";
import { getProjectReadOnly } from "@/lib/projects/store";
import { readDirectorMessages } from "@/lib/projects/director";
import { readDirectorConversation } from "./project-conversation-server";
import type { DirectorConversationCommand, DirectorConversationSnapshot } from "./conversation-types";
import {
  DIRECTOR_OPERATIONS, DIRECTOR_OPERATION_KINDS, DIRECTOR_UNSUPPORTED_OPERATION_IDS, directorOperationName, directorOperationWithExample,
  directorUnsupportedOperationElsewhere, directorUnsupportedOperationReply, type DirectorOperationKind,
} from "./operation-catalogue";
import { DIRECTOR_PLANNING_BOARD_KINDS, DIRECTOR_PLANNING_STUDIO_KINDS, DIRECTOR_STUDIO_KINDS, type DirectorStudioCapabilityLine } from "./semantic-shot-intent";
import { directorStudioCapabilities, directorStudioHasCard, directorStudioMode, directorStudioPlanningReading, type DirectorStudioContext } from "./semantic-studio";
import { DIRECTOR_DECIDING_KINDS, DIRECTOR_RUNNING_KINDS } from "./semantic-intent";
import { DIRECTOR_TYPED_BOUND, DIRECTOR_TYPED_PARSERS, DIRECTOR_TYPED_POINTED } from "./typed-authority";
import { directorCommandFamily } from "./command-outcome-server";
import { isDirectorCutCommand } from "./cut-commands";
import { isDirectorBoardProductionCommand } from "./board-production-commands";
import { isDirectorFilmIntakeCommand } from "./film-intake-server";
import { isDirectorProductionCommand } from "./production-commands";
import { isDirectorStoryCommand } from "./story-development-server";
import { isDirectorAssetCommand } from "./asset-development-server";
import {
  DIRECTOR_BRAIN_ROUTING_SCHEMA, type BrainRoutingOperation, type BrainRoutingOwner, type BrainRoutingReadingPhase, type BrainRoutingTypedOutcome,
  type BrainRoutingUnsupported, type DirectorBrainRoutingResponse,
} from "./brain-routing";

/** The route's source, where every executor below is called. */
export const DIRECTOR_ROUTE_MODULE = "app/api/projects/[projectId]/director/route.ts";

const PLANNING_VALIDATORS = [
  { module: "lib/director/project-conversation-server.ts", name: "parseDirectorConversationCommand" },
  { module: "lib/director/project-conversation-server.ts", name: "validateDirectorCommand" },
] as const;

/**
 * EACH OWNER'S EXECUTOR AND VALIDATORS, as the route calls them (read from `route.ts`'s dispatch, 2026-11-30). Which kinds
 * reach which owner is not held here: `ownerOf` asks the route's own predicates.
 */
export const DIRECTOR_BRAIN_ROUTING_OWNERS: readonly Omit<BrainRoutingOwner, "typedParser">[] = [
  { id: "edit-sequence", executor: { module: "lib/director/edit-sequence-conversation.ts", name: "executeDirectorEditSequenceReview" },
    validators: [{ module: "lib/director/edit-sequence-conversation.ts", name: "parseDirectorEditSequenceCommand" }],
    dispatch: "the Editor's turn: body.command apply-edit-sequence-review, or the typed confirmation bound to the displayed edit proposal" },
  { id: "quality-review", executor: { module: "lib/director/quality-review-server.ts", name: "requestDirectorQualityReview" },
    validators: [{ module: "lib/director/quality-review-intent.ts", name: "parseDirectorQualityReviewCommand" }],
    dispatch: "the read-only quality review request (review-project-quality), before any creative-action handler" },
  { id: "cut", executor: { module: "lib/director/cut-commands.ts", name: "executeDirectorCutCommand" },
    validators: [{ module: "lib/director/cut-commands.ts", name: "parseDirectorCutCommand" }], dispatch: "isDirectorCutCommand" },
  { id: "still-direction", executor: { module: "lib/director/still-direction-commands.ts", name: "executeDirectorStillDirectionCommand" },
    validators: [{ module: "lib/director/still-direction-commands.ts", name: "parseDirectorStillDirectionCommand" }], dispatch: "a still-direction preview or save" },
  { id: "board", executor: { module: "lib/director/board-production-commands.ts", name: "executeDirectorBoardProductionCommand" },
    validators: [{ module: "lib/director/board-production-commands.ts", name: "parseDirectorBoardProductionCommand" }], dispatch: "isDirectorBoardProductionCommand" },
  { id: "film-intake", executor: { module: "lib/director/film-intake-server.ts", name: "executeDirectorFilmIntakeCommand" },
    validators: [{ module: "lib/director/film-intake-server.ts", name: "parseDirectorFilmIntakeCommand" }], dispatch: "isDirectorFilmIntakeCommand" },
  { id: "character-reference", executor: { module: "lib/director/character-reference-commands.ts", name: "executeDirectorCharacterReferenceCommand" },
    validators: [{ module: "lib/director/character-reference-commands.ts", name: "parseDirectorCharacterReferenceCommand" }], dispatch: "a character-reference command" },
  { id: "motion", executor: { module: "lib/director/motion-commands.ts", name: "executeDirectorMotionCommand" },
    validators: [{ module: "lib/director/motion-commands.ts", name: "parseDirectorMotionCommand" }], dispatch: "a motion save or literal motion preview" },
  { id: "production", executor: { module: "lib/director/production-commands.ts", name: "executeDirectorProductionCommand" },
    validators: [{ module: "lib/director/production-commands.ts", name: "parseDirectorProductionCommand" }], dispatch: "isDirectorProductionCommand" },
  { id: "story", executor: { module: "lib/director/story-development-server.ts", name: "executeDirectorStoryCommand" },
    validators: [{ module: "lib/director/story-development-server.ts", name: "parseDirectorStoryCommand" }], dispatch: "isDirectorStoryCommand" },
  { id: "asset", executor: { module: "lib/director/asset-development-server.ts", name: "executeDirectorAssetCommand" },
    validators: [{ module: "lib/director/asset-development-server.ts", name: "parseDirectorAssetCommand" }], dispatch: "isDirectorAssetCommand" },
  { id: "proof", executor: { module: "lib/director/proof-authorization-server.ts", name: "executeDirectorProofCommand" },
    validators: PLANNING_VALIDATORS, dispatch: "a proof authorization or cancellation, after validateDirectorCommand" },
  { id: "planning", executor: { module: "lib/director/project-conversation-server.ts", name: "executeDirectorPlanningCommand" },
    validators: PLANNING_VALIDATORS, dispatch: "every other command (the planning owner), after validateDirectorCommand" },
];

/** The owner a kind reaches: the route's dispatch, asked in the route's order with its own predicates and families. */
export function directorBrainRoutingOwnerOf(kind: string): string {
  if (kind === "apply-edit-sequence-review") return "edit-sequence";
  if (kind === "review-project-quality") return "quality-review";
  const probe = { kind }, family = directorCommandFamily(kind);
  if (isDirectorCutCommand(probe)) return "cut";
  if (family === "still-direction") return "still-direction";
  if (isDirectorBoardProductionCommand(probe)) return "board";
  if (isDirectorFilmIntakeCommand(probe)) return "film-intake";
  if (family === "character-reference") return "character-reference";
  if (family === "motion") return "motion";
  if (isDirectorProductionCommand(probe as DirectorConversationCommand)) return "production";
  if (isDirectorStoryCommand(probe)) return "story";
  if (isDirectorAssetCommand(probe)) return "asset";
  if (family === "proof") return "proof";
  return "planning";
}

/** The owners with their typed parser: the `DIRECTOR_TYPED_PARSERS` row whose module is one of the owner's own. */
export function directorBrainRoutingOwners(): BrainRoutingOwner[] {
  return DIRECTOR_BRAIN_ROUTING_OWNERS.map(owner => {
    const modules = new Set([owner.executor.module, ...owner.validators.map(row => row.module)]);
    return { ...owner, typedParser: DIRECTOR_TYPED_PARSERS.find(row => modules.has(row.module)) ?? null };
  });
}

const STUDIO = new Set<string>(DIRECTOR_STUDIO_KINDS);
const PLANNING_QUESTION = new Set<string>(DIRECTOR_PLANNING_STUDIO_KINDS);
const PLANNING_BOARD = new Set<string>(DIRECTOR_PLANNING_BOARD_KINDS);
const DECIDING = DIRECTOR_DECIDING_KINDS as ReadonlySet<string>;
const RUNNING = DIRECTOR_RUNNING_KINDS as ReadonlySet<string>;

/**
 * WHICH KINDS EACH TYPED PARSER CAN RETURN (keyed by `DIRECTOR_TYPED_PARSERS` name). Not a second registry of operations:
 * it is what each parser's own source returns, and `tests/director-brain-routing.test.mjs` re-extracts it from that source
 * (every literal `kind` the parser and the same-module functions it reaches put in an object it builds) and requires the
 * two to be equal, so a parser that gains or loses a kind fails the test until this is updated. A kind no parser returns
 * is reached only by a displayed control or a card press.
 */
export const DIRECTOR_TYPED_REACH: Readonly<Record<string, readonly DirectorOperationKind[]>> = {
  typedDirectorCutCommand: ["review-cut", "enable-exact-cut", "export-exact-cut", "trim-exact-take"],
  typedDirectorStillDirectionCommand: ["preview-still-direction", "save-still-direction"],
  typedDirectorBoardProductionCommand: ["review-board-production", "approve-build-board-production", "authorize-board-panel-sketch", "edit-board-panel-words", "accept-board-picture-edit"],
  typedDirectorFilmIntakeCommand: ["configure-film-intake"],
  typedDirectorMultishotCommand: ["shoot-shots-as-one-take"],
  typedDirectorCharacterReferenceCommand: ["inspect-character-references", "reuse-character-source-full-body", "prepare-character-reference", "authorize-character-reference",
    "review-character-reference", "adopt-character-reference"],
  typedDirectorMotionCommand: ["save-motion-candidate", "preview-literal-motion"],
  typedDirectorProductionCommand: ["authorize-production-clip", "authorize-production-stills", "extend-generation-budget", "render-authorized-still", "record-image-verdict",
    "record-clip-verdict", "correct-clip-review-attribution"],
  typedDirectorAssetCommand: ["prepare-assets", "authorize-asset-batch", "carry-forward-asset-cast", "authorize-asset-candidates", "pick-asset-candidate", "make-asset-official"],
  typedDirectorStoryCommand: ["propose-story", "revise-story", "adopt-story", "start-film-planning", "create-film"],
  typedDirectorPlanningCommand: ["continue-text-planning", "accept-notes", "accept-planning", "choose-pitch", "request-correction", "select-location", "create-location",
    "authorize-proofs"],
  typedDirectorEditSequenceCommand: ["apply-edit-sequence-review"],
  typedDirectorQualityReviewCommand: ["review-project-quality"],
};

/** The typed parsers that can return this kind. */
export function directorBrainRoutingTypedParsers(kind: string): { name: string; module: string; path?: string }[] {
  return DIRECTOR_TYPED_PARSERS.filter(row => (DIRECTOR_TYPED_REACH[row.name] as readonly string[] | undefined)?.includes(kind)).map(row => ({ ...row }));
}

/**
 * What typed words naming the kind do with the semantic switch on: the route's r17 rule, from the same shared readers. A
 * pointed kind (`DIRECTOR_TYPED_POINTED`) is reported by its outcome WITH its displayed binding; without it the route
 * points the words at the proposal's own button first and runs nothing (`typed.pointed`).
 */
export function directorBrainRoutingTypedOutcome(kind: string): BrainRoutingTypedOutcome {
  if (!directorBrainRoutingTypedParsers(kind).length) return "none";
  if (DIRECTOR_TYPED_BOUND.some(row => row.kind === kind)) return "bound-direct";
  if (DIRECTOR_TYPED_POINTED.some(row => row.kind === kind)) return "pointed";
  return directorStudioMode(kind as DirectorOperationKind) === "card" && directorStudioHasCard(kind) ? "card" : "direct";
}

/*
 * An adapter's `says` is its own constant, read through `directorStudioCapabilities` with a context that holds no records:
 * every `available` that reads a record throws or answers false there (the function catches it), and only `says` is kept.
 */
const NO_RECORDS = { project: { id: "", shots: [] }, snapshot: { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [] } },
  history: [], selectedShot: null, text: "" } as unknown as DirectorStudioContext;

/**
 * WHICH SEMANTIC READING READS THIS PROJECT'S TURNS NOW, as the route gates it (`route.ts`: the general reading's project
 * clause, and `planningReadingApplies` clauses 1-3 for the planning phase). The per-message clauses (a claimed request, no
 * card bound, every closed parser declined, the message's intent) are the turn's own, not the project's.
 */
export function directorBrainRoutingReading(project: Project, snapshot: DirectorConversationSnapshot, env: { readonly semantic: boolean; readonly planning: boolean }):
  { readonly phase: BrainRoutingReadingPhase; readonly why: string } {
  if (!env.semantic) return { phase: "off", why: "ZB_DIRECTOR_SEMANTIC is not on: no semantic reading runs, no card is offered or pressable, and every typed command runs directly." };
  if (project.shots.length > 0) return { phase: "general", why: "This project has Shots, so a turn that no deterministic owner takes is read by the 35B against every studio kind's adapter." };
  if (project.kind !== "visual" || project.song) return { phase: "none", why: "A project with no Shots is read semantically only when it is a Film without a song." };
  if (!project.directorStoryAdoption && snapshot.state.artifacts.length === 0) return { phase: "general", why: "A Film being set up (no adopted story and no planning record yet) is read against every studio kind's adapter." };
  if (!snapshot.question) return { phase: "none", why: "Planning has begun and no planning question is waiting, so no semantic reading runs; typed words and displayed controls still reach their owners." };
  if (!env.planning) return { phase: "none", why: "A planning question is waiting, but ZB_DIRECTOR_SEMANTIC_PLANNING is off, so the planning-phase reading does not run." };
  return { phase: "planning", why: "A planning question is waiting: the reading may name only that question's own decisions and the Board's card operations available now; every other kind is not possible with its reason." };
}

/** The catalogue's unsupported operations, each with its fixed reply as this machine says it now. */
function unsupported(): BrainRoutingUnsupported[] {
  return DIRECTOR_UNSUPPORTED_OPERATION_IDS.map(id => {
    const { label, elsewhere } = directorUnsupportedOperationElsewhere(id);
    let reply: string;
    try { reply = directorUnsupportedOperationReply(id); } catch (error) { reply = `The reply could not be read here (${error instanceof Error ? error.message : "unknown error"}).`; }
    return { id, label, elsewhere, reply, closest: DIRECTOR_OPERATION_KINDS.filter(kind => reply.includes(directorOperationWithExample(kind))) };
  });
}

/** The selected project's state, read with the route's own readers, or null with why. */
async function projectReading(projectId: string): Promise<{ project: Project; ctx: DirectorStudioContext | null; error: string | null } | null> {
  const project = await getProjectReadOnly(projectId);
  if (!project) return null;
  try {
    /* The polled reading: no media is hashed and no quality review is read. Availability does not depend on either: the
       adapters read the project, the planning question, the history, the asset and reference readings, and the retrieval's
       Shot source shas and budgets, which the polled reading still computes (`readDirectorStateRetrieval`). */
    const snapshot = await readDirectorConversation(project, {}, { mediaEvidence: false });
    const history = await readDirectorMessages(projectId, 1000);
    return { project, ctx: { project, snapshot, history, text: "", selectedShot: null }, error: null };
  } catch (error) {
    return { project, ctx: null, error: error instanceof Error && error.message ? error.message : "the conversation read failed" };
  }
}

/** The planning question waiting, by its own title (or its stage) and status. */
function questionWords(snapshot: DirectorConversationSnapshot | null): string | null {
  const question = snapshot?.question;
  return question ? `${question.title ?? question.binding.stage} (${question.status === "accepted" ? "accepted" : "a draft waiting for review"})` : null;
}

export interface DirectorBrainRoutingEnv { readonly semantic: string | undefined; readonly planning: string | undefined }

/**
 * The routing explorer's response. With no project: the implemented catalogue only (availability null). With a project:
 * also the reading that applies to it now and each studio kind's availability in its current state. Null when the project
 * does not exist.
 */
export async function readDirectorBrainRouting(projectId: string | null,
  env: DirectorBrainRoutingEnv = { semantic: process.env.ZB_DIRECTOR_SEMANTIC, planning: process.env.ZB_DIRECTOR_SEMANTIC_PLANNING }): Promise<DirectorBrainRoutingResponse | null> {
  const switches = { semantic: env.semantic === "on" ? "on" as const : "off" as const, planningReading: env.planning === "off" ? "off" as const : "on" as const };
  const read = projectId ? await projectReading(projectId) : null;
  if (projectId && !read) return null;
  const says = new Map(directorStudioCapabilities(NO_RECORDS).map(row => [row.kind as string, row.says]));
  let lines: DirectorStudioCapabilityLine[] | null = null, basis: "planning-question" | "adapter" = "adapter";
  let reading: { phase: BrainRoutingReadingPhase; why: string } | null = null;
  if (read?.ctx) {
    reading = directorBrainRoutingReading(read.project, read.ctx.snapshot, { semantic: switches.semantic === "on", planning: switches.planningReading === "on" });
    const planning = reading.phase === "planning" ? directorStudioPlanningReading(read.ctx) : null;
    if (planning) { lines = planning.capabilities; basis = "planning-question"; }
    else lines = directorStudioCapabilities(read.ctx);
  }
  const lineOf = new Map((lines ?? []).map(row => [row.kind as string, row]));
  const bound = new Map(DIRECTOR_TYPED_BOUND.map(row => [row.kind, row]));
  const pointedBy = new Map(DIRECTOR_TYPED_POINTED.map(row => [row.kind, row]));
  const operations: BrainRoutingOperation[] = DIRECTOR_OPERATION_KINDS.map(kind => {
    const operation = DIRECTOR_OPERATIONS[kind], reachable = STUDIO.has(kind), line = lineOf.get(kind), typedBound = bound.get(kind), pointed = pointedBy.get(kind);
    return {
      kind, name: directorOperationName(kind), family: operation.family, example: operation.example, needs: operation.needs, generation: operation.generation,
      outcomeFamily: directorCommandFamily(kind), owner: directorBrainRoutingOwnerOf(kind),
      semantic: { reachable, says: reachable ? says.get(kind) ?? null : null, mode: reachable ? directorStudioMode(kind) : null, hasCard: directorStudioHasCard(kind),
        planningQuestion: PLANNING_QUESTION.has(kind), planningBoard: PLANNING_BOARD.has(kind) },
      typed: { parsers: directorBrainRoutingTypedParsers(kind), withSemanticOn: directorBrainRoutingTypedOutcome(kind), bound: typedBound ? { boundTo: typedBound.boundTo, effect: typedBound.effect } : null,
        pointed: pointed ? { needsBinding: pointed.needsBinding, reply: pointed.reply } : null },
      deciding: DECIDING.has(kind), running: RUNNING.has(kind),
      availability: line ? { available: !line.notNow, reason: line.notNow ?? null, basis } : null,
    };
  });
  const families = [...new Set(operations.map(op => op.family))].map(family => ({ family, kinds: operations.filter(op => op.family === family).map(op => op.kind) }));
  return {
    schema: DIRECTOR_BRAIN_ROUTING_SCHEMA, switches,
    project: read ? { id: read.project.id, name: read.project.name, reading: reading?.phase ?? "none", readingWhy: reading?.why ?? `The conversation could not be read (${read.error}).`,
      question: questionWords(read.ctx?.snapshot ?? null), error: read.error } : null,
    families, operations, owners: directorBrainRoutingOwners(),
    typedBound: DIRECTOR_TYPED_BOUND.map(row => ({ kind: row.kind, boundTo: row.boundTo, effect: row.effect })),
    typedPointed: DIRECTOR_TYPED_POINTED.map(row => ({ kind: row.kind, needsBinding: row.needsBinding, reply: row.reply })),
    typedParsers: DIRECTOR_TYPED_PARSERS.map(row => ({ ...row })),
    unsupported: unsupported(),
  };
}
