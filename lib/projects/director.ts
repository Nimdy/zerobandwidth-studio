import "server-only";
import { randomUUID } from "node:crypto";
import type { DirectorMessage } from "./types";
import { writeLedger } from "@/lib/director/service";
import { DIRECTOR_EVIDENCE_MARKER } from "@/lib/director/authority";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { cockpitDb } from "@/lib/server/sqlite";
import type { DirectorConversationExecution, DirectorConversationMessage, DirectorConversationPostInput } from "@/lib/director/conversation-types";
import { directorReadWithoutProvisionalText } from "@/lib/director/provisional-text";
import { directorReadWithoutHeldWords, directorWithoutHeldWords } from "@/lib/director/withheld-words";
import { planningCanonicalJson, planningJsonValue } from "@/lib/projects/planning/staleness";
import { PlanningError, planningTransaction } from "@/lib/projects/planning/artifact-store";

export type { DirectorMessage } from "./types";

const PROJECT_CHAT_SCHEMA = "project-director-message-v1";

export async function appendDirectorMessage(
  projectId: string,
  msg: Omit<DirectorConversationMessage, "id" | "ts">,
  /*
   * Provenance for a turn that has some -- the authority mode, whether the
   * brain answered, whether its reply was withheld. Optional because the
   * project chat's own turns carry none, and passed through rather than
   * duplicated so THIS stays the only writer of a project-scoped chat turn.
   * The header chat had its own `writeLedger` call, and that second copy is
   * exactly why its turns were invisible to the brain.
   */
  evidence?: readonly string[],
  identity?: { readonly id: string; readonly ts?: string },
): Promise<DirectorConversationMessage> {
  if (identity) {
    const existing = (await readDirectorMessages(projectId, 1000)).find(row => row.id === identity.id);
    if (existing) return existing;
  }
  const full: DirectorConversationMessage = {
    id: identity?.id ?? randomUUID(),
    ts: identity?.ts ?? new Date().toISOString(),
    ...msg,
    conversation: msg.conversation ?? {kind:"reply",source:msg.role === "user" ? "artist" : "advisor"},
  };
  writeLedger({
    id: full.id,
    kind: full.role === "user" ? "project-chat-user" : "project-chat-director",
    projectId,
    shotId: full.shotId,
    title: full.text.slice(0, 300),
    thought: full.text,
    action: { schema: PROJECT_CHAT_SCHEMA, message: full },
    ...(evidence && evidence.length > 0 ? { evidence: [...evidence] } : {}),
    status: "executed",
    where: "system",
  });
  /* The row keeps what the turn recorded, for audit; the writer's caller reads it as every reader does (withheld words by kind and hash). */
  return directorWithoutHeldWords(full);
}

export async function readDirectorMessages(
  projectId: string,
  limit = 200,
): Promise<DirectorConversationMessage[]> {
  const rows = readExistingDirectorLedger((db) =>
    db.prepare(
      `SELECT action_json FROM director_ledger
       WHERE project_id = ?
         AND kind IN ('project-chat-user','project-chat-director')
         AND evidence_json LIKE ?
       ORDER BY updated_at DESC, rowid DESC LIMIT ?`,
    ).all(projectId, `%${DIRECTOR_EVIDENCE_MARKER}%`, limit) as { action_json: string | null }[],
  ) ?? [];
  const out: DirectorConversationMessage[] = [];
  /*
   * Oldest first, so the stable sort below keeps the order in which turns were written when two share a millisecond
   * (an artist's turn and the reply withheld at once). Read newest first, a tie came back reversed or in whatever order
   * SQLite chose, and the Director's account of a withheld reply named the wrong artist message (official CPU CI, 2026-12-13).
   */
  for (const row of rows.reverse()) {
    try {
      const stored = JSON.parse(row.action_json ?? "null") as {
        schema?: unknown;
        message?: unknown;
      } | null;
      if (stored?.schema !== PROJECT_CHAT_SCHEMA || !stored.message) continue;
      /* A withheld answer's words, quoted by its checks' findings or an older lead, are read by kind and hash (S1 disclosure audit). */
      const message = directorReadWithoutHeldWords(row.action_json, stored.message as DirectorConversationMessage);
      if (
        typeof message.id !== "string" ||
        typeof message.ts !== "string" ||
        (message.role !== "user" && message.role !== "assistant") ||
        typeof message.text !== "string"
      ) continue;
      out.push(message);
    } catch {
      /* malformed historical rows stay quarantined */
    }
  }
  return out.sort((a, b) => a.ts.localeCompare(b.ts));
}

