import "server-only";

import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import type { LabTextTask } from "@/lib/lab/prompt-presets";

/**
 * THE PROMPT TAB'S RECORD (`lab_text_runs`): every answer the CPU brains
 * wrote for the artist, with the exact instruction and its SHA-256, the
 * sampling parameters and seed, the input (by digest for a picture or a clip)
 * and the answer. Read by the Prompt tab and nothing else: no Lab admission
 * reads this table (tests/lab-prompt.test.mjs), so an answer reaches a render
 * only when the artist pastes it into a box and presses Render.
 */

export interface LabTextRunRecord {
  readonly textRunId: string;
  readonly task: LabTextTask;
  readonly presetId: string;
  readonly presetVersion: number;
  readonly instruction: string;
  readonly instructionSha256: string;
  readonly engineRole: string;
  readonly endpoint: string;
  readonly model: string | null;
  readonly params: Readonly<Record<string, unknown>>;
  readonly input: Readonly<Record<string, unknown>>;
  readonly status: "succeeded" | "failed";
  readonly output: string | null;
  readonly reasoning: string | null;
  readonly finishReason: string | null;
  readonly error: string | null;
  readonly durationMs: number | null;
  readonly createdAt: string;
}

interface LabTextRunRow {
  text_run_id: string;
  task: LabTextTask;
  preset_id: string;
  preset_version: number;
  instruction: string;
  instruction_sha256: string;
  engine_role: string;
  endpoint: string;
  model: string | null;
  params_json: string;
  input_json: string;
  status: "succeeded" | "failed";
  output: string | null;
  reasoning: string | null;
  finish_reason: string | null;
  error: string | null;
  duration_ms: number | null;
  created_at: string;
}

function rowToRecord(row: LabTextRunRow): LabTextRunRecord {
  return Object.freeze({
    textRunId: row.text_run_id,
    task: row.task,
    presetId: row.preset_id,
    presetVersion: Number(row.preset_version),
    instruction: row.instruction,
    instructionSha256: row.instruction_sha256,
    engineRole: row.engine_role,
    endpoint: row.endpoint,
    model: row.model,
    params: JSON.parse(row.params_json) as Record<string, unknown>,
    input: JSON.parse(row.input_json) as Record<string, unknown>,
    status: row.status,
    output: row.output,
    reasoning: row.reasoning,
    finishReason: row.finish_reason,
    error: row.error,
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    createdAt: row.created_at,
  });
}

export function insertLabTextRun(record: LabTextRunRecord): LabTextRunRecord {
  cockpitDb().prepare(
    `INSERT INTO lab_text_runs (
       text_run_id, task, preset_id, preset_version, instruction, instruction_sha256, engine_role, endpoint, model,
       params_json, input_json, status, output, reasoning, finish_reason, error, duration_ms, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    record.textRunId,
    record.task,
    record.presetId,
    record.presetVersion,
    record.instruction,
    record.instructionSha256,
    record.engineRole,
    record.endpoint,
    record.model,
    JSON.stringify(record.params),
    JSON.stringify(record.input),
    record.status,
    record.output,
    record.reasoning,
    record.finishReason,
    record.error,
    record.durationMs,
    record.createdAt,
  );
  return record;
}

export function listLabTextRuns(limit = 20): readonly LabTextRunRecord[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare("SELECT * FROM lab_text_runs ORDER BY created_at DESC LIMIT ?").all(Math.max(1, Math.min(100, limit)))) ?? [];
    return Object.freeze((rows as LabTextRunRow[]).map(rowToRecord));
  } catch (error) {
    if (error instanceof Error && /no such table/i.test(error.message)) return Object.freeze([]);
    throw error;
  }
}
