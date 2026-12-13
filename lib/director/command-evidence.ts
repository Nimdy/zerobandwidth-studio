import "server-only";
/**
 * THE REMAINING COMMAND FAMILIES' RECORDS AS STUDIO EVIDENCE (S1 boundary completion pass, 2026-11-27).
 *
 * A pure projection of reads the route makes after a command (the project, its conversation reading and, when the
 * owner's result names them, a Run, a created film, a library location or a quality review) into the kernel's
 * `EvidenceItem`s, like `evidence-view.ts` does for the planning, story and Editor owners. Nothing here reads a store.
 *
 * FACT-KEYED ENTITIES. Each item's entity id names the recorded fact itself ("shot-3:<sha>:approved", "<board>:all",
 * "<shot>:<direction revision>"), so a statement about the fact the OWNER RESULT reports is supported only when the
 * reread records hold that very fact: a different verdict, revision, export or allowance is `no-entity`, and the
 * statement is dropped with that reason (`turn-outcome-commands.ts`). A read that failed is one unread item.
 *
 * Also here: the refusal digest's family components (`directorCommandRefusalDigest`), the writes a command family can
 * make outside the records sha, so a partial write followed by a throw is never read as "saved nothing".
 */
import { evidenceItem, evidenceSha, evidenceTime, type EvidenceItem, type EvidenceItemInput, type EvidenceOrigin } from "@/lib/studio/kernel/evidence";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";
import { projectTimelineEditExpected } from "@/lib/projects/timeline-edit-authority";
import { directorEvidenceScope } from "./evidence-view";
import { directorBoardProductionPanelSha } from "./board-production-commands";
import { DIRECTOR_COMMAND_RECORDS, DIRECTOR_FILM_RECORDS, DIRECTOR_LOCATION_RECORDS, DIRECTOR_QUALITY_REVIEW_RECORDS, DIRECTOR_RECEIPT_RECORDS, DIRECTOR_RUN_RECORDS } from "./turn-outcome-commands";
import type { DirectorConversationSnapshot } from "./conversation-types";
import type { DirectorQualityReviewReading } from "./quality-review-types";
import { directorQualityIncompleteHeadline, directorQualityInspectedFrames } from "./quality-review-stop";
import type { ComfyRef, Project } from "@/lib/projects/types";
import type { JobRecord } from "@/lib/projects/gpu-job-store";

export const directorRefKey = (ref: ComfyRef | null | undefined) => ref ? `${ref.type}/${ref.subfolder ?? ""}/${ref.filename}` : "";
/** A GPU ledger status in the contract's words. */
export function directorRunStatus(status: string): string {
  return status === "succeeded" ? "completed" : status === "failed" ? "failed" : status === "stopped" ? "cancelled" : status === "running" ? "running" : "queued";
}
/** A quality review's status in the contract's words: a finished review (complete or inconclusive) is completed. */
export const directorQualityReviewStatus = (status: string) => status === "complete" || status === "inconclusive" ? "completed" : status === "failed" ? "failed" : status === "running" ? "running" : "queued";
/** A sha over a record as JSON (undefined fields dropped, as stored). */
const jsonSha = (value: unknown) => planningSha(planningJsonValue(JSON.parse(JSON.stringify(value ?? null))));
const decisionOrigin = (actor: string | null | undefined): EvidenceOrigin => actor === "human" || actor === "artist" ? "human" : "system";

export interface DirectorCommandRereadInput {
  readonly projectId: string;
  /** The project read again after the command; null when the read failed. */
  readonly project: Project | null;
  /** The conversation read again from that project (`readDirectorConversation`); null when the read failed. */
  readonly reread: DirectorConversationSnapshot | null;
  /** Runs the owner's result names, each read by id after the command (`readJobByIdReadOnly`); `error` when that read failed. */
  readonly runs?: readonly { readonly id: string; readonly job: JobRecord | null; readonly error: string | null }[];
  /** A film the command created, read by its id after the command. */
  readonly created?: { readonly id: string; readonly project: Project | null; readonly read: boolean } | null;
  /** A library location the command named, read by id after the command. */
  readonly location?: { readonly id: string; readonly name: string | null; readonly read: boolean } | null;
  /** The quality review a command requested, read again by its request id. */
  readonly qualityReview?: { readonly read: boolean; readonly reading: DirectorQualityReviewReading | null } | null;
  /**
   * A replayed clip decision's Run receipt, read again after the owner (P2): its human-verdict events in order, or
   * `read: false` when the read failed. Each event's request key is an item, current when it is the latest, superseded
   * otherwise; the latest is also the current decision.
   */
  readonly verdictReceipt?: { readonly runId: string; readonly shotIndex: number | null; readonly read: boolean;
    readonly events: readonly { readonly eventId: string; readonly eventKey: string; readonly verdict: string; readonly actor: string; readonly recordedAt: string; readonly artifactSha256: string | null }[] } | null;
}

