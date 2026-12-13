import "server-only";
import { randomUUID } from "node:crypto";
import { getProjectReadOnly } from "@/lib/projects/store";
import { getCharacter, replaceManagedCharacterReference } from "@/lib/projects/character-store";
import { characterBaselineReadiness, characterIdentityBound, resolveCharacterSource, sameComfyRef } from "@/lib/projects/character-source";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { inspectCharacterSourceQuality } from "@/lib/projects/character-source-quality";
import { withLibraryDestructiveMaintenance } from "@/lib/projects/destructive-admission";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingDirectorLedger } from "./read-store";
import { writeLedger } from "./service";
import { readDirectorMessages, readDirectorMotionDraftRequest } from "@/lib/projects/director";
import { hostCharacterManagedReferenceRecipeForTarget } from "@/lib/projects/character-managed-reference-host-server";
import { issueCharacterManagedReferenceCandidate, projectCharacterManagedReferenceCandidate, acceptCharacterManagedReferenceCandidate } from "@/lib/projects/character-managed-reference-candidate-server";
import { characterManagedReferenceAcceptanceProof } from "@/lib/projects/character-managed-reference-candidate";
import { characterManagedReferenceRunAuthorizationProof } from "@/lib/projects/character-managed-reference-run-authorization";
import { admitCharacterManagedReferenceWorkflowPackage } from "@/lib/projects/character-managed-reference-workflow-package-server";
import { characterManagedReferenceWorkflowPackageSource, assertCharacterManagedReferenceWorkflowPackagePayload } from "@/lib/projects/character-managed-reference-workflow-package-contract";
import { projectCharacterManagedReferenceRunOutput } from "@/lib/projects/character-managed-reference-output-route-server";
import { characterManagedReferenceWordsProblem } from "@/lib/projects/character-managed-reference-words";
import { recordCharacterManagedReferenceHumanReview } from "@/lib/projects/character-managed-reference-review";
import { adoptReviewedCharacterManagedReference } from "@/lib/projects/character-managed-reference-adoption-server";
import { getJob, type JobRecord } from "@/lib/projects/gpu-job-store";
import { reconcileWorkflowPackageAdmissions } from "@/lib/projects/workflow-package-job-server";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { PlanningError, planningTransaction } from "@/lib/projects/planning/artifact-store";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";
import { readDirectorAssets } from "./asset-development-server";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticBasisHolds } from "./semantic-basis";
import type { DirectorCharacterReferenceBinding, DirectorCharacterReferenceCommand, DirectorCharacterReferencePreview, DirectorCharacterReferenceReading, DirectorCharacterReferenceView, DirectorManagedReferenceOutput, DirectorCharacterSourceReuse } from "./character-reference-types";

const REUSE = "character-reference-source-reuse";
function sourceReuses(projectId: string): DirectorCharacterSourceReuse[] {
  return readExistingDirectorLedger(db => (db.prepare("SELECT action_json FROM director_ledger WHERE project_id = ? AND kind = ? ORDER BY created_at, id").all(projectId, REUSE) as { action_json: string }[]).flatMap(row => {
    try { const value = JSON.parse(row.action_json) as DirectorCharacterSourceReuse;
      return value.schema === "director-character-source-reuse-v1" && value.projectId === projectId && value.reuseId && value.userMessageId
        && /^[a-f0-9]{64}$/.test(value.sourceSha256) && ["human", "agent"].includes(value.actor) && ["pending", "complete"].includes(value.status) ? [value] : [];
    } catch { return []; }
  })) ?? [];
}
function saveSourceReuse(value: DirectorCharacterSourceReuse, previous?: DirectorCharacterSourceReuse) {
  return planningTransaction(() => {
    if (previous) return cockpitDb().prepare("UPDATE director_ledger SET action_json = ?, updated_at = ? WHERE id = ? AND project_id = ? AND kind = ? AND action_json = ?")
      .run(JSON.stringify(value), new Date().toISOString(), value.reuseId, value.projectId, REUSE, JSON.stringify(previous)).changes === 1;
    if (cockpitDb().prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(value.reuseId)) return false;
    writeLedger({ id: value.reuseId, kind: REUSE, projectId: value.projectId, title: "Reviewed source reused as Full Body inventory",
      thought: "Exact existing source bytes and explicit review; no managed-generation Run, identity selection or GPU authorization.", action: value,
      status: "approved", where: "design", evidence: [value.userMessageId, value.sourceRunId, value.sourceSha256] });
    return true;
  });
}

const DEFAULTS = { project: getProjectReadOnly, character: getCharacter, assets: readDirectorAssets, messages: readDirectorMessages,
  request: readDirectorMotionDraftRequest, definition: hostCharacterManagedReferenceRecipeForTarget, profile: () => currentRuntimePolicy().id,
  reuses: sourceReuses, saveReuse: saveSourceReuse, replace: replaceManagedCharacterReference, readBytes: readExactLocalArtifactBytes, quality: inspectCharacterSourceQuality, maintenance: withLibraryDestructiveMaintenance,
  projection: projectCharacterManagedReferenceCandidate, issue: issueCharacterManagedReferenceCandidate, accept: acceptCharacterManagedReferenceCandidate,
  admit: admitCharacterManagedReferenceWorkflowPackage, output: projectCharacterManagedReferenceRunOutput,
  review: recordCharacterManagedReferenceHumanReview, adopt: adoptReviewedCharacterManagedReference,
  job: getJob, receipt: readGenerationReceipt, reconcile: reconcileWorkflowPackageAdmissions, wake: ensureGpuJobWorker, identify: identifyLocalArtifact, uuid: randomUUID };
