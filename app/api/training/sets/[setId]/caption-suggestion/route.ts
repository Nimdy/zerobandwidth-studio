import { NextResponse, type NextRequest } from "next/server";
import { suggestTrainingCaption } from "@/lib/training/training-caption-suggest-server";
import { trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ setId: string }> };

/**
 * POST { kind: "take-frame" | "take-clip" | "take-still" | "character-view", runId?, frame?, view?,
 * lookId?, expectedSha256?, seed? }: the vision model looks at the picture the item would hold and
 * writes its caption (lib/training/training-caption-suggest-server.ts). A suggestion for the artist's
 * caption box: nothing is stored, and Add is still the only write.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { setId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A caption request must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  try {
    return NextResponse.json({ suggestion: await suggestTrainingCaption(setId, body) });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
