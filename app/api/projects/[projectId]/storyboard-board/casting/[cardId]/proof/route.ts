import { NextResponse, type NextRequest } from "next/server";
import { activeWorkflowPackageJobForResource } from "@/lib/projects/gpu-job-store";
import { ensureStoryboardCastingProof, getProject } from "@/lib/projects/store";
import { STORYBOARD_CONCEPT_RESOURCE_TYPE } from "@/lib/projects/storyboard-concept-workflow-package-contract";
import { storyboardBoardStyleContract } from "@/lib/projects/storyboard-board-types";
import { DIRECTION_REQUIRED_MESSAGE } from "@/lib/projects/directions";
import {
  StoryboardConceptAdmissionError,
  admitStoryboardConceptPreview,
} from "@/lib/projects/storyboard-concept-workflow-package-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; cardId: string }> };

/**
 * A CASTING CARD'S PROOF: compose the card's concept under the locked
 * look (once; a fresh seed when asked again) and admit it on the concept lane
 * -- the same receipted concept-lane Run a world gets (FLUX.2 klein where it
 * runs, Z-Image Turbo elsewhere). GPU through the guardian
 * and the slot; only the durable worker submits and settles.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { projectId, cardId } = await params;
  const project = await getProject(projectId);
  if (!project?.storyboardBoard) return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  const contract = storyboardBoardStyleContract(project.storyboardBoard);
  if (!contract) return NextResponse.json({ error: DIRECTION_REQUIRED_MESSAGE }, { status: 409 });
  const ensured = await ensureStoryboardCastingProof(
    projectId,
    cardId,
    { filmLook: contract.filmLook, tags: contract.tags, world: contract.world },
    /* admitted but not yet claimed counts as drawing: a second click must not reseed under a Run in flight */
    (conceptId) => activeWorkflowPackageJobForResource(STORYBOARD_CONCEPT_RESOURCE_TYPE, conceptId) !== null,
  );
  if (!ensured) return NextResponse.json({ error: "That card is not on the board." }, { status: 404 });
  if (ensured.outcome === "drawing") {
    return NextResponse.json({ board: ensured.board, conceptId: ensured.conceptId, runId: null, outcome: "drawing" });
  }
  try {
    const projection = await admitStoryboardConceptPreview({ projectId, conceptId: ensured.conceptId });
    const board = (await getProject(projectId))?.storyboardBoard ?? ensured.board;
    return NextResponse.json({ board, conceptId: ensured.conceptId, runId: projection.runId, outcome: ensured.outcome }, { status: 202 });
  } catch (error) {
    if (error instanceof StoryboardConceptAdmissionError) {
      return NextResponse.json({ error: error.message, conceptId: ensured.conceptId }, { status: error.status });
    }
    throw error;
  }
}