export type DirectorCharacterReferenceDependencies = typeof DEFAULTS;
const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const uuid = (value: unknown) => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const viewName = (view: DirectorCharacterReferenceView) => view === "body" ? "Full Body" : "Headshot";
function previewSha(preview: Omit<DirectorCharacterReferencePreview, "previewSha">) { return planningSha(planningJsonValue(preview)); }
function packet(message: { conversation?: unknown }): DirectorCharacterReferencePreview | null {
  const preview = (message.conversation as { characterReference?: DirectorCharacterReferencePreview } | undefined)?.characterReference;
  if (!preview || preview.schema !== "director-character-reference-v1" || !uuid(preview.runId) || !hash(preview.previewSha)) return null;
  const { previewSha: digest, ...content } = preview;
  return previewSha(content) === digest ? preview : null;
}
function binding(value: unknown): DirectorCharacterReferenceBinding | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some(key => !["messageId", "previewSha", "outputSha256", "outputReceiptEventId"].includes(key))
    || typeof raw.messageId !== "string" || !raw.messageId || raw.messageId.length > 300 || !hash(raw.previewSha)
    || raw.outputSha256 !== undefined && !hash(raw.outputSha256) || raw.outputReceiptEventId !== undefined && !hash(raw.outputReceiptEventId)) return null;
  return raw as unknown as DirectorCharacterReferenceBinding;
}
export function parseDirectorCharacterReferenceCommand(value: unknown): DirectorCharacterReferenceCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>, keys: Record<string, readonly string[]> = {
    "inspect-character-references": ["kind"], "reuse-character-source-full-body": ["kind", "characterId", "characterRevision", "sourceSha256", "sourceRunId"], "prepare-character-reference": ["kind", "characterId", "targetView", "characterRevision", "sourceSha256"],
    "authorize-character-reference": ["kind", "binding", "maxNewRuns"], "review-character-reference": ["kind", "binding", "adopt"], "adopt-character-reference": ["kind", "binding"],
  };
  if (typeof raw.kind !== "string" || !keys[raw.kind]) return null;
  const optional = raw.kind === "prepare-character-reference" ? ["exactPrompt"] : raw.kind === "review-character-reference" ? ["verdict"] : [];
  if (keys[raw.kind].some(key => !Object.hasOwn(raw, key)) || Object.keys(raw).some(key => !keys[String(raw.kind)].includes(key) && !optional.includes(key))) throw new PlanningError("Unsupported character-reference command fields.", 400);
  if (raw.kind === "inspect-character-references") return { kind: raw.kind };
  if (raw.kind === "reuse-character-source-full-body") {
    if (typeof raw.characterId !== "string" || !raw.characterId || typeof raw.characterRevision !== "string" || !raw.characterRevision || !hash(raw.sourceSha256)
      || typeof raw.sourceRunId !== "string" || !raw.sourceRunId || raw.sourceRunId.length > 200) throw new PlanningError("Review the exact complete-figure source and original Run before reusing it.", 400);
    return raw as unknown as DirectorCharacterReferenceCommand;
  }
  if (raw.kind === "prepare-character-reference") {
    if (typeof raw.characterId !== "string" || !raw.characterId || !["headshot", "body"].includes(String(raw.targetView))
      || typeof raw.characterRevision !== "string" || !raw.characterRevision || !hash(raw.sourceSha256)) throw new PlanningError("The exact current character source is required.", 400);
    if (raw.exactPrompt !== undefined && characterManagedReferenceWordsProblem(raw.exactPrompt)) throw new PlanningError(characterManagedReferenceWordsProblem(raw.exactPrompt)!, 400);
    return raw as unknown as DirectorCharacterReferenceCommand;
  }
  const exact = binding(raw.binding);
  if (!exact || raw.kind === "authorize-character-reference" && raw.maxNewRuns !== 1 || raw.kind === "review-character-reference" && (typeof raw.adopt !== "boolean"
    || raw.verdict !== undefined && raw.verdict !== "pass" && raw.verdict !== "fail" || raw.verdict === "fail" && raw.adopt)) throw new PlanningError("Review the exact displayed reference and authorize at most one new image.", 400);
  return raw as unknown as DirectorCharacterReferenceCommand;
}

