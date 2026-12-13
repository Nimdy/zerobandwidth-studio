import Link from "next/link";
import { notFound } from "next/navigation";
import { StoryboardSheet } from "@/components/storyboard/storyboard-sheet";
import { StoryboardSheetPrintButton } from "@/components/storyboard/storyboard-sheet-print-button";
import { listCharacters } from "@/lib/projects/character-store";
import { storyboardHandEditedPanelIds } from "@/lib/projects/planning/compose-panel";
import { getProject } from "@/lib/projects/store";

/**
 * THE SHEET PAGE (#110): the board printed, one landscape page per nine
 * panels, the way `public/sample-storypack` lays a track out. Reads the
 * project and the character names on the server, hands them to the sheet,
 * and offers the browser's own print dialog. Nothing here writes.
 */
export const dynamic = "force-dynamic";

export default async function StoryboardSheetPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [project, characters] = await Promise.all([getProject(projectId), listCharacters()]);
  if (!project) notFound();
  const board = project.storyboardBoard;
  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center gap-3">
        <Link href={`/projects/${encodeURIComponent(projectId)}`} className="text-meta font-medium uppercase tracking-[0.16em] text-accent hover:underline">
          ← {project.name}
        </Link>
        <span className="text-xs text-muted">
          The storyboard as a sheet. Print, or save as PDF, one landscape page per nine panels.
          The words on the rail and the strip are edited on the board; the panels in their editor.
        </span>
        <div className="ml-auto">
          <StoryboardSheetPrintButton />
        </div>
      </div>
      {board ? (
        <StoryboardSheet
          project={project}
          board={board}
          characters={characters.map((character) => ({ id: character.id, name: character.name }))}
          handEditedPanelIds={storyboardHandEditedPanelIds(board.panels)}
        />
      ) : (
        <p className="rounded-md border border-dashed border-line px-3 py-6 text-center text-xs text-muted">
          This project has no storyboard yet. Open the board on the project page first.
        </p>
      )}
    </div>
  );
}
