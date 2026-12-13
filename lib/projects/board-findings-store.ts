import "server-only";
import { randomUUID } from "node:crypto";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { cockpitDb } from "@/lib/server/sqlite";
import { storyboardApprovalState, storyboardBoardContentSha256 } from "./board-approval";
import {
  storyboardAcknowledgementKey,
  storyboardBoardLintMode,
  storyboardFindingKey,
  type StoryboardBoardFinding,
  type StoryboardBoardFindingLayer,
  type StoryboardBoardFindingScopeKind,
  type StoryboardBoardFindingSeverity,
  type StoryboardBoardLintMode,
} from "./board-lint";
import type { StoryboardBoardApprovalV1 } from "./storyboard-board-types";
import type { Project } from "./types";

/**
 * THE BOARD CHECKS' OWN STORE (design §3.1, R1): `board_finding_snapshots` and
 * `board_findings`, keyed by the board's content sha -- the same sha an
 * approval binds to (`storyboardBoardContentSha256`).
 *
 * WHY NOT THE DIRECTOR LEDGER. `runDirectorReview` marks resolved every open
 * `director_ledger` finding its own validators did not re-emit, and it runs
 * about every 30 s from the heartbeat. A board finding written there would be
 * "resolved" within a minute by a reviewer that never looked at the board,
 * and the Director's readers would take it for the Advisor's own evidence.
 * These rows are the lint's, and only a later lint snapshot clears them.
 *
 * LIVENESS IS THE SNAPSHOT'S. A finding is open (or acknowledged) while the
 * snapshot for the board's current content contains it; a snapshot that no
 * longer contains it marks it cleared. It reopens if a later snapshot finds it
 * again. One row per finding identity (`storyboardFindingKey`: rule, scope and
 * what it observed), carrying the content sha it was last seen at, so its
 * history survives edits without a row per edit.
 *
 * ACKNOWLEDGED means the board's current approval record answers it with a
 * person's note. The note is copied from that record; this store never
 * invents an acknowledgement, and a finding the approval does not answer is
 * open whatever it was before. A STALE approval answers nothing: its record
 * is about content the board no longer has.
 *
 * WHO WRITES A SNAPSHOT: the server paths that already judge the board --
 * approving it (refused or not), building it, and a Director section replacing
 * part of it. Never a GET: the findings route computes the findings live and
 * reads the stored status beside them, and writes nothing (review 2026-09-24:
 * the route was the only writer and nothing called it, so the table followed
 * whatever the last manual read left).
 */

/** Recorded on every snapshot, so a finding can be read against the rules that made it; bump it when the rules change what they find. */
export const STORYBOARD_BOARD_LINT_VERSION = "board-lint-v1";

export type StoryboardBoardFindingStatus = "open" | "acknowledged" | "cleared";

export interface StoredStoryboardBoardFinding extends StoryboardBoardFinding {
  readonly id: string;
  readonly boardContentSha256: string;
  readonly status: StoryboardBoardFindingStatus;
  readonly acknowledgedBy: string | null;
  readonly note: string | null;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
}

export interface StoryboardBoardFindingsSnapshot {
  readonly projectId: string;
  readonly boardContentSha256: string;
  readonly lintVersion: string;
  readonly mode: StoryboardBoardLintMode;
  readonly findingsSha256: string;
  readonly takenAt: string;
  /** The findings this snapshot contains, open or acknowledged, in the lint's order. */
  readonly findings: readonly StoredStoryboardBoardFinding[];
}

interface FindingRow {
  id: string;
  project_id: string;
  board_content_sha: string;
  finding_key: string;
  code: string;
  layer: string;
  severity: string;
  scope_kind: string;
  scope_id: string | null;
  segment: string | null;
  match: string | null;
  message: string;
  observed: string | null;
  expected: string | null;
  measured_ref: string;
  status: string;
  acknowledged_by: string | null;
  note: string | null;
  ordinal: number;
  first_seen_at: string;
  last_seen_at: string;
}

interface SnapshotRow {
  project_id: string;
  board_content_sha: string;
  lint_version: string;
  mode: string;
  findings_sha: string;
  finding_count: number;
  taken_at: string;
}

function rowToFinding(row: FindingRow): StoredStoryboardBoardFinding {
  return {
    id: row.id,
    code: row.code as StoryboardBoardFinding["code"],
    layer: row.layer as StoryboardBoardFindingLayer,
    severity: row.severity as StoryboardBoardFindingSeverity,
    scope: { kind: row.scope_kind as StoryboardBoardFindingScopeKind, id: row.scope_id },
    ...(row.segment !== null ? { segment: row.segment } : {}),
    ...(row.match !== null ? { match: row.match } : {}),
    message: row.message,
    ...(row.observed !== null ? { observed: row.observed } : {}),
    ...(row.expected !== null ? { expected: row.expected } : {}),
    measuredRef: row.measured_ref,
    boardContentSha256: row.board_content_sha,
    status: row.status as StoryboardBoardFindingStatus,
    acknowledgedBy: row.acknowledged_by,
    note: row.note,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  };
}

