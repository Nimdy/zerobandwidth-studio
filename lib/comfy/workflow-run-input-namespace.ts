import "server-only";

import path from "node:path";
import { WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE } from "@/lib/comfy/workflow-package-run-input-plan";

export { WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE };

function pathSegments(value: string): string[] {
  if (typeof value !== "string") return [];
  const normalized = path.posix.normalize(value.replaceAll("\\", "/"));
  return normalized.split("/").filter((segment) => segment && segment !== ".");
}

/** Conservative by design: a general helper must never cross this boundary. */
export function isWorkflowPackageRunInputPath(value: string): boolean {
  return pathSegments(value).includes(WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE);
}

export function assertNotWorkflowPackageRunInputPath(
  value: string,
  label = "ComfyUI input path",
): void {
  if (isWorkflowPackageRunInputPath(value)) {
    throw new Error(
      `${label} belongs to the reserved Workflow Package Run-input namespace.`,
    );
  }
}
