import { NextResponse } from "next/server";
import { readStoryboardBoardFindingsView } from "@/lib/projects/board-findings-store";
import { storyboardBoardFindingsNow } from "@/lib/projects/board-lint-context-server";
import { listCharacters } from "@/lib/projects/character-store";
import { getProjectReadOnly } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * THE BOARD'S FINDINGS (design §3.2, §8.0): every deterministic check on the
 * board now, each attributed to the segment of the composed prompt its words
 * came from, with what the findings store recorded about it at this content
 * (`board_findings`, which lives outside the Director ledger so the
 * Director's review cannot resolve it).
 *
 * A GET WRITES NOTHING: no board, no approval, no render and no snapshot. The
 * snapshots are written by the paths that judge the board -- approval, build
 * and a Director section write (`recordStoryboardBoardFindingsForProject`).
 */
export async function GET(_request: Request, { params }: Ctx) {
  const { projectId } = await params;
  const project = await getProjectReadOnly(projectId);
  if (!project) return NextResponse.json({ error: "That project is not in the library." }, { status: 404 });
  if (!project.storyboardBoard) return NextResponse.json({ error: "This project has no board yet." }, { status: 404 });
  const libraryNames = (await listCharacters()).map((character) => character.name);
  const view = readStoryboardBoardFindingsView(project, storyboardBoardFindingsNow(project, { libraryNames }));
  if (!view) return NextResponse.json({ error: "This project has no board yet." }, { status: 404 });
  const counts = { block: 0, gate: 0, report: 0 };
  for (const finding of view.findings) counts[finding.severity] += 1;
  return NextResponse.json({
    boardContentSha256: view.boardContentSha256,
    mode: view.mode,
    recorded: view.snapshot !== null,
    lintVersion: view.snapshot?.lintVersion ?? null,
    takenAt: view.snapshot?.takenAt ?? null,
    counts,
    findings: view.findings,
  });
}
