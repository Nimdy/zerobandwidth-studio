import "server-only";

import { createHash } from "node:crypto";
import { readExistingDirectorLedger } from "./read-store";
import { writeLedger } from "./service";
import { cockpitDb } from "@/lib/server/sqlite";
import { planningTransaction, PlanningError } from "@/lib/projects/planning/artifact-store";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";
import type { ProjectKeyframeArtistSourceSnapshot } from "@/lib/projects/project-keyframe-artist-workflow-package-contract";

/** Authority lives in the existing Director ledger. These functions never run work. */
export type DirectorExecutionBudgetKind = "proofs" | "assets" | "production-stills" | "production-clips";
export interface DirectorExecutionBudgetBinding {
  readonly projectId: string; readonly kind: DirectorExecutionBudgetKind;
  readonly authorizationId: string; readonly authorizationSha: string;
}
export interface DirectorExecutionBudgetIncrementInput extends DirectorExecutionBudgetBinding {
  readonly requestId: string; readonly userMessageId: string; readonly additionalNewRuns: number;
}
export interface DirectorExecutionBudgetIncrement extends DirectorExecutionBudgetIncrementInput {
  readonly schema: "director-execution-budget-increment-v1"; readonly incrementId: string;
  readonly incrementSha: string; readonly createdAt: string;
}
export interface DirectorExecutionBudgetReading {
  readonly baseMaxNewRuns: number; readonly additionalNewRuns: number; readonly effectiveMaxNewRuns: number;
  readonly usedRuns: number; readonly remainingNewRuns: number;
  readonly increments: readonly DirectorExecutionBudgetIncrement[];
}
export interface ProductionStillTarget {
  readonly shotId: string; readonly sourceSha: string; readonly directionRevision: string;
}
export interface DirectorProductionStillAuthorization {
  readonly schema: "director-production-still-authorization-v1";
  readonly authorizationId: string; readonly authorizationSha: string; readonly projectId: string;
  readonly requestId: string; readonly userMessageId: string; readonly maxNewRuns: number;
  readonly targets: readonly ProductionStillTarget[]; readonly createdAt: string;
}
export interface DirectorProductionStillReservation extends ProductionStillTarget {
  readonly schema: "director-production-still-reservation-v1"; readonly reservationId: string;
  readonly projectId: string; readonly authorizationId: string; readonly authorizationSha: string;
  readonly requestId: string; readonly runId: string; readonly createdAt: string; readonly reservationSha: string;
}
export interface DirectorProductionStillAuthorizationReading extends DirectorProductionStillAuthorization, DirectorExecutionBudgetReading {
  readonly status: "authorized" | "exhausted"; readonly updatedAt: string;
  readonly reservations: readonly DirectorProductionStillReservation[];
}
export interface ProductionStillReservationInput extends ProductionStillTarget {
  readonly projectId: string; readonly authorizationId: string; readonly authorizationSha: string;
  readonly requestId: string; readonly runId: string;
}
const CLIPS = "project-production-clip-authorization", CLIP_RESERVATION = "project-production-clip-reservation";
const INCREMENT = "project-execution-budget-increment", PRODUCTION = "project-production-still-authorization", RESERVATION = "project-production-still-reservation";
const kinds = { proofs: "project-proof-authorization", assets: "project-asset-authorization", "production-stills": PRODUCTION, "production-clips": CLIPS } as const;
const sha = (value: unknown) => planningSha(planningJsonValue(value));
const idFor = (prefix: string, value: string) => `${prefix}-${createHash("sha256").update(value).digest("hex")}`;
const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;
const validSha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
/** Budget authority binds creative inputs, while the existing Run hash still owns media/CAS state. */
export function productionStillAuthorizationSourceSha(source: ProjectKeyframeArtistSourceSnapshot): string {
  const { priorMedia: _priorMedia, claimState: _claimState, ...creativeInputs } = source;
  return sha(creativeInputs);
}
type LedgerReader = { prepare(sql: string): { all(...values: unknown[]): unknown[]; get(...values: unknown[]): unknown } };
function rows<T>(kind: string, projectId?: string, db?: LedgerReader): T[] {
  const read = (reader: LedgerReader) => reader.prepare(`SELECT action_json FROM director_ledger WHERE kind = ?${projectId ? " AND project_id = ?" : ""} ORDER BY created_at, id`)
    .all(kind, ...(projectId ? [projectId] : [])) as { action_json: string | null }[];
  const values = db ? read(db) : readExistingDirectorLedger(read) ?? [];
  return values.flatMap(row => { try { const value = JSON.parse(row.action_json ?? "null"); return value && typeof value === "object" ? [value as T] : []; } catch { return []; } });
}
function artist(projectId: string, messageId: string, db: LedgerReader): boolean {
  const row = db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-chat-user'").get(messageId, projectId) as { action_json: string | null } | undefined;
  try { const value = JSON.parse(row?.action_json ?? "null"); return value?.schema === "project-director-message-v1" && value.message?.role === "user" && value.message.id === messageId; } catch { return false; }
}
function requireBinding(input: DirectorExecutionBudgetBinding) {
  if (!validId(input.projectId) || !validId(input.authorizationId) || !validSha(input.authorizationSha) || !Object.hasOwn(kinds, input.kind)) throw new PlanningError("The exact project, budget scope and authorization source are required.", 400);
}
function baseGrant(input: DirectorExecutionBudgetBinding, db: LedgerReader) {
  requireBinding(input);
  const grant = rows<{ authorizationId: string; authorizationSha: string; projectId: string; maxNewRuns: number; status?: string }>(kinds[input.kind], input.projectId, db)
    .find(row => row.authorizationId === input.authorizationId);
  if (!grant || grant.projectId !== input.projectId || grant.authorizationSha !== input.authorizationSha) throw new PlanningError("The budget authorization belongs to different or changed source inputs.", 409);
  return grant;
}
function increments(input: DirectorExecutionBudgetBinding, db?: LedgerReader) {
  return rows<DirectorExecutionBudgetIncrement>(INCREMENT, input.projectId, db).filter(row => {
    const { incrementSha, ...identity } = row;
    return row.schema === "director-execution-budget-increment-v1" && row.projectId === input.projectId && row.kind === input.kind
      && row.authorizationId === input.authorizationId && row.authorizationSha === input.authorizationSha
      && Number.isSafeInteger(row.additionalNewRuns) && row.additionalNewRuns > 0 && sha(identity) === incrementSha;
  });
}
function budget(input: DirectorExecutionBudgetBinding & { baseMaxNewRuns: number; usedRuns: number }, db?: LedgerReader): DirectorExecutionBudgetReading {
  const additions = increments(input, db), additionalNewRuns = additions.reduce((sum, row) => sum + row.additionalNewRuns, 0);
  const effectiveMaxNewRuns = input.baseMaxNewRuns + additionalNewRuns;
  if (!Number.isSafeInteger(effectiveMaxNewRuns) || !Number.isSafeInteger(input.usedRuns) || input.usedRuns < 0) throw new PlanningError("The recorded execution budget is invalid.", 409);
  return { baseMaxNewRuns: input.baseMaxNewRuns, additionalNewRuns, effectiveMaxNewRuns, usedRuns: input.usedRuns,
    remainingNewRuns: Math.max(0, effectiveMaxNewRuns - input.usedRuns), increments: additions };
}
/** Pure read. A reconnect, claim or receipt observation cannot create a charge. */
export function readDirectorExecutionBudget(input: DirectorExecutionBudgetBinding & { baseMaxNewRuns: number; usedRuns: number }): DirectorExecutionBudgetReading {
  requireBinding(input); return budget(input);
}
export function appendDirectorExecutionBudgetIncrement(input: DirectorExecutionBudgetIncrementInput): DirectorExecutionBudgetIncrement {
  requireBinding(input);
  const cap = input.kind === "assets" ? 12 : 24;
  if (!validId(input.requestId) || !validId(input.userMessageId) || !Number.isSafeInteger(input.additionalNewRuns) || input.additionalNewRuns < 1 || input.additionalNewRuns > cap) throw new PlanningError(`Authorize an explicit increment of 1–${cap} new Runs.`, 400);
  return planningTransaction(() => {
    const db = cockpitDb(), grant = baseGrant(input, db);
    if (!artist(input.projectId, input.userMessageId, db)) throw new PlanningError("An exact recorded artist turn is required to extend this budget.", 409);
    const incrementId = idFor("director-execution-increment", `${input.projectId}:${input.requestId}`);
    const prior = rows<DirectorExecutionBudgetIncrement>(INCREMENT, input.projectId, db).find(row => row.incrementId === incrementId);
    if (prior) {
      if (prior.kind !== input.kind || prior.authorizationId !== input.authorizationId || prior.authorizationSha !== input.authorizationSha
        || prior.userMessageId !== input.userMessageId || prior.additionalNewRuns !== input.additionalNewRuns) throw new PlanningError("This artist request already records a different budget increment.", 409);
      return prior;
    }
    if (input.kind !== "production-stills" && input.kind !== "production-clips" && grant.status !== "budget-exhausted") throw new PlanningError("Only an exhausted valid group can receive a resumable increment; failed, refused and cancelled groups remain stopped.", 409);
    const current = budget({ ...input, baseMaxNewRuns: grant.maxNewRuns, usedRuns: 0 }, db);
    if (!Number.isSafeInteger(current.effectiveMaxNewRuns + input.additionalNewRuns)) throw new PlanningError("The bounded increment exceeds the supported counter.", 400);
    const identity = { projectId:input.projectId,kind:input.kind,authorizationId:input.authorizationId,authorizationSha:input.authorizationSha,
      requestId:input.requestId,userMessageId:input.userMessageId,additionalNewRuns:input.additionalNewRuns,
      schema: "director-execution-budget-increment-v1" as const, incrementId, createdAt: new Date().toISOString() };
    const next = { ...identity, incrementSha: sha(identity) };
    if (db.prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(incrementId)) throw new PlanningError("The budget request identity is already occupied.", 409);
    writeLedger({ id: incrementId, kind: INCREMENT, projectId: input.projectId, title: `Artist added at most ${input.additionalNewRuns} new Runs to ${input.kind}`,
      thought: "An explicit source-bound increment; original limits and history are unchanged. Read-only recovery is free.", action: next, status: "approved", where: "design", evidence: [input.userMessageId, input.authorizationId, input.authorizationSha] });
    return next;
  });
}
const targetValid = (target: ProductionStillTarget) => !!target && validId(target.shotId) && validSha(target.sourceSha) && validSha(target.directionRevision);
function productionGrants(projectId?: string, db?: LedgerReader) {
  return rows<DirectorProductionStillAuthorization>(PRODUCTION, projectId, db).filter(row => {
    const { authorizationSha, ...identity } = row;
    return row.schema === "director-production-still-authorization-v1" && validId(row.authorizationId) && validId(row.projectId)
      && Number.isSafeInteger(row.maxNewRuns) && row.maxNewRuns >= 1 && row.maxNewRuns <= 24
      && Array.isArray(row.targets) && row.targets.length > 0 && row.targets.length <= 24 && row.targets.every(targetValid)
      && new Set(row.targets.map(target => target.shotId)).size === row.targets.length && sha(identity) === authorizationSha;
  });
}
function reservations(projectId: string, authorizationId: string, db?: LedgerReader) {
  return rows<DirectorProductionStillReservation>(RESERVATION, projectId, db).filter(row => {
    const { reservationSha, ...identity } = row;
    return row.schema === "director-production-still-reservation-v1" && row.projectId === projectId && row.authorizationId === authorizationId
      && targetValid(row) && validId(row.requestId) && validId(row.runId) && sha(identity) === reservationSha;
  });
}
export function createDirectorProductionStillAuthorization(input: { projectId: string; requestId: string; userMessageId: string; maxNewRuns: number; targets: readonly ProductionStillTarget[] }): DirectorProductionStillAuthorization {
  if (!validId(input.projectId) || !validId(input.requestId) || !validId(input.userMessageId) || !Number.isSafeInteger(input.maxNewRuns) || input.maxNewRuns < 1 || input.maxNewRuns > 24
    || !Array.isArray(input.targets) || !input.targets.length || input.targets.length > 24 || input.targets.some(target => !targetValid(target)) || new Set(input.targets.map(target => target.shotId)).size !== input.targets.length) throw new PlanningError("Authorize exact unique Shot sources and a bounded 1–24 new still Runs.", 400);
  return planningTransaction(() => {
    const db = cockpitDb();
    if (!artist(input.projectId, input.userMessageId, db)) throw new PlanningError("An exact project artist turn is required to authorize production stills.", 409);
    const authorizationId = idFor("director-production-stills", `${input.projectId}:${input.requestId}`);
    const prior = productionGrants(input.projectId, db).find(row => row.authorizationId === authorizationId);
    if (prior) {
      if (prior.userMessageId !== input.userMessageId || prior.maxNewRuns !== input.maxNewRuns || sha(prior.targets) !== sha(input.targets)) throw new PlanningError("This artist request already authorizes different still inputs or limits.", 409);
      return prior;
    }
    if (db.prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(authorizationId)) throw new PlanningError("The still authorization identity is already occupied.", 409);
    const identity = { projectId:input.projectId,requestId:input.requestId,userMessageId:input.userMessageId,maxNewRuns:input.maxNewRuns,
      targets: input.targets.map(target => ({ shotId:target.shotId,sourceSha:target.sourceSha,directionRevision:target.directionRevision })), schema: "director-production-still-authorization-v1" as const, authorizationId, createdAt: new Date().toISOString() };
    const grant = { ...identity, authorizationSha: sha(identity) };
    writeLedger({ id: authorizationId, kind: PRODUCTION, projectId: input.projectId, title: `Artist authorized at most ${input.maxNewRuns} production still Runs`,
      thought: "Exact source-bound still inputs only; no animation, automatic retries or image acceptance.", action: grant, status: "approved", where: "keyframes", evidence: [input.userMessageId, grant.authorizationSha] });
    return grant;
  });
}
export function readProductionStillReservation(input: { projectId: string; authorizationId: string; requestId: string }): DirectorProductionStillReservation | null {
  return reservations(input.projectId, input.authorizationId).find(row => row.requestId === input.requestId) ?? null;
}
export function readDirectorProductionStillAuthorizations(projectId: string): readonly DirectorProductionStillAuthorizationReading[] {
  return productionGrants(projectId).map(grant => {
    const members = reservations(projectId, grant.authorizationId).filter(row => row.authorizationSha === grant.authorizationSha);
    const totals = budget({ projectId, kind: "production-stills", authorizationId: grant.authorizationId, authorizationSha: grant.authorizationSha, baseMaxNewRuns: grant.maxNewRuns, usedRuns: members.length });
    return { ...grant, ...totals, reservations: members, status: totals.remainingNewRuns ? "authorized" : "exhausted",
      updatedAt: [...members.map(row => row.createdAt), ...totals.increments.map(row => row.createdAt), grant.createdAt].sort().at(-1)! };
  });
}
/** Called inside createWorkflowPackageJobAdmitting.initialize so Run + charge commit together. */
export function reserveProductionStillInCurrentTransaction(input: ProductionStillReservationInput) {
  const db = cockpitDb(), binding = { ...input, kind: "production-stills" as const };
  baseGrant(binding, db);
  const grant = productionGrants(input.projectId, db).find(row => row.authorizationId === input.authorizationId && row.authorizationSha === input.authorizationSha);
  if (!grant || !artist(input.projectId, grant.userMessageId, db) || !targetValid(input) || !validId(input.requestId) || !validId(input.runId)
    || !grant.targets.some(target => target.shotId === input.shotId && target.sourceSha === input.sourceSha && target.directionRevision === input.directionRevision)) throw new PlanningError("This production still source is outside the exact artist authorization.", 409);
  const members = reservations(input.projectId, input.authorizationId, db).filter(row => row.authorizationSha === grant.authorizationSha);
  const prior = members.find(row => row.requestId === input.requestId);
  const totals = budget({ ...binding, baseMaxNewRuns: grant.maxNewRuns, usedRuns: members.length }, db);
  if (prior) {
    if (prior.shotId !== input.shotId || prior.sourceSha !== input.sourceSha || prior.directionRevision !== input.directionRevision) throw new PlanningError("This generation request is already bound to different still inputs.", 409);
    return { runId: prior.runId, replayed: true, budget: totals };
  }
  if (!totals.remainingNewRuns) throw new PlanningError("The authorized production-still generation budget is exhausted.", 409);
  if (rows<DirectorProductionStillReservation>(RESERVATION, undefined, db).some(row => row.runId === input.runId)) throw new PlanningError("This Run is already charged to a production request.", 409);
  const reservationId = idFor("director-still-reservation", `${input.projectId}:${input.authorizationId}:${input.requestId}`);
  if (db.prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(reservationId)) throw new PlanningError("The generation request identity is already occupied.", 409);
  const identity = { projectId:input.projectId,authorizationId:input.authorizationId,authorizationSha:input.authorizationSha,shotId:input.shotId,
    sourceSha:input.sourceSha,directionRevision:input.directionRevision,requestId:input.requestId,runId:input.runId,
    schema: "director-production-still-reservation-v1" as const, reservationId, createdAt: new Date().toISOString() };
  const member = { ...identity, reservationSha: sha(identity) };
  writeLedger({ id: reservationId, kind: RESERVATION, projectId: input.projectId, shotId: input.shotId, title: "Production still generation reserved",
    thought: "One explicit generation request owns one Run. Reconnect and same-Run recovery spend nothing further.", action: member, status: "approved", where: "keyframes", evidence: [grant.userMessageId, input.authorizationId, input.runId, input.sourceSha] });
  return { runId: input.runId, replayed: false, budget: { ...totals, usedRuns: members.length + 1, remainingNewRuns: totals.remainingNewRuns - 1 } };
}
export function reserveProductionStill(input: ProductionStillReservationInput) {
  return planningTransaction(() => reserveProductionStillInCurrentTransaction(input));
}

