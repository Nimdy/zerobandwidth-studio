/**
 * THE DIRECTOR'S RECORDS AS STUDIO EVIDENCE (#290 P2, the narrow piece; docs/DIRECTOR_FOUNDATION.md "Design" 2).
 *
 * A pure projection, never a reader: the post-command reread a route already holds (its planning artifacts and jobs,
 * the story adoption, the project's Editor) and a planning job record, mapped into the kernel's `EvidenceItem`s. Nothing
 * here reads a store, the clock or a model, and nothing here decides what to say; `turn-outcome.ts` says it, from these
 * items.
 *
 * An accepted version the artist decided is a human decision; one an agent, an import or the retired autopilot decided
 * is the system's with that actor; a replaced version is superseded; a read that failed is `unread` and claims nothing.
 *
 * THE CAPTURED AWARENESS (#290 P2, `directorAwarenessEvidence`): the turn's `DirectorAwareness`, projected into items a
 * records answer cites per aspect (`directorAnswerEvidence`, the reading's `evidence`). The mapping, each row's owner
 * and what happens when a record is unread, missing, stale or superseded, is docs/DIRECTOR_FOUNDATION.md "P2 awareness →
 * evidence mapping". Client-safe: this file is bundled with the chat (through `turn-outcome.ts`), so it imports no
 * server module and hashes nothing.
 */
import { EVIDENCE_SCHEMA, evidenceId, evidenceItem, evidenceSha, evidenceTime, type EvidenceEntity, type EvidenceItem, type EvidenceItemInput, type EvidenceKind,
  type EvidenceOrigin, type EvidenceScope, type EvidenceSource, type EvidenceStanding } from "@/lib/studio/kernel/evidence";
import type { DirectorConversationMessage, DirectorConversationSnapshot } from "./conversation-types";
import type { DirectorAwareness } from "./awareness";
import { directorQualityIncompleteHeadline } from "./quality-review-stop";
import type { ProjectEditor } from "@/lib/projects/edit-sequence-state";
import type { Shot } from "@/lib/projects/types";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";

/** The Director's evidence domain: every item is scoped to it and to one project id. */
export const DIRECTOR_EVIDENCE_DOMAIN = "studio-film";
export const directorEvidenceScope = (projectId: string): EvidenceScope => ({ domain: DIRECTOR_EVIDENCE_DOMAIN, containerId: projectId });

/** A planning key as one entity: its stage and key (a place's or scene's key; "" for an unkeyed stage). */
export const directorPlanningEntityId = (stage: string, key: string) => `${stage}:${key}`;
/** Who wrote a planning version, from its recorded origin: the planner or the picture reader is a model, an edit the artist's. */
export function directorArtifactOrigin(origin: string | null | undefined): EvidenceOrigin {
  return origin === "brain" || origin === "vlm" ? "model" : origin === "artist-edit" ? "human" : "system";
}
/** Who decided: the artist's own press is human; an agent, an import, the retired autopilot or an unrecorded actor is the system's. */
export const directorDecisionOrigin = (decidedBy: string | null | undefined): EvidenceOrigin => decidedBy === "artist" ? "human" : "system";
/** A planning job's status in the contract's words: the planner's "done" is "completed". */
export function directorJobStatus(status: string): string {
  return status === "done" ? "completed" : status === "queued" || status === "running" || status === "failed" || status === "cancelled" ? status : "running";
}

function item(scope: EvidenceScope, fields: Omit<EvidenceItemInput, "scope">): EvidenceItem {
  return evidenceItem({ scope, ...fields });
}
const flatError = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 240);
const src = (owner: string, ref: string, revision: number | null = null, sha: unknown = null) => ({ owner, ref, revision, sha256: evidenceSha(sha) });

/* ── a command's post-command reread ─────────────────────────────────────────────────────────────────────────────── */

export interface DirectorOperationRereadInput {
  readonly projectId: string;
  /**
   * The conversation as the route read it AFTER the command (`readDirectorConversation` on the current project); null
   * when the read itself failed. Its planning versions, jobs, kept presses and story adoption are mapped. Undefined when
   * the command touches no planning record (an edit apply): then no planning item is made at all.
   */
  readonly reread?: DirectorConversationSnapshot | null;
  /** The adoption marker from the same reread project, for who pressed it (its recorded user turn). */
  readonly adoption?: { readonly proposalMessageId: string; readonly userMessageId: string; readonly adoptedAt: string } | null;
  /**
   * The Editor as the reread project holds it, on an edit apply only: whether it was read, its history and cursor, and
   * the one history entry the command names (its own entry and whether it is current; the rest of history is not mapped).
   */
  readonly editor?: { readonly read: boolean; readonly value: ProjectEditor | null; readonly entryId: string | null } | null;
  /** The read time, from the reread itself; none is taken here. */
  readonly readAt?: string | null;
}
export const DIRECTOR_PLANNING_RECORDS_ENTITY = "planning-records";
export const DIRECTOR_EDITOR_RECORDS_ENTITY = "editor-records";

/**
 * A command's evidence, from the route's post-command reread: every planning version (a decision when it was accepted,
 * by who decided it; a proposal when drafted or passed over), every planning job with its recorded status, every press
 * kept for its pictures, the story adoption, and on an edit apply the Editor's history and cursor. A planning or Editor
 * read that failed is ONE unread item, and nothing below it is invented.
 */
