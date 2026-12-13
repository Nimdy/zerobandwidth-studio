import { NextResponse, type NextRequest } from "next/server";
import {
  StoryboardConceptContractError,
  parseStoryboardConceptPreviewRequest,
} from "@/lib/projects/storyboard-concept-workflow-package-contract";
import {
  StoryboardConceptAdmissionError,
  admitStoryboardConceptPreview,
  projectStoryboardConceptPreview,
} from "@/lib/projects/storyboard-concept-workflow-package-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; conceptId: string }> };

/**
 * Draw one board concept (a world from its own four blocks, a casting proof, a pitch proof or a direction frame): a
 * receipted Run on the board, on the concept's engine (Z-Image Turbo or FLUX.2 klein).
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId, conceptId } = await params;
    parseStoryboardConceptPreviewRequest(await request.text());
    const projection = await admitStoryboardConceptPreview({ projectId, conceptId });
    return NextResponse.json(projection, { status: 202 });
  } catch (error) {
    if (error instanceof StoryboardConceptContractError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof StoryboardConceptAdmissionError) {
      return NextResponse.json({ ...(error.projection ?? {}), error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Storyboard concept Run admission failed", error);
    return NextResponse.json({ error: "Failed to admit the concept Run." }, { status: 500 });
  }
}

/**
 * Returns one board concept's draw state.
 * Returns `{ phase, concept, runId, error, run, waiting }`: the concept, its active or latest Run with
 * ledger status and times, and while queued how many GPU jobs are ahead of it. A pure read: only the
 * durable worker advances a Run. 404 when the concept is missing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId, conceptId } = await params;
  const projection = await projectStoryboardConceptPreview(projectId, conceptId);
  if (!projection) return NextResponse.json({ error: "Concept not found." }, { status: 404 });
  return NextResponse.json(projection);
}
