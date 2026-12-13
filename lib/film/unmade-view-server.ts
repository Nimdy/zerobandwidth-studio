import "server-only";

import { createHash } from "node:crypto";
import { readRoomPasses, type RoomPassRow } from "@/lib/brain/room-pass";
import { directorReadRoomPassRows } from "@/lib/director/room-pass-delivery";
import { getProjectReadOnly } from "@/lib/projects/store";
import { shotNumber } from "@/lib/projects/shot-number";
import { listPlanningArtifactsOfKind } from "@/lib/projects/planning/artifact-store";
import { listPlanningJobs } from "@/lib/projects/planning/job-store";
import { extractPlannerJson } from "@/lib/projects/planning/stage-kit";
import { DIRECTOR_KINDS } from "@/lib/projects/planning/stages/shared";
import { planningSha, type PlanningArtifact } from "@/lib/projects/planning/staleness";
import type { JsonValue } from "@/lib/receipts/types";
import { filmCutPlan } from "@/lib/film/soundtrack-store-server";
import {
  composeFilmUnmade,
  type UnmadeAttemptRow,
  type UnmadeCallEvidence,
  type UnmadeEvidence,
  type UnmadePassEvidence,
  type UnmadeRecordEvidence,
  type UnmadeShotEvidence,
  type UnmadeView,
} from "@/lib/film/unmade-model";

/**
 * THE UNMADE'S READ (`GET /api/projects/[projectId]/film/unmade`).
 * Server-only; nothing here writes.
 *
 * Reads, with the readers that already exist: the project record
 * (`getProjectReadOnly`: its shots, their panels' plan rows, the board's
 * treatment card and directions, the Bible's entries), every planning record
 * of every Director kind (`listPlanningArtifactsOfKind`), every room pass call
 * (`readRoomPasses`) and the planning jobs (`listPlanningJobs`). Each answer
 * is read with the stage kit's own `extractPlannerJson`, so what this tree
 * reads of an answer is what the kit read.
 *
 * The reasoning's words never enter the tree: only their size. One call's
 * reasoning or answer is served on its own request (`filmUnmadeCallText`),
 * when a person expands it. The answers and plans in the tree are the
 * project's own and this route is a local read: nothing here reaches an
 * export or a publish.
 */

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function attemptRows(result: Record<string, unknown> | null): UnmadeAttemptRow[] | null {
  const rows = result?.attempts;
  if (!Array.isArray(rows)) return null;
  return rows.map((raw) => {
    const row = object(raw) ?? {};
    return {
      page: typeof row.page === "number" ? row.page : 0,
      attempt: typeof row.attempt === "number" ? row.attempt : 0,
      repair: typeof row.repair === "number" ? row.repair : null,
      outcome: typeof row.outcome === "string" ? row.outcome : "unknown",
      error: typeof row.error === "string" ? row.error : null,
      findings: typeof row.findings === "number" ? row.findings : null,
      retakeAsked: typeof row.retakeAsked === "boolean" ? row.retakeAsked : null,
    };
  });
}

function callEvidence(row: RoomPassRow): UnmadeCallEvidence {
  let answer: UnmadeCallEvidence["answer"] = null;
  if (row.answer !== null) {
    const json = extractPlannerJson(row.answer);
    answer = { bytes: bytes(row.answer), chars: row.answer.length, json: json.ok ? json.value : null, jsonError: json.ok ? null : json.error };
  }
  return {
    id: row.id,
    callIndex: row.callIndex,
    ms: row.ms,
    promptSha256: sha256Text(JSON.stringify(row.messages)),
    promptChars: row.promptChars,
    answer,
    error: row.error,
    finishReason: row.finishReason,
    truncated: row.truncated,
    reasoning: row.reasoning !== null && row.reasoning.length > 0 ? { bytes: bytes(row.reasoning), chars: row.reasoning.length, tokens: row.reasoningTokens } : null,
    model: row.model,
  };
}

/** The room pass rows as passes, every call in call order. */
function passEvidence(rows: readonly RoomPassRow[]): UnmadePassEvidence[] {
  const byPass = new Map<string, RoomPassRow[]>();
  for (const row of rows) byPass.set(row.passId, [...(byPass.get(row.passId) ?? []), row]);
  return [...byPass.values()].map((calls) => {
    const sorted = [...calls].sort((left, right) => left.callIndex - right.callIndex);
    const first = sorted[0];
    /* Every row of a pass is written when it finishes, with the pass's outcome. */
    const result = first.result;
    return {
      id: first.passId,
      name: first.pass,
      endedAt: first.ts,
      status: first.status,
      summary: first.summary,
      attempts: attemptRows(result),
      dropped: first.dropped.map((drop) => ({ what: drop.what, reason: drop.reason })),
      resultLogline: typeof result?.logline === "string" ? result.logline : null,
      calls: sorted.map(callEvidence),
    };
  });
}

function recordEvidence(artifact: PlanningArtifact): UnmadeRecordEvidence {
  let now: string | null = null;
  try {
    now = planningSha(artifact.content);
  } catch {
    now = null;
  }
  const pitches = artifact.kind === DIRECTOR_KINDS.look ? object(artifact.content)?.pitches : undefined;
  return {
    id: artifact.id,
    kind: artifact.kind,
    key: artifact.key,
    version: artifact.version,
    status: artifact.status,
    passVersion: artifact.passVersion,
    roomPassId: artifact.roomPassId,
    decidedBy: artifact.decidedBy,
    decisionId: artifact.decisionId,
    createdAt: artifact.createdAt,
    contentSha256: artifact.contentSha,
    contentShaNow: now,
    content: artifact.content,
    findings: artifact.findings.length,
    pitchesSha256: Array.isArray(pitches) ? planningSha(pitches as JsonValue) : null,
    inputs: { ...artifact.inputs },
  };
}