export function directorOperationEvidence(input: DirectorOperationRereadInput): EvidenceItem[] {
  const scope = directorEvidenceScope(input.projectId), readAt = evidenceTime(input.readAt ?? input.reread?.state.retrieval?.observedAt ?? null);
  const out: EvidenceItem[] = [];
  const push = (fields: Omit<EvidenceItemInput, "scope">) => { out.push(item(scope, { readAt, ...fields })); };
  const snapshot = input.reread ?? null, planningRead = !!snapshot && !snapshot.state.error;
  if (input.reread !== undefined) push({ entity: { kind: DIRECTOR_PLANNING_RECORDS_ENTITY, id: input.projectId, version: null }, kind: "state", standing: planningRead ? "current" : "unread", origin: "system",
    source: src("planning_artifacts", input.projectId), payload: { error: snapshot ? snapshot.state.error : "The conversation could not be read again." } });
  if (snapshot && planningRead) {
    const stageOf = (kind: string) => snapshot.state.planningStages.find(row => row.kind === kind)?.stage ?? kind;
    for (const row of snapshot.state.artifacts) {
      if (row.projectId !== input.projectId) continue;
      const stage = stageOf(row.kind), entity = { kind: "planning", id: directorPlanningEntityId(stage, row.key), version: row.version };
      const wasAccepted = row.status === "accepted" || row.status === "superseded" && !!row.decidedBy && !!row.decidedAt && !String(row.decisionId ?? "").startsWith("chosen-as:");
      const standing: EvidenceStanding = row.status === "accepted" || row.status === "draft" ? row.stale ? "stale" : "current" : "superseded";
      push(wasAccepted
        ? { entity, kind: "decision", standing, origin: directorDecisionOrigin(row.decidedBy), actor: row.decidedBy, effectiveAt: evidenceTime(row.decidedAt),
          source: src("planning_artifacts", row.id, row.version, row.contentSha), payload: { status: row.status, stage, key: row.key } }
        : { entity, kind: "proposal", standing, origin: directorArtifactOrigin(row.origin), effectiveAt: evidenceTime(row.createdAt),
          source: src("planning_artifacts", row.id, row.version, row.contentSha), payload: { status: row.status, stage, key: row.key } });
    }
    for (const stage of snapshot.state.planningStages) for (const key of stage.keys) {
      for (const job of key.jobs) {
        if (job.projectId !== input.projectId) continue;
        push({ entity: { kind: "planning-job", id: job.id, version: null }, kind: "execution", standing: "current", origin: "system", effectiveAt: evidenceTime(job.updatedAt),
          source: src("planning_jobs", job.id), payload: { status: directorJobStatus(job.status), stage: job.stage, key: job.key, artifactId: job.artifactId,
            baseArtifactId: job.baseArtifactId ?? null, error: job.error } });
      }
      if (key.waitingRun) push({ entity: { kind: "planning-press", id: directorPlanningEntityId(stage.stage, key.key), version: null }, kind: "intent", standing: "current",
        origin: "human", effectiveAt: evidenceTime(key.waitingRun.requestedAt), source: src("planning_deferred_runs", directorPlanningEntityId(stage.stage, key.key)),
        payload: { for: key.waitingRun.for, what: key.waitingRun.what ?? null } });
    }
  }
  const story = snapshot?.state.story;
  if (story?.adoption && story.adoptedProposal) {
    const by = input.adoption && input.adoption.proposalMessageId === story.adoption.proposalMessageId
      ? snapshot!.messages.find(row => row.id === input.adoption!.userMessageId && row.role === "user")?.conversation?.source : undefined;
    push({ entity: { kind: "story", id: "story", version: story.adoptedProposal.binding.revision }, kind: "decision", standing: "current",
      /* FAIL CLOSED: the artist's only when the recorded adopting turn is found and is the artist's; a simulated
         filmmaker's is the system's; a turn outside the window or no marker names no one. */
      origin: by === "artist" ? "human" : "system", actor: by === "artist" ? "artist" : by === "agent" ? "agent" : null, effectiveAt: evidenceTime(input.adoption?.adoptedAt),
      source: src("story:adoption", story.adoption.proposalMessageId, story.adoptedProposal.binding.revision, story.adoption.contentSha) });
  }
  if (input.editor) {
    const editor = input.editor.value;
    push({ entity: { kind: DIRECTOR_EDITOR_RECORDS_ENTITY, id: input.projectId, version: null }, kind: "state", standing: input.editor.read ? "current" : "unread", origin: "system",
      source: src("project.editor", input.projectId), payload: { cursor: editor?.cursor ?? null } });
    const entry = input.editor.read && editor && input.editor.entryId ? editor.history.find(row => row.id === input.editor!.entryId) : undefined;
    if (entry && editor) {
      push({ entity: { kind: "edit-entry", id: entry.id, version: null }, kind: "execution", standing: "current", origin: "system",
        source: src("project.editor:history", entry.id), payload: { status: "completed" } });
      push({ entity: { kind: "edit-entry", id: entry.id, version: null }, kind: "state", standing: entry.id === editor.cursor ? "current" : "superseded", origin: "system",
        source: src("project.editor:cursor", entry.id), payload: { cursor: editor.cursor } });
    }
  }
  return out;
}

/**
 * A story draft THIS turn wrote, from the story owner's own result. It is bound to the assistant message the route is
 * about to write, so no reread can hold it yet; the owner's binding (revision, content sha) is the record. A model's
 * draft is model-origin; an artist's formatting is the artist's (or the simulated filmmaker's, as the system's).
 */
export function directorStoryProposalEvidence(projectId: string, proposal: {
  readonly binding: { readonly messageId: string; readonly revision: number; readonly contentSha: string };
  readonly origin?: string; readonly formatting?: { readonly actor: string } | null;
} | null | undefined): EvidenceItem[] {
  if (!proposal) return [];
  const formatting = proposal.origin === "artist-formatting";
  return [item(directorEvidenceScope(projectId), { entity: { kind: "story", id: "story", version: proposal.binding.revision }, kind: "proposal", standing: "current",
    origin: !formatting ? "model" : proposal.formatting?.actor === "agent" ? "system" : "human", actor: formatting ? proposal.formatting?.actor ?? null : null,
    source: src("story:draft", proposal.binding.messageId, proposal.binding.revision, proposal.binding.contentSha) })];
}

/**
 * One planning job as its record holds it now, read again by the route after the pass it names (the motion
 * specialist's draft). A job the store does not hold is `missing`; a read that failed is the planning records `unread`.
 */
export function directorPlanningJobEvidence(projectId: string, jobId: string, read: { readonly ok: true; readonly job: {
  readonly id: string; readonly projectId: string; readonly stage: string; readonly key: string; readonly status: string; readonly artifactId: string | null;
  readonly baseArtifactId?: string | null; readonly error: string | null; readonly updatedAt: string } | null } | { readonly ok: false; readonly error: string }): EvidenceItem[] {
  const scope = directorEvidenceScope(projectId);
  const records = item(scope, { entity: { kind: DIRECTOR_PLANNING_RECORDS_ENTITY, id: projectId, version: null }, kind: "state", standing: read.ok ? "current" : "unread",
    origin: "system", source: src("planning_jobs", projectId), payload: { error: read.ok ? null : read.error } });
  if (!read.ok) return [records];
  const job = read.job && read.job.projectId === projectId && read.job.id === jobId ? read.job : null;
  return [records, item(scope, { entity: { kind: "planning-job", id: jobId, version: null }, kind: "execution", standing: job ? "current" : "missing", origin: "system",
    effectiveAt: evidenceTime(job?.updatedAt), source: src("planning_jobs", jobId),
    payload: job ? { status: directorJobStatus(job.status), stage: job.stage, key: job.key, artifactId: job.artifactId, baseArtifactId: job.baseArtifactId ?? null, error: job.error } : {} })];
}

/* ── the captured awareness (#290 P2) ─────────────────────────────────────────────────────────────────────────────── */

