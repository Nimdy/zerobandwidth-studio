import { NextResponse, type NextRequest } from "next/server";
import {
  killQueueItem,
  releaseStuckBatches,
  releaseStuckShots,
  renderQueueSnapshot,
} from "@/lib/projects/queue-admin";

export const dynamic = "force-dynamic";

/** GET — guarded CPU/GPU work (durable ledger + raw ComfyUI queue). */
export async function GET() {
  return NextResponse.json(await renderQueueSnapshot());
}

/**
 * POST — queue actions.
 * { action: "kill", jobId?, promptId? }  stop one item
 * { action: "sweep" }                    release shots, then render batches, stuck with no live work
 * 400 for any other action, or a kill naming neither id.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    action?: "kill" | "sweep";
    jobId?: string;
    promptId?: string;
  } | null;

  if (body?.action === "kill") {
    if (!body.jobId && !body.promptId) {
      return NextResponse.json({ error: "jobId or promptId required." }, { status: 400 });
    }
    return NextResponse.json(await killQueueItem({ jobId: body.jobId, promptId: body.promptId }));
  }
  if (body?.action === "sweep") {
    /* Shots first, then the batch that was driving them: a batch whose worker
     * died leaves BOTH behind, and clearing only the shots leaves the row that
     * refuses every new batch for the project. */
    const shots = await releaseStuckShots();
    const batches = await releaseStuckBatches();
    return NextResponse.json({ ...shots, batches: batches.released });
  }
  return NextResponse.json({ error: "action must be 'kill' or 'sweep'." }, { status: 400 });
}
