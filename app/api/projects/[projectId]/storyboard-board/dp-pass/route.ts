import { NextResponse, type NextRequest } from "next/server";
import { brainChat } from "@/lib/brain/client";
import { proposeDpPass, runDpPass, type DpPassDependencies } from "@/lib/projects/dp-pass";
import { readPanelRevisionMode } from "@/lib/projects/panel-revision";
import { startRoomPass } from "@/lib/brain/room-pass";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * THE DP PASS: the director of photography reads every scene of
 * the board on the local brain and may change a weak motion line, a repeated
 * camera or the red arrows, panel by panel. Picture words are never touched.
 * A planning pass: no job, no receipt, nothing queued.
 *
 * `{ "mode": "preview" }`: the brain reads and NOTHING is written; the
 * answer is the proposal, each change beside the panel's values as read, for the
 * artist to accept panel by panel through `dp-pass/apply`. `{}` or no body: the
 * pass as it always ran, writing every verified change through the same judged
 * accept (the walk scripts). One room pass per brain run either way.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const mode = await readPanelRevisionMode(request);
  if ("error" in mode) return NextResponse.json({ error: mode.error }, { status: 400 });
  const pass = startRoomPass({ pass: "dp", projectId }, { brain: brainChat });
  const deps: DpPassDependencies = {
    chat: (messages, sceneNumber) => pass.chat(messages, { json: true, temperature: 0.6, maxTokens: 1_200, timeoutMs: 600_000 }, sceneNumber ?? null),
  };
  if (mode.mode === "preview") {
    const proposal = await proposeDpPass({ projectId }, deps);
    const refused = outcomeRefusal(proposal.outcome);
    if (refused) return refused;
    pass.finish({
      status: proposal.notes.length > 0 && proposal.changes.length === 0 ? "thin" : "ok",
      summary: `preview: read ${proposal.read} panels, proposed ${proposal.changes.length} changes (${proposal.changes.filter((c) => c.motion !== undefined).length} motion, ${proposal.changes.filter((c) => c.camera !== undefined).length} camera); nothing written, the artist accepts per panel`,
      result: { mode: "preview", read: proposal.read, proposed: proposal.changes.length, notes: proposal.notes, changes: proposal.changes.map((c) => ({ panelId: c.panelId, scene: c.sceneNumber, beat: c.beat, camera: c.camera ?? null, motion: c.motion ?? null, arrows: c.subjectArrows?.length ?? null, note: c.note })) },
      dropped: [...proposal.refused, ...proposal.notes.map((note) => ({ what: "a scene", reason: note }))],
    });
    return NextResponse.json({ mode: "preview", ...proposal });
  }
  const result = await runDpPass({ projectId }, deps);
  const refused = outcomeRefusal(result.outcome);
  if (refused) return refused;
  pass.finish({
    status: result.notes.length > 0 && result.changed.length === 0 ? "thin" : "ok",
    summary: `read ${result.read} panels, changed ${result.changed.length} (${result.changed.filter((c) => c.motion !== undefined).length} motion, ${result.changed.filter((c) => c.camera !== undefined).length} camera)`,
    result: { read: result.read, changed: result.changed.length, notes: result.notes, changes: result.changed.map((c) => ({ panelId: c.panelId, scene: c.sceneNumber, beat: c.beat, camera: c.camera ?? null, motion: c.motion ?? null, note: c.note })) },
    dropped: [...result.refused, ...result.notes.map((note) => ({ what: "a scene", reason: note }))],
  });
  return NextResponse.json(result);
}

function outcomeRefusal(outcome: "read" | "no-project" | "no-board" | "no-panels"): NextResponse | null {
  if (outcome === "no-project") return NextResponse.json({ error: "Project not found." }, { status: 404 });
  if (outcome === "no-board") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  if (outcome === "no-panels") return NextResponse.json({ error: "Write the shot list first; the DP reads panels." }, { status: 409 });
  return null;
}
