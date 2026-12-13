import { notFound } from "next/navigation";
import { ProjectWorkspace } from "@/components/project-workspace";
import { listCharacters } from "@/lib/projects/character-store";
import { listLocations } from "@/lib/projects/location-store";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";
import { ltxMotionCapabilitiesOn } from "@/lib/comfy/ltx-package-selection";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { reconcileSceneBuilderShotPlanning } from "@/lib/projects/scene-builder-shot-plan-reconcile";
import { developerQualificationFixturesEnabled } from "@/lib/qualification/developer-fixture-capability";
import { hostCharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-host-server";

export const dynamic = "force-dynamic";

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  /*
   * The characters ride with the project (#118): the guided face derives its
   * first stage from them, and a face that fetched them after mounting was a
   * blank page until the fetch came back.
   */
  const [project, ltxWorkflowPackages, characters, locations] = await Promise.all([
    reconcileSceneBuilderShotPlanning(projectId),
    readLtxShotWorkflowPackages(),
    listCharacters(),
    listLocations(),
  ]);
  if (!project) notFound();
  return (
    <ProjectWorkspace
      initialProject={project}
      characters={characters}
      locations={locations}
      ltxWorkflowPackages={ltxWorkflowPackages}
      ltxMotionCapabilities={ltxMotionCapabilitiesOn(currentRuntimePolicy().id)}
      developerFixturesEnabled={developerQualificationFixturesEnabled()}
      managedReferenceEngine={hostCharacterManagedReferenceEngine()}
    />
  );
}
