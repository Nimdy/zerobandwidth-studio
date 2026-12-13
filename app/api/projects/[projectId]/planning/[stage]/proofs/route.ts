import { planningResponse, preparePitchProofs, readPitchProofEngines } from "@/lib/projects/planning/planning-route-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; stage: string }> };

/**
 * A Director pitch's key-frame proofs (design §4.8, S7). A delegate: the
 * policy and the refusals live in `planning-route-server`. Only the `look` and
 * `film-look` stages have proofs; any other stage is 404.
 *
 * GET: the models this machine draws proofs with, and the default.
 */
export async function GET(_request: Request, { params }: Ctx) {
  const { projectId, stage } = await params;
  return planningResponse(() => readPitchProofEngines(projectId, stage));
}

/**
 * Writes one Director pitch's key-frame proofs onto the board as concepts, ready to draw.
 * POST `{ artifactId, letter, engine?, redraw? }`: the pitch's four key frames
 * composed by the reduced compiler and written onto the board as concepts,
 * their ids in frame order. Nothing is queued: each picture is admitted by the
 * concept lane's own `…/storyboard-board/concepts/[conceptId]/preview`.
 * Creates the board when the project has none. Returns `{ conceptIds, engine, board }`.
 * The `look` and `film-look` stages have proofs; any other stage is 404. 400 on a malformed body;
 * 404 when the look or pitch is missing; 409 when the look belongs to an earlier source mode, a key frame's words
 * name a library character or fail the prompt check, or the engine's weights are not on this machine; 422 when the
 * look's content cannot be read.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId, stage } = await params;
  const text = await request.text().catch(() => "");
  let body: unknown;
  try {
    body = text.trim() ? JSON.parse(text) : undefined;
  } catch {
    return Response.json({ error: "The request body must be JSON." }, { status: 400 });
  }
  return planningResponse(() => preparePitchProofs(projectId, stage, body));
}
