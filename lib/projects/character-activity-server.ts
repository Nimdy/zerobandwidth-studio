import "server-only";

import { cockpitDb } from "@/lib/server/sqlite";
import type { ComfyRef } from "@/lib/projects/types";

const CHARACTER_RENDER_KINDS = [
  "character-view",
  "character-look",
  "character-edit",
  "character-shot",
] as const;

interface ActivityRow {
  id: string;
  kind: string;
  status: string;
  shot_label: string | null;
  character_look_name: string | null;
  template_id: string | null;
  workflow_hash: string | null;
  prompt_id: string | null;
  seed: number | null;
  width: number | null;
  height: number | null;
  render_seconds: number | null;
  error: string | null;
  prompt_raw: string | null;
  negative_prompt: string | null;
  active_weight_ref: string | null;
  artifact_keyframe_json: string;
  created_at: string;
  finished_at: string | null;
}

export interface CharacterRenderActivityItem {
  id: string;
  kind: string;
  status: string;
  characterName: string | null;
  subject: string | null;
  templateId: string | null;
  workflowHash: string | null;
  promptId: string | null;
  seed: number | null;
  dimensions: string | null;
  renderSeconds: number | null;
  error: string | null;
  prompt: string | null;
  negativePrompt: string | null;
  activeWeightRef: string | null;
  artifact: ComfyRef | null;
  createdAt: string;
  finishedAt: string | null;
}

function artifactRef(raw: string): ComfyRef | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const candidate =
      parsed.image && typeof parsed.image === "object"
        ? (parsed.image as Record<string, unknown>)
        : parsed;
    if (typeof candidate.filename !== "string" || !candidate.filename) return null;
    return {
      filename: candidate.filename,
      subfolder: typeof candidate.subfolder === "string" ? candidate.subfolder : "",
      type: typeof candidate.type === "string" ? candidate.type : "output",
    };
  } catch {
    return null;
  }
}

/** Read-only projection of durable render telemetry for one reusable actor. */
export function characterRenderActivity(
  characterId: string,
  limit = 30,
): CharacterRenderActivityItem[] {
  const boundedLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
  const placeholders = CHARACTER_RENDER_KINDS.map(() => "?").join(", ");
  const rows = cockpitDb()
    .prepare(
      `SELECT id, kind, status, shot_label, character_look_name, template_id,
              workflow_hash, prompt_id, seed, width, height, render_seconds,
              error, prompt_raw, negative_prompt, active_weight_ref,
              artifact_keyframe_json, created_at, finished_at
       FROM telemetry_render_attempts
       WHERE shot_id = ? AND kind IN (${placeholders})
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(characterId, ...CHARACTER_RENDER_KINDS, boundedLimit) as unknown as ActivityRow[];

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    characterName: row.shot_label,
    subject: row.character_look_name,
    templateId: row.template_id,
    workflowHash: row.workflow_hash,
    promptId: row.prompt_id,
    seed: row.seed,
    dimensions: row.width && row.height ? `${row.width}×${row.height}` : null,
    renderSeconds:
      row.render_seconds == null ? null : Math.round(row.render_seconds * 10) / 10,
    error: row.error,
    prompt: row.prompt_raw,
    negativePrompt: row.negative_prompt,
    activeWeightRef: row.active_weight_ref,
    artifact: artifactRef(row.artifact_keyframe_json),
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  }));
}
