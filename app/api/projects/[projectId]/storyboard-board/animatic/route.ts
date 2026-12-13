import { NextResponse, type NextRequest } from "next/server";
import { ffmpegAvailable, ffmpegUnavailableMessage } from "@/lib/comfy/ffmpeg";
import { exportStoryboardAnimatic } from "@/lib/projects/storyboard-animatic-server";

export const dynamic = "force-dynamic";
export const maxDuration = 900; // a long board is a few hundred stills through libx264

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — render the board as an mp4: each panel's sketch held for its hold,
 * the project song underneath, cut to the sum of the holds. The body is empty
 * and unread; everything comes from stored board and project state, so the
 * file cannot differ from what the player shows. CPU only: ffmpeg on the
 * existing resolver, no ComfyUI prompt, no GPU slot, no receipt.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  if (!(await ffmpegAvailable())) {
    return NextResponse.json(
      { error: ffmpegUnavailableMessage() },
      { status: 503 },
    );
  }
  try {
    const result = await exportStoryboardAnimatic(projectId);
    switch (result.outcome) {
      case "not-found":
        return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
      case "empty":
        return NextResponse.json({ error: "Add panels first. There is nothing to play." }, { status: 400 });
      case "rendered":
        return NextResponse.json({ board: result.board, animatic: result.animatic });
    }
  } catch (error) {
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Rendering the animatic failed", error);
    return NextResponse.json({ error: "Could not render the animatic." }, { status: 500 });
  }
}