/**
 * The entity kinds the awareness projection makes. A records answer names what it used by these (`DirectorEvidenceUse`),
 * so a use and an item meet on one vocabulary. `planning` ids are `directorPlanningEntityId(stage, key)`, the same ids a
 * command's reread uses.
 */
export const DIRECTOR_AWARENESS_ENTITY = Object.freeze({
  story: "story", storyHistory: "story-history", planning: "planning", planningStage: "planning-stage",
  projectJobs: "project-jobs", job: "job", machine: "machine", hold: "guardian-hold", planner: "planner",
  verdicts: "verdicts", verdictsByAgent: "verdicts-by-agent", board: "board", media: "media", instructions: "shot-instructions",
  /** One Shot's own decision records (#290 P3): `<shotId>:still|clip|still-direction|motion-instruction|motion-preview`. */
  shotDecision: "shot-decision",
  film: "film", cut: "cut", completion: "film-complete-state", brief: "brief", artistTurn: "artist-turn", step: "step",
  catalogue: "catalogue", pixels: "pixels", reads: "reads", reading: "reading",
  /** History read on demand (V1 closeout round 2): one planning pass by its job id; one Shot's take stack by its Shot id;
      the movie quality review; one saved conversation row by its id. */
  planningPass: "planning-pass", take: "take", qualityReview: "quality-review", conversationRow: "conversation-row",
} as const);
const E = DIRECTOR_AWARENESS_ENTITY;

/**
 * What else the turn captured beside the contract, read only to name who acted and which records the contract counts
 * without identities (a job's run id, a planning key with no version). The snapshot is used only when it is the very
 * reading the contract was built from (same project, same state sha, no other project's rows); otherwise it is ignored
 * and the items it would have named are not made. Nothing here is read again.
 */
export interface DirectorAwarenessCaptured {
  /** The conversation reading the contract was built from. */
  readonly snapshot?: DirectorConversationSnapshot | null;
  /** The saved conversation the turn read: who sent the adopting turn and the starting idea (`conversation.source`). */
  readonly messages?: readonly Pick<DirectorConversationMessage, "id" | "role" | "conversation">[] | null;
  /** The project's story adoption marker: which artist turn pressed the adoption. */
  readonly adoption?: { readonly proposalMessageId: string; readonly userMessageId: string } | null;
  /**
   * The project's own Shots an answer named (#290 P3 decision recall), as the turn read them: their saved instructions
   * carry identities (a revision, a candidate) the contract counts only as ranges. Only the Shots cited are passed, and
   * only a Shot the captured retrieval holds for this project is projected.
   */
  readonly shots?: readonly Pick<Shot, "id" | "index" | "stillDirection" | "promptAuthorship">[] | null;
  /**
   * The take stacks an answer read (`readShotTakeRuns`, V1 closeout round 2), for the Shots it named only: each Shot's Runs
   * as the read returned them. Only a Shot of this project is projected.
   */
  readonly takes?: readonly { readonly shotId: string; readonly index: number; readonly runs: readonly { readonly runId: string; readonly kind: string; readonly status: string; readonly createdAt: string }[] }[] | null;
  /** The saved conversation rows an answer cited by time (the latest recorded work), with their own times. */
  readonly rows?: readonly { readonly id: string; readonly role: string; readonly ts: string }[] | null;
}

/** The snapshot, when it is the reading this contract was built from; null otherwise. */
function capturedSnapshot(awareness: DirectorAwareness, snapshot: DirectorConversationSnapshot | null | undefined): DirectorConversationSnapshot | null {
  if (!snapshot || snapshot.state.artifacts.some(row => row.projectId !== awareness.projectId)) return null;
  const retrieval = snapshot.state.retrieval;
  if (retrieval) return retrieval.projectId === awareness.projectId && retrieval.sourceSha === awareness.stateSourceSha ? snapshot : null;
  return awareness.stateSourceSha === null ? snapshot : null;
}
/** Who sent a saved turn, from its own record: the artist's own turn is human, a simulated filmmaker's the system's; unknown otherwise. */
export function directorTurnActor(messages: DirectorAwarenessCaptured["messages"], id: string | null | undefined): { origin: EvidenceOrigin; actor: string | null } {
  const row = id ? messages?.find(entry => entry.id === id && entry.role === "user") : undefined;
  const by = row?.conversation?.source;
  return by === "artist" ? { origin: "human", actor: "artist" } : by === "agent" ? { origin: "system", actor: "agent" } : { origin: "system", actor: null };
}
const sourceSha = (sources: readonly { readonly owner: string; readonly sha: string | null }[], owner: string) => sources.find(row => row.owner === owner)?.sha ?? null;

/**
 * THE TURN'S CAPTURED AWARENESS AS EVIDENCE. Pure: the same contract and captured reads give the same items in the same
 * order; no store, clock, model or hash. Every item is scoped to the contract's own project.
 *
 * Kept as the owners recorded it, never improved: an acceptance is human only when its owner recorded the artist
 * (`decidedBy`, the adopting turn's own source, the receipt verdict's actor); an agent's, an import's, the autopilot's
 * or an unrecorded one is the system's, with the actor when recorded. A story draft titled by the model is model-origin.
 * A record the turn did not read is `unread` and carries no counts; one read and absent is `missing`; a replaced version
 * is `superseded`; an accepted version whose inputs moved is `stale`. A sha the awareness did not record is null.
 *
 * NO `conflicting` ITEM IS MADE, because none can arise from the captured inputs today (FOUNDATION "P2 awareness →
 * evidence mapping", Conflicts): each predicate has one owner in the contract, and the one predicate read twice (this
 * film's active work: the state retrieval and the turn's machine reading) is read at two different times, which §4.3
 * says is not a contradiction. Both are kept, each with its own read time.
 */
