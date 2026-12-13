import "server-only";

import { readFileSync } from "node:fs";
import path from "node:path";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import type { WorkflowCatalogManifestEntry } from "@/lib/comfy/workflow-catalog-types";
import type { ModelFactCounts } from "@/lib/rnd/model-facts";

/**
 * The model-facts panel's counted numbers, from the catalog and the template
 * files it pins. Read at request time on the server so the panel can never say
 * a number the catalog has already moved past (it said "32 templates" while the
 * catalog held 35, 2026-09-26).
 *
 * A template file that cannot be read contributes no node classes rather than
 * failing the page: the count is then an undercount, and the catalog's own
 * issue list is the place that reports a missing file.
 */
export function modelFactCounts(
  manifest: readonly WorkflowCatalogManifestEntry[] = WORKFLOW_CATALOG_MANIFEST,
  templatesRoot: string = path.join(process.cwd(), "templates"),
): ModelFactCounts {
  const execution = manifest.filter((entry) => entry.artifactRole === "execution");
  const ltxClasses = new Set<string>();
  for (const entry of execution) {
    let graph: unknown;
    try {
      graph = JSON.parse(readFileSync(path.join(templatesRoot, entry.relativePath), "utf8"));
    } catch {
      continue;
    }
    if (!graph || typeof graph !== "object" || Array.isArray(graph)) continue;
    for (const node of Object.values(graph as Record<string, unknown>)) {
      const classType = (node as { class_type?: unknown } | null)?.class_type;
      if (typeof classType === "string" && classType.includes("LTX")) ltxClasses.add(classType);
    }
  }
  return Object.freeze({
    executionTemplates: execution.length,
    sovereignTemplates: execution.filter((entry) => entry.operationalStatus === "sovereign").length,
    ltxNodeClassesUsed: ltxClasses.size,
  });
}
