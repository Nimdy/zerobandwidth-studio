import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { listProjectsReadOnly } from "@/lib/projects/store";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { recentTraceReceipts, type TraceReceipt } from "@/lib/trace/runtime";
import { redactPublicDiagnosticValue } from "@/lib/server/public-diagnostic-redaction";

export const dynamic = "force-dynamic";

interface StreamEvent {
  ts: string;
  project: string;
  kind: string;
  message: string;
  level: string;
  shotId?: string;
  source?: "activity" | "trace";
  jobId?: string | null;
  promptId?: string | null;
  segmentIndex?: number | null;
  /** Set only when this exact durable job has an immutable receipt event. */
  receiptPath?: string | null;
  /** The trace receipt's own id; absent on a project activity line. */
  id?: string;
  /** Who wrote it: "activity" for a project's activity log, else the trace receipt's source ("ledger", "comfy", "model", "planning"...). */
  origin?: string;
  /** The writer's own name for the event ("ledger.job.failed"). */
  label?: string;
  projectId?: string | null;
  /** The parts of the studio the event travelled through, as recorded. */
  path?: string[];
  /** For a warning or an error: the receipt's recorded detail (a traceback, the failing node), bounded. */
  detail?: Record<string, unknown>;
}

const DETAIL_LIMIT = 2400;

/** A warning's or an error's recorded detail, without a job's whole payload, at a bounded size. */
function boundedDetail(meta: Record<string, unknown>): Record<string, unknown> | undefined {
  const { payload: _payload, ...rest } = meta;
  if (Object.keys(rest).length === 0) return undefined;
  const text = JSON.stringify(rest);
  return text.length <= DETAIL_LIMIT ? rest : { truncated: true, preview: text.slice(0, DETAIL_LIMIT) };
}

interface JobCorrelation {
  project: string;
  receiptPath: string | null;
}

const ANSI = /\x1b\[[0-9;]*m/g;
const DATA_DIR =
  process.env.NODE_TEST_CONTEXT && process.env.ZB_TEST_PROJECT_DATA_DIR
    ? path.resolve(process.env.ZB_TEST_PROJECT_DATA_DIR)
    : path.join(process.cwd(), "data");

function projectLabel(projectId: string | null, names: Map<string, string>): string {
  if (!projectId) return "unscoped";
  if (projectId === "__library__") return "library";
  return names.get(projectId) ?? projectId;
}

function provenReceiptPath(runId: string, hasReceipt: number): string | null {
  return hasReceipt === 1 ? `/runs/${encodeURIComponent(runId)}` : null;
}

async function activityEvents(
  names: Map<string, string>,
  jobs: Map<string, JobCorrelation>,
): Promise<StreamEvent[]> {
  const dir = path.join(DATA_DIR, "activity");
  const out: StreamEvent[] = [];
  let files: string[] = [];
  try {
    files = await fs.readdir(dir);
  } catch {
    return out;
  }
  for (const f of files) {
    if (!f.endsWith(".jsonl")) continue;
    const projectId = f.replace(/\.jsonl$/, "");
    try {
      const raw = await fs.readFile(path.join(dir, f), "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const ev = JSON.parse(line) as StreamEvent;
          const jobId = typeof ev.jobId === "string" && ev.jobId ? ev.jobId : null;
          out.push({
            ts: ev.ts,
            kind: ev.kind ?? "info",
            message: ev.message ?? "",
            level: (ev as { level?: string }).level ?? "info",
            shotId: (ev as { shotId?: string }).shotId,
            project: projectLabel(projectId, names),
            projectId,
            source: "activity",
            origin: "activity",
            label: `activity.${ev.kind ?? "info"}`,
            jobId,
            promptId: ev.promptId ?? null,
            receiptPath: jobId ? jobs.get(jobId)?.receiptPath ?? null : null,
          });
        } catch {
          /* skip corrupt lines */
        }
      }
    } catch {
      /* unreadable file — skip */
    }
  }
  out.sort((a, b) => (a.ts < b.ts ? 1 : -1));
  return out.slice(0, 300);
}

function jobCorrelations(names: Map<string, string>): Map<string, JobCorrelation> {
  const out = new Map<string, JobCorrelation>();
  try {
    const rows = readExistingCockpitDb((db) => db
      .prepare(
        `SELECT id, project_id,
                CASE WHEN EXISTS (
                  SELECT 1 FROM generation_receipt_events receipt
                  WHERE receipt.run_id = cockpit_jobs.id
                ) THEN 1 ELSE 0 END AS has_receipt
         FROM cockpit_jobs
         ORDER BY updated_at DESC
         LIMIT 300`,
      )
      .all() as { id: string; project_id: string | null; has_receipt: number }[]) ?? [];
    for (const row of rows) {
      out.set(row.id, {
        project: projectLabel(row.project_id, names),
        receiptPath: provenReceiptPath(row.id, row.has_receipt),
      });
    }
  } catch {
    /* cosmetic only */
  }
  return out;
}

function traceEventKind(receipt: TraceReceipt): string {
  const key = `${receipt.source}.${receipt.kind}`.toLowerCase();
  if (receipt.level === "error") return "errors";
  if (/audio|stem|demucs/.test(key)) return "audio";
  if (/export|ffmpeg|stitch|final/.test(key)) return "export";
  if (/director/.test(key)) return "director";
  if (/storyboard|scene/.test(key)) return "scene";
  if (/render|chain|segment|job|ledger|comfy|workflow|model|gpu|continuity/.test(key))
    return "render";
  return "trace";
}