export function directorAwarenessEvidence(awareness: DirectorAwareness, captured: DirectorAwarenessCaptured = {}): EvidenceItem[] {
  const projectId = awareness.projectId, scope = directorEvidenceScope(projectId), fields = awareness.fields, readAt = evidenceTime(awareness.observedAt);
  const snapshot = capturedSnapshot(awareness, captured.snapshot), retrieval = snapshot?.state.retrieval ?? null;
  const out: EvidenceItem[] = [];
  const push = (row: Omit<EvidenceItemInput, "scope">) => { out.push(item(scope, { readAt, ...row })); };
  const entity = (kind: string, id: string, version: number | null = null): EvidenceEntity => ({ kind, id, version });

  /* ── the story: adopted, waiting, lapsed, history ── */
  const story = fields.accepted.story;
  if (story) {
    const marker = captured.adoption && captured.adoption.proposalMessageId === story.messageId ? captured.adoption : null;
    push({ entity: entity(E.story, "story", story.revision), kind: "decision", standing: "current", ...directorTurnActor(captured.messages, marker?.userMessageId),
      effectiveAt: evidenceTime(story.adoptedAt), source: src("story:adoption", story.messageId, story.revision, story.contentSha) });
  } else if (fields.accepted.storyLapsed) push({ entity: entity(E.story, "story"), kind: "decision", standing: "superseded", origin: "system",
    source: src("story:adoption", projectId), payload: { lapsed: fields.accepted.storyLapsed } });
  else push({ entity: entity(E.story, "story"), kind: "decision", standing: snapshot?.state.story ? "missing" : "unread", origin: "system", source: src("story:adoption", projectId) });
  const waiting = fields.proposals.story;
  if (waiting) {
    const held = snapshot?.state.story?.proposal ?? null;
    const formatting = waiting.titleWrittenBy === "artist" && held && held.binding.messageId === waiting.messageId ? held.formatting ?? null : null;
    push({ entity: entity(E.story, "story", waiting.revision), kind: "proposal", standing: waiting.stale ? "stale" : "current",
      /* Titled by the model: model-origin. Formatted by hand: the artist's only when its record says the human did it. */
      origin: waiting.titleWrittenBy === "model" ? "model" : formatting?.actor === "human" ? "human" : "system",
      actor: waiting.titleWrittenBy === "model" ? null : formatting?.actor === "human" ? "artist" : formatting?.actor === "agent" ? "agent" : null,
      source: src("story:draft", waiting.messageId, waiting.revision, waiting.contentSha) });
  }
  if (fields.superseded.storyDrafts.n) push({ entity: entity(E.storyHistory, "story"), kind: "proposal", standing: "superseded", origin: "system",
    source: src("director_ledger:story-drafts", projectId), payload: { drafts: fields.superseded.storyDrafts.n } });

  /* ── planning: accepted (by who decided), drafts (by who wrote), replaced versions, failed passes, keys with none ── */
  for (const row of [...fields.accepted.planning, ...fields.accepted.byAgent.planning]) {
    const id = directorPlanningEntityId(row.stage, row.key);
    push({ entity: entity(E.planning, id, row.version), kind: "decision", standing: row.current ? "current" : "stale", origin: directorDecisionOrigin(row.decidedBy),
      actor: row.decidedBy, effectiveAt: evidenceTime(row.decidedAt), source: src("planning_artifacts", id, row.version, row.contentSha), payload: { stage: row.stage, key: row.key } });
  }
  for (const row of fields.proposals.planning) {
    const id = directorPlanningEntityId(row.stage, row.key);
    push({ entity: entity(E.planning, id, row.version), kind: "proposal", standing: row.stale ? "stale" : "current", origin: directorArtifactOrigin(row.origin),
      source: src("planning_artifacts", id, row.version, row.contentSha), payload: { stage: row.stage, key: row.key, blocks: row.blocks, gates: row.gates } });
  }
  for (const row of fields.superseded.planning) {
    const id = directorPlanningEntityId(row.stage, row.key);
    /* The contract lists at most six replaced versions per key, by number only (no sha), and says how many there are. */
    for (const version of row.versions) push({ entity: entity(E.planning, id, version), kind: "state", standing: "superseded", origin: "system",
      source: src("planning_artifacts", id, version), payload: { replacedBy: row.replacedBy, earlier: row.superseded + row.rejected, listed: row.versions.length } });
  }
  for (const row of fields.failures.planning) {
    const id = directorPlanningEntityId(row.stage, row.key);
    push({ entity: entity(E.planning, id), kind: "execution", standing: "current", origin: "system", effectiveAt: evidenceTime(row.at),
      source: src("planning_jobs:failed", id), payload: { status: "failed", stage: row.stage, key: row.key } });
  }
  if (snapshot && !snapshot.state.error) {
    /* A key or stage the stage table lists with no version at all: read, and absent. The contract holds no row for them. */
    for (const stage of snapshot.state.planningStages) {
      if (stage.applicable === false) continue;
      const keys = stage.keys.filter(key => !key.orphaned);
      if (!keys.length) push({ entity: entity(E.planningStage, stage.stage), kind: "state", standing: "missing", origin: "system", source: src("planning_stages", stage.stage) });
      for (const key of keys) if (!snapshot.state.artifacts.some(row => row.kind === stage.kind && row.key === key.key)) {
        push({ entity: entity(E.planning, directorPlanningEntityId(stage.stage, key.key)), kind: "state", standing: "missing", origin: "system",
          source: src("planning_stages", directorPlanningEntityId(stage.stage, key.key)), payload: { status: key.status } });
      }
    }
  }

  /* ── what is running: this film's jobs (each by its run id when the reading is held), the machine, holds ── */
  const running = fields.running, jobsSha = sourceSha(running.sources, "retrieval:jobs");
  if (!running.project.read) push({ entity: entity(E.projectJobs, projectId), kind: "state", standing: "unread", origin: "system", source: src("retrieval:jobs", projectId, null, jobsSha) });
  else {
    push({ entity: entity(E.projectJobs, projectId), kind: "state", standing: "current", origin: "system", source: src("retrieval:jobs", projectId, null, jobsSha),
      payload: { queued: running.project.queued.n, running: running.project.running.n, idle: running.project.idle === true } });
    for (const job of retrieval?.jobsRead ? retrieval.jobs : []) push({ entity: entity(E.job, job.runId), kind: "execution", standing: "current", origin: "system",
      effectiveAt: evidenceTime(job.updatedAt), source: src(job.kind === "planning" ? "planning_jobs" : "gpu_jobs", job.runId),
      /* The ledger's own status word: only "queued" and "running" are said as such; anything else is kept as recorded. */
      payload: { status: job.status, kind: job.kind, stage: job.stage, shot: retrieval!.shots.find(shot => shot.shotId === job.shotId)?.index ?? null, stopRequested: job.stopRequested } });
  }
  const machine = running.machine, machineSha = sourceSha(running.sources, "machine:ledger");
  /* NEVER IDLE UNREAD: a machine that was not read, or whose read failed, is unread and carries no counts. */
  if (!machine || machine.error) push({ entity: entity(E.machine, "ledger"), kind: "state", standing: "unread", origin: "system", readAt: evidenceTime(machine?.readAt),
    source: src("machine:ledger", "machine", null, machineSha), payload: { error: machine?.error ?? null } });
  else push({ entity: entity(E.machine, "ledger"), kind: "state", standing: "current", origin: "system", readAt: evidenceTime(machine.readAt),
    source: src("machine:ledger", "machine", null, machineSha), payload: { active: machine.ledger.active, thisProject: machine.ledger.thisProject, otherProjects: machine.ledger.otherProjects,
      planningQueued: machine.planning.queued, planningRunning: machine.planning.running, planningThisProject: machine.planning.thisProject,
      planningOtherProjects: machine.planning.otherProjects, idle: running.machineIdle === true } });
  for (const hold of fields.failures.holds) push({ entity: entity(E.hold, hold.kind), kind: "state", standing: "current", origin: "system", effectiveAt: evidenceTime(hold.since),
    readAt: evidenceTime(machine?.readAt), source: src("guardian:holds", hold.kind, null, sourceSha(fields.failures.sources, "guardian:holds")) });
  if (running.planner) push({ entity: entity(E.planner, "35b"), kind: "state", standing: "current", origin: "system", source: src("routing:planner", "35b"), payload: { basis: running.planner.basis } });

  /* ── verdicts and the board, as their owners recorded who decided ── */
  const accepted = fields.accepted, verdicts = accepted.verdicts, verdictsSha = sourceSha(accepted.sources, "receipts:verdicts");
  if (!verdicts.read) push({ entity: entity(E.verdicts, projectId), kind: "decision", standing: "unread", origin: "system", source: src("receipts:verdicts", projectId, null, verdictsSha) });
  else {
    const any = verdicts.stillsKept.count.n + verdicts.clipsKept.count.n + verdicts.stillsRejected.count.n + verdicts.clipsRejected.count.n;
    /* The receipts' own actor is "human" for each counted verdict; with none recorded there is no decision to cite. */
    push({ entity: entity(E.verdicts, projectId), kind: any ? "decision" : "state", standing: "current", origin: any ? "human" : "system", actor: any ? "human" : null,
      source: src("receipts:verdicts", projectId, null, verdictsSha), payload: { stillsKept: verdicts.stillsKept.shots, clipsKept: verdicts.clipsKept.shots,
        stillsRejected: verdicts.stillsRejected.shots, clipsRejected: verdicts.clipsRejected.shots, kept: verdicts.stillsKept.count.n + verdicts.clipsKept.count.n, rejected: verdicts.stillsRejected.count.n + verdicts.clipsRejected.count.n } });
  }
  if (accepted.byAgent.verdicts.n) push({ entity: entity(E.verdictsByAgent, projectId), kind: "decision", standing: "current", origin: "system", actor: "agent",
    source: src("receipts:verdicts", projectId, null, verdictsSha), payload: { count: accepted.byAgent.verdicts.n } });
  const board = accepted.board, boardSha = sourceSha(accepted.sources, "board:approval");
  if (board?.approved) push({ entity: entity(E.board, "board"), kind: "decision", standing: board.stale ? "stale" : "current", origin: board.byArtist ? "human" : "system",
    actor: board.byArtist ? "artist" : accepted.byAgent.board && board.by === "artist" ? "agent" : board.by, effectiveAt: evidenceTime(board.at), source: src("board:approval", "board", null, boardSha) });
  else if (board) push({ entity: entity(E.board, "board"), kind: "state", standing: "current", origin: "system", source: src("board:approval", "board", null, boardSha), payload: { approved: false, stale: board.stale } });

  /* ── what was made, and what is saved on the Shots ── */
  const generated = fields.generated, mediaSha = sourceSha(generated.sources, "retrieval:media"), unbound = fields.unverified.unbound;
  /* "omitted"/"unread": the counts are the project's Shots, the files were not identified this reading; never "current". */
  const mediaStanding: EvidenceStanding = generated.evidence === "read" ? "current" : "unverified";
  for (const [id, media, loose] of [["stills", generated.stills, unbound.stills], ["clips", generated.clips, unbound.clips]] as const) {
    push({ entity: entity(E.media, id), kind: "state", standing: mediaStanding, origin: "system", source: src("retrieval:media", id, null, mediaSha),
      payload: { made: media.made.count.n, shots: media.made.shots, missing: media.missing.count.n, bound: media.bound.n, unbound: loose.count.n, evidence: generated.evidence } });
  }
  const instructionsSha = sourceSha(accepted.sources, "project.shots:instructions");
  for (const [id, ranged] of [["still-directions", accepted.stillDirections], ["motion-instructions", accepted.motionInstructions]] as const) {
    /* Saved on the Shot; who saved each is not in the contract, so it is the project's state, never the artist's decision. */
    push({ entity: entity(E.instructions, id), kind: "state", standing: "current", origin: "system", source: src("project.shots:instructions", id, null, instructionsSha),
      payload: { count: ranged.count.n, shots: ranged.shots } });
  }
  /*
   * ONE SHOT'S DECISION RECORDS (#290 P3), for the Shots an answer named only: each Shot the captured retrieval holds for
   * this project, by the identities the contract counts as ranges. A verdict is a decision of its receipt's actor ("human"
   * is the artist; anyone else is the system's, with the actor); a saved instruction is the Shot's state, never a
   * decision, because no record says who saved it; a motion preview no Shot saved is the Director's proposal.
   */
  for (const shot of captured.shots ?? []) {
    const read = retrieval?.shots.find(row => row.shotId === shot.id && row.index === shot.index);
    if (!read) continue;
    const id = (part: string) => `${shot.id}:${part}`;
    for (const [part, media] of [["still", read.still], ["clip", read.clip]] as const) {
      const verdict = media?.receiptBound ? media.verdict : null;
      if (!media) push({ entity: entity(E.shotDecision, id(part)), kind: "state", standing: "missing", origin: "system", source: src("retrieval:media", id(part), null, mediaSha), payload: { shot: shot.index } });
      else if (media.evidence === "omitted") push({ entity: entity(E.shotDecision, id(part)), kind: "state", standing: "unverified", origin: "system", source: src("retrieval:media", id(part)), payload: { shot: shot.index } });
      else if (verdict) push({ entity: entity(E.shotDecision, id(part)), kind: "decision", standing: "current", origin: verdict.actor === "human" ? "human" : "system", actor: verdict.actor,
        effectiveAt: evidenceTime(verdict.recordedAt), source: src("receipts:verdict", verdict.eventId, null, verdict.artifactSha256),
        payload: { shot: shot.index, verdict: verdict.verdict, runId: media.runId, note: verdict.note !== null && verdict.note.trim() !== "" } });
      else push({ entity: entity(E.shotDecision, id(part)), kind: "state", standing: "current", origin: "system", source: src("retrieval:media", id(part), null, media.sha256),
        payload: { shot: shot.index, verdict: null, receiptBound: media.receiptBound, runId: media.runId } });
    }
    const direction = shot.stillDirection, motion = shot.promptAuthorship;
    /* Stale when the retrieval's still source refused it (`sourceError`: the owner's `stillDirectionInputConflict`). */
    push(direction ? { entity: entity(E.shotDecision, id("still-direction")), kind: "state", standing: read.sourceError ? "stale" : "current", origin: "system", effectiveAt: evidenceTime(direction.acceptedAt),
      source: src("project.shots:still-direction", direction.revision), payload: { shot: shot.index, savedBy: null, ...(read.sourceError ? { stale: flatError(read.sourceError) } : {}) } }
      : { entity: entity(E.shotDecision, id("still-direction")), kind: "state", standing: "missing", origin: "system", source: src("project.shots:still-direction", id("still-direction")), payload: { shot: shot.index } });
    push(motion ? { entity: entity(E.shotDecision, id("motion-instruction")), kind: "state", standing: "current", origin: "system", effectiveAt: evidenceTime(motion.acceptedAt),
      source: src("project.shots:motion-instruction", motion.candidateId, null, motion.acceptedPromptSha256), payload: { shot: shot.index, savedBy: null } }
      : { entity: entity(E.shotDecision, id("motion-instruction")), kind: "state", standing: "missing", origin: "system", source: src("project.shots:motion-instruction", id("motion-instruction")), payload: { shot: shot.index } });
    for (const preview of fields.proposals.motion.filter(row => row.shot === shot.index)) push({ entity: entity(E.shotDecision, id("motion-preview")), kind: "proposal", standing: "current",
      origin: "model", source: src("conversation:motion-preview", preview.candidateSha256.slice(0, 64), null, preview.candidateSha256), payload: { shot: shot.index } });
  }
  /* ── history read on demand (V1 closeout round 2): planning passes, the quality review, take stacks, cited rows ── */
  if (snapshot && !snapshot.state.error) {
    const seen = new Set<string>();
    for (const stage of snapshot.state.planningStages) for (const key of stage.keys) for (const job of key.jobs) {
      if (seen.has(job.id)) continue;
      seen.add(job.id);
      push({ entity: entity(E.planningPass, job.id), kind: "execution", standing: "current", origin: "system", effectiveAt: evidenceTime(job.updatedAt),
        source: src("planning_jobs", job.id), payload: { status: directorJobStatus(job.status), stage: job.stage, key: job.key, artifactId: job.artifactId, failed: job.status === "failed" } });
    }
    const review = snapshot.state.qualityReview ?? null;
    /* A model's reading of sampled frames: an observation, never the artist's decision; out of date when its sources moved. */
    push(review ? { entity: entity(E.qualityReview, projectId), kind: "observation", standing: review.stale ? "stale" : "current", origin: "model",
      effectiveAt: evidenceTime(review.completedAt ?? review.requestedAt), source: src("director_ledger:quality-review", review.requestId, null, review.sourceSha),
      payload: { status: review.status, findings: review.report?.findings.length ?? 0, stopped: !!review.report?.stopped, incomplete: !!directorQualityIncompleteHeadline(review.report) } }
      : { entity: entity(E.qualityReview, projectId), kind: "state", standing: "missing", origin: "system", source: src("director_ledger:quality-review", projectId) });
  }
  for (const stack of captured.takes ?? []) {
    if (!retrieval?.shots.some(row => row.shotId === stack.shotId && row.index === stack.index)) continue;
    const made = (kind: string) => stack.runs.filter(run => run.kind === kind && run.status === "succeeded").length;
    push({ entity: entity(E.take, stack.shotId), kind: "execution", standing: "current", origin: "system", source: src("cockpit_jobs:takes", stack.shotId),
      payload: { shot: stack.index, stills: made("still"), clips: made("clip"), runs: stack.runs.length } });
  }
  for (const row of captured.rows ?? []) {
    const actor = row.role === "user" ? directorTurnActor(captured.messages, row.id) : { origin: "system" as const, actor: null };
    push({ entity: entity(E.conversationRow, row.id), kind: row.role === "user" ? "intent" : "state", standing: "current", ...actor, effectiveAt: evidenceTime(row.ts),
      source: src("director_ledger", row.id) });
  }
  push({ entity: entity(E.pixels, projectId), kind: "state", standing: "unverified", origin: "system", source: src("retrieval:bindings", projectId, null, sourceSha(fields.unverified.sources, "retrieval:bindings")),
    payload: { observed: fields.unverified.pixels.observed.count.n, observedShots: fields.unverified.pixels.observed.shots, unobserved: fields.unverified.pixels.unobserved.n } });

  /* ── the film, its cut and its completion; the artist's intent ── */
  const film = fields.film;
  push({ entity: entity(E.film, projectId), kind: "state", standing: "current", origin: "system", source: src("project", projectId, null, sourceSha(film.sources, "project")),
    payload: { shots: film.shots.n, scenes: film.scenes?.n ?? null, targetSeconds: film.targetSeconds, shotSeconds: film.shotSeconds, places: film.places?.source ?? null } });
  const cut = film.cut, cutSha = sourceSha(film.sources, "cut");
  push(cut ? { entity: entity(E.cut, projectId, cut.sequence?.revision ?? null), kind: "state", standing: "current", origin: "system", source: src("cut", projectId, cut.sequence?.revision ?? null, cutSha),
    payload: { sequenceSeconds: cut.sequence?.seconds ?? null, exports: cut.sequence?.exports.n ?? 0, frameCutSeconds: cut.frameCutSeconds, master: !!cut.master } }
    /* No cut: read and absent when the state reading was held, unread otherwise. */
    : { entity: entity(E.cut, projectId), kind: "state", standing: awareness.stateSourceSha ? "missing" : "unread", origin: "system", source: src("cut", projectId) });
  push({ entity: entity(E.completion, projectId), kind: "state", standing: "current", origin: "system", source: src("cut", `${projectId}:completion`, null, cutSha),
    payload: { filmComplete: accepted.cut.filmComplete, releaseApproval: accepted.cut.releaseApproval, masterApproved: accepted.cut.masterApproved } });
  const request = fields.request;
  /* The brief is the artist's intent by its field; who typed it is not recorded, so it is never said to be the artist's own record. */
  if (request.brief) push({ entity: entity(E.brief, projectId), kind: "intent", standing: "current", origin: "system", source: src("project.brief", projectId, null, request.brief.sha256),
    payload: { chars: request.brief.chars } });
  if (request.startingIdea) push({ entity: entity(E.artistTurn, request.startingIdea.messageId), kind: "intent", standing: "current", ...directorTurnActor(captured.messages, request.startingIdea.messageId),
    source: src("director_ledger:artist-turns", request.startingIdea.messageId) });

  /* ── the one current step; the catalogues; what the turn did not read ── */
  const next = fields.next;
  push(next.from === "none" ? { entity: entity(E.step, projectId), kind: "state", standing: "unread", origin: "system", source: src("film-card", projectId) }
    : { entity: entity(E.step, projectId), kind: "state", standing: "current", origin: "system", source: src(next.from === "production" ? "production:next" : next.from, projectId, null, next.sources[0]?.sha ?? null),
      payload: { from: next.from, step: next.step } });
  /* Declared by the code catalogues, by the sha of what was read: what may be asked here, never what is qualified or admitted. */
  for (const row of fields.capabilities.sources) push({ entity: entity(E.catalogue, row.owner), kind: "state", standing: "current", origin: "system", source: src(row.owner, fields.capabilities.host, null, row.sha),
    payload: { host: fields.capabilities.host } });
  if (fields.failures.reads.length) push({ entity: entity(E.reads, projectId), kind: "state", standing: "unread", origin: "system", source: src("reads", projectId), payload: { count: fields.failures.reads.length } });
  /* "the machine" is the machine item above; every other reading the turn did not make is its own unread item. */
  for (const what of fields.unverified.unread) if (what !== "the machine") push({ entity: entity(E.reading, what), kind: "state", standing: "unread", origin: "system", source: src("awareness:unread", what) });
  return out;
}