/** Durable request identity on the existing ledger; a reconnect never repeats an artist operation. */
export interface DirectorRequestRecord {
  readonly schema: "project-director-request-v1";
  readonly inputSha: string;
  readonly state: "pending" | "complete";
  readonly response?: unknown;
  readonly httpStatus?: number;
  readonly requestId?: string;
  readonly input?: DirectorConversationPostInput;
  readonly attempt?: number;
  readonly conversationOnly?: boolean;
  readonly execution?: DirectorConversationExecution;
  readonly attempts?: readonly { readonly attempt: number; readonly response: unknown; readonly execution?: DirectorConversationExecution }[];
  /** One specialist request on this existing conversation record, never a new acceptance owner. */
  readonly motionDraft?: DirectorMotionDraftBinding;
  /**
   * r14: THE SEMANTIC BASIS of a Studio operation, recorded on the same request (never a fabricated typed phrase). The
   * artist's words stay in `input`; this holds what the application validated from the 35B's reading: the exact command
   * (by its sha), its resolved targets, the reading's Room Pass, and how it may run ("direct" for reads, previews and
   * unadopted drafts; "card" when the artist pressed the proposal card that names this exact command).
   */
  readonly semanticAdmission?: DirectorSemanticAdmission;
}
export interface DirectorSemanticAdmission {
  readonly version: 1;
  readonly kind: string;
  readonly commandSha: string;
  readonly userMessageId: string;
  readonly mode: "direct" | "card";
  readonly roomPassId: string | null;
  readonly model: string | null;
  readonly targets: Readonly<Record<string, string | number | null>>;
  /** mode "card": the server-written proposal message whose card the artist pressed. */
  readonly proposalMessageId?: string;
  readonly admittedAt: string;
}
export interface DirectorMotionDraftBinding {
  readonly shotId: string;
  readonly sourceSha: string;
  readonly userMessageId: string;
  readonly revisionOf?: { readonly messageId: string; readonly candidateId: string; readonly candidateSha256: string };
  readonly inference?: { readonly jobId: string; readonly roomPassId: string };
  /** r10 experiment: admitted on the 35B's validated reading of the artist's words (not a typed draft phrase); its Room Pass. */
  readonly admittedBy?: { readonly kind: "semantic"; readonly roomPassId: string | null; readonly model: string | null;
    /** r11: what the 35B read the artist as asking to change and to keep, handed to the specialist (the interpretation, never the words). */
    readonly changes?: readonly string[]; readonly keep?: readonly string[];
    /** r12: the reading's camera (still / move / unspecified) and pace (slower / faster / unspecified); they shape the draft's schema and checks. */
    readonly camera?: "still" | "frame-subject" | "move" | "unspecified"; readonly pace?: "slower" | "faster" | "unspecified" };
}
export function directorRequestId(projectId: string, requestId: string): string {
  return `director-request:${sha256Hex(JSON.stringify([projectId, requestId]))}`;
}
export function readDirectorMotionDraftRequest(projectId: string, requestId: string): DirectorRequestRecord | null {
  const row=readExistingDirectorLedger(db=>db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-conversation-request'")
    .get(directorRequestId(projectId,requestId),projectId) as {action_json:string}|undefined);
  if (!row) return null;
  try { const value=JSON.parse(row.action_json) as DirectorRequestRecord; return value.schema==="project-director-request-v1" ? value : null; }
  catch { return null; }
}
/** Freeze the selected production inputs on the canonical user request before admission. */
export function bindDirectorMotionDraftRequest(projectId:string,requestId:string,binding:DirectorMotionDraftBinding):DirectorMotionDraftBinding {
  return planningTransaction(()=>{
    const id=directorRequestId(projectId,requestId),db=cockpitDb();
    const row=db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-conversation-request'").get(id,projectId) as {action_json:string}|undefined;
    if(!row)throw new PlanningError("A motion draft needs its recorded Director request.",409);
    const record=JSON.parse(row.action_json) as DirectorRequestRecord;
    if(record.input?.command||!record.input?.text||record.input.shotId&&record.input.shotId!==binding.shotId)throw new PlanningError("The motion draft target differs from its recorded user request.",409);
    if(record.motionDraft){
      if(record.motionDraft.shotId!==binding.shotId||record.motionDraft.userMessageId!==binding.userMessageId
        ||JSON.stringify(record.motionDraft.revisionOf)!==JSON.stringify(binding.revisionOf))throw new PlanningError("This request already names another motion draft.",409);
      return record.motionDraft;
    }
    if(binding.revisionOf&&(!binding.revisionOf.messageId||!binding.revisionOf.candidateId||!/^[a-f0-9]{64}$/.test(binding.revisionOf.candidateSha256)))throw new PlanningError("The motion revision needs its exact existing candidate identity.",409);
    if(record.state!=="pending"||!/^[a-f0-9]{64}$/.test(binding.sourceSha))throw new PlanningError("This conversation cannot admit another motion draft.",409);
    db.prepare("UPDATE director_ledger SET action_json = ?, updated_at = ? WHERE id = ? AND project_id = ?")
      .run(JSON.stringify({...record,motionDraft:binding}),new Date().toISOString(),id,projectId);
    return binding;
  });
}
/** r14: record a validated semantic admission on its pending request, once; a second, different one is refused. */
export function bindDirectorSemanticAdmission(projectId:string,requestId:string,admission:DirectorSemanticAdmission):DirectorSemanticAdmission {
  return planningTransaction(()=>{
    const id=directorRequestId(projectId,requestId),db=cockpitDb();
    const row=db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-conversation-request'").get(id,projectId) as {action_json:string}|undefined;
    if(!row)throw new PlanningError("A semantic operation needs its recorded Director request.",409);
    const record=JSON.parse(row.action_json) as DirectorRequestRecord;
    if(record.semanticAdmission){
      if(record.semanticAdmission.commandSha!==admission.commandSha||record.semanticAdmission.userMessageId!==admission.userMessageId)throw new PlanningError("This request already admits another operation.",409);
      return record.semanticAdmission;
    }
    if(record.state!=="pending"||!/^[a-f0-9]{64}$/.test(admission.commandSha))throw new PlanningError("This conversation cannot admit another operation.",409);
    /* ONE PRESS PER CARD (review r14, finding 1): a card admitted on any other request of this project is spent. Checked in
       the same transaction as the write, so two presses of one card (a double click, two tabs) cannot both be admitted. */
    if(admission.mode==="card"){
      if(!admission.proposalMessageId)throw new PlanningError("A card press names its card.",409);
      const others=db.prepare("SELECT id, action_json FROM director_ledger WHERE project_id = ? AND kind = 'project-conversation-request' AND id <> ? AND instr(action_json, ?) > 0")
        .all(projectId,id,admission.proposalMessageId) as {id:string;action_json:string}[];
      if(others.some(other=>(JSON.parse(other.action_json) as DirectorRequestRecord).semanticAdmission?.proposalMessageId===admission.proposalMessageId))
        throw new PlanningError("This card was already pressed, so nothing was done again.",409);
    }
    db.prepare("UPDATE director_ledger SET action_json = ?, updated_at = ? WHERE id = ? AND project_id = ?")
      .run(JSON.stringify({...record,semanticAdmission:admission}),new Date().toISOString(),id,projectId);
    return admission;
  });
}
/** A crash after reservation may recover this exact Room Pass; it never buys another completion. */
export function reserveDirectorMotionDraftInference(projectId:string,requestId:string,jobId:string,roomPassId:string):{claimed:boolean;inference:NonNullable<DirectorMotionDraftBinding["inference"]>} {
  return planningTransaction(()=>{
    const id=directorRequestId(projectId,requestId),db=cockpitDb();
    const row=db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-conversation-request'").get(id,projectId) as {action_json:string}|undefined;
    const record=row?JSON.parse(row.action_json) as DirectorRequestRecord:null;
    if(!record?.motionDraft)throw new PlanningError("The motion draft request has no frozen source binding.",409);
    if(record.motionDraft.inference){
      if(record.motionDraft.inference.jobId!==jobId)throw new PlanningError("This motion request already spent its one model completion.",409);
      return {claimed:false,inference:record.motionDraft.inference};
    }
    const inference={jobId,roomPassId};
    db.prepare("UPDATE director_ledger SET action_json = ?, updated_at = ? WHERE id = ? AND project_id = ?")
      .run(JSON.stringify({...record,motionDraft:{...record.motionDraft,inference}}),new Date().toISOString(),id,projectId);
    return {claimed:true,inference};
  });
}
function conversationResponse(record: DirectorRequestRecord) {
  return record.response as { readonly operation?: unknown; readonly userMessage?: DirectorConversationMessage;
    readonly assistantMessage?: DirectorConversationMessage; readonly plan?: { readonly action?: string } } | undefined;
}
/** Old failed chat rows remain retryable only when their actual failed Director Room proves the scope. */
function failedConversation(projectId: string, record: DirectorRequestRecord): boolean {
  const response = conversationResponse(record);
  if (record.input?.command || response?.operation || response?.plan?.action !== "reply") return false;
  if (record.conversationOnly === true) return record.execution?.phase === "failed" && record.execution.retryable === true;
  const passId = response?.assistantMessage?.roomPassId;
  if (!passId || !response?.userMessage || response.assistantMessage?.action !== "reply") return false;
  return !!cockpitDb().prepare("SELECT 1 FROM room_passes WHERE project_id = ? AND pass_id = ? AND pass = 'director' AND role = 'chat' AND status = 'failed' LIMIT 1").get(projectId,passId);
}
export function beginDirectorRequest(projectId: string, requestId: string, input: unknown, retry = false): { readonly id: string; readonly claimed: boolean; readonly record: DirectorRequestRecord } {
  // Retry is transport intent; every creative/production input remains hash-bound exactly as before.
  const canonicalInput = { ...(input as DirectorConversationPostInput) }; delete canonicalInput.retry;
  const id = directorRequestId(projectId, requestId), inputSha = sha256Hex(planningCanonicalJson(planningJsonValue(canonicalInput))), ts = new Date().toISOString();
  const record: DirectorRequestRecord = { schema: "project-director-request-v1", inputSha, state: "pending", requestId, input:canonicalInput, attempt:1 };
  const db = cockpitDb();
  return planningTransaction(() => {
  if (retry && !db.prepare("SELECT 1 FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-conversation-request'").get(id,projectId)) throw new PlanningError("No recorded failed conversation exists for this retry.",409);
  const inserted = db.prepare(`INSERT OR IGNORE INTO director_ledger
    (id,kind,project_id,title,thought,evidence_json,action_json,status,where_stage,created_at,updated_at)
    VALUES (?, 'project-conversation-request', ?, 'Explicit conversation request', NULL, ?, ?, 'executing', 'system', ?, ?)`)
    .run(id, projectId, JSON.stringify([DIRECTOR_EVIDENCE_MARKER]), JSON.stringify(record), ts, ts);
  const saved = db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-conversation-request'").get(id,projectId) as { action_json: string } | undefined;
  if (!saved) throw new PlanningError("The conversation request could not be recorded.",409);
  const exact = JSON.parse(saved.action_json) as DirectorRequestRecord;
  /* A replay or a retry reads the record without provisional text (S1 delivery), whenever it was written; the row is kept as stored. */
  const read = (value: DirectorRequestRecord) => directorReadWithoutHeldWords(saved.action_json, directorReadWithoutProvisionalText(saved.action_json, value));
  if (exact.schema !== record.schema || exact.inputSha !== inputSha) throw new PlanningError("This request ID already names a different conversation turn. Use a new request ID for a different instruction.",409);
  if (retry) {
    if (exact.state !== "complete") throw new PlanningError("This conversation attempt is still resolving. Reconnect instead of starting another call.",409);
    if (canonicalInput.command || !failedConversation(projectId,exact)) throw new PlanningError("Only a failed read-only Director conversation can be retried. Recorded artist actions are never repeated.",409);
    const attempt = (exact.attempt ?? 1)+1, previous = conversationResponse(exact);
    const execution: DirectorConversationExecution = {requestId,requestLedgerId:id,attempt,phase:"reading-context",startedAt:ts,updatedAt:ts,
      userMessageId:previous?.userMessage?.id ?? `${id}:user`,assistantMessageId:null,roomPassId:null,model:null,answerPieces:0,answerChars:0,answerPreview:"",error:null,retryable:false,input:canonicalInput};
    const next: DirectorRequestRecord = {...exact,requestId,input:canonicalInput,attempt,state:"pending",conversationOnly:true,execution,
      attempts:[...(exact.attempts ?? []),{attempt:exact.attempt ?? 1,response:exact.response,...(exact.execution ? {execution:exact.execution} : {})}]};
    db.prepare("UPDATE director_ledger SET action_json = ?, status = 'executing', updated_at = ? WHERE id = ? AND project_id = ?").run(JSON.stringify(next),ts,id,projectId);
    return {id,claimed:true,record:read(next)};
  }
  return { id, claimed: Number(inserted.changes) === 1, record: read(exact) };
  });
}
/** Update the existing request row; an older attempt cannot replace a later retry. */
export function recordDirectorConversationExecution(id: string, projectId: string, attempt: number, patch: Partial<DirectorConversationExecution>): DirectorConversationExecution | null {
  const db=cockpitDb();
  return planningTransaction(() => {
    const row=db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-conversation-request'").get(id,projectId) as {action_json:string}|undefined;
    if (!row) return null;
    const record=JSON.parse(row.action_json) as DirectorRequestRecord;
    if (record.state!=="pending" || (record.attempt ?? 1)!==attempt || !record.requestId || !record.input || record.input.command) return null;
    const stamp=new Date().toISOString();
    const initial:DirectorConversationExecution={requestId:record.requestId,requestLedgerId:id,attempt,phase:"reading-context",startedAt:stamp,updatedAt:stamp,
      userMessageId:null,assistantMessageId:null,roomPassId:null,model:null,answerPieces:0,answerChars:0,answerPreview:"",error:null,retryable:false,input:record.input};
    /* Progress only (S1 delivery): whatever a writer passes, this execution stores no model text; its readers see none either. */
    const execution={...initial,...record.execution,...patch,answerPreview:"",requestId:record.requestId,requestLedgerId:id,attempt,input:record.input,updatedAt:stamp};
    db.prepare("UPDATE director_ledger SET action_json = ?, updated_at = ? WHERE id = ? AND project_id = ?").run(JSON.stringify({...record,conversationOnly:true,execution}),stamp,id,projectId);
    return execution;
  });
}
export function readDirectorConversationExecution(projectId: string): DirectorConversationExecution | null {
  const row=readExistingDirectorLedger(db=>db.prepare("SELECT action_json FROM director_ledger WHERE project_id = ? AND kind = 'project-conversation-request' ORDER BY updated_at DESC, rowid DESC LIMIT 1").get(projectId) as {action_json:string}|undefined);
  if (!row) return null;
  try {
    const record=JSON.parse(row.action_json) as DirectorRequestRecord;
    return record.schema==="project-director-request-v1" && record.conversationOnly===true && record.execution
      ? {...record.execution,answerPreview:"",retryable:record.state==="complete" && record.execution.retryable} : null;
  } catch {return null;}
}
export function finishDirectorRequest(id: string, projectId: string, record: DirectorRequestRecord, response: unknown, httpStatus: number): void {
  const db=cockpitDb();
  planningTransaction(()=>{
    const row=db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-conversation-request'").get(id,projectId) as {action_json:string}|undefined;
    if (!row) return;
    const current=JSON.parse(row.action_json) as DirectorRequestRecord;
    if (current.inputSha!==record.inputSha || current.state!=="pending" || (current.attempt ?? 1)!==(record.attempt ?? 1)) return;
    const outcome: DirectorRequestRecord = { ...current, state: "complete", response, httpStatus };
    db.prepare("UPDATE director_ledger SET action_json = ?, status = 'executed', updated_at = ? WHERE id = ? AND project_id = ?").run(JSON.stringify(outcome),new Date().toISOString(),id,projectId);
  });
}