function traceEvents(
  names: Map<string, string>,
  jobs: Map<string, JobCorrelation>,
): StreamEvent[] {
  return recentTraceReceipts(220)
    .filter((r) => r.source !== "activity")
    .map((r) => {
      const project =
        r.projectId != null
          ? projectLabel(r.projectId, names)
          : r.jobId != null
            ? jobs.get(r.jobId)?.project ?? r.jobId
            : "trace";
      return {
        id: r.id,
        ts: r.ts,
        project,
        projectId: r.projectId,
        kind: traceEventKind(r),
        message: r.message,
        label: `${r.source}.${r.kind}`,
        origin: r.source,
        level: r.level,
        source: "trace" as const,
        shotId: r.shotId ?? undefined,
        jobId: r.jobId,
        promptId: r.promptId,
        segmentIndex: r.segmentIndex,
        receiptPath: r.jobId ? jobs.get(r.jobId)?.receiptPath ?? null : null,
        path: r.path,
        ...(r.level === "error" || r.level === "warn" ? { detail: boundedDetail(r.meta) } : {}),
      };
    });
}

function recentJobs(names: Map<string, string>) {
  try {
    const rows = readExistingCockpitDb((db) => db
      .prepare(
        `SELECT id, kind, status, stage, shot_id, project_id, resource_type,
                resource_id, attempts, last_error, created_at, started_at,
                finished_at,
                CASE WHEN EXISTS (
                  SELECT 1 FROM generation_receipt_events receipt
                  WHERE receipt.run_id = cockpit_jobs.id
                ) THEN 1 ELSE 0 END AS has_receipt
         FROM cockpit_jobs ORDER BY created_at DESC LIMIT 50`,
      )
      .all() as Record<string, string | number | null>[]) ?? [];
    return rows.map((r) => ({
      id: String(r.id),
      kind: r.kind,
      status: r.status,
      stage: r.stage,
      attempts: r.attempts,
      error: r.last_error,
      projectId: r.project_id == null ? null : String(r.project_id),
      project: projectLabel(r.project_id == null ? null : String(r.project_id), names),
      shotId: r.shot_id == null ? null : String(r.shot_id),
      resourceType: r.resource_type == null ? null : String(r.resource_type),
      resourceId: r.resource_id == null ? null : String(r.resource_id),
      receiptPath: provenReceiptPath(String(r.id), Number(r.has_receipt)),
      createdAt: r.created_at,
      seconds:
        r.finished_at && (r.started_at ?? r.created_at)
          ? Math.max(
              0,
              Math.round(
                (Date.parse(String(r.finished_at)) -
                  Date.parse(String(r.started_at ?? r.created_at))) /
                  1000,
              ),
            )
          : null,
    }));
  } catch {
    return [];
  }
}

async function comfyTail(): Promise<string[]> {
  const logPath =
    process.env.COMFY_LOG ?? path.join(os.homedir(), "ComfyUI", "comfyui-server.log");
  try {
    const raw = await fs.readFile(logPath, "utf8");
    return raw
      .split("\n")
      .map((l) => l.replace(ANSI, "").trim())
      // tqdm progress spam renders as bar fragments — keep the signal lines.
      .filter((l) => l && !/\d+%\|/.test(l) && !/it\/s\]?$/.test(l))
      .slice(-120);
  } catch {
    return [];
  }
}

async function writeAudit(): Promise<string[]> {
  try {
    const raw = await fs.readFile(path.join(DATA_DIR, "db-writes.log"), "utf8");
    return raw.split("\n").filter(Boolean).slice(-40);
  } catch {
    return [];
  }
}

/**
 * Returns the System Logs: one window over every telemetry stream the cockpit produces —
 * per-project activity JSONLs, the trace receipts, the SQLite job ledger, the ComfyUI engine log,
 * and the store write-audit. Read-only aggregation; the client polls it live.
 * Returns `{ events, jobs, comfy, writes, trace }`: the 420 newest activity and trace events (a warning's
 * or error's recorded detail bounded), the 50 newest ledger rows, the last 120 ComfyUI log lines without
 * progress bars, the last 40 write-audit lines and the 80 newest trace receipts, each linked to its
 * receipt when one exists. Redacted for public diagnostics. Writes nothing.
 */
export async function GET() {
  const names = new Map<string, string>();
  try {
    for (const p of await listProjectsReadOnly()) names.set(p.id, p.name);
  } catch {
    /* names are cosmetic */
  }
  const jobs = jobCorrelations(names);
  const [activity, comfy, writes] = await Promise.all([
    activityEvents(names, jobs),
    comfyTail(),
    writeAudit(),
  ]);
  const events = [...activity, ...traceEvents(names, jobs)]
    .sort((a, b) => (a.ts < b.ts ? 1 : -1))
    .slice(0, 420);
  const trace = recentTraceReceipts(80).map((receipt) => ({
    ...receipt,
    receiptPath: receipt.jobId
      ? jobs.get(receipt.jobId)?.receiptPath ?? null
      : null,
  }));
  return Response.json(redactPublicDiagnosticValue({
    events,
    jobs: recentJobs(names),
    comfy,
    writes,
    trace,
  }));
}
