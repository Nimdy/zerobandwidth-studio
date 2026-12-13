import { NextResponse, type NextRequest } from "next/server";

import { brainChat } from "@/lib/brain/client";
import { startRoomPass } from "@/lib/brain/room-pass";
import { proposeNegationRevision, type NegationRevisionDependencies } from "@/lib/projects/negation-revision";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — the reviser rewrites panel text that says what is NOT there, so it
 * says what IS. One brain call per
 * offending FIELD, verified by the same finder that raised the note. A planning
 * pass: no ComfyUI prompt, no GPU slot, no lock, no receipt.
 *
 * PREVIEW ONLY, DELIBERATELY. The hue pass carries a second mode that writes
 * every verified rewrite without the artist seeing it, and an audit found that
 * mode has no UI caller at all, a writing path reachable only by curl, and a
 * server lane composing measured-harmful lines and ACCEPTING them in the same
 * call. Adding another
 * unattended writer to fix a prompting problem would repeat exactly the defect
 * this pass exists to clean up. Nothing here writes; each verified rewrite comes
 * back beside the words it would replace, and the artist accepts panel by panel
 * through `revise-negations/apply`. Board-level rewrites come back as
 * `styleChanges`; they have no apply route and are made in the style
 * contract's own editor.
 *
 * Why a retake rather than a better brief: measured, adding the
 * positive-phrasing rule to the brain prompts that write such text reduced the
 * advisory hits but still left one on every shot of a piece about silence,
 * because the writer expresses absence by negating. This is the same answer
 * `hue-revision` already found for hues.
 */
export async function POST(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const pass = startRoomPass({ pass: "negation-revision", projectId }, { brain: brainChat });
  const deps: NegationRevisionDependencies = {
    chat: (messages, sceneNumber) =>
      pass.chat(messages, { json: true, temperature: 0.4, maxTokens: 900, timeoutMs: 600_000 }, sceneNumber ?? null),
  };
  const proposal = await proposeNegationRevision({ projectId }, deps);
  if (proposal.outcome === "no-project") return NextResponse.json({ error: "Project not found." }, { status: 404 });
  if (proposal.outcome === "no-board") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  if (proposal.outcome === "no-panels") {
    return NextResponse.json({ error: "Write the shot list first; the reviser reads panels." }, { status: 409 });
  }
  pass.finish({
    status: proposal.outcome === "proposed" && proposal.changes.length === 0 && proposal.styleChanges.length === 0 ? "thin" : "ok",
    summary: proposal.outcome === "proposed"
      ? `preview: read ${proposal.read} panels, proposed ${proposal.changes.length} panel rewrites and ${proposal.styleChanges.length} board-level ones, refused ${proposal.refused.length}; nothing written, the artist accepts per field`
      : `preview, ${proposal.outcome}: ${proposal.read} panels`,
    result: {
      mode: "preview",
      outcome: proposal.outcome,
      read: proposal.read,
      proposed: proposal.changes.map((c) => ({
        panelId: c.panelId, scene: c.sceneNumber, beat: c.beat,
        field: c.field, negations: c.negations, attempts: c.attempts, after: c.after,
      })),
      styleProposed: proposal.styleChanges.map((c) => ({
        field: c.field, negations: c.negations, attempts: c.attempts, after: c.after,
      })),
      notes: proposal.notes,
    },
    dropped: [...proposal.refused, ...proposal.notes.map((note) => ({ what: "a panel", reason: note }))],
  });
  return NextResponse.json({ mode: "preview", ...proposal });
}
