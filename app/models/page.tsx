import { ModelsBrowser } from "@/components/models-browser";
import { ADAPTER_LICENCES, LTX25_22B_TRANSFORMERS } from "@/lib/adapters/adapter-registry";
import { listAdapters } from "@/lib/adapters/adapter-store";
import { COMFY_URL, readModelInventory } from "@/lib/comfy/client";
import { getWorkflowCatalog } from "@/lib/comfy/workflow-catalog";
import type { WorkflowCatalogArtifact } from "@/lib/comfy/workflow-catalog-types";
import type { InventoryAdapter } from "@/lib/models/model-inventory";
import { installedModelSizes } from "@/lib/models/model-sizes-server";
import { currentRuntimePolicy, hostLabelForProfileId } from "@/lib/system/hardware/profiles";

export const dynamic = "force-dynamic";
export const metadata = { title: "Models · ZeroBandwidth Studio" };

/*
 * THE MODELS PAGE READS FOUR THINGS, all of them reads: the files ComfyUI lists (as before), each file's size by a
 * read-only stat, the workflow catalog's model manifests (what /templates shows as "Models it loads"), and the adapter
 * registry (who each trained adapter is for). The machine is the hardware profile every gate reads, as /templates
 * reads it. A declaration that cannot be read arrives as null, and the page says so rather than guessing.
 */
async function readCatalog(): Promise<readonly WorkflowCatalogArtifact[] | null> {
  try {
    const catalog = await getWorkflowCatalog();
    /* The page needs each package's names, declarations and manifest; its controls stay on /templates. */
    return catalog.artifacts.map((artifact) => ({ ...artifact, declaredSlots: [] }));
  } catch {
    return null;
  }
}

function readAdapters(): readonly InventoryAdapter[] | null {
  try {
    return listAdapters({ limit: 500 }).map((adapter) => ({
      sha256: adapter.sha256,
      subject: adapter.subject,
      trigger: adapter.trigger,
      state: adapter.state,
      stateReason: adapter.stateReason,
      byteLength: adapter.byteLength,
      locator: adapter.locator,
      trainingRunId: adapter.provenance.trainingRunId,
      checkpointStep: adapter.provenance.checkpointStep,
      importedAt: adapter.importedAt,
      baseLocator: LTX25_22B_TRANSFORMERS[adapter.baseSha256] ?? null,
      sourcePath: adapter.provenance.path,
      licence: ADAPTER_LICENCES[adapter.licence] ?? adapter.licence,
    }));
  } catch {
    return null;
  }
}

export default async function ModelsPage() {
  /* Online is whether ComfyUI answered, not whether it holds a model: an empty install is not an offline one. */
  const { online, models } = await readModelInventory();
  const [catalog, sizes] = await Promise.all([readCatalog(), online ? installedModelSizes(models) : Promise.resolve({})]);
  const profile = currentRuntimePolicy().id;
  return (
    <ModelsBrowser
      initialModels={models}
      online={online}
      comfyUrl={COMFY_URL}
      catalog={catalog}
      adapters={readAdapters()}
      sizes={sizes}
      machine={{ profile, label: hostLabelForProfileId(profile) }}
    />
  );
}
