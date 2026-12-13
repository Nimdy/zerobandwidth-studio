import { NextResponse, type NextRequest } from "next/server";
import { commitShotKeyframeAdoption } from "@/lib/projects/store";
import { appendPreference } from "@/lib/qa/preferences";
import { badRef, MAX_SEED } from "@/lib/projects/validate";
import type { ComfyRef } from "@/lib/projects/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * Adopt a picked keyframe (e.g. from the variations grid) as the shot's
 * keyframe: sets keyframe + seed and resets the pipeline to keyframe_ready
 * (the old clip no longer matches the new still). A trusted render-state
 * transition the config PATCH route can't make; the ref is validated here.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as {
    keyframe?: ComfyRef;
    seed?: number;
  } | null;
  if (!body?.keyframe || badRef(body.keyframe)) {
    return NextResponse.json({ error: "A valid keyframe ref is required." }, { status: 400 });
  }
  const seed = body.seed;
  if (seed != null && (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED)) {
    return NextResponse.json({ error: "Invalid seed." }, { status: 400 });
  }
  const adoption = await commitShotKeyframeAdoption(
    projectId,
    shotId,
    body.keyframe,
    seed ?? undefined,
  );
  if (adoption.outcome === "missing") {
    return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  }
  if (adoption.outcome === "busy") {
    return NextResponse.json(
      { error: "Wait for the current render to finish before changing the keyframe." },
      { status: 409 },
    );
  }
  // The director picked THIS take over its siblings — that choice is
  // preference data (the future brand-LoRA dataset).
  await appendPreference({
    kind: "keyframe-adopted",
    projectId,
    shotId,
    keyframe: body.keyframe.filename,
    seed: seed ?? adoption.shot!.seed,
    prompt: adoption.shot!.prompt,
  });
  return NextResponse.json({ shot: adoption.shot });
}
