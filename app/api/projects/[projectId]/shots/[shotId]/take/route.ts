import { NextResponse, type NextRequest } from "next/server";
import { revertShotClip, useShotTake } from "@/lib/projects/store";
import { deleteShotTakeRender } from "@/lib/projects/ingredients-store";
import { badRef } from "@/lib/projects/validate";
import type { ComfyRef } from "@/lib/projects/types";
import {
  UNPACKAGED_GENERATION_ENABLED,
  UNPACKAGED_GENERATION_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * POST — paused: answers 409 `{ error, recovery: { state: "generation-paused" } }` before reading the body while
 * `UNPACKAGED_GENERATION_ENABLED` is false (lib/recovery/authority.ts). Enabled, it promotes a take into the shot's
 * clip (`op:"use"`, with `video`) or reverts (`op:"revert"`).
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  if (!UNPACKAGED_GENERATION_ENABLED) {
    return NextResponse.json({
      error: UNPACKAGED_GENERATION_PAUSED_MESSAGE,
      recovery: { active: true, state: "generation-paused" },
    }, { status: 409 });
  }
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as { op?: string; video?: ComfyRef } | null;

  if (body?.op === "revert") {
    const result = await revertShotClip(projectId, shotId);
    if (result.outcome === "shot-not-found") {
      return NextResponse.json({ error: "Shot not found." }, { status: 404 });
    }
    if (result.outcome === "busy") {
      return NextResponse.json({ error: "Wait for the current render to finish." }, { status: 409 });
    }
    return NextResponse.json({ project: result.project });
  }
  if (body?.op === "use") {
    const video = body.video;
    if (!video || typeof video.filename !== "string" || badRef(video)) {
      return NextResponse.json({ error: "A valid take video is required." }, { status: 400 });
    }
    const result = await useShotTake(projectId, shotId, video);
    if (result.outcome === "shot-not-found") {
      return NextResponse.json({ error: "Shot not found." }, { status: 404 });
    }
    if (result.outcome === "busy") {
      return NextResponse.json({ error: "Wait for the current render to finish." }, { status: 409 });
    }
    return NextResponse.json({ project: result.project });
  }
  return NextResponse.json({ error: "Unknown op." }, { status: 400 });
}

/**
 * DELETE ?renderId= — remove an `ltx-clip-candidate` take render record. 400 without a renderId; 404 when the record
 * is not this shot's; 409 while it is still rendering, and for any other lane's record while
 * `UNPACKAGED_GENERATION_ENABLED` is false (generation paused).
 */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const { shotId } = await params;
  const renderId = request.nextUrl.searchParams.get("renderId");
  if (!renderId) return NextResponse.json({ error: "renderId required." }, { status: 400 });

  const deletion = await deleteShotTakeRender({
    id: renderId,
    shotId,
    allowLegacyTakes: UNPACKAGED_GENERATION_ENABLED,
  });
  if (deletion.outcome === "not-found" || deletion.outcome === "shot-mismatch") {
    return NextResponse.json({ error: "Take render not found for this shot." }, { status: 404 });
  }
  if (deletion.outcome === "paused-legacy-take") {
    return NextResponse.json({
      error: UNPACKAGED_GENERATION_PAUSED_MESSAGE,
      recovery: { active: true, state: "generation-paused" },
    }, { status: 409 });
  }
  if (deletion.outcome === "busy") {
    return NextResponse.json(
      { error: "Wait for this take to settle before deleting it." },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true });
}