export async function filmUnmadeEvidence(projectId: string): Promise<UnmadeEvidence | { error: string; status: number }> {
  const project = await getProjectReadOnly(projectId);
  if (!project) return { error: "Project not found.", status: 404 };
  const artifacts = Object.values(DIRECTOR_KINDS).flatMap((kind) => listPlanningArtifactsOfKind(project.id, kind));
  const records = artifacts.map(recordEvidence);
  const recordById = new Map(records.map((record) => [record.id, record]));
  /* A Director turn's raw answer only when the turn delivered it as written (S1 delivery). */
  const passes = passEvidence(await directorReadRoomPassRows(project.id, readRoomPasses(project.id, 100_000)));
  const jobs = listPlanningJobs(project.id, { limit: 500 }).map((job) => ({ id: job.id, stage: job.stage, key: job.key, status: job.status, error: job.error, artifactId: job.artifactId }));

  const cuts = filmCutPlan(project);
  const cutIndex = new Map(cuts.map((cut, index) => [cut.shot.id, index]));
  const panels = new Map((project.storyboardBoard?.panels ?? []).map((panel) => [panel.id, panel]));
  const shots: UnmadeShotEvidence[] = project.shots.map((shot) => {
    const plan = object(shot.storyboardPanelId ? panels.get(shot.storyboardPanelId)?.plan : null);
    const artifactId = typeof plan?.artifactId === "string" ? plan.artifactId : null;
    const slot = typeof plan?.slot === "number" ? plan.slot : null;
    const record = artifactId ? recordById.get(artifactId) : undefined;
    const composed = Array.isArray(object(record?.content)?.composed)
      ? (object(record!.content)!.composed as unknown[]).map(object).find((entry) => entry?.slot === slot) ?? null
      : null;
    return {
      id: shot.id,
      index: shot.index,
      number: shotNumber(shot, project.shots),
      label: shot.label,
      planArtifactId: artifactId,
      slot,
      composedSha256: typeof plan?.composedSha256 === "string" ? plan.composedSha256 : null,
      composedNowSha256: typeof composed?.sketchPrompt === "string" ? sha256Text(composed.sketchPrompt) : null,
      cutIndex: cutIndex.get(shot.id) ?? null,
    };
  });

  const board = project.storyboardBoard ?? null;
  const directions = board?.directions ?? null;
  return {
    projectId: project.id,
    name: project.name,
    film: {
      shots: cuts.length,
      seconds: cuts.length ? Math.max(...cuts.map((cut) => cut.end)) - Math.min(...cuts.map((cut) => cut.start)) : 0,
      exported: Boolean(project.finalCut),
    },
    passes,
    records,
    jobs,
    shots,
    board: {
      treatmentCardLogline: typeof board?.treatmentCard?.logline === "string" ? board.treatmentCard.logline : null,
      directions: directions
        ? {
          chosenOptionId: directions.chosenOptionId ?? null,
          options: directions.options.map((option) => ({ id: option.id, letter: option.letter, title: option.title, logline: option.logline })),
        }
        : null,
      bible: (project.bible?.entries ?? []).flatMap((entry) => (typeof entry.passId === "string" ? [{ passId: entry.passId, title: entry.title }] : [])),
    },
  };
}

export async function filmUnmadeView(projectId: string): Promise<UnmadeView | { error: string; status: number }> {
  const evidence = await filmUnmadeEvidence(projectId);
  if ("error" in evidence) return evidence;
  return composeFilmUnmade(evidence);
}

export type FilmUnmadeCallPart = "reasoning" | "answer";

export interface FilmUnmadeCallText {
  readonly callId: string;
  readonly passId: string;
  readonly pass: string;
  readonly callIndex: number;
  readonly part: FilmUnmadeCallPart;
  /** The recorded words, whole; null when the call recorded none. */
  readonly text: string | null;
  readonly chars: number;
  readonly bytes: number;
  readonly tokens: number | null;
}

/**
 * ONE CALL'S WORDS, ON EXPAND: its reasoning (the model's own, as the brain
 * sent it) or its answer, as the room pass recorded them. Scoped to the
 * project, so another project's call id reads as nothing.
 */
export async function filmUnmadeCallText(projectId: string, callId: string, part: FilmUnmadeCallPart): Promise<FilmUnmadeCallText | { error: string; status: number }> {
  const project = await getProjectReadOnly(projectId);
  if (!project) return { error: "Project not found.", status: 404 };
  const row = (await directorReadRoomPassRows(project.id, readRoomPasses(project.id, 100_000))).find((entry) => entry.id === callId);
  if (!row) return { error: "That call is not in this project.", status: 404 };
  const text = part === "reasoning" ? row.reasoning : row.answer;
  return {
    callId: row.id,
    passId: row.passId,
    pass: row.pass,
    callIndex: row.callIndex,
    part,
    text: text !== null && text.length > 0 ? text : null,
    chars: text?.length ?? 0,
    bytes: text ? bytes(text) : 0,
    tokens: part === "reasoning" ? row.reasoningTokens : null,
  };
}