/** Extract only explicitly delimited artist bytes; the existing issuer validates them. */
function quotedReferenceWords(text: string): string | undefined {
  const cue = /\b(?:using|with)\s+(?:(?:these|this|the)\s+)?exact\s+(?:words|instruction)\s*:\s*/gi;
  const cues = [...text.matchAll(cue)];
  if (!cues.length) return undefined;
  if (cues.length !== 1) throw new PlanningError("Provide one quoted exact instruction for this reference preview.", 409);
  const at = cues[0].index! + cues[0][0].length, opening = text[at], closing = opening === '"' ? '"' : opening === "“" ? "”" : null;
  const end = closing ? text.indexOf(closing, at + 1) : -1;
  if (end < 0) throw new PlanningError("Enclose the exact reference instruction in one matching pair of quotation marks.", 409);
  const words = text.slice(at + 1, end), problem = characterManagedReferenceWordsProblem(words);
  if (problem) throw new PlanningError(problem, 400);
  return words;
}

/** Closed ordinary-language actions; no model-generated text becomes an operation. */
export function typedDirectorCharacterReferenceCommand(text: string, reading: DirectorCharacterReferenceReading, displayed?: DirectorCharacterReferenceBinding): DirectorCharacterReferenceCommand | null {
  const clean = directorConversationEntry(text).text;
  const people = reading.characters.filter(person => new RegExp(`\\b${person.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(clean));
  const reuse = /^(?:please\s+)?(?:use|reuse)\s+(.+?)['’]s\s+approved\s+original\s+complete[- ]figure\s+source\s+as\s+(?:her|his|their|its|the)\s+full[- ]body\s+reference\b/i.exec(clean);
  if (reuse) {
    if (/\?|\b(?:do not|don['’]t|never|if|unless|once|when|maybe|perhaps|might|not sure)\b/i.test(clean)) return null;
    const person = people.length === 1 && people[0].name.toLowerCase() === reuse[1].trim().toLowerCase() ? people[0] : null;
    const image = /\bI reviewed (?:that|the) original image from Run ([a-z0-9_-]{1,200}),\s*SHA-256\s+([a-f0-9]{64})\b/i.exec(clean);
    if (!person || !image || image[1] !== person.sourceRunId || image[2] !== person.sourceSha256
      || !/\bI approve\b[^.!?]*\bcomplete head-to-boots framing for the Full Body reference\b/i.test(clean)
      || !/\bzero new image Runs\b/i.test(clean)) throw new PlanningError("Explicitly review and approve this exact original complete-figure image and Run for the Full Body role, with zero new Runs.", 409);
    return { kind: "reuse-character-source-full-body", characterId: person.characterId, characterRevision: person.characterRevision, sourceSha256: person.sourceSha256, sourceRunId: person.sourceRunId! };
  }
  // Preparation is text only. A preceding readiness question and an explicit
  // hold on generation must not hide the actual request to review a preview.
  const preparation = /(?:^|[.!?]\s+)(?:please\s+)?(?:prepare|show|draft)\s+([^.!?]*\b(?:headshot|full[- ]body)\b[^.!?]*)/i.exec(clean);
  if (preparation && !/\b(?:do not|don['’]t|never)\s+(?:prepare|show|draft)\b/i.test(clean)) {
    if (people.length !== 1 || /\bheadshot\b/i.test(preparation[1]) && /\bfull[- ]body\b/i.test(preparation[1])) throw new PlanningError("Name one current character and one reference view to prepare.", 409);
    const person = people[0], targetView = /\bheadshot\b/i.test(preparation[1]) ? "headshot" : "body";
    const exactPrompt = quotedReferenceWords(clean);
    return { kind: "prepare-character-reference", characterId: person.characterId, targetView, characterRevision: person.characterRevision, sourceSha256: person.sourceSha256, ...(exactPrompt !== undefined ? { exactPrompt } : {}) };
  }
  if (/^(?:please\s+)?(?:check|show|inspect)\s+(?:the\s+)?character\s+(?:reference\s+)?readiness[.!?]?$/i.test(clean)
    || /^(?:are|which)\s+(?:the\s+)?characters?\b[\s\S]*\b(?:ready(?:\s+for\s+production)?|missing)\b[.!?]?$/i.test(clean)
    || people.length === 1 && /^(?:is|which)\b[^.!?]*\b(?:ready(?:\s+for\s+production)?|missing)\b[.!?]?$/i.test(clean)) return { kind: "inspect-character-references" };
  // Explicit rejection is a failed review, including when the artist also
  // says not to adopt. It never grants generation or a replacement attempt.
  const rejection = /(?:^|[.!?;]\s+)(?:please\s+)?(?:i\s+)?reject\b[^.!?;]*/i.exec(clean);
  if (rejection && !/\?|\b(?:if|unless|once|when|maybe|perhaps|should|might|not sure)\b/i.test(clean)
    && !/\b(?:do not|don['’]t|never)\s+reject\b/i.test(clean) && /\b(?:headshot|full[- ]body)\b/i.test(clean)) {
    if (people.length !== 1 || /\bheadshot\b/i.test(clean) && /\bfull[- ]body\b/i.test(clean)) throw new PlanningError("Name one current character and reference view to reject.", 409);
    if (!displayed) throw new PlanningError("Review the displayed exact reference output before rejecting it.", 409);
    return { kind: "review-character-reference", binding: displayed, adopt: false, verdict: "fail" };
  }
  if (/\?|\b(?:do not|don['’]t|not yet|never|should|might|maybe|perhaps|recommend|if|unless|once|when|not sure)\b/i.test(clean)) return null;
  // Ordinary story, board and planning approvals belong to their own owners.
  // A managed-reference request must actually name a managed view.
  if (!/\b(?:headshot|full[- ]body)\b/i.test(clean)) return null;
  const action = /^(?:(?:i\s+)?(?:have\s+)?)?(?:please\s+)?(?:prepare|show|draft|approve|accept|authorize|adopt|use|reviewed)\b/i.test(clean);
  if (!action) return null;
  const view = /\bheadshot\b/i.test(clean) ? "headshot" : /\bfull[- ]body\b/i.test(clean) ? "body" : null;
  if (people.length !== 1 || !view) throw new PlanningError("Name one current character and its Headshot or Full Body reference.", 409);
  const person = people[0];
  if (/^(?:please\s+)?(?:prepare|show|draft)\b/i.test(clean)) return { kind: "prepare-character-reference", characterId: person.characterId, targetView: view, characterRevision: person.characterRevision, sourceSha256: person.sourceSha256 };
  if (!displayed) throw new PlanningError("Review the displayed exact character-reference instructions or image first.", 409);
  if (/\bauthori[sz]e\b/i.test(clean)) {
    if (!/\b(?:one|1)\s+(?:new\s+)?image\b/i.test(clean) || !/\b(?:approve|accept)\b[^.!?]*\binstructions?\b/i.test(clean)) throw new PlanningError("Approve these exact instructions and explicitly authorize one new image. No generation was started.", 409);
    return { kind: "authorize-character-reference", binding: displayed, maxNewRuns: 1 };
  }
  if (/\ball\s+(?:(?:the|displayed|listed)\s+)*checks\s+pass\b/i.test(clean)) return { kind: "review-character-reference", binding: displayed, adopt: /\badopt\b/i.test(clean) };
  if (/^(?:please\s+)?adopt\b/i.test(clean)) return { kind: "adopt-character-reference", binding: displayed };
  throw new PlanningError("For image review, say whether all displayed checks pass. Adopting the exact reviewed image is a separate explicit choice.", 409);
}

async function scope(projectId: string, characterId: string, deps: DirectorCharacterReferenceDependencies) {
  if (deps.profile() !== "dgx-spark") throw new PlanningError("Conversational managed-reference qualification is DGX Spark only; the RTX 5090 lane is unchanged.", 409);
  const project = await deps.project(projectId), assets = await deps.assets(projectId);
  const card = assets.cards.find(row => row.kind === "character" && row.officialId === characterId);
  const character = card ? await deps.character(characterId) : null, source = resolveCharacterSource(character);
  const selected = card?.candidates.find(row => row.conceptId === card.selectedConceptId);
  if (!project || !assets.phaseId || !card || !character || source.status !== "selected" || source.artifact.artifactSha256 !== card.sourceArtifactSha256
    || !card.reviewed || selected?.status !== "completed" || selected.artSha256 !== source.artifact.artifactSha256) throw new PlanningError("This is not an exact reviewed new official character source from the current project's asset phase.", 409);
  if (assets.error) throw new PlanningError(assets.error, 409);
  return { project, card, character, source: source.artifact, selected };
}
function definition(view: DirectorCharacterReferenceView, deps: DirectorCharacterReferenceDependencies) {
  const recipe = deps.definition(view);
  if (!recipe || recipe.engine !== "flux2-klein-base") throw new PlanningError("The current host does not offer this DGX managed-reference recipe.", 409);
  return recipe;
}
function exactRun(preview: DirectorCharacterReferencePreview, job: JobRecord, deps: DirectorCharacterReferenceDependencies) {
  const recipe = definition(preview.targetView, deps);
  if (job.id !== preview.runId || job.kind !== "workflow-package" || job.resourceId !== preview.characterId || job.resourceType !== recipe.resourceType) throw new PlanningError("The reserved Run belongs to another reference.", 409);
  const payload = assertCharacterManagedReferenceWorkflowPackagePayload(recipe, job.payload), source = characterManagedReferenceWorkflowPackageSource(recipe, payload);
  if (source.candidate.id !== preview.candidate.id || source.candidate.candidateSha256 !== preview.candidate.candidateSha256
    || source.candidate.sourceSnapshotSha256 !== preview.candidate.sourceSnapshotSha256 || source.candidate.targetSlotSnapshotSha256 !== preview.candidate.targetSlotSnapshotSha256) throw new PlanningError("The reserved Run source differs from the displayed candidate.", 409);
  const receipt = deps.receipt(job.id);
  if (receipt.status !== "available" || receipt.run?.id !== job.id) throw new PlanningError("The reserved Run has no verifiable receipt yet. No replacement Run was created.", 409);
}

export async function readDirectorCharacterReferences(projectId: string, overrides: Partial<DirectorCharacterReferenceDependencies> = {}): Promise<DirectorCharacterReferenceReading> {
  const deps = { ...DEFAULTS, ...overrides }, characters: DirectorCharacterReferenceReading["characters"][number][] = [];
  try {
    const assets = await deps.assets(projectId), messages = await deps.messages(projectId, 1000);
    /* A cast variant made official here (2026-11-16) is this phase's new character too: the same onboarding reads it. */
    const officials = [...assets.cards.filter(row => row.kind === "character" && row.officialId).map(row => row.officialId!),
      ...(assets.variants ?? []).flatMap(row => row.officialId ? [row.officialId] : [])];
    for (const officialId of officials) {
      const current = await scope(projectId, officialId, deps), baseline = characterBaselineReadiness(current.character);
      // The approved nonhuman whole-form concept is already the complete source.
      // Optional managed inventory is not another render prerequisite.
      const required: DirectorCharacterReferenceView[] = current.character.castForm?.embodiment === "human" ? ["headshot", "body"] : [];
      const views = await Promise.all((["headshot", "body"] as const).map(async targetView => {
        let projection = null, output: DirectorManagedReferenceOutput | null = null, run = null, error: string | null = null, adopted = false;
        const preview = messages.flatMap(message => { const p = packet(message); return p?.projectId === projectId && p.characterId === current.character.id && p.targetView === targetView ? [p] : []; }).at(-1) ?? null;
        try {
          const recipe = definition(targetView, deps);
          projection = await deps.projection(recipe, current.character.id);
          const job = preview ? deps.job(preview.runId) : null;
          if (job && preview) { exactRun(preview, job, deps); run = { id: job.id, status: job.status, createdAt: job.createdAt, startedAt: job.startedAt, finishedAt: job.finishedAt, error: job.lastError }; }
          const provenance = current.character.viewProvenance?.[targetView];
          const outputRun = preview?.runId ?? provenance?.runId, candidateId = preview?.candidate.id ?? provenance?.candidateId;
          if (outputRun && candidateId && (job?.status === "succeeded" || provenance?.runId === outputRun)) output = deps.output(recipe, current.character.id, candidateId, outputRun);
          if (provenance && current.character.views?.[targetView]) {
            const bytes = await deps.identify(current.character.views[targetView]!);
            const adoptedOutput = deps.output(recipe, current.character.id, provenance.candidateId, provenance.runId);
            adopted = bytes.sha256 === provenance.artifactSha256 && bytes.byteLength === provenance.byteLength
              && adoptedOutput.outputReceipt.sha256 === bytes.sha256 && adoptedOutput.review?.eventId === provenance.humanReviewEventId && adoptedOutput.review.verdict === "pass";
          }
        } catch (failure) { error = failure instanceof Error ? failure.message : "Reference evidence could not be read."; }
        let reusedSource: DirectorCharacterSourceReuse | undefined;
        if (targetView === "body") {
          const reuse = deps.reuses(projectId).filter(row => row.characterId === current.character.id && row.status === "complete").at(-1);
          const turn = reuse ? messages.find(row => row.id === reuse.userMessageId && row.role === "user" && row.text === reuse.note) : null;
          if (reuse && turn && directorConversationEntry(turn.text).actor === reuse.actor && reuse.sourceSha256 === current.source.artifactSha256
            && reuse.sourceRunId === current.selected.runId && reuse.bodyRef && sameComfyRef(reuse.sourceRef, current.source.ref)
            && current.character.views?.body && sameComfyRef(reuse.bodyRef, current.character.views.body)) {
            const sourceBytes = await deps.identify(current.source.ref), bodyBytes = await deps.identify(current.character.views.body);
            if (sourceBytes.sha256 === reuse.sourceSha256 && bodyBytes.sha256 === reuse.sourceSha256 && sourceBytes.byteLength === reuse.byteLength && bodyBytes.byteLength === reuse.byteLength) reusedSource = reuse;
          }
        }
        return { targetView, projection, preview, run, output, adopted, ...(reusedSource ? { reusedSource } : {}), actor: output?.review ? output.review.actor === "agent" ? "agent" as const : "human" as const : null, error };
      }));
      const missing = required.filter(target => !views.some(view => view.targetView === target && (view.adopted || view.reusedSource)));
      characters.push({ characterId: current.character.id, name: current.character.name, characterRevision: current.character.updatedAt, sourceSha256: current.source.artifactSha256,
        sourceReviewed: true, sourceRunId: current.selected.runId,
        castable: characterIdentityBound(current.character), baselineInventoryReady: baseline.inventoryReady, baselineIdentityConfirmed: baseline.identityConfirmed,
        managedViewsReady: characterIdentityBound(current.character) && !missing.length, missing, required, views });
    }
    return { projectId, characters, error: null };
  } catch (failure) { return { projectId, characters, error: failure instanceof Error ? failure.message : "Character references could not be read." }; }
}

export function directorCharacterReferenceReadinessText(reading: DirectorCharacterReferenceReading) {
  return reading.error ?? (reading.characters.map(person => `${person.name}: ${person.castable ? "castable selected identity" : "identity is not castable"}; ${!person.required.length ? "the exact complete-form concept source is reviewed; no additional managed view is required for current rendering" : person.managedViewsReady ? "requested references are reviewed and confirmed (generated adoption or exact source reuse)" : `managed onboarding incomplete: ${person.missing.map(viewName).join(" and ")} still require exact-output review and adoption`}. ${!person.baselineInventoryReady && !person.required.length ? "Optional managed Headshot / Full Body inventory is incomplete and has not been claimed as generated. " : ""}The selected complete-figure source remains the identity authority.`).join("\n") || "No new official characters are ready for managed-reference onboarding yet.");
}

export async function executeDirectorCharacterReferenceCommand(input: { projectId: string; requestId: string; userMessageId: string; assistantMessageId: string; command: DirectorCharacterReferenceCommand }, overrides: Partial<DirectorCharacterReferenceDependencies> = {}) {
  const deps = { ...DEFAULTS, ...overrides }, command = parseDirectorCharacterReferenceCommand(input.command)!;
  const messages = await deps.messages(input.projectId, 1000), turn = messages.find(row => row.id === input.userMessageId && row.role === "user");
  if (!turn || !input.requestId) throw new PlanningError("A stable recorded user request is required.", 409);
  const reading = await readDirectorCharacterReferences(input.projectId, deps);
  /* The artist's typed words, or the semantic basis recorded on this same request (r14): it replaces only the re-parse. */
  const semantic = await directorSemanticBasisHolds({ projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId, command });
  const actual = semantic ? null : typedDirectorCharacterReferenceCommand(turn.text, reading, "binding" in command ? command.binding : undefined);
  const ownedReuse = command.kind === "reuse-character-source-full-body" ? deps.reuses(input.projectId).find(row => row.reuseId === `director-character-source-reuse:${planningSha([input.projectId, input.requestId])}`) : null;
  const comparable = (value: DirectorCharacterReferenceCommand) => value.kind === "reuse-character-source-full-body" && ownedReuse ? { ...value, characterRevision: ownedReuse.characterRevision } : value;
  if (!semantic && (!actual || planningSha(planningJsonValue(comparable(actual))) !== planningSha(planningJsonValue(comparable(command))))) throw new PlanningError("This reference operation differs from the actual recorded user request.", 409);
  if (command.kind === "inspect-character-references") return { text: directorCharacterReferenceReadinessText(reading), characterReferences: reading };
  if (command.kind === "reuse-character-source-full-body") {
    const current = await scope(input.projectId, command.characterId, deps), actor = directorConversationEntry(turn.text).actor;
    if (current.source.selectedFrom.view === "headshot") throw new PlanningError("A headshot-only source cannot be reused as a complete-figure Full Body reference.", 409);
    if (current.source.artifactSha256 !== command.sourceSha256 || current.selected.runId !== command.sourceRunId) throw new PlanningError("The reviewed complete-figure source or original Run changed.", 409);
    let record = ownedReuse;
    if (record && (record.userMessageId !== turn.id || record.actor !== actor || record.note !== turn.text || record.characterId !== current.character.id
      || record.sourceSha256 !== command.sourceSha256 || record.sourceRunId !== command.sourceRunId || !sameComfyRef(record.sourceRef, current.source.ref)))
      throw new PlanningError("This request already owns a different source-reuse decision.", 409);
    const bytes = await deps.identify(current.source.ref);
    if (bytes.sha256 !== current.source.artifactSha256 || bytes.byteLength !== current.source.byteLength) throw new PlanningError("The selected source image bytes changed before reuse.", 409);
    if (!record) {
      if (current.character.updatedAt !== command.characterRevision) throw new PlanningError("The character revision changed before Full Body reuse.", 409);
      record = { schema: "director-character-source-reuse-v1", reuseId: `director-character-source-reuse:${planningSha([input.projectId, input.requestId])}`,
        projectId: input.projectId, requestId: input.requestId, userMessageId: turn.id, characterId: current.character.id, characterRevision: command.characterRevision,
        sourceSha256: command.sourceSha256, sourceRunId: command.sourceRunId, sourceRef: current.source.ref, byteLength: bytes.byteLength,
        expectedBody: current.character.views?.body ?? null, actor, note: turn.text, status: "pending", createdAt: new Date().toISOString() };
      if (!deps.saveReuse(record)) throw new PlanningError("This source-reuse request is already recorded; reconnect to its existing result.", 409);
    }
    const owned = record;
    await deps.maintenance(current.character.id, "Reuse reviewed source as Full Body inventory", async () => {
      const fresh = await scope(input.projectId, command.characterId, deps), source = await deps.readBytes(owned.sourceRef, { sha256: owned.sourceSha256, byteLength: owned.byteLength });
      const quality = await deps.quality(source.bytes);
      if (quality.blocker) throw new PlanningError(quality.blocker, 422);
      if (fresh.source.artifactSha256 !== owned.sourceSha256 || !sameComfyRef(fresh.source.ref, owned.sourceRef) || fresh.selected.runId !== owned.sourceRunId) throw new PlanningError("The reviewed source changed before inventory reuse.", 409);
      const bodyRef = fresh.character.views?.body ?? null, bodyBytes = bodyRef ? await deps.identify(bodyRef) : null;
      if (owned.status === "complete") {
        if (!bodyRef || !owned.bodyRef || !sameComfyRef(bodyRef, owned.bodyRef) || bodyBytes?.sha256 !== owned.sourceSha256 || bodyBytes.byteLength !== owned.byteLength)
          throw new PlanningError("The reused Body slot or its image bytes changed; this request cannot overwrite it.", 409);
        return;
      }
      let confirmed = bodyRef;
      if (!bodyRef || bodyBytes?.sha256 !== owned.sourceSha256 || bodyBytes.byteLength !== owned.byteLength) {
        const result = await deps.replace(current.character.id, { view: "body", ref: owned.sourceRef, expectedCurrent: owned.expectedBody,
          expectedCharacterRevision: owned.characterRevision, expectedSourceArtifactSha256: owned.sourceSha256 });
        if (!result?.character.views?.body) throw new PlanningError("The character disappeared before its inventory reuse.", 409);
        confirmed = result.character.views.body;
      }
      if (!deps.saveReuse({ ...owned, status: "complete", bodyRef: confirmed! }, owned)) throw new PlanningError("The source reuse is stored but its acknowledgement needs read-only reconciliation of this same request.", 409);
    });
    return { text: `Reused ${current.character.name}'s exact reviewed original image as Full Body inventory under the ${actor === "agent" ? "simulated filmmaker's decision; owner personal review remains separate" : "artist's explicit decision"}. Original source Run ${command.sourceRunId}, SHA-256 ${command.sourceSha256}. Zero new image Runs were created. The selected identity, Headshot and rejected generated history are preserved; no production prop was approved by this inventory reuse.`, characterReferences: await readDirectorCharacterReferences(input.projectId, deps) };
  }
  if (command.kind === "prepare-character-reference") {
    const current = await scope(input.projectId, command.characterId, deps);
    if (current.character.updatedAt !== command.characterRevision || current.source.artifactSha256 !== command.sourceSha256) throw new PlanningError("The character source changed before preparation.", 409);
    if (command.targetView === "body" && current.character.castForm?.embodiment === "human" && !reading.characters.find(row => row.characterId === command.characterId)?.views.some(row => row.targetView === "headshot" && row.adopted)) throw new PlanningError("Review and adopt this human character's Headshot first; then prepare its Full Body against the resulting current revision.", 409);
    const issued = await deps.issue(definition(command.targetView, deps), command.characterId, {}, command.exactPrompt !== undefined ? { exactPrompt: command.exactPrompt } : {});
    if (!issued.candidate) throw new PlanningError("No managed-reference instruction candidate was issued.", 409);
    const content = { schema: "director-character-reference-v1" as const, projectId: input.projectId, messageId: input.assistantMessageId, characterId: current.character.id,
      name: current.character.name, targetView: command.targetView, runId: deps.uuid(), candidate: issued.candidate };
    const preview: DirectorCharacterReferencePreview = { ...content, previewSha: previewSha(content) };
    return { text: `${directorCharacterReferenceReadinessText(reading)}\n\n${preview.name} ${viewName(preview.targetView)} instructions are ready to review. Approve these exact instructions and authorize one new image to draw it. No image has been generated or adopted.`, characterReference: preview };
  }
  const message = messages.find(row => row.id === command.binding.messageId && row.role === "assistant"), preview = message ? packet(message) : null;
  if (!preview || preview.projectId !== input.projectId || preview.previewSha !== command.binding.previewSha) throw new PlanningError("The displayed exact reference preview is unavailable or changed.", 409);
  await scope(input.projectId, preview.characterId, deps);
  const person = reading.characters.find(row => row.characterId === preview.characterId);
  /* A GPU authorization keeps its words check even under the semantic basis (review r14, finding 10). */
  if (!person || !turn.text.toLowerCase().includes(preview.name.toLowerCase()) || !new RegExp(preview.targetView === "body" ? "full[- ]body" : "headshot", "i").test(turn.text)) throw new PlanningError("The user request names a different character or reference view.", 409);
  const recipe = definition(preview.targetView, deps);
  const request = deps.request(input.projectId, input.requestId);
  const requestBinding = binding((request?.input as unknown as { characterReference?: unknown })?.characterReference)
    ?? binding((request?.input as unknown as { command?: { binding?: unknown } })?.command?.binding);
  if (!requestBinding || planningSha(planningJsonValue(requestBinding)) !== planningSha(planningJsonValue(command.binding))) throw new PlanningError("This reference operation was not source-bound on the recorded request.", 409);
  if (command.kind === "authorize-character-reference") {
    let job = deps.job(preview.runId);
    if (job) {
      exactRun(preview, job, deps);
      if (job.status === "admitting") { await deps.reconcile({ list: () => [job!] }); job = deps.job(preview.runId); deps.wake(); }
      return { text: `This exact one-image authorization already owns Run ${preview.runId} (${job?.status ?? "unavailable"}). Recovery created no new Run and spent no additional image budget.`, characterReference: preview, authorization: { maxNewRuns: 1, usedRuns: 1, runId: preview.runId } };
    }
    const current = await deps.projection(recipe, preview.characterId);
    if (current?.candidate?.id !== preview.candidate.id || current.candidate.candidateSha256 !== preview.candidate.candidateSha256) throw new PlanningError("The displayed character-reference candidate is no longer current.", 409);
    const accepted = await deps.accept(recipe, preview.characterId, characterManagedReferenceAcceptanceProof(preview.candidate));
    if (!accepted.acceptance) throw new PlanningError("The exact instructions were not accepted.", 409);
    await deps.admit(recipe, { characterId: preview.characterId, candidateId: preview.candidate.id, authorization: characterManagedReferenceRunAuthorizationProof(recipe, preview.candidate, accepted.acceptance) }, { randomUuid: () => preview.runId });
    return { text: `Authorized exactly one ${preview.name} ${viewName(preview.targetView)} image through the existing DGX worker: Run ${preview.runId}. One image unit is committed; no variants or retries are authorized. The output will stop for review.`, characterReference: preview, authorization: { maxNewRuns: 1, usedRuns: 1, runId: preview.runId } };
  }
  const job = deps.job(preview.runId);
  if (!job) throw new PlanningError("The reserved reference Run has not completed.", 409);
  exactRun(preview, job, deps);
  const output = deps.output(recipe, preview.characterId, preview.candidate.id, preview.runId);
  if (command.binding.outputSha256 !== output.outputReceipt.sha256 || command.binding.outputReceiptEventId !== output.outputReceipt.eventId) throw new PlanningError("Review this exact displayed image hash and output receipt before judging or adopting it.", 409);
  const actor = directorConversationEntry(turn.text).actor, identity = actor === "agent" ? `simulated-filmmaker:${turn.id}` : `artist:${turn.id}`;
  if (command.kind === "review-character-reference") {
    const verdict = command.verdict ?? "pass", roleQuestion = `acceptable-for-managed-${preview.targetView === "body" ? "full-body" : "headshot"}-role`;
    if (verdict === "fail" && !output.humanReviewProtocol.questions.some(question => question.id === roleQuestion)) throw new PlanningError("This exact review protocol has no matching role-acceptability check; no verdict was invented.", 409);
    const answers = Object.fromEntries(output.humanReviewProtocol.questions.map(question => [question.id, verdict === "pass" ? "yes" as const : question.id === roleQuestion ? "no" as const : "unable" as const]));
    await deps.review(recipe, { characterId: preview.characterId, candidateId: preview.candidate.id, runId: preview.runId,
      outputReceiptEventId: output.outputReceipt.eventId, outputSha256: output.outputReceipt.sha256,
      ...(actor === "agent" ? { actor: "agent" as const, humanAttestation: false as const } : { humanAttestation: true as const }), reviewerId: identity, answers, verdict, note: turn.text });
    if (verdict === "fail") return { text: `Recorded the ${actor === "agent" ? "simulated filmmaker's" : "artist's"} rejection of this exact ${preview.name} ${viewName(preview.targetView)} output. It is rejected for the managed reference role; other unjudged checks remain unable. The original selected identity and this Run's output are preserved. No adoption or replacement generation occurred.`, characterReference: preview, characterReferences: await readDirectorCharacterReferences(input.projectId, deps) };
    if (!command.adopt) return { text: `Recorded the ${actor === "agent" ? "simulated filmmaker" : "artist"} review against this exact ${preview.name} ${viewName(preview.targetView)} output. It has not been adopted.`, characterReference: preview };
  }
  const reviewed = deps.output(recipe, preview.characterId, preview.candidate.id, preview.runId), review = reviewed.review;
  if (!review || review.verdict !== "pass" || (review.actor ?? "human") !== actor) throw new PlanningError("Adoption requires a passing exact-output review by the same review actor.", 409);
  await deps.adopt(recipe, { version: 1, characterId: preview.characterId, characterRevision: preview.candidate.characterRevision,
    candidateId: preview.candidate.id, candidateSha256: preview.candidate.candidateSha256, acceptanceId: reviewed.acceptanceId, acceptanceSha256: reviewed.acceptanceSha256,
    runId: preview.runId, outputCandidateSha256: reviewed.outputCandidateSha256, outputReceiptEventId: reviewed.outputReceipt.eventId, outputSha256: reviewed.outputReceipt.sha256,
    humanReviewEventId: review.eventId, humanReviewPayloadSha256: review.payloadSha256, sourceSnapshotSha256: preview.candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: preview.candidate.targetSlotSnapshotSha256,
    ...(actor === "agent" ? { actor: "agent" as const, humanAdoptionAttestation: false as const } : { humanAdoptionAttestation: true as const }), adopterId: identity });
  return { text: `Adopted this exact ${preview.name} ${viewName(preview.targetView)} under the ${actor === "agent" ? "simulated filmmaker's test decision; owner personal review remains separate" : "artist's explicit decision"}. The selected full-figure identity is unchanged. No additional image was generated.`, characterReference: preview,
    characterReferences: await readDirectorCharacterReferences(input.projectId, deps) };
}
