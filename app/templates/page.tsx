import { WorkflowCatalogBrowser } from "@/components/workflow-catalog-browser";
import { getWorkflowCatalog } from "@/lib/comfy/workflow-catalog";
import type { WorkflowCatalogListResponse } from "@/lib/comfy/workflow-catalog-types";
import { getWorkflowPublicationSnapshot } from "@/lib/comfy/workflow-publication";
import { currentRuntimePolicy, hostLabelForProfileId } from "@/lib/system/hardware/profiles";

export const dynamic = "force-dynamic";
export const metadata = { title: "Templates · ZeroBandwidth Studio" };

export default async function TemplatesPage() {
  const catalog = await getWorkflowCatalog();
  const publications = await getWorkflowPublicationSnapshot({ catalog });
  const initialCatalog: WorkflowCatalogListResponse = {
    artifacts: catalog.artifacts,
    issues: catalog.issues,
    summary: catalog.summary,
    publications,
  };
  /* The machine every gate and picker reads (Canvas reads it the same way), so a card can say what runs HERE. */
  const profile = currentRuntimePolicy().id;
  /*
   * REMOVED 2026-08-23: a "Developer Qualification Lab" section that offered
   * "Open developer fixtures" to /qualifications/camera.
   *
   * That route does not exist. app/qualifications/ is absent -- the camera
   * qualification pages went with the four camera_qualification_* tables on
   * 2026-08-21 -- and a live probe returns 404. This href was the last reference
   * to the feature anywhere in the tree.
   *
   * It was invisible in normal use because it sat behind COCKPIT_DEV_FIXTURES,
   * which is exactly what made it worth deleting rather than leaving: the moment
   * that flag is set to exercise the fixtures the Feature Matrix advertises, the
   * first thing offered is a dead link.
   *
   * `developerQualificationFixturesEnabled` itself STAYS -- it has a live second
   * consumer gating CanvasValidationBuilder in project-workspace.tsx.
   */
  return (
    <div className="space-y-4">
      <WorkflowCatalogBrowser
        initialCatalog={initialCatalog}
        machine={{ profile, label: hostLabelForProfileId(profile) }}
      />
    </div>
  );
}