/* ── an answer's evidence: the items its aspects used ───────────────────────────────────────────────────────────── */

/** What an answered aspect read, named by entity: every item of that kind (and id, when given). */
export interface DirectorEvidenceUse { readonly kind: string; readonly id?: string }
/** One aspect's uses, and whether the aspect was not answered because its records were not read. */
export interface DirectorAspectUses { readonly aspect: string; readonly uses: readonly DirectorEvidenceUse[]; readonly unread?: boolean }

/** A cited item as the reading stores it: its identity, standing, origin and source binding. No payload: the contract it came from holds that. */
export interface DirectorEvidenceRef {
  readonly entity: EvidenceEntity;
  readonly kind: EvidenceKind;
  readonly standing: EvidenceStanding;
  readonly origin: EvidenceOrigin;
  readonly actor: string | null;
  readonly source: EvidenceSource;
}
/**
 * WHAT A RECORDS ANSWER CITED (`DirectorConversationReading.evidence`). Bounded: at most `DIRECTOR_ANSWER_EVIDENCE_MAX`
 * refs per answer, each aspect's own refs by index; what the bound left out is counted per aspect, never dropped
 * silently. `uncovered` counts records the aspect read that the contract does not hold as items: a use that matched
 * none, and replaced versions beyond the six per key the contract lists. The awareness sha names
 * the contract they were projected from, which is stored once under that sha; an item's id is
 * `evidenceId({ scope, ...ref })` (`directorEvidenceRefIds`).
 */
