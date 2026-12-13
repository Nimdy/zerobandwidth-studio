import { NextResponse, type NextRequest } from "next/server";
import { labLadderErrorBody, resumeLabLadder } from "@/lib/lab/lab-ladder-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST: the artist resumes a stopped, halted or failed ladder at its cursor.
 * The cell it stopped at runs again as a NEW Run when its last one did not
 * succeed; nothing else is re-run. The runner never does this by itself.
 */
export async function POST(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    return NextResponse.json({ ladder: resumeLabLadder(id) }, { status: 202 });
  } catch (error) {
    const refused = labLadderErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
