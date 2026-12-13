/**
 * WHAT A STORED DIRECTOR TURN RECORDS, AS TRACE EVENTS (`director-turn-trace-v1`, basis "recorded"/"derived").
 *
 * The assistant message a turn wrote already carries the application's own record of it: the reading (mode, sources,
 * timings, validation, removed sentences by kind), the provenance (path and its rule, the question route, the model and
 * why, the context's identity, latency, tokens, delivery and the check that withheld it), the awareness binding, the
 * evidence a records answer cited, the outcome statements and any card it proposed or applied. This projection reads
 * those fields and nothing else: no store, no clock, no model. It is used twice:
 *   - for a turn written before live capture, it is the whole trace (`capture.source: "message-projection"`);
 *   - for a live turn, the recorder appends it at finish, after the observed events, so the stored facts sit beside the
 *     moments that were seen happening.
 * A field the message does not carry produces no event. Nothing is inferred from wording.
 *
 * Client-safe and pure.
 */
import type { DirectorConversationMessage } from "./conversation-types";
import {
  boundDirectorTraceData, boundDirectorTraceRefs, directorTraceUncaptured, DIRECTOR_TRACE_LABEL_MAX, DIRECTOR_TRACE_RULE_MAX, type DirectorTraceEvent, type DirectorTraceNodeId, type DirectorTraceRef, type DirectorTraceStatus,
  type DirectorTraceSummary, type DirectorTraceBasis,
} from "./turn-trace";

export interface DirectorTraceDraftEvent {
  readonly node: DirectorTraceNodeId;
  readonly kind: string;
  readonly status: DirectorTraceStatus;
  readonly basis: DirectorTraceBasis;
  readonly owner: string;
  readonly label: string;
  readonly rule?: string | null;
  readonly durationMs?: number | null;
  readonly refs?: readonly DirectorTraceRef[];
  readonly data?: Readonly<Record<string, unknown>>;
}

const ROUTE = "app/api/projects/[projectId]/director/route.ts";
const sum = (values: readonly (number | null | undefined)[]) => values.reduce<number>((total, value) => total + (typeof value === "number" ? value : 0), 0);

/** Which card a message carries, as the proposal or action it records. */
const CARDS: readonly { readonly key: string; readonly node: DirectorTraceNodeId; readonly label: string; readonly status: DirectorTraceStatus }[] = [
  { key: "editSequenceReview", node: "proposal", label: "An Editor proposal was shown for review; nothing was applied.", status: "ok" },
  { key: "editSequenceApplied", node: "execute", label: "The Editor applied a reviewed edit.", status: "ok" },
  { key: "currentEditReview", node: "proposal", label: "The current edit was shown again for review.", status: "info" },
  { key: "cutReview", node: "proposal", label: "A cut was shown for review.", status: "ok" },
  { key: "cutExport", node: "execute", label: "A cut export was recorded.", status: "ok" },
  { key: "multishotTake", node: "proposal", label: "Shots were offered as one take on the Editor's card; only its press queues the take.", status: "ok" },
  { key: "stillDirectionReview", node: "proposal", label: "A still direction was shown for review.", status: "ok" },
  { key: "boardProductionReview", node: "proposal", label: "A board production card was shown for review.", status: "ok" },
  { key: "boardPictureEditReview", node: "proposal", label: "A board picture edit was shown for review.", status: "ok" },
  { key: "characterReference", node: "proposal", label: "A character reference preview was shown.", status: "ok" },
  { key: "motionCandidate", node: "proposal", label: "A motion candidate was issued for review.", status: "ok" },
  { key: "motionTestProposal", node: "proposal", label: "A motion test was proposed.", status: "ok" },
  { key: "story", node: "proposal", label: "A story draft was proposed.", status: "ok" },
  { key: "storyDecision", node: "consent", label: "A story decision was recorded.", status: "ok" },
  { key: "decision", node: "proposal", label: "A decision question was put to the artist.", status: "ok" },
  { key: "qualityReview", node: "execute", label: "A quality review was recorded.", status: "ok" },
];

export interface DirectorTurnProjection {
  readonly events: readonly DirectorTraceDraftEvent[];
  readonly summary: DirectorTraceSummary;
}

