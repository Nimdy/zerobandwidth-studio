import { NextResponse } from "next/server.js";
import { logActivity } from "@/lib/projects/activity";
import { restoreShotStillTake } from "@/lib/projects/still-take-restore-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * POST { runId } — make an earlier still the shot's still again, from the Run that drew it (spec §3 "Pick", P9). The file
 * the Run wrote is hashed and must equal the digest that Run recorded; the store's own still adoption then takes it, the
 * clip it clears moving into the shot's past takes, and the still it replaces stays in the take stack (it is a Run's).
 * 400 without a runId; 404 when the shot or that still Run is missing; 409 while this shot renders, when that Run is
 * already the shot's still or did not finish one, or when the still it would replace has no Run; 422 when the bytes
 * are not the Run's or cannot be read. No GPU, no new Run; nothing is deleted.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as { runId?: unknown } | null;
  const answer = await restoreShotStillTake(projectId, shotId, body?.runId);
  if (answer.outcome === "refused") return NextResponse.json({ error: answer.error }, { status: answer.status });
  await logActivity(projectId, "render", `Put back an earlier still · ${answer.shot.label} · Run ${answer.runId.slice(0, 8)} · SHA-256 ${answer.sha256.slice(0, 12)}`, "info", shotId);
  return NextResponse.json({ shot: answer.shot, runId: answer.runId, sha256: answer.sha256 });
}
