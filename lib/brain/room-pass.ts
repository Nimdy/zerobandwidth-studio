import "server-only";
import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import { emitTrace } from "@/lib/trace/runtime";
import { writeLedger } from "@/lib/director/service";
import type { ChatMsg } from "@/lib/brain/prompts";
import type { BrainChatOptions, BrainChatResult, BrainRole, BrainServerTimings, BrainServerUsage, BrainTruncation } from "@/lib/brain/client";

/**
 * THE ROOM PASS RECORD: every brain pass under the script leaves the FULL
 * data behind -- the prompt it was given, the raw answer, how long it took,
 * which attempt, what was kept, what was dropped and why, and the Director's
 * own reasoning -- so how and why a board came out the way it did can be
 * read back later rather than guessed.
 *
 * The owner, 2026-09-03: "we are capturing the full data on these so we can
 * verify how and why things did what it did right in the telemetry data?...
 * this is very important to have as we do this." Until this, a render was
 * fully recorded (jobs, receipts, trace, render attempts) and a brain pass
 * left only its result on the board.
 *
 * Three places, on purpose. `room_passes` holds one row PER CALL with the
 * prompt and the answer whole (a pass that fans out per scene has a row per
 * scene). The trace log gets one event per pass, so the pass sits in time
 * beside the renders. The Director ledger gets one row per pass with the
 * 5W: what it proposed, why (its thinking), the evidence (counts and drops),
 * so the artist can argue with it where the other Director rows are.
 */
export type RoomPassName =
  | "treatment-card"
  | "worlds"
  | "outline"
  | "panels"
  | "dp"
  | "casting"
  | "hue-revision"
  | "negation-revision"
  /** The Director sidebar's conversation (#154): one call per answered message, its context pack whole. */
  | "director"
  /** The Project Bible's reader (#166): one call per manifest section. */
  | "bible"
  /** Direction A / B / C (#167): the three structures, then one call per option. */
  | "directions"
  /** A casting card designed in conversation (#169): one call per artist message, or a library record's fit note. */
  | "casting-design"
  /**
   * The Director's planning passes (design §3.2), one row per call on the
   * planner role, each a fresh request built from this project's stored
   * digests. Part of `lib/projects/planning/stages/`.
   */
  | "song-notes"
  | "film-notes"
  | "film-pitches"
  | "film-design-style"
  | "film-design-presence"
  | "film-design-place"
  | "film-design-props"
  | "film-design-angles"
  | "film-scenes"
  | "film-blocking"
  | "film-shots"
  | "pitches"
  | "design-style"
  | "design-presence"
  | "design-place"
  | "design-props"
  | "section-plan"
  | "shots"
  | "revise-panel";

export interface RoomPassDrop {
  readonly what: string;
  readonly reason: string;
}

/**
 * WHICH BRAIN ANSWERED, AND HOW IT STOPPED (2026-09-24). Heard from the
 * client's `onResult`, or from the `result` a truncated BrainError carries.
 * A brain that reports nothing (a test stub) leaves the model, finish and
 * reasoning null; the role is the one the call asked for.
 */
export interface RoomPassBrainRecord {
  readonly role: BrainRole;
  readonly model: string | null;
  readonly finishReason: string | null;
  readonly truncated: BrainTruncation | null;
  readonly reasoning: string | null;
  readonly reasoningTokens: number | null;
  /** The server's own `usage` and `timings` for the call, as it sent them (P8); null when it sent none or nothing reports. */
  readonly usage: BrainServerUsage | null;
  readonly timings: BrainServerTimings | null;
}

export interface RoomPassCallRecord {
  readonly callIndex: number;
  readonly sceneNumber: number | null;
  readonly attempt: number;
  readonly messages: readonly ChatMsg[];
  readonly answer: string | null;
  readonly error: string | null;
  readonly ms: number;
  readonly options: BrainChatOptions;
  readonly brain: RoomPassBrainRecord;
}

