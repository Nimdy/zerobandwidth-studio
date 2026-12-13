import { NextResponse, type NextRequest } from "next/server";
import { getProject } from "@/lib/projects/store";
import {
  RenderBatchError,
  getRenderBatch,
  resumeRenderBatch,
  startRenderBatch,
  stopRenderBatch,
  type RenderBatchMode,
} from "@/lib/projects/render-batch-server";
import {
  PUBLIC_ALPHA_RENDER_BATCH_ENABLED,
  PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/*
 * PAUSED (2026-11-23, `lib/recovery/authority.ts`): starting and resuming
 * refuse here, before the body, the project or the ledger is read, so a
 * refused request writes nothing and revives no batch worker. The server
 * functions keep their own check first as well.
 */
function batchPaused() {
  return NextResponse.json({ error: PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE, code: "paused" }, { status: 409 });
}

function parseMode(value: unknown): RenderBatchMode | null {
  return value === "generate-all" ||
    value === "keyframes-only" ||
    value === "finalize-high" ||
    value === "auto-produce"
    ? value
    : null;
}

async function payload(projectId: string) {
  return {
    batch: getRenderBatch(projectId),
    project: await getProject(projectId),
  };
}

/**
 * Returns the project's render batch state with the project.
 * Returns `{ batch, project }`, where `batch` is the public state of the project's latest `render-batch`
 * ledger row (idle when there is none). A pure read: it never queues work or revives a batch worker.
 * 404 when the project is missing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  return NextResponse.json(await payload(projectId));
}

/**
 * Refuses to start a render batch: paused (`PUBLIC_ALPHA_RENDER_BATCH_ENABLED`).
 * Answers 409 `{ error, code: "paused" }` before the body, the project or the ledger is read, so it writes
 * nothing. A batch drew stills for shots with no accepted still direction and retook stills and clips with
 * fresh random seeds; Generate all stills and Animate all (`shots/render-all`) are the producer's verbs.
 * Were batches enabled again (`PUBLIC_ALPHA_RENDER_BATCH_ENABLED`), it would start a durable `render-batch`
 * ledger row whose worker queues each shot's GPU stages one at a time, with body `{ mode }`: `generate-all`,
 * `keyframes-only`, `finalize-high` or `auto-produce`.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  if (!PUBLIC_ALPHA_RENDER_BATCH_ENABLED) return batchPaused();
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { mode?: unknown } | null;
  const mode = parseMode(body?.mode);
  if (!mode) {
    return NextResponse.json(
      { error: "mode must be 'generate-all', 'keyframes-only', 'finalize-high' or 'auto-produce'." },
      { status: 400 },
    );
  }

  try {
    await startRenderBatch(projectId, mode);
    return NextResponse.json(await payload(projectId));
  } catch (error) {
    if (error instanceof RenderBatchError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Starting a render batch failed", error);
    return NextResponse.json({ error: "Failed to start render batch." }, { status: 500 });
  }
}

/**
 * Refuses to resume a persisted render batch: paused (`PUBLIC_ALPHA_RENDER_BATCH_ENABLED`).
 * Answers 409 `{ error, code: "paused" }` before the project or the ledger is read, so no batch worker is
 * revived and nothing is admitted. A batch left from before is stopped with DELETE, or settled when stale
 * with `POST /api/queue {action: "sweep"}`.
 */
export async function PATCH(_request: NextRequest, { params }: Ctx) {
  if (!PUBLIC_ALPHA_RENDER_BATCH_ENABLED) return batchPaused();
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  try {
    resumeRenderBatch(projectId);
    return NextResponse.json(await payload(projectId));
  } catch (error) {
    if (error instanceof RenderBatchError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Resuming a render batch failed", error);
    return NextResponse.json({ error: "Failed to resume render batch." }, { status: 500 });
  }
}

/**
 * Asks the project's active render batch to stop.
 * Marks the active `render-batch` ledger row stop-requested (nothing to do when none is active) and
 * wakes its worker, which honours it between stages. Returns `{ batch, project }`; 404 when the
 * project is missing.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  stopRenderBatch(projectId);
  return NextResponse.json(await payload(projectId));
}