/**
 * A command's evidence, from the reads after it: the project's records (verdicts, allowances, the cut, saved
 * instructions, film settings, the Board, assets and character references), every Run the result names, a created film,
 * a library location and a requested quality review. Each read that failed is an unread item, and nothing under it is
 * invented.
 */
export function directorCommandEvidence(input: DirectorCommandRereadInput): EvidenceItem[] {
  const scope = directorEvidenceScope(input.projectId), out: EvidenceItem[] = [];
  const project = input.project && input.project.id === input.projectId ? input.project : null;
  const reread = input.reread, retrieval = reread?.state.retrieval, readAt = evidenceTime(retrieval?.observedAt ?? null);
  const push = (fields: Omit<EvidenceItemInput, "scope">) => { out.push(evidenceItem({ scope, readAt, ...fields })); };
  const src = (owner: string, ref: string, sha: unknown = null) => ({ owner, ref, revision: null, sha256: evidenceSha(sha) });
  const read = !!project && !!reread && !!retrieval && retrieval.projectId === input.projectId;
  push({ entity: { kind: DIRECTOR_COMMAND_RECORDS, id: input.projectId, version: null }, kind: "state", standing: read ? "current" : "unread", origin: "system",
    source: src("director_state_retrieval", input.projectId, retrieval?.recordsSha), payload: { error: read ? null : "The project's records could not be read again." } });
  if (read && project && retrieval) {
    /* Verdicts on the exact current bytes (the receipt's latest human-verdict event, bound by the retrieval). */
    for (const shot of retrieval.shots) for (const [stage, media] of [["image", shot.still], ["clip", shot.clip]] as const) {
      const verdict = media?.verdict;
      if (!verdict || !media?.receiptBound) continue;
      push({ entity: { kind: `${stage}-verdict`, id: `${shot.shotId}:${verdict.artifactSha256}:${verdict.verdict}`, version: null }, kind: "decision", standing: "current",
        origin: decisionOrigin(verdict.actor), actor: verdict.actor === "human" ? "artist" : verdict.actor, effectiveAt: evidenceTime(verdict.recordedAt),
        source: src("generation_receipt:human-verdict", verdict.eventId, verdict.artifactSha256), payload: { shot: shot.index, verdict: verdict.verdict } });
      push({ entity: { kind: `${stage}-verdict-event`, id: `${verdict.eventId}:${verdict.actor}`, version: null }, kind: "state", standing: "current", origin: "system",
        actor: verdict.actor, source: src("generation_receipt:human-verdict:actor", verdict.eventId), payload: { shot: shot.index, verdict: verdict.verdict } });
    }
    /* Generation allowances (proofs, assets, production stills and clips), as their owners account them now. */
    for (const grant of retrieval.budgets) push({ entity: { kind: "allowance", id: grant.authorizationId, version: null }, kind: "state", standing: "current", origin: "system",
      source: src(`allowance:${grant.scope}`, grant.authorizationId, grant.authorizationSha), payload: { scope: grant.scope, status: grant.status, max: grant.effectiveMaxNewRuns,
        used: grant.usedRuns, remaining: grant.remainingNewRuns, targets: grant.targets.length } });
    /* The saved cut: its edit identity (the timeline owner's own CAS value), each take's frames, and the saved master export. */
    try {
      push({ entity: { kind: "cut", id: projectTimelineEditExpected(project), version: null }, kind: "state", standing: "current", origin: "system",
        source: src("project.timeline-edit", input.projectId), payload: { enabled: !!project.timelineEditMode } });
    } catch { /* an unreadable edit identity holds no cut fact */ }
    for (const shot of project.shots) {
      if (shot.clipEdit) push({ entity: { kind: "cut-take", id: `${shot.id}:${shot.clipEdit.inFrame}:${shot.clipEdit.outFrame}:${shot.clipEdit.holdFrames}`, version: null }, kind: "state",
        standing: "current", origin: "system", source: src("project.shots:clipEdit", shot.id), payload: { shot: shot.index, inFrame: shot.clipEdit.inFrame, outFrame: shot.clipEdit.outFrame } });
      if (shot.stillDirection?.revision) push({ entity: { kind: "still-direction", id: `${shot.id}:${shot.stillDirection.revision}`, version: null }, kind: "state", standing: "current",
        origin: "system", source: src("project.shots:stillDirection", shot.id), payload: { shot: shot.index } });
      if (shot.promptAuthorship) push({ entity: { kind: "motion-instruction", id: `${shot.id}:${shot.promptAuthorship.candidateId}`, version: null }, kind: "state", standing: "current",
        origin: "system", source: src("project.shots:promptAuthorship", shot.id, shot.promptAuthorship.candidateSha256), payload: { shot: shot.index } });
    }
    const master = project.finalCut;
    if (master?.ref) {
      const ends = master.timeline?.map(row => row.start + row.seconds).filter(value => Number.isFinite(value) && value >= 0) ?? [];
      push({ entity: { kind: "cut-export", id: directorRefKey(master.ref), version: null }, kind: "execution", standing: "current", origin: "system", effectiveAt: evidenceTime(master.createdAt),
        source: src("project.finalCut", directorRefKey(master.ref)), payload: { status: "completed", clipCount: master.clipCount, seconds: ends.length ? Math.max(...ends) : null } });
    }
    /* Film settings the intake writes. */
    push({ entity: { kind: "film-settings", id: `${project.targetDurationSeconds ?? "none"}:${project.castPolicy ?? "none"}:${project.directorCastsLibrary === false ? "off" : "on"}`, version: null },
      kind: "state", standing: "current", origin: "system", source: src("project.settings", input.projectId), payload: { seconds: project.targetDurationSeconds ?? null } });
    /* The Board: its approval, whether every panel has its production Shot, and each panel's exact words (by its sha). */
    const board = project.storyboardBoard;
    if (board) {
      if (board.approval) push({ entity: { kind: "board-approval", id: `${board.id}:${board.approval.contentSha256}`, version: null }, kind: "decision", standing: "current",
        origin: decisionOrigin(board.approval.decisionSource?.actor ?? (board.approval.by === "artist" ? "human" : board.approval.by)),
        actor: board.approval.decisionSource?.actor === "agent" ? "agent" : board.approval.by === "artist" ? "artist" : board.approval.by, effectiveAt: evidenceTime(board.approval.at),
        source: src("project.storyboardBoard:approval", board.id, board.approval.contentSha256), payload: {} });
      const built = new Set(project.shots.map(shot => shot.storyboardPanelId).filter(Boolean));
      const every = board.panels.length > 0 && board.panels.every(panel => built.has(panel.id));
      push({ entity: { kind: "board-built", id: `${board.id}:${every ? "all" : "partial"}`, version: null }, kind: "state", standing: "current", origin: "system",
        source: src("project.shots:storyboardPanelId", board.id), payload: { panels: board.panels.length, shots: project.shots.filter(shot => shot.storyboardPanelId && board.panels.some(panel => panel.id === shot.storyboardPanelId)).length } });
      for (const panel of board.panels) push({ entity: { kind: "board-panel", id: `${panel.id}:${directorBoardProductionPanelSha(panel)}`, version: null }, kind: "state", standing: "current",
        origin: "system", source: src("project.storyboardBoard:panel", panel.id), payload: { number: panel.order + 1 } });
    }
    /* The asset phase, each card's pick and official record, and each variant's pick, official record and drawn candidates. */
    const assets = reread?.state.assets;
    if (assets && !assets.error) {
      if (assets.phaseId) push({ entity: { kind: "asset-phase", id: assets.phaseId, version: null }, kind: "state", standing: "current", origin: "system",
        source: src("director_asset_phase", assets.phaseId), payload: { cards: assets.cards.length, variants: assets.variants?.length ?? 0 } });
      for (const card of assets.cards) {
        if (card.selectedConceptId) push({ entity: { kind: "asset-pick", id: `${card.cardId}:${card.selectedConceptId}`, version: null }, kind: "state", standing: "current",
          origin: "system", source: src("director_asset_pick", card.cardId), payload: { name: card.name } });
        if (card.officialId) push({ entity: { kind: "asset-official", id: `${card.cardId}:${card.officialId}`, version: null }, kind: "state", standing: "current",
          origin: "system", source: src("canvas:official", card.officialId), payload: { name: card.name, kind: card.kind } });
      }
      for (const variant of assets.variants ?? []) {
        if (variant.selectedRunId) push({ entity: { kind: "variant-pick", id: `${variant.variantId}:${variant.selectedRunId}`, version: null }, kind: "state", standing: "current",
          origin: "system", source: src("director_asset_variant_pick", variant.variantId), payload: { name: variant.name } });
        if (variant.officialId) push({ entity: { kind: "variant-official", id: `${variant.variantId}:${variant.officialId}`, version: null }, kind: "state", standing: "current",
          origin: "system", source: src("canvas:official", variant.officialId), payload: { name: variant.name } });
        const drawn = variant.candidates.filter(row => row.runId).length;
        if (drawn) push({ entity: { kind: "variant-runs", id: variant.variantId, version: null }, kind: "state", standing: "current", origin: "system",
          source: src("director_asset_variant_runs", variant.variantId), payload: { name: variant.name, runs: drawn } });
      }
    }
    /* Each character's managed reference views: an adopted view, a reviewed output (by its verdict), a reused source. */
    const references = reread?.state.characterReferences;
    if (references && !references.error) for (const person of references.characters) for (const view of person.views) {
      const id = `${person.characterId}:${view.targetView}`;
      if (view.adopted) push({ entity: { kind: "reference-adopted", id, version: null }, kind: "decision", standing: "current", origin: decisionOrigin(view.actor ?? "human"),
        actor: view.actor === "agent" ? "agent" : "artist", source: src("character_reference:adoption", id), payload: { name: person.name } });
      if (view.output?.review) push({ entity: { kind: "reference-review", id: `${id}:${view.output.review.verdict}`, version: null }, kind: "decision", standing: "current",
        origin: decisionOrigin(view.actor ?? "human"), actor: view.actor === "agent" ? "agent" : "artist", source: src("character_reference:review", id), payload: { name: person.name } });
      if (view.reusedSource) push({ entity: { kind: "reference-reuse", id, version: null }, kind: "state", standing: "current", origin: "system",
        source: src("character_reference:reuse", id), payload: { name: person.name } });
    }
  }
  /* Runs the result names, from the GPU ledger by id: a Run this project does not own is missing; a failed read is unread. */
  for (const run of input.runs ?? []) {
    if (run.error) { push({ entity: { kind: DIRECTOR_RUN_RECORDS, id: input.projectId, version: null }, kind: "state", standing: "unread", origin: "system",
      source: src("cockpit_jobs", run.id), payload: { error: run.error } }); continue; }
    const job = run.job && run.job.id === run.id && run.job.projectId === input.projectId ? run.job : null;
    push({ entity: { kind: "run", id: run.id, version: null }, kind: "execution", standing: job ? "current" : "missing", origin: "system", effectiveAt: evidenceTime(job?.updatedAt),
      source: src("cockpit_jobs", run.id), payload: job ? { status: directorRunStatus(job.status), stage: job.stage ?? job.resourceType ?? null } : {} });
  }
  if (input.created) {
    const film = input.created.project && input.created.project.id === input.created.id ? input.created.project : null;
    if (!input.created.read) push({ entity: { kind: DIRECTOR_FILM_RECORDS, id: input.projectId, version: null }, kind: "state", standing: "unread", origin: "system", source: src("projects", input.created.id) });
    else push({ entity: { kind: "film", id: input.created.id, version: null }, kind: "state", standing: film ? "current" : "missing", origin: "system",
      source: src("projects", input.created.id), payload: film ? { name: film.name, seconds: film.targetDurationSeconds ?? null } : {} });
  }
  if (input.location) {
    if (!input.location.read) push({ entity: { kind: DIRECTOR_LOCATION_RECORDS, id: input.projectId, version: null }, kind: "state", standing: "unread", origin: "system", source: src("canvas:locations", input.location.id) });
    else push({ entity: { kind: "location", id: input.location.id, version: null }, kind: "state", standing: input.location.name !== null ? "current" : "missing", origin: "system",
      source: src("canvas:locations", input.location.id), payload: input.location.name !== null ? { name: input.location.name } : {} });
  }
  if (input.verdictReceipt) {
    const receipt = input.verdictReceipt, latest = receipt.events.at(-1);
    if (!receipt.read) push({ entity: { kind: DIRECTOR_RECEIPT_RECORDS, id: input.projectId, version: null }, kind: "state", standing: "unread", origin: "system",
      source: src("generation_receipt:human-verdict", receipt.runId), payload: { error: "The Run's receipt could not be read again." } });
    else for (const event of receipt.events) {
      const payload = { shot: receipt.shotIndex, verdict: event.verdict, actor: event.actor, recordedAt: event.recordedAt };
      const fields = { kind: "decision" as const, origin: decisionOrigin(event.actor), actor: event.actor === "human" ? "artist" : event.actor, effectiveAt: evidenceTime(event.recordedAt),
        source: src("generation_receipt:human-verdict", event.eventId, event.artifactSha256), payload };
      push({ entity: { kind: "clip-verdict-request", id: `${event.eventKey}:${event.verdict}`, version: null }, standing: event === latest ? "current" : "superseded", ...fields });
      if (event === latest) push({ entity: { kind: "clip-verdict-request-current", id: `${event.eventId}:${event.verdict}`, version: null }, standing: "current", ...fields });
    }
  }
  if (input.qualityReview) {
    const reading = input.qualityReview.reading;
    if (!input.qualityReview.read) push({ entity: { kind: DIRECTOR_QUALITY_REVIEW_RECORDS, id: input.projectId, version: null }, kind: "state", standing: "unread", origin: "system",
      source: src("director_quality_review", input.projectId) });
    else if (reading) push({ entity: { kind: "quality-review", id: reading.requestId, version: null }, kind: "execution", standing: "current", origin: "system",
      effectiveAt: evidenceTime(reading.completedAt ?? reading.requestedAt), source: src("director_quality_review", reading.requestId, reading.sourceSha),
      payload: { status: directorQualityReviewStatus(reading.status), scope: reading.scope, findings: reading.report?.findings.length ?? null, frames: reading.report ? directorQualityInspectedFrames(reading.report).length : null,
        ...(directorQualityIncompleteHeadline(reading.report) ? { incomplete: true } : {}) } });
  }
  return out;
}

