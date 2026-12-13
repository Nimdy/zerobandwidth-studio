import { NextResponse, type NextRequest } from "next/server";
import {
  ShotClipEffectError,
  admitShotClipEffect,
  projectShotClipEffects,
} from "@/lib/projects/shot-clip-effect-workflow-package-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/** GET — this Shot's effect results and the effects this machine runs. A pure projection; only the worker settles a Run. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const projection = await projectShotClipEffects({ projectId, shotId });
  if (!projection) return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  return NextResponse.json(projection);
}

/**
 * POST — admit one Creative Lab effect on the Shot's current clip. The body is
 * the artist's accepted choice: effect, exact instruction, seed, generation
 * size and strength. The admission refuses by name off the DGX Spark.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId, shotId } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "A JSON body is required." }, { status: 400 });
    const projection = await admitShotClipEffect({
      projectId,
      shotId,
      effectId: body.effectId,
      instruction: body.instruction,
      seed: body.seed,
      shortSide: body.shortSide,
      loraStrength: body.loraStrength,
    });
    return NextResponse.json(projection, { status: 202 });
  } catch (error) {
    if (error instanceof ShotClipEffectError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Clip effect Run admission failed", error);
    return NextResponse.json(
      { error: "Failed to admit the clip effect Run." },
      { status: 500 },
    );
  }
}
