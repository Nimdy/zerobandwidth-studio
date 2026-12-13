import { NextResponse, type NextRequest } from "next/server";

import { brainChat } from "@/lib/brain/client";
import { startRoomPass } from "@/lib/brain/room-pass";
import { proposeHueRevision, runHueRevision, type HueRevisionDependencies } from "@/lib/projects/hue-revision";
import { readPanelRevisionMode } from "@/lib/projects/panel-revision";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * POST — the reviser takes the colour out of a monochrome board's picture
 * words. One brain call per panel that names a
 * hue, verified by code. A planning pass: no ComfyUI prompt, no GPU slot, no
 * lock, no receipt.
 *
 * `{ "mode": "preview" }`: the brain reads and NOTHING is written; each
 * verified rewrite comes back beside the words it would replace, for the artist
 * to accept panel by panel through `revise-hues/apply`. `{}` or no body: the pass
 * as it always ran, writing every verified rewrite through the same judged
 * accept (the walk scripts). One room pass per brain run either way.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const mode = await readPanelRevisionMode(request);
  if ("error" in mode) return NextResponse.json({ error: mode.error }, { status: 400 });
  const pass = startRoomPass({ pass: "hue-revision", projectId }, { brain: brainChat });
  const deps: HueRevisionDependencies = {
    chat: (messages, sceneNumber) => pass.chat(messages, { json: true, temperature: 0.4, maxTokens: 900, timeoutMs: 600_000 }, sceneNumber ?? null),
  };
  if (mode.mode === "preview") {
    const proposal = await proposeHueRevision({ projectId }, deps);
    const refused = outcomeRefusal(proposal.outcome);
    if (refused) return refused;
    pass.finish({
      status: proposal.outcome === "proposed" && proposal.changes.length === 0 ? "thin" : "ok",
      summary: proposal.outcome === "proposed"
        ? `preview: read ${proposal.read} panels, proposed ${proposal.changes.length} rewrites, refused ${proposal.refused.length}; nothing written, the artist accepts per panel`
        : `preview, ${proposal.outcome}: ${proposal.read} panels`,
      result: { mode: "preview", outcome: proposal.outcome, read: proposal.read, proposed: proposal.changes.map((c) => ({ panelId: c.panelId, scene: c.sceneNumber, beat: c.beat, hues: c.hues, attempts: c.attempts, after: c.after })), notes: proposal.notes },
      dropped: [...proposal.refused, ...proposal.notes.map((note) => ({ what: "a panel", reason: note }))],
    });
    return NextResponse.json({ mode: "preview", ...proposal });
  }
  const result = await runHueRevision({ projectId }, deps);
  const refused = outcomeRefusal(result.outcome);
  if (refused) return refused;
  pass.finish({
    status: result.outcome === "revised" && result.revised.length === 0 ? "thin" : "ok",
    summary: result.outcome === "revised"
      ? `read ${result.read} panels, revised ${result.revised.length}, refused ${result.refused.length}`
      : `${result.outcome}: ${result.read} panels`,
    result: { outcome: result.outcome, read: result.read, revised: result.revised.map((c) => ({ panelId: c.panelId, scene: c.sceneNumber, beat: c.beat, hues: c.hues, attempts: c.attempts, after: c.after })), notes: result.notes },
    dropped: [...result.refused, ...result.notes.map((note) => ({ what: "a panel", reason: note }))],
  });
  return NextResponse.json(result);
}

function outcomeRefusal(outcome: string): NextResponse | null {
  if (outcome === "no-project") return NextResponse.json({ error: "Project not found." }, { status: 404 });
  if (outcome === "no-board") return NextResponse.json({ error: "This project has no storyboard board." }, { status: 404 });
  if (outcome === "no-panels") return NextResponse.json({ error: "Write the shot list first; the reviser reads panels." }, { status: 409 });
  return null;
}
