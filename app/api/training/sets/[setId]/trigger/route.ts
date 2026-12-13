import { NextResponse, type NextRequest } from "next/server";
import { retriggerTrainingSetFromRequest, trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ setId: string }> };

/**
 * POST { trigger, mode: "rename" | "copy", name? }: change a set's trigger by swapping the word in its captions and
 * brief. "rename" changes this set and is refused once a training run has used it; "copy" makes a new set with the
 * same pictures and leaves this one, its runs and their adapters as they were.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { setId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A trigger change must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  try {
    const changed = retriggerTrainingSetFromRequest(setId, body);
    return NextResponse.json(changed, { status: changed.mode === "copy" ? 201 : 200 });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