/* ── what a refused command may have written outside the records sha ────────────────────────────────────────────── */

/** The family's writes outside `recordsSha` and the base refusal digest, read on each side of the command. Null when a component was not read. */
export interface DirectorCommandWrites {
  /** The project record itself (Board, asset cards, timeline, settings, saved instructions, verdict caches). */
  readonly project?: Project | null;
  /** The project's GPU ledger rows in any status, with their status (a Run admitted and refused, or stopped). */
  readonly runs?: readonly { readonly id: string; readonly status: string; readonly updatedAt: string }[] | null;
  /** The Canvas library change marker (characters and locations): a created location or official record. */
  readonly library?: string | null;
  /** The asset reading and the character-reference reading (phases, picks, links, reviews, adoptions). */
  readonly assets?: unknown;
  readonly characterReferences?: unknown;
  /** The latest quality review request (id and status). */
  readonly qualityReview?: unknown;
  /** The ids of every project (a created film). */
  readonly projects?: readonly string[] | null;
}
/**
 * The family components of the refusal digest, in one sha with the base digest (`directorRefusalDigest`). Null when the
 * base or any named component was not read, so the comparison says the change could not be confirmed.
 */
export function directorCommandRefusalDigest(base: string | null, writes: DirectorCommandWrites): string | null {
  if (!base) return null;
  const parts: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(writes)) {
    if (value === null) return null;
    if (value === undefined) continue;
    parts[key] = jsonSha(value);
  }
  return planningSha(planningJsonValue({ schema: "director-command-refusal-digest-v1", base, parts }));
}