export interface RoomPassFinish {
  readonly status: "ok" | "thin" | "failed";
  /** One line: what the pass produced. */
  readonly summary: string;
  /** Kept counts and the like, as the pass reports them. */
  readonly result?: Record<string, unknown>;
  readonly dropped?: readonly RoomPassDrop[];
  /** The Director's own reasoning, verbatim, when the pass returns one. */
  readonly thinking?: string | null;
}

export interface RoomPass {
  readonly id: string;
  readonly pass: RoomPassName;
  readonly projectId: string;
  /** The brain call, recorded. Same signature as `brainChat`; pass a scene to file the row under it. */
  chat: (messages: ChatMsg[], options?: BrainChatOptions, sceneNumber?: number | null) => Promise<string>;
  /** Number the attempt for a retry loop; the next call records it. */
  attempt: (n: number) => void;
  finish: (outcome: RoomPassFinish) => void;
  readonly calls: readonly RoomPassCallRecord[];
}

export interface RoomPassDependencies {
  readonly brain: (messages: ChatMsg[], options?: BrainChatOptions) => Promise<string>;
  readonly now?: () => number;
}

function insertCall(pass: RoomPass, call: RoomPassCallRecord, finish: RoomPassFinish | null): void {
  cockpitDb()
    .prepare(
      `INSERT INTO room_passes (id, pass_id, ts, project_id, pass, scene_number, call_index, attempt, status, ms,
         prompt_chars, answer_chars, prompt_json, answer_text, error, result_json, dropped_json, thinking, summary,
         model, role, finish_reason, truncated, reasoning_tokens, reasoning_text, usage_json, timings_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      pass.id,
      new Date().toISOString(),
      pass.projectId,
      pass.pass,
      call.sceneNumber,
      call.callIndex,
      call.attempt,
      finish ? finish.status : call.error ? "failed" : "ok",
      call.ms,
      call.messages.reduce((n, m) => n + m.content.length, 0),
      call.answer?.length ?? 0,
      JSON.stringify(call.messages),
      call.answer,
      call.error,
      finish?.result ? JSON.stringify(finish.result) : null,
      finish?.dropped ? JSON.stringify(finish.dropped) : null,
      finish?.thinking ?? null,
      finish?.summary ?? null,
      call.brain.model,
      call.brain.role,
      call.brain.finishReason,
      call.brain.truncated,
      call.brain.reasoningTokens,
      call.brain.reasoning,
      call.brain.usage ? JSON.stringify(call.brain.usage) : null,
      call.brain.timings ? JSON.stringify(call.brain.timings) : null,
    );
}

function brainRecord(options: BrainChatOptions, result: BrainChatResult | null): RoomPassBrainRecord {
  return {
    role: result?.role ?? options.role ?? "chat",
    model: result?.model ?? null,
    finishReason: result?.finishReason ?? null,
    truncated: result?.truncated ?? null,
    reasoning: result?.reasoning ?? null,
    reasoningTokens: result ? result.reasoningTokens : null,
    usage: result?.usage ?? null,
    timings: result?.timings ?? null,
  };
}

/* A BrainError carries what the brain sent before a truncation, for the record; read by shape so a stub's plain Error needs nothing. */
function failedResult(error: unknown): BrainChatResult | null {
  const result = (error as { result?: unknown } | null)?.result;
  return result && typeof result === "object" ? (result as BrainChatResult) : null;
}

/**
 * Start a pass. Calls are buffered and written when the pass finishes, so
 * the rows carry the pass's outcome; a pass that never finishes (a thrown
 * route) is written by `finish` in the caller's catch, or lost with the
 * request -- the trace event is the only thing that outlives that.
 */
export function startRoomPass(
  input: { readonly pass: RoomPassName; readonly projectId: string },
  deps: RoomPassDependencies,
): RoomPass {
  const now = deps.now ?? Date.now;
  const calls: RoomPassCallRecord[] = [];
  let attempt = 1;
  let finished = false;
  /* Numbered at the START of a call: three angles asked at once all read calls.length as 0 before any had landed. */
  let nextCallIndex = 0;
  const pass: RoomPass = {
    id: randomUUID(),
    pass: input.pass,
    projectId: input.projectId,
    calls,
    attempt: (n) => { attempt = n; },
    chat: async (messages, options = {}, sceneNumber = null) => {
      const started = now();
      const callIndex = nextCallIndex++;
      let heard: BrainChatResult | null = null;
      const listened: BrainChatOptions = {
        ...options,
        onResult: (result) => {
          heard = result;
          options.onResult?.(result);
        },
      };
      try {
        const answer = await deps.brain(messages, listened);
        calls.push({ callIndex, sceneNumber, attempt, messages, answer, error: null, ms: now() - started, options, brain: brainRecord(options, heard) });
        return answer;
      } catch (error) {
        calls.push({ callIndex, sceneNumber, attempt, messages, answer: null, error: error instanceof Error ? error.message : String(error), ms: now() - started, options, brain: brainRecord(options, heard ?? failedResult(error)) });
        throw error;
      }
    },
    finish: (outcome) => {
      if (finished) return;
      finished = true;
      for (const call of calls) insertCall(pass, call, outcome);
      const ms = calls.reduce((n, call) => n + call.ms, 0);
      const dropped = outcome.dropped ?? [];
      emitTrace({
        source: "room",
        kind: "room.pass",
        level: outcome.status === "ok" ? "info" : "warn",
        projectId: pass.projectId,
        message: `${pass.pass}: ${outcome.summary}`,
        path: ["writers-room", pass.pass],
        meta: {
          passId: pass.id,
          calls: calls.length,
          failedCalls: calls.filter((call) => call.error !== null).length,
          ms,
          status: outcome.status,
          dropped: dropped.length,
          ...(outcome.result ?? {}),
        },
      });
      writeLedger({
        kind: "room-pass",
        severity: outcome.status === "ok" ? "info" : "warn",
        projectId: pass.projectId,
        title: `${PASS_TITLE[pass.pass]}: ${outcome.summary}`,
        thought: outcome.thinking ?? null,
        evidence: [
          `${calls.length} brain call${calls.length === 1 ? "" : "s"}, ${Math.round(ms / 1000)} s, status ${outcome.status}`,
          ...dropped.map((drop) => `dropped ${drop.what}: ${drop.reason}`),
        ],
        action: { passId: pass.id, pass: pass.pass, result: outcome.result ?? null },
        status: "info",
      });
    },
  };
  return pass;
}

const PASS_TITLE: Record<RoomPassName, string> = {
  "film-scenes": "Film scene timing",
  "film-blocking": "Film blocking",
  "film-shots": "Film scene shots",
  "treatment-card": "Treatment card",
  worlds: "Three worlds",
  outline: "Outline",
  panels: "Panels",
  dp: "DP pass",
  casting: "Casting",
  "hue-revision": "Hue revision",
  "negation-revision": "Negation revision",
  director: "Director conversation",
  bible: "Project Bible",
  directions: "Direction A / B / C",
  "casting-design": "Casting design",
  "song-notes": "Song notes",
  "film-notes": "Film notes",
  "film-pitches": "Film choices",
  "film-design-style": "Film style",
  "film-design-presence": "Film presence",
  "film-design-place": "Film place",
  "film-design-props": "Film props",
  "film-design-angles": "Film locations plan",
  pitches: "Three pitches",
  "design-style": "Style lock",
  "design-presence": "Presence",
  "design-place": "Place design",
  "design-props": "Props",
  "section-plan": "Section plan",
  shots: "Section shots",
  "revise-panel": "Panel revision",
};

export interface RoomPassRow {
  readonly id: string;
  readonly passId: string;
  readonly ts: string;
  readonly projectId: string;
  readonly pass: RoomPassName;
  readonly sceneNumber: number | null;
  readonly callIndex: number;
  readonly attempt: number;
  readonly status: string;
  readonly ms: number;
  readonly promptChars: number;
  readonly answerChars: number;
  readonly messages: readonly ChatMsg[];
  readonly answer: string | null;
  readonly error: string | null;
  readonly result: Record<string, unknown> | null;
  readonly dropped: readonly RoomPassDrop[];
  readonly thinking: string | null;
  readonly summary: string | null;
  /** The endpoint's own model id; null on rows written before 2026-09-24 or when it could not be read. */
  readonly model: string | null;
  /** The brain role that answered; null on rows written before 2026-09-24. */
  readonly role: BrainRole | null;
  readonly finishReason: string | null;
  /** "length" or "no-done" when the answer stopped short. */
  readonly truncated: BrainTruncation | null;
  readonly reasoningTokens: number | null;
  /** The model's own `reasoning_content`, whole; `thinking` stays the pass's stated reasoning. */
  readonly reasoning: string | null;
  /**
   * THE SERVER'S OWN TOKEN COUNTS (gap analysis M2/P8, 2026-11-25): its `usage` and llama-server's `timings` for this
   * call, as it sent them, so a prompt's size is read from the server rather than estimated from its characters. On a
   * stream llama-server sends `timings` (the prompt tokens it read, `promptN`, plus those it reused, `cacheN`, and the
   * tokens it wrote, `predictedN`) and no `usage` unless asked, and nothing here asks. Null on rows written before
   * 2026-11-25, and when the server sent none.
   */
  readonly usage: BrainServerUsage | null;
  readonly timings: BrainServerTimings | null;
}

/** The passes for a project, newest first, every call whole. */
export function readRoomPasses(projectId: string, limit = 60): RoomPassRow[] {
  const rows = cockpitDb()
    .prepare(`SELECT * FROM room_passes WHERE project_id = ? ORDER BY ts DESC, call_index ASC LIMIT ?`)
    .all(projectId, limit) as Record<string, unknown>[];
  return rows.map(roomPassRow);
}

/**
 * ONE PASS, every call whole, in call order: what a Director turn read and
 * answered (#154). Scoped to the project, so another project's pass id reads
 * as nothing.
 */
export function readRoomPass(projectId: string, passId: string): RoomPassRow[] {
  const rows = cockpitDb()
    .prepare(`SELECT * FROM room_passes WHERE project_id = ? AND pass_id = ? ORDER BY call_index ASC, ts ASC`)
    .all(projectId, passId) as Record<string, unknown>[];
  return rows.map(roomPassRow);
}

function roomPassRow(row: Record<string, unknown>): RoomPassRow {
  return {
    id: String(row.id),
    passId: String(row.pass_id),
    ts: String(row.ts),
    projectId: String(row.project_id),
    pass: row.pass as RoomPassName,
    sceneNumber: row.scene_number === null ? null : Number(row.scene_number),
    callIndex: Number(row.call_index),
    attempt: Number(row.attempt),
    status: String(row.status),
    ms: Number(row.ms),
    promptChars: Number(row.prompt_chars),
    answerChars: Number(row.answer_chars),
    messages: JSON.parse(String(row.prompt_json)) as ChatMsg[],
    answer: row.answer_text === null ? null : String(row.answer_text),
    error: row.error === null ? null : String(row.error),
    result: row.result_json ? (JSON.parse(String(row.result_json)) as Record<string, unknown>) : null,
    dropped: row.dropped_json ? (JSON.parse(String(row.dropped_json)) as RoomPassDrop[]) : [],
    thinking: row.thinking === null ? null : String(row.thinking),
    summary: row.summary === null ? null : String(row.summary),
    model: row.model == null ? null : String(row.model),
    role: row.role == null ? null : (row.role as BrainRole),
    finishReason: row.finish_reason == null ? null : String(row.finish_reason),
    truncated: row.truncated == null ? null : (row.truncated as BrainTruncation),
    reasoningTokens: row.reasoning_tokens == null ? null : Number(row.reasoning_tokens),
    reasoning: row.reasoning_text == null ? null : String(row.reasoning_text),
    usage: measuredJson<BrainServerUsage>(row.usage_json),
    timings: measuredJson<BrainServerTimings>(row.timings_json),
  };
}

/* A measurement column read back: an object, or null when it is absent or not a JSON object, so one bad value never breaks a read of the pass. */
function measuredJson<T>(value: unknown): T | null {
  if (value == null) return null;
  try {
    const parsed: unknown = JSON.parse(String(value));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as T) : null;
  } catch {
    return null;
  }
}