export interface DirectorReadingEvidence {
  readonly version: 1;
  readonly schema: typeof EVIDENCE_SCHEMA;
  readonly scope: EvidenceScope;
  readonly awareness: string;
  readonly aspects: readonly { readonly aspect: string; readonly refs: readonly number[]; readonly omitted: number; readonly uncovered: number; readonly unread: boolean }[];
  readonly refs: readonly DirectorEvidenceRef[];
}
/** 12 refs keep a records answer's added metadata under 4 KiB per message (measured: FOUNDATION "Overhead"). */
export const DIRECTOR_ANSWER_EVIDENCE_MAX = 12;

const matches = (use: DirectorEvidenceUse, row: EvidenceItem) => row.entity.kind === use.kind && (use.id === undefined || row.entity.id === use.id);
/** Current and missing first, then stale and unread, history last: what the answer stands on before what explains it. */
const RANK: Readonly<Record<EvidenceStanding, number>> = { current: 0, conflicting: 0, missing: 1, unverified: 1, stale: 2, unread: 2, superseded: 3 };

/**
 * THE ITEMS EACH ANSWERED ASPECT USED, AND NO OTHER. Only items in the contract's own scope are read (a foreign item is
 * never cited). Each aspect gets its share of the bound first, then the rest fill in order.
 */