/** The branch name for the summary, from what the message records. */
function branchOf(assistant: DirectorConversationMessage | null): string {
  const conversation = assistant?.conversation;
  if (!assistant) return "no-reply";
  const card = CARDS.find(row => conversation && (conversation as Record<string, unknown>)[row.key] !== undefined);
  if (card) return `${card.node}:${card.key}`;
  const reading = conversation?.reading;
  if (reading?.answeredFrom === "records") return "records";
  if (reading?.answeredFrom === "fixed") return "fixed";
  if (reading?.answeredFrom === "command") return "command";
  if (conversation?.outcome?.changed) return "command";
  if (reading?.provenance?.path) return reading.provenance.path === "first-conversation" ? "first-reply" : reading.provenance.path === "general" ? "reply" : reading.provenance.path;
  if (assistant.report) return "rundown";
  if (assistant.runSettingsEvidence) return "run-settings";
  return conversation?.kind ?? "reply";
}

/**
 * THE RECORDED EVENTS OF ONE TURN: the user message (if any) and the assistant message it got (if any). Ordered as the
 * route runs: intake, route, owner, records, awareness, evidence, context, model routing, inference, checks, freshness,
 * proposal/consent/execution, outcome, delivery.
 */
export function directorTurnProjection(user: DirectorConversationMessage | null, assistant: DirectorConversationMessage | null): DirectorTurnProjection {
  const events: DirectorTraceDraftEvent[] = [];
  const add = (event: DirectorTraceDraftEvent) => events.push(event);
  const conversation = assistant?.conversation, reading = conversation?.reading, provenance = reading?.provenance;

  if (user) add({ node: "intake", kind: "intake.message", status: "ok", basis: "recorded", owner: "lib/projects/director.ts",
    label: `The artist's turn was recorded${user.shotLabel ? ` on ${user.shotLabel}` : ""}.`,
    refs: [{ kind: "message", id: user.id, label: "artist turn" }],
    data: { chars: user.text.length, source: user.conversation?.source ?? null, startingIdea: user.conversation?.startingIdea ?? null, shotId: user.shotId } });

  const route = provenance?.route;
  if (route) add({ node: "route", kind: "route.decided", status: route.abstain ? "ambiguous" : "ok", basis: "recorded", owner: "lib/director/question-route.ts",
    label: `The question route read ${route.labels.length ? route.labels.join(", ") : "no label"} and chose ${route.answer}.`, rule: route.why, durationMs: route.ms,
    data: { version: route.version, decision: route.decision, answer: route.answer, labels: route.labels, act: route.act, confidence: route.confidence, margin: route.margin,
      stage: route.stage, abstain: route.abstain, anchored: route.anchored, disposition: route.disposition ?? null, classifier: "none (deterministic)" } });

  const branch = branchOf(assistant);
  if (assistant) {
    const path = provenance?.path ?? null;
    add({ node: "owner", kind: "owner.selected", status: reading?.status === "failed" ? "failed" : "ok", basis: "recorded", owner: ROUTE,
      label: path ? `The ${path} path wrote this reply.` : `The ${branch} branch answered.`, rule: provenance?.why ?? null,
      data: { branch, path, answeredFrom: reading?.answeredFrom ?? null, mode: reading?.mode ?? null, kind: conversation?.kind ?? null, action: assistant.action ?? null } });
  }

  const aspects = provenance?.aspects;
  if (aspects) add({ node: "records", kind: "records.aspects", status: aspects.unread?.length ? "unavailable" : aspects.declined ? "skipped" : "ok", basis: "recorded",
    owner: "lib/director/records-answer.ts",
    label: `Records question: asked ${aspects.asked.join(", ") || "nothing"}; answered ${aspects.answered.join(", ") || "nothing"}${aspects.declined ? `; declined: ${aspects.declined}` : ""}.`,
    rule: aspects.declined, data: { asked: aspects.asked, answered: aspects.answered, declined: aspects.declined, unread: aspects.unread ?? [] } });

  if (reading?.sources?.length) add({ node: "records", kind: "records.sources", status: "info", basis: "recorded", owner: "lib/director/project-conversation-server.ts",
    label: `${reading.sources.length} record${reading.sources.length === 1 ? "" : "s"} listed as this reply's sources.`,
    refs: reading.sources.map(row => ({ kind: row.kind, id: row.id, version: row.version ?? null, label: row.label })) });

  if (reading?.awareness) add({ node: "awareness", kind: "awareness.bound", status: "info", basis: "recorded", owner: "lib/director/awareness.ts",
    label: "The turn's awareness snapshot was recorded by its sha.", refs: [{ kind: "director-awareness", id: reading.awareness.sha256, sha: reading.awareness.sha256, label: reading.awareness.version }],
    data: { stateSourceSha: reading.awareness.stateSourceSha } });

  const evidence = reading?.evidence;
  if (evidence) add({ node: "decisions", kind: "evidence.cited", status: evidence.aspects.some(row => row.unread) ? "unavailable" : "ok", basis: "recorded", owner: "lib/director/evidence-view.ts",
    label: `${evidence.refs.length} evidence item${evidence.refs.length === 1 ? "" : "s"} cited across ${evidence.aspects.length} aspect${evidence.aspects.length === 1 ? "" : "s"}.`,
    refs: evidence.refs.map(ref => ({ kind: ref.entity.kind, id: ref.entity.id, version: ref.entity.version ?? null, sha: ref.source.sha256 ?? null, standing: ref.standing, origin: ref.origin,
      label: `${ref.source.owner}${ref.actor ? ` · ${ref.actor}` : ""}` })),
    data: { awareness: evidence.awareness, omitted: sum(evidence.aspects.map(row => row.omitted)), uncovered: sum(evidence.aspects.map(row => row.uncovered)),
      unreadAspects: evidence.aspects.filter(row => row.unread).map(row => row.aspect) } });

  const context = provenance?.context;
  if (context && provenance?.model) {
    const omitted = (context.sections ?? []).filter(row => row.status === "shortened" || row.status === "omitted");
    add({ node: "context", kind: "context.packed", status: omitted.length ? "changed" : "ok", basis: "recorded", owner: "lib/director/context-pack.ts",
      label: `The model was given ${context.records.length} record${context.records.length === 1 ? "" : "s"}${context.sections ? ` in ${context.sections.length} sections` : ""}${omitted.length ? `; ${omitted.length} cut or left out at the budget` : ""}.`,
      refs: context.records.map(row => ({ kind: row.kind, id: row.id, version: row.version ?? null, sha: row.contentSha ?? null })),
      data: { stateSourceSha: context.stateSourceSha, recordShas: context.records.map(row => (row.contentSha ?? "").slice(0, 12)).filter(Boolean),
        sections: (context.sections ?? []).map(row => `${row.id}:${row.status} ${row.shown}/${row.total} ~${row.tokens}t`), sectionsOmitted: omitted.length,
        omittedIds: omitted.map(row => row.id).join(", ") || null, counted: context.counted.map(row => `${row.kind}×${row.count}`) } });
  }

  const model = provenance?.model;
  if (model) {
    add({ node: "scheduler", kind: "model.selected", status: "ok", basis: "recorded", owner: "lib/director/model-routing.ts",
      label: `${model.role === "planner" ? "The planner model" : "The chat model"}${model.id ? ` (${model.id})` : ""} was chosen.`, rule: `${model.selection.rule}: ${model.selection.reason}`,
      data: { model: model.id, role: model.role, rule: model.selection.rule, basis: model.selection.basis ?? null, operation: provenance?.operation?.kind ?? null, maxTokens: provenance?.operation?.maxTokens ?? null } });
    for (const attempt of model.attempts ?? []) add({ node: "scheduler", kind: "model.attempt",
      status: attempt.outcome === "answered" ? "ok" : attempt.outcome === "gave-way" ? "skipped" : attempt.outcome === "stopped" ? "cancelled" : "failed", basis: "recorded",
      owner: "lib/director/model-routing.ts", label: `${attempt.role} model ${attempt.model ?? "(not reached)"}: ${attempt.outcome}${attempt.why ? ` — ${attempt.why}` : ""}.`,
      rule: attempt.cause ?? null, durationMs: attempt.callMs, data: { role: attempt.role, model: attempt.model, outcome: attempt.outcome, cause: attempt.cause ?? null, purpose: attempt.purpose ?? null } });
  }
  const latency = provenance?.latency;
  if (latency && reading?.modelInvoked) add({ node: "model", kind: "model.inference", status: reading.status === "failed" ? "failed" : "ok", basis: "recorded", owner: "lib/director/conversation-server.ts",
    label: `The model answered in ${latency.answerMs === null ? "an unrecorded time" : `${Math.round(latency.answerMs)} ms`}${latency.capacityWaitMs ? `, after ${Math.round(latency.capacityWaitMs)} ms waiting for capacity` : ""}.`,
    durationMs: latency.answerMs,
    data: { answerMs: latency.answerMs, firstWordMs: latency.firstWordMs, inferenceMs: latency.inferenceMs, capacityWaitMs: latency.capacityWaitMs ?? null,
      firstWordAfterWaitMs: latency.firstWordAfterWaitMs ?? null, promptTokens: provenance?.tokens?.prompt ?? null, answerPieces: provenance?.tokens?.answerPieces ?? null,
      reasoningTokens: provenance?.tokens?.reasoning ?? null, tokensBasis: "pack count (prompt) and streamed pieces (≈ tokens)", error: reading.error ?? null } });
  for (const [index, call] of (provenance?.calls ?? []).entries()) add({ node: "model", kind: "model.call",
    status: call.outcome === "accepted" ? "ok" : call.outcome === "failed" ? "failed" : call.outcome === "refused" ? "rejected" : "changed", basis: "recorded",
    owner: "lib/director/story-development-server.ts", label: `Call ${index + 1} (${call.purpose}): ${call.outcome}${call.why ? ` — ${call.why}` : ""}.`, durationMs: call.latency.callMs,
    data: { purpose: call.purpose, outcome: call.outcome, capacityWaitMs: call.latency.capacityWaitMs, promptTokens: call.tokens.prompt, answerPieces: call.tokens.answerPieces } });
  const deadline = reading?.answerDeadline;
  if (deadline) add({ node: "model", kind: "model.deadline", status: deadline.stoppedBy ? "cancelled" : "ok", basis: "recorded", owner: "lib/director/answer-deadline.ts",
    label: deadline.stoppedBy ? `The answer deadline stopped the call at "${deadline.stoppedBy}".` : "The call finished inside its answer deadline.",
    data: { firstWordMs: deadline.firstWordMs, quietMs: deadline.quietMs, writingMs: deadline.writingMs, stoppedBy: deadline.stoppedBy,
      boundFirstWordMs: deadline.bounds.firstWordMs, boundQuietMs: deadline.bounds.quietMs, boundWritingMs: deadline.bounds.writingMs, boundCapacityWaitMs: deadline.bounds.capacityWaitMs ?? null } });

  if (reading?.modelInvoked || reading?.removed?.length) {
    const removed = sum((reading?.removed ?? []).map(row => row.count));
    add({ node: "claims", kind: "claims.recorded", status: removed ? "changed" : "ok", basis: "recorded", owner: "lib/director/fact-claims.ts",
      label: removed ? `${removed} sentence${removed === 1 ? "" : "s"} of the model's reply were left out: ${(reading?.removed ?? []).map(row => `${row.kind} ×${row.count}`).join(", ")}.` : "No model sentence was left out.",
      data: { removed, kinds: (reading?.removed ?? []).map(row => `${row.kind}×${row.count}`).join(", ") || null } });
  }
  const renamed = provenance?.delivery?.renamed;
  if (renamed?.length) add({ node: "claims", kind: "claims.renamed", status: "changed", basis: "recorded", owner: "lib/director/plain-names.ts",
    label: `${renamed.length} internal name${renamed.length === 1 ? "" : "s"} shown in plain words.`, data: { names: renamed.map(row => `${row.name}→${row.label} ×${row.count}`) } });
  if (reading?.validation?.length) add({ node: "claims", kind: "claims.validation", status: "withheld", basis: "recorded", owner: "lib/director/conversation-server.ts",
    label: `${reading.validation.length} validation line${reading.validation.length === 1 ? "" : "s"} recorded on the reply.`, data: { lines: reading.validation } });

  const settled = provenance?.delivery?.settled ?? conversation?.operationalLead?.settled;
  if (settled) add({ node: "settle", kind: "settle.recorded", status: settled === "withheld" ? "withheld" : settled === "re-read" ? "changed" : "ok", basis: "recorded",
    owner: "lib/director/conversation-server.ts", label: settled === "kept" ? "The records it read were unchanged at delivery." : settled === "records-unchanged" ? "The records were unchanged; nothing to re-read."
      : settled === "re-read" ? "The records changed while it was written; the answer was re-read from the current records." : settled === "lead-kept" ? "The server's lead was kept; the records were unchanged."
      : "The records changed while it was written; the answer was withheld.", data: { settled } });

  if (conversation) for (const card of CARDS) if ((conversation as Record<string, unknown>)[card.key] !== undefined) add({ node: card.node, kind: `${card.node}.${card.key}`, status: card.status, basis: "recorded",
    owner: ROUTE, label: card.label, refs: assistant ? [{ kind: "message", id: assistant.id, label: card.key }] : undefined });

  const outcome = conversation?.outcome;
  if (outcome) add({ node: "outcome", kind: "outcome.recorded", status: outcome.unsupported.length ? "changed" : "ok", basis: "recorded", owner: "lib/director/turn-outcome.ts",
    label: outcome.statements.map(row => row.text).join(" ") || (outcome.changed ? "The turn recorded a change." : "The turn saved, accepted or started nothing."),
    refs: outcome.evidence.map(item => ({ kind: item.entity.kind, id: item.entity.id, version: item.entity.version ?? null, sha: item.source.sha256 ?? null, standing: item.standing, origin: item.origin })),
    data: { changed: outcome.changed, claims: outcome.statements.map(row => `${row.claim}:${row.subject.kind}${row.subject.version !== null ? ` v${row.subject.version}` : ""}`),
      unsupported: outcome.unsupported.length, unsupportedWhy: outcome.unsupported.map(row => `${row.claim}:${row.reason}`), reply: outcome.reply ?? null } });

  if (assistant) {
    const delivery = provenance?.delivery, delivered = delivery ? delivery.delivered : reading?.status === "failed" ? false : true;
    const lead = conversation?.operationalLead;
    const portions = lead ? ["server lead", reading?.modelInvoked ? "model text" : "server text"]
      : reading?.modelInvoked ? [(reading?.removed?.length ? "model text (trimmed) + server statement" : "model text")]
      : ["server text"];
    add({ node: "deliver", kind: "deliver.message", status: delivery && !delivery.delivered ? (reading?.status === "failed" ? "failed" : "withheld") : reading?.status === "failed" ? "failed" : "ok",
      basis: "recorded", owner: "lib/projects/director.ts",
      label: delivered ? `The reply was delivered (${portions.join(" + ")}).` : `The model's answer was not delivered${delivery?.withheldBy.length ? `: withheld by ${delivery.withheldBy.join(", ")}` : ""}.`,
      refs: [{ kind: "message", id: assistant.id, label: "assistant reply" }, ...(assistant.roomPassId ? [{ kind: "room-pass", id: assistant.roomPassId, label: "model calls (Room Pass)" }] : [])],
      data: { delivered, withheldBy: delivery?.withheldBy.join(", ") || null, stoppedBy: delivery?.stoppedBy ?? null, truncated: delivery?.truncated ?? null, chars: assistant.text.length,
        portions, leadWriter: lead?.writer ?? (lead ? "server" : null), error: reading?.error ?? null } });
  }

  const timings = reading?.timings;
  if (timings) {
    const known = Object.entries(timings).filter((entry): entry is [string, number] => typeof entry[1] === "number");
    if (known.length) add({ node: "intake", kind: "timing.recorded", status: "info", basis: "derived", owner: ROUTE,
      label: `${known.length} phase timings recorded on the reply.`, data: Object.fromEntries(known.slice(0, 24).map(([key, ms]) => [key, Math.round(ms * 10) / 10])) });
  }

  const summary: DirectorTraceSummary = {
    branch, path: provenance?.path ?? null, routeDecision: route?.decision ?? null, routeAnswer: route?.answer ?? null, answeredFrom: reading?.answeredFrom ?? null,
    model: provenance?.model?.id ?? null, modelInvoked: reading ? reading.modelInvoked : null,
    delivered: assistant ? (provenance?.delivery ? provenance.delivery.delivered : reading?.status !== "failed") : null,
    withheldBy: provenance?.delivery?.withheldBy ?? [], removed: sum((reading?.removed ?? []).map(row => row.count)),
    changed: outcome ? outcome.changed : null, httpStatus: null, error: reading?.error ?? null,
  };
  return { events, summary };
}

