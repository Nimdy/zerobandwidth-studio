import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  buildCanvasValidationBlueprint,
  selectCanvasValidationAssets,
  type CanvasValidationBlueprint,
  type CanvasValidationPreflight,
} from "./canvas-validation-blueprint";
import { listCharacters } from "./character-store";
import { listItems } from "./item-store";
import { listLocations } from "./location-store";
import { getProjectReadOnly } from "./store";
import type { Character, DesignAsset, Location, Project } from "./types";

export interface CanvasValidationPreflightDependencies {
  getProject: (projectId: string) => Promise<Project | null>;
  getCharacters: () => Promise<Character[]>;
  getItems: () => Promise<DesignAsset[]>;
  getLocations: () => Promise<Location[]>;
}

const DEFAULT_DEPENDENCIES: CanvasValidationPreflightDependencies = {
  getProject: getProjectReadOnly,
  getCharacters: listCharacters,
  getItems: listItems,
  getLocations: listLocations,
};

export function finalizeCanvasValidationPreflight(
  blueprint: CanvasValidationBlueprint,
): CanvasValidationPreflight {
  return {
    ...blueprint,
    blueprintSha256: stableJsonSha256(blueprint),
  };
}

/** Read-only projection. It never creates a Project, Shot, Run, or ComfyUI job. */
export async function readCanvasValidationPreflight(
  projectId: string,
  dependencies: CanvasValidationPreflightDependencies = DEFAULT_DEPENDENCIES,
): Promise<CanvasValidationPreflight | null> {
  const [sourceProject, characters, items, locations] = await Promise.all([
    dependencies.getProject(projectId),
    dependencies.getCharacters(),
    dependencies.getItems(),
    dependencies.getLocations(),
  ]);
  if (!sourceProject) return null;
  const selection = selectCanvasValidationAssets({ characters, items, locations });
  return finalizeCanvasValidationPreflight(
    buildCanvasValidationBlueprint({ sourceProject, selection }),
  );
}
