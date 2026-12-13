import type { Metadata } from "next";
import { ProjectDashboard } from "@/components/project-dashboard";
import { StoragePanel } from "@/components/storage-panel";
import { listProjects } from "@/lib/projects/store";
import { listCharacters } from "@/lib/projects/character-store";
import { storyboardPanelCurrentSourceSha256 } from "@/lib/projects/storyboard-panel-workflow-package-server";
import { readPlanningStageTable } from "@/lib/projects/planning/planning-route-server";
import { hostCharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-host-server";
import { homeReadsFilmPlanning } from "@/lib/projects/home/project-home";
import type { PlanningStageRow } from "@/lib/api-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your studio · ZeroBandwidth Studio",
  description: "Continue a piece, or start one. One platform. Multiple creative worlds. Fully local.",
};

export default async function ProjectsPage() {
  const [projects, characters] = await Promise.all([listProjects(), listCharacters()]);
  const charactersById = new Map(characters.map((character) => [character.id, character]));
  // The board's existing source comparison, using the one library read above.
  // No per-project HTTP fetches or second stored stage accompany these cards.
  const staleSketchPanelIdsByProject = Object.fromEntries(await Promise.all(projects.map(async (project) => {
    const board = project.storyboardBoard;
    const staleIds: string[] = [];
    for (const panel of board?.panels ?? []) {
      if (!board || !panel.art) continue;
      const current = await storyboardPanelCurrentSourceSha256(project, board, panel, {
        getCharacter: async (id) => charactersById.get(id) ?? null,
      });
      if (current !== panel.art.sourceSha256) staleIds.push(panel.id);
    }
    return [project.id, staleIds];
  })));
  // A film still planning has no Shots for the resume rule to read: its card reads the stage table its own card reads,
  // the same reader as GET /api/projects/[id]/planning, once per film in planning. A table that cannot be read leaves
  // that card on the resume rule.
  const filmStagesByProject: Record<string, readonly PlanningStageRow[]> = Object.fromEntries((await Promise.all(projects.filter(homeReadsFilmPlanning).map(async (project) => {
    try {
      return [[project.id, (await readPlanningStageTable(project.id)).body.stages] as const];
    } catch {
      return [];
    }
  }))).flat());
  return (
    <div className="space-y-12">
      <ProjectDashboard initialProjects={projects} characters={characters} staleSketchPanelIdsByProject={staleSketchPanelIdsByProject}
        filmStagesByProject={filmStagesByProject} managedReferenceEngine={hostCharacterManagedReferenceEngine()} />
      <StoragePanel />
    </div>
  );
}