const withUncaptured = (draft: DirectorTraceDraftEvent) => {
  const uncaptured = directorTraceUncaptured({ data: draft.data, refs: draft.refs, label: draft.label, rule: draft.rule === undefined || draft.rule === null ? null : String(draft.rule) });
  return uncaptured ? { uncaptured } : {};
};
/** A draft event made concrete: sequence, time and bounds. */
export function directorTraceEventFrom(draft: DirectorTraceDraftEvent, seq: number, at: string, t: number | null): DirectorTraceEvent {
  return {
    seq, at, t, node: draft.node, kind: draft.kind, status: draft.status, basis: draft.basis, owner: draft.owner, label: draft.label.slice(0, DIRECTOR_TRACE_LABEL_MAX),
    ...(draft.rule !== undefined ? { rule: draft.rule === null ? null : String(draft.rule).slice(0, DIRECTOR_TRACE_RULE_MAX) } : {}),
    ...(draft.durationMs !== undefined ? { durationMs: typeof draft.durationMs === "number" && Number.isFinite(draft.durationMs) ? Math.round(draft.durationMs * 1000) / 1000 : null } : {}),
    ...(draft.refs?.length ? { refs: boundDirectorTraceRefs(draft.refs) } : {}),
    ...(draft.data ? { data: boundDirectorTraceData(draft.data) } : {}),
    ...withUncaptured(draft),
  };
}