export function directorAnswerEvidence(awareness: Pick<DirectorAwareness, "projectId" | "sha256">, items: readonly EvidenceItem[], aspects: readonly DirectorAspectUses[]): DirectorReadingEvidence | null {
  const scope = directorEvidenceScope(awareness.projectId);
  const own = items.filter(row => row.scope.domain === scope.domain && row.scope.containerId === scope.containerId);
  const chosen = aspects.map(entry => {
    const rows = own.filter(row => entry.uses.some(use => matches(use, row)));
    /* Replaced versions the contract counts but does not list (it keeps the newest six per key) are read, not cited. */
    const unlisted = [...new Map(rows.filter(row => row.standing === "superseded" && typeof row.payload.earlier === "number" && typeof row.payload.listed === "number")
      .map(row => [row.entity.id, (row.payload.earlier as number) - (row.payload.listed as number)])).values()].reduce((sum, n) => sum + Math.max(0, n), 0);
    return { entry, rows: [...new Set(rows)].sort((a, b) => RANK[a.standing] - RANK[b.standing]),
      uncovered: entry.uses.filter(use => !own.some(row => matches(use, row))).length + unlisted };
  });
  if (!chosen.some(row => row.rows.length || row.uncovered)) return null;
  const refs: EvidenceItem[] = [], taken = chosen.map(() => [] as number[]);
  const take = (at: number, row: EvidenceItem) => {
    let index = refs.indexOf(row);
    if (index === -1) { if (refs.length >= DIRECTOR_ANSWER_EVIDENCE_MAX) return; index = refs.push(row) - 1; }
    if (!taken[at].includes(index)) taken[at].push(index);
  };
  const share = Math.max(1, Math.floor(DIRECTOR_ANSWER_EVIDENCE_MAX / Math.max(1, chosen.length)));
  chosen.forEach((row, at) => row.rows.slice(0, share).forEach(entry => take(at, entry)));
  chosen.forEach((row, at) => row.rows.slice(share).forEach(entry => take(at, entry)));
  return { version: 1, schema: EVIDENCE_SCHEMA, scope, awareness: awareness.sha256,
    aspects: chosen.map((row, at) => ({ aspect: row.entry.aspect, refs: taken[at], omitted: row.rows.length - taken[at].length, uncovered: row.uncovered, unread: !!row.entry.unread })),
    refs: refs.map(row => ({ entity: row.entity, kind: row.kind, standing: row.standing, origin: row.origin, actor: row.actor, source: row.source })) };
}

/** Each cited ref's canonical evidence id, in order. */
export function directorEvidenceRefIds(evidence: Pick<DirectorReadingEvidence, "scope" | "refs">): string[] {
  return evidence.refs.map(row => evidenceId({ scope: evidence.scope, entity: row.entity, kind: row.kind, source: row.source }));
}

