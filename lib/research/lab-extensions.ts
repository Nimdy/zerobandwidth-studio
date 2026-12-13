import type { Ltx25LabPackage } from "@/lib/comfy/ltx25-lab-packages";
import type { WorkflowCatalogManifestEntry } from "@/lib/comfy/workflow-catalog-types";
import type { LabEngineDefinition } from "@/lib/lab/lab-modes";
import type { ResearchLabDoor } from "@/lib/lab/lab-research-runs";
import type { RndResearchWorkspace } from "@/lib/rnd/workspaces";

/**
 * THE RESEARCH SEAM, PUBLIC FORM. A public candidate publishes this file at lib/research/lab-extensions.ts
 * (docs/public-release-tree-policy.json `publicReplacements`), never at this docs/public/ path: private research
 * contributes nothing to the catalog or the Lab of a public installation. Same names as the private seam, always
 * empty. It is type-checked here, in place, by the repository's own tsc.
 */
export const RESEARCH_LAB_PACKAGES: readonly Ltx25LabPackage[] = Object.freeze([]);

export const RESEARCH_CATALOG_ENTRIES: readonly WorkflowCatalogManifestEntry[] = Object.freeze([]);

export const RESEARCH_TEMPLATE_PATHS: readonly string[] = Object.freeze([]);

export const RESEARCH_TAKE_PACKAGE_IDS: readonly string[] = Object.freeze([]);

export const RESEARCH_LAB_IMAGE_ENGINES:readonly LabEngineDefinition[] = Object.freeze([]);

export const RESEARCH_LAB_VIEW_ENGINES: readonly LabEngineDefinition[] = Object.freeze([]);

export const RESEARCH_LAB_DOORS: readonly ResearchLabDoor[] = Object.freeze([]);

export const RESEARCH_RND_WORKSPACES: readonly RndResearchWorkspace[] = Object.freeze([]);