/** One IMMEDIATE transaction; refuses to join someone else's (see `planningTransaction`). */
function transaction<T>(fn: () => T): T {
  const db = cockpitDb();
  if ((db as { isTransaction?: boolean }).isTransaction === true) {
    throw new Error("The findings store is busy with another write; try again in a moment.");
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Record the findings for the board's current content, and settle every
 * earlier finding against them. Idempotent: the same content and findings
 * change nothing but `last_seen_at`.
 */
export function recordStoryboardBoardFindingsSnapshot(input: {
  readonly projectId: string;
  readonly boardContentSha256: string;
  readonly mode: StoryboardBoardLintMode;
  readonly findings: readonly StoryboardBoardFinding[];
  /** The board's current approval acknowledgements; a finding they answer is stored acknowledged. */
  readonly acknowledged?: StoryboardBoardApprovalV1["acknowledged"];
  readonly now?: string;
}): StoryboardBoardFindingsSnapshot {
  const takenAt = input.now ?? new Date().toISOString();
  const findingsSha256 = stableJsonSha256(JSON.parse(JSON.stringify(input.findings)));
  const answered = new Map(
    (input.acknowledged ?? []).map((ack) => [storyboardAcknowledgementKey(ack), ack] as const),
  );
  transaction(() => {
    const db = cockpitDb();
    db.prepare(
      `INSERT INTO board_finding_snapshots
         (project_id, board_content_sha, lint_version, mode, findings_sha, finding_count, taken_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, board_content_sha) DO UPDATE SET
         lint_version = excluded.lint_version, mode = excluded.mode, findings_sha = excluded.findings_sha,
         finding_count = excluded.finding_count, taken_at = excluded.taken_at`,
    ).run(input.projectId, input.boardContentSha256, STORYBOARD_BOARD_LINT_VERSION, input.mode, findingsSha256, input.findings.length, takenAt);
    const keys = new Set<string>();
    const existing = db.prepare("SELECT * FROM board_findings WHERE project_id = ? AND finding_key = ?");
    const insert = db.prepare(
      `INSERT INTO board_findings
         (id, project_id, board_content_sha, finding_key, code, layer, severity, scope_kind, scope_id, segment, match,
          message, observed, expected, measured_ref, status, acknowledged_by, note, ordinal, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const update = db.prepare(
      `UPDATE board_findings SET board_content_sha = ?, code = ?, layer = ?, severity = ?, scope_kind = ?, scope_id = ?,
         segment = ?, match = ?, message = ?, observed = ?, expected = ?, measured_ref = ?, status = ?,
         acknowledged_by = ?, note = ?, ordinal = ?, last_seen_at = ?
       WHERE id = ?`,
    );
    for (const [ordinal, finding] of input.findings.entries()) {
      const key = storyboardFindingKey(finding);
      keys.add(key);
      const ack = answered.get(key);
      const status: StoryboardBoardFindingStatus = ack ? "acknowledged" : "open";
      const values = [
        input.boardContentSha256, finding.code, finding.layer, finding.severity, finding.scope.kind, finding.scope.id,
        finding.segment ?? null, finding.match ?? null, finding.message, finding.observed ?? null, finding.expected ?? null,
        finding.measuredRef, status, ack ? ack.by : null, ack ? ack.note : null,
      ] as const;
      const row = existing.get(input.projectId, key) as FindingRow | undefined;
      if (row) update.run(...values, ordinal, takenAt, row.id);
      else {
        insert.run(
          randomUUID(), input.projectId, input.boardContentSha256, key, finding.code, finding.layer, finding.severity,
          finding.scope.kind, finding.scope.id, finding.segment ?? null, finding.match ?? null, finding.message,
          finding.observed ?? null, finding.expected ?? null, finding.measuredRef, status,
          ack ? ack.by : null, ack ? ack.note : null, ordinal, takenAt, takenAt,
        );
      }
    }
    /* A later snapshot that no longer contains a finding clears it; nothing else does. */
    const live = db.prepare(
      "SELECT id, finding_key FROM board_findings WHERE project_id = ? AND status <> 'cleared'",
    ).all(input.projectId) as { id: string; finding_key: string }[];
    const clear = db.prepare("UPDATE board_findings SET status = 'cleared' WHERE id = ?");
    for (const row of live) if (!keys.has(row.finding_key)) clear.run(row.id);
  });
  const snapshot = readStoryboardBoardFindingsSnapshot(input.projectId, input.boardContentSha256);
  if (!snapshot) throw new Error("The findings snapshot was written and could not be read back.");
  return snapshot;
}

/**
 * The snapshot for one content sha, with the findings it contains, or null
 * when that content has never been checked. Every snapshot settles the whole
 * project, so the live rows at this sha are exactly its findings, in the order
 * the lint listed them. A superseded sha reads with none.
 */
export function readStoryboardBoardFindingsSnapshot(
  projectId: string,
  boardContentSha256: string,
): StoryboardBoardFindingsSnapshot | null {
  const db = cockpitDb();
  const snapshot = db.prepare(
    "SELECT * FROM board_finding_snapshots WHERE project_id = ? AND board_content_sha = ?",
  ).get(projectId, boardContentSha256) as SnapshotRow | undefined;
  if (!snapshot) return null;
  const rows = db.prepare(
    `SELECT * FROM board_findings
     WHERE project_id = ? AND board_content_sha = ? AND status <> 'cleared'
     ORDER BY ordinal ASC`,
  ).all(projectId, boardContentSha256) as FindingRow[];
  return {
    projectId,
    boardContentSha256,
    lintVersion: snapshot.lint_version,
    mode: snapshot.mode as StoryboardBoardLintMode,
    findingsSha256: snapshot.findings_sha,
    takenAt: snapshot.taken_at,
    findings: rows.map(rowToFinding),
  };
}

/** Every finding the store holds for a project, cleared ones included: the history a planning card can show. */
export function listStoryboardBoardFindings(projectId: string): StoredStoryboardBoardFinding[] {
  return (cockpitDb()
    .prepare("SELECT * FROM board_findings WHERE project_id = ? ORDER BY first_seen_at ASC, rowid ASC")
    .all(projectId) as FindingRow[]).map(rowToFinding);
}

type FindingsProject = Pick<Project, "id" | "storyboardBoard" | "song" | "fps" | "castPolicy"> & Parameters<typeof storyboardBoardContentSha256>[0];

/* The acknowledgements a snapshot may store: only a current, non-legacy approval's. */
function currentAcknowledgements(project: FindingsProject): StoryboardBoardApprovalV1["acknowledged"] {
  const state = storyboardApprovalState(project);
  if (!state.approved || state.legacy) return [];
  return project.storyboardBoard?.approval?.acknowledged ?? [];
}

/**
 * Record the findings a server path just judged the board by, as the snapshot
 * for the board's content now. Never refuses the path that called it: a busy
 * store leaves the snapshot unrecorded and says so (`false`), because an
 * approval or a build must not fail over its own bookkeeping.
 */
export function recordStoryboardBoardFindingsForProject(
  project: FindingsProject,
  findings: readonly StoryboardBoardFinding[],
): boolean {
  const board = project.storyboardBoard;
  const boardContentSha256 = storyboardBoardContentSha256(project);
  if (!board || !boardContentSha256) return false;
  try {
    recordStoryboardBoardFindingsSnapshot({
      projectId: project.id,
      boardContentSha256,
      mode: storyboardBoardLintMode(board),
      findings,
      acknowledged: currentAcknowledgements(project),
    });
    return true;
  } catch {
    return false;
  }
}

/** A finding as the route answers it: the live finding, with what the store knows of it when this content was recorded. */
export type StoryboardBoardFindingView = StoryboardBoardFinding & {
  readonly status: StoryboardBoardFindingStatus;
  readonly id: string | null;
  readonly acknowledgedBy: string | null;
  readonly note: string | null;
  readonly firstSeenAt: string | null;
  readonly lastSeenAt: string | null;
};

/**
 * WHAT THE FINDINGS ROUTE ANSWERS, AND IT WRITES NOTHING: the findings the
 * approval and the build judge by, computed now by the caller, each with its
 * stored row when a server path recorded this content, and its status from
 * the CURRENT approval (a stale one answers nothing). `recorded` says whether
 * a snapshot exists for exactly this content.
 */
export function readStoryboardBoardFindingsView(
  project: FindingsProject,
  findings: readonly StoryboardBoardFinding[],
): {
  readonly boardContentSha256: string;
  readonly mode: StoryboardBoardLintMode;
  readonly snapshot: Omit<StoryboardBoardFindingsSnapshot, "findings"> | null;
  readonly findings: readonly StoryboardBoardFindingView[];
} | null {
  const board = project.storyboardBoard;
  const boardContentSha256 = storyboardBoardContentSha256(project);
  if (!board || !boardContentSha256) return null;
  const snapshot = readStoryboardBoardFindingsSnapshot(project.id, boardContentSha256);
  const stored = new Map((snapshot?.findings ?? []).map((finding) => [storyboardFindingKey(finding), finding] as const));
  const answered = new Map(currentAcknowledgements(project).map((ack) => [storyboardAcknowledgementKey(ack), ack] as const));
  const { findings: _stored, ...header } = snapshot ?? { findings: [] };
  return {
    boardContentSha256,
    mode: storyboardBoardLintMode(board),
    snapshot: snapshot ? header as Omit<StoryboardBoardFindingsSnapshot, "findings"> : null,
    findings: findings.map((finding) => {
      const key = storyboardFindingKey(finding);
      const row = stored.get(key) ?? null;
      const ack = answered.get(key) ?? null;
      return {
        ...finding,
        status: ack ? "acknowledged" as const : "open" as const,
        id: row?.id ?? null,
        acknowledgedBy: ack ? ack.by : null,
        note: ack ? ack.note : null,
        firstSeenAt: row?.firstSeenAt ?? null,
        lastSeenAt: row?.lastSeenAt ?? null,
      };
    }),
  };
}