/* ── the cited records in the artist's words (the reply's "Sources and timing") ─────────────────────────────────── */

const ASPECT_WORDS: Readonly<Record<string, string>> = { correction: "The correction", running: "What is running", versions: "Versions and decisions",
  verdicts: "Your verdicts", generated: "What was made", continuity: "The Shots in order", film: "How the film is set up", steps: "The steps left",
  decisions: "Decisions recalled from their records", passes: "Planning passes", takes: "The Shots' take histories", review: "The movie quality review",
  latest: "The latest recorded work" };
const ACTOR_WORDS: Readonly<Record<string, string>> = { agent: "the simulated filmmaker", autopilot: "the retired autopilot", import: "an import" };
/** What a cited record is, in plain words: its stage and version, the story draft, the film's jobs, the machine. */
function entityWords(ref: DirectorEvidenceRef): string {
  const { kind, id, version } = ref.entity, v = version === null ? "" : ` version ${version}`;
  switch (kind) {
    case E.planning: { const at = id.indexOf(":"), stage = at === -1 ? id : id.slice(0, at), key = at === -1 ? "" : id.slice(at + 1);
      return `${planningStageName(stage)}${key ? ` (${key})` : ""}${v}`; }
    case E.planningStage: return planningStageName(id);
    case E.story: return version === null ? "The story's adoption" : `Story draft ${version}`;
    case E.storyHistory: return "Earlier story drafts";
    case E.projectJobs: return "This film's jobs";
    case E.job: return `Job ${id}`;
    case E.machine: return "This machine's job ledger and planning queue";
    case E.hold: return id === "passes-held" ? "A hold on planning passes" : "A render waiting for the planner";
    case E.planner: return "The 35B planner model";
    case E.verdicts: return "Verdicts on the current stills and clips";
    case E.verdictsByAgent: return "The simulated filmmaker's verdicts";
    case E.board: return "The board's approval";
    case E.media: return id === "stills" ? "Opening stills made" : "Clips made";
    case E.instructions: return id === "still-directions" ? "Saved opening instructions" : "Saved motion instructions";
    case E.shotDecision: { const part = id.slice(id.lastIndexOf(":") + 1);
      return `A Shot's ${part === "still" ? "current still" : part === "clip" ? "current clip" : part === "still-direction" ? "opening instruction" : part === "motion-instruction" ? "motion instruction" : "motion preview"}`; }
    case E.film: return "The film's Shots, scenes and target length";
    case E.cut: return version === null ? "The cut" : `The Editor's cut, revision ${version}`;
    case E.completion: return "Whether the film is marked complete";
    case E.brief: return "Your brief";
    case E.artistTurn: return "Your starting idea";
    case E.step: return "The film's current step";
    case E.catalogue: return `The catalogue (${id.replace(/^[a-z]+:/, "")})`;
    case E.pixels: return "Pictures someone recorded looking at";
    case E.reads: return "Records that failed to read";
    case E.reading: return `Not read this turn: ${id}`;
    case E.planningPass: return `A planning pass (job ${id.slice(0, 8)})`;
    case E.take: return "A Shot's take history";
    case E.qualityReview: return "The movie quality review";
    case E.conversationRow: return "A saved conversation row";
    default: return `${kind} ${id}${v}`;
  }
}
/** How it stands, and who it is by, as its owner recorded it; nothing is said that the record does not hold. */
function standingWords(ref: DirectorEvidenceRef): string {
  const by = ref.origin === "human" ? "you" : ref.origin === "model" ? "the Director's model" : ref.actor ? ACTOR_WORDS[ref.actor] ?? ref.actor : null;
  if (ref.standing === "unread") return "not read this turn";
  if (ref.standing === "missing") return "read; none is recorded";
  if (ref.standing === "unverified") return "not verified";
  if (ref.standing === "conflicting") return "its records disagree; unresolved";
  if (ref.kind === "decision") {
    const verb = ref.entity.kind === E.story ? "adopted" : ref.entity.kind === E.board ? "approved" : ref.entity.kind === E.verdicts || ref.entity.kind === E.verdictsByAgent || ref.entity.kind === E.shotDecision ? "recorded" : "accepted";
    const what = ref.standing === "superseded" ? "no longer counts" : ref.standing === "stale" ? `${verb}, out of date` : verb;
    return `${what}${by ? `, by ${by}` : ref.standing === "superseded" ? "" : ", who decided is not recorded"}`;
  }
  if (ref.kind === "proposal") return `${ref.standing === "superseded" ? "earlier draft, not adopted" : ref.standing === "stale" ? "draft, out of date" : "draft, not accepted"}${by ? `, written by ${by}` : ""}`;
  if (ref.kind === "intent") return `intent${by ? `, from ${by}` : ""}, not the film's state`;
  if (ref.standing === "superseded") return "replaced";
  if (ref.kind === "execution") return "run record";
  return "as recorded";
}
export interface DirectorReadingEvidenceLine { readonly label: string; readonly source: string }
/** The cited records, grouped by the aspect that used them, in plain words; each with its owner, revision and sha. */
export function directorReadingEvidenceLines(evidence: DirectorReadingEvidence | null | undefined): { readonly aspect: string; readonly lines: readonly DirectorReadingEvidenceLine[]; readonly note: string | null }[] {
  if (!evidence || evidence.version !== 1 || !Array.isArray(evidence.aspects) || !Array.isArray(evidence.refs)) return [];
  const refs: readonly DirectorEvidenceRef[] = evidence.refs, aspects: DirectorReadingEvidence["aspects"] = evidence.aspects;
  return aspects.map(row => {
    const lines = (Array.isArray(row.refs) ? row.refs : []).flatMap((index: number) => { const ref = refs[index]; return ref ? [{ label: `${entityWords(ref)} · ${standingWords(ref)}`,
      source: `${ref.source.owner} ${ref.source.ref}${ref.source.revision === null ? "" : `@${ref.source.revision}`} · ${ref.source.sha256 ? `sha ${ref.source.sha256.slice(0, 12)}` : "no sha recorded"}` }] : []; });
    const notes = [row.unread ? "Its records were not read this turn." : "", row.omitted ? `${row.omitted} more record${row.omitted === 1 ? "" : "s"} not listed here.` : "",
      row.uncovered ? `${row.uncovered} record${row.uncovered === 1 ? "" : "s"} it read ${row.uncovered === 1 ? "is" : "are"} not in this turn's captured state.` : ""].filter(Boolean);
    return { aspect: ASPECT_WORDS[row.aspect] ?? row.aspect, lines, note: notes.length ? notes.join(" ") : null };
  });
}
