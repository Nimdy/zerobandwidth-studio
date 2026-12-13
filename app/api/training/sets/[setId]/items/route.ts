import { NextResponse, type NextRequest } from "next/server";
import { addTrainingItemFromRequest, trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ setId: string }> };

/**
 * POST { kind: "take-frame" | "take-clip" | "take-still", runId, frame?,
 * caption, role?, droppedReason? } or { kind: "character-view", view, lookId?,
 * expectedSha256?, caption, role?, droppedReason? }: add one item, bound to the
 * bytes the Lab take's receipt names (a frame is decoded from the take's own
 * file and saved as a Lab input) or to the character's Canvas picture (with no
 * Lab lineage). A train item's caption must carry the set's trigger; it is
 * refused otherwise and nothing is added to it.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { setId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "An item request must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  try {
    return NextResponse.json({ item: await addTrainingItemFromRequest(setId, body) }, { status: 201 });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