export interface ProductionClipTarget {
  readonly shotId: string;
  readonly sourceSha: string;
  readonly proposalMessageId: string;
  readonly proposalSha: string;
}
export interface DirectorProductionClipAuthorization extends ProductionClipTarget {
  readonly schema: "director-production-clip-authorization-v1";
  readonly projectId: string;
  readonly requestId: string;
  readonly userMessageId: string;
  readonly authorizationId: string;
  readonly authorizationSha: string;
  readonly maxNewRuns: 1;
  readonly createdAt: string;
}
export interface ProductionClipReservationInput extends ProductionClipTarget {
  readonly projectId: string;
  readonly authorizationId: string;
  readonly authorizationSha: string;
  readonly requestId: string;
  readonly runId: string;
}
export type DirectorClipAdmissionAuthorization = Omit<ProductionClipReservationInput,"projectId"|"shotId"|"runId">;
export interface DirectorProductionClipReservation extends ProductionClipReservationInput {
  readonly schema: "director-production-clip-reservation-v1";
  readonly reservationId: string;
  readonly reservationSha: string;
  readonly createdAt: string;
}
const clipTargetValid = (row: ProductionClipTarget) => !!row && validId(row.shotId) && validSha(row.sourceSha) && validId(row.proposalMessageId) && validSha(row.proposalSha);
const sameClipTarget = (a:ProductionClipTarget,b:ProductionClipTarget) => a.shotId===b.shotId && a.sourceSha===b.sourceSha && a.proposalMessageId===b.proposalMessageId && a.proposalSha===b.proposalSha;
function clipGrants(projectId:string,db?:LedgerReader) {
  return rows<DirectorProductionClipAuthorization>(CLIPS,projectId,db).filter(row=>{
    const {authorizationSha,...identity}=row;
    return row.schema==="director-production-clip-authorization-v1" && row.projectId===projectId && row.maxNewRuns===1 && clipTargetValid(row) && sha(identity)===authorizationSha;
  });
}
function clipReservations(projectId:string,authorizationId:string,db?:LedgerReader) {
  return rows<DirectorProductionClipReservation>(CLIP_RESERVATION,projectId,db).filter(row=>{
    const {reservationSha,...identity}=row;
    return row.schema==="director-production-clip-reservation-v1" && row.projectId===projectId && row.authorizationId===authorizationId
      && clipTargetValid(row) && validId(row.requestId) && validId(row.runId) && sha(identity)===reservationSha;
  });
}
export function readDirectorProductionClipAuthorizations(projectId:string) {
  return clipGrants(projectId).map(grant=>{
    const members=clipReservations(projectId,grant.authorizationId).filter(row=>row.authorizationSha===grant.authorizationSha);
    const totals=budget({projectId,kind:"production-clips",authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha,baseMaxNewRuns:grant.maxNewRuns,usedRuns:members.length});
    return {...grant,...totals,reservations:members,status:totals.remainingNewRuns ? "authorized" as const : "exhausted" as const,
      updatedAt:[grant.createdAt,...members.map(row=>row.createdAt),...totals.increments.map(row=>row.createdAt)].sort().at(-1)!};
  });
}
export function readProductionClipReservation(input:{projectId:string;authorizationId:string;requestId:string}) {
  return clipReservations(input.projectId,input.authorizationId).find(row=>row.requestId===input.requestId) ?? null;
}
export function createDirectorProductionClipAuthorization(input:ProductionClipTarget & {projectId:string;requestId:string;userMessageId:string;maxNewRuns:1}) {
  if (!clipTargetValid(input) || !validId(input.projectId) || !validId(input.requestId) || !validId(input.userMessageId) || input.maxNewRuns!==1) throw new PlanningError("Authorize exactly one new clip Run for this exact displayed motion-test proposal.",400);
  return planningTransaction(()=>{
    const db=cockpitDb();
    if (!artist(input.projectId,input.userMessageId,db)) throw new PlanningError("A recorded artist turn is required to authorize this motion Run.",409);
    const authorizationId=idFor("director-production-clip",`${input.projectId}:${input.requestId}`),prior=clipGrants(input.projectId,db).find(row=>row.authorizationId===authorizationId);
    if(prior){if(!sameClipTarget(prior,input)||prior.userMessageId!==input.userMessageId)throw new PlanningError("This artist request already authorizes different clip inputs.",409);return prior;}
    if(db.prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(authorizationId))throw new PlanningError("The clip authorization identity is already occupied.",409);
    const identity={schema:"director-production-clip-authorization-v1" as const,authorizationId,projectId:input.projectId,requestId:input.requestId,userMessageId:input.userMessageId,
      shotId:input.shotId,sourceSha:input.sourceSha,proposalMessageId:input.proposalMessageId,proposalSha:input.proposalSha,maxNewRuns:1 as const,createdAt:new Date().toISOString()};
    const grant={...identity,authorizationSha:sha(identity)};
    writeLedger({id:authorizationId,kind:CLIPS,projectId:input.projectId,shotId:input.shotId,title:"Artist authorized one exact motion-test Run",
      thought:"One new clip only; no automatic variants, replacement retries, other Shots or artistic acceptance.",action:grant,status:"approved",where:"animate",evidence:[input.userMessageId,input.proposalMessageId,input.proposalSha,input.sourceSha]});
    return grant;
  });
}
/** Only createRenderStageJob calls this inside its Run + guarded receipt transaction. */
export function reserveProductionClipInCurrentTransaction(input:ProductionClipReservationInput) {
  const db=cockpitDb(),binding={...input,kind:"production-clips" as const};baseGrant(binding,db);
  const grant=clipGrants(input.projectId,db).find(row=>row.authorizationId===input.authorizationId&&row.authorizationSha===input.authorizationSha);
  if(!grant||!artist(input.projectId,grant.userMessageId,db)||!sameClipTarget(grant,input)||!validId(input.requestId)||!validId(input.runId))throw new PlanningError("This exact motion source is outside the recorded clip authorization.",409);
  const members=clipReservations(input.projectId,input.authorizationId,db).filter(row=>row.authorizationSha===grant.authorizationSha),prior=members.find(row=>row.requestId===input.requestId);
  const totals=budget({...binding,baseMaxNewRuns:grant.maxNewRuns,usedRuns:members.length},db);
  if(prior){if(!sameClipTarget(prior,input))throw new PlanningError("This request already owns different clip inputs.",409);return {runId:prior.runId,replayed:true,budget:totals};}
  if(!totals.remainingNewRuns)throw new PlanningError("This exact clip authorization is exhausted. Read-only recovery and same-Run reconciliation remain free.",409);
  if(rows<DirectorProductionClipReservation>(CLIP_RESERVATION,undefined,db).some(row=>row.runId===input.runId))throw new PlanningError("This clip Run is already charged to a request.",409);
  const reservationId=idFor("director-clip-reservation",`${input.projectId}:${input.authorizationId}:${input.requestId}`);
  if(db.prepare("SELECT 1 FROM director_ledger WHERE id = ?").get(reservationId))throw new PlanningError("The clip generation request identity is already occupied.",409);
  const identity={schema:"director-production-clip-reservation-v1" as const,reservationId,projectId:input.projectId,authorizationId:input.authorizationId,authorizationSha:input.authorizationSha,
    shotId:input.shotId,sourceSha:input.sourceSha,proposalMessageId:input.proposalMessageId,proposalSha:input.proposalSha,requestId:input.requestId,runId:input.runId,createdAt:new Date().toISOString()};
  writeLedger({id:reservationId,kind:CLIP_RESERVATION,projectId:input.projectId,shotId:input.shotId,title:"Motion generation reserved against its exact artist authorization",
    thought:"Run, receipt and one new-Run charge commit atomically. Replay cannot create or debit another Run.",action:{...identity,reservationSha:sha(identity)},status:"approved",where:"animate",evidence:[grant.userMessageId,input.authorizationId,input.runId,input.sourceSha]});
  return {runId:input.runId,replayed:false,budget:{...totals,usedRuns:members.length+1,remainingNewRuns:totals.remainingNewRuns-1}};
}
