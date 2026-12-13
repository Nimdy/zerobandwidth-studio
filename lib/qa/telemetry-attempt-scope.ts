/**
 * Presentation scope for captured telemetry attempts. This classifies an
 * anomaly projection; it does not establish resource ownership or a
 * Generation Receipt. Durable Run identity is joined separately from the job
 * ledger.
 */
export type TelemetryAttemptScope = "library" | "project" | "unscoped";

const LIBRARY_ATTEMPT_KINDS = new Set([
  "character-view",
  "character-look",
  "character-edit",
  "character-shot",
  "location-hero",
  "location-view",
  "location-look",
  "design-asset",
  "keyframe-variation",
  // Current sovereign Workflow Package telemetry variants.
  "workflow-package",
  "workflow-package-location",
]);

const PROJECT_ATTEMPT_KINDS = new Set([
  // Current sovereign project Shot Workflow Package telemetry variant.
  "workflow-package-project-keyframe",
]);

export const WORKFLOW_PACKAGE_TELEMETRY_KINDS = Object.freeze([
  "workflow-package",
  "workflow-package-location",
  "workflow-package-project-keyframe",
] as const);

export function telemetryAttemptScope(
  kind: string,
  projectId: string | null | undefined,
): TelemetryAttemptScope {
  if (LIBRARY_ATTEMPT_KINDS.has(kind)) return "library";
  if (PROJECT_ATTEMPT_KINDS.has(kind) || Boolean(projectId?.trim())) return "project";
  return "unscoped";
}

export function telemetryAttemptOwnerLabel(input: {
  scope: TelemetryAttemptScope;
  projectName: string | null | undefined;
  projectId: string | null | undefined;
}): string {
  if (input.projectName?.trim()) return input.projectName;
  if (input.scope === "library" && input.projectId === "__library__") {
    return "library resource";
  }
  if (input.projectId?.trim()) return input.projectId;
  if (input.scope === "library") return "library resource";
  if (input.scope === "project") return "project identity missing from telemetry";
  return "unscoped attempt";
}
