import { NextResponse, type NextRequest } from "next/server";
import {
  StoryboardPanelSketchContractError,
  parseStoryboardPanelSketchRequest,
} from "@/lib/projects/storyboard-panel-workflow-package-contract";
import {
  StoryboardPanelSketchAdmissionError,
  admitStoryboardPanelSketch,
  describeStoryboardPanelSketch,
  projectStoryboardPanelSketch,
} from "@/lib/projects/storyboard-panel-workflow-package-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; panelId: string }> };

/**
 * POST — admit one exact, receipted sketch Run for this panel, on the board's
 * sketch engine (or, for a Film panel, over its place picture).
 *
 * The route does no policy of its own: two error classes, one 500 floor, and
 * the admission error carries its own status. Everything that can refuse lives
 * where it can see the panel and the ledger.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId, panelId } = await params;
    // Takes no settings: prompt, seed and raster all come from the panel, and
    // all three are inside the source SHA the CAS re-derives.
    parseStoryboardPanelSketchRequest(await request.text());
    const projection = await admitStoryboardPanelSketch({ projectId, panelId });
    return NextResponse.json(projection, { status: 202 });
  } catch (error) {
    if (error instanceof StoryboardPanelSketchContractError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof StoryboardPanelSketchAdmissionError) {
      return NextResponse.json(
        { ...(error.projection ?? {}), error: error.message },
        { status: error.status },
      );
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Panel sketch Run admission failed", error);
    return NextResponse.json(
      { error: "Failed to admit the panel sketch Run." },
      { status: 500 },
    );
  }
}

/**
 * GET — a pure projection. Only the durable worker advances or settles a Run.
 *
 * With `?describe=1`, also what a Film panel's sketch is drawn from now: over its place's picture or from
 * its words, the exact words the model is given and the composer a new sketch records, so the panel says what it will
 * draw; and its drawn sketch as recorded, with the planned size the panel states beside it. Asked once by a panel, never
 * by the sketch pass's polling.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId, panelId } = await params;
  const projection = await projectStoryboardPanelSketch(projectId, panelId);
  if (!projection) {
    return NextResponse.json({ error: "Panel not found." }, { status: 404 });
  }
  if (request.nextUrl.searchParams.get("describe") !== "1") return NextResponse.json(projection);
  return NextResponse.json({ ...projection, filmSketch: await describeStoryboardPanelSketch(projectId, panelId) });
}
