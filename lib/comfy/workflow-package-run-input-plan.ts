import { workflowPackageInputSelector } from "@/lib/receipts/workflow-package-input-ref";

const SHA256 = /^[a-f0-9]{64}$/;
const CANONICAL_UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXTENSION = /^[a-z0-9]{1,12}$/;

export const WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE = "zerobandwidth-runs";

export interface WorkflowPackageRunInputLocatorIdentity {
  readonly runId: string;
  readonly role: string;
  readonly ordinal: number;
  readonly sha256: string;
  readonly extension: string;
}

export interface WorkflowPackageRunInputLocatorPlan
  extends WorkflowPackageRunInputLocatorIdentity {
  readonly bindingId: string;
  readonly filename: string;
  readonly subfolder: string;
  readonly relativePath: string;
  readonly locator: {
    readonly filename: string;
    readonly subfolder: string;
    readonly type: "input";
  };
  readonly selector: string;
}

/** Pure canonical derivation shared by planning and server-side publication. */
export function planWorkflowPackageRunInputLocator(
  input: WorkflowPackageRunInputLocatorIdentity,
): WorkflowPackageRunInputLocatorPlan {
  if (typeof input.runId !== "string" || !CANONICAL_UUID_V4.test(input.runId)) {
    throw new Error(
      "Workflow Package Run input runId must be a canonical lowercase UUID v4.",
    );
  }
  if (typeof input.role !== "string" || !ROLE.test(input.role)) {
    throw new Error(
      "Workflow Package Run input role must be a lowercase kebab-case id.",
    );
  }
  if (!Number.isSafeInteger(input.ordinal) || input.ordinal < 0) {
    throw new Error(
      "Workflow Package Run input ordinal must be a non-negative safe integer.",
    );
  }
  if (typeof input.sha256 !== "string" || !SHA256.test(input.sha256)) {
    throw new Error(
      "Workflow Package Run input SHA-256 must be lowercase and complete.",
    );
  }
  const extension = typeof input.extension === "string" && input.extension.startsWith(".")
    ? input.extension.slice(1)
    : input.extension;
  if (
    typeof extension !== "string"
    || !EXTENSION.test(extension)
    || extension !== extension.toLowerCase()
  ) {
    throw new Error(
      "Workflow Package Run input extension must be lowercase alphanumeric text.",
    );
  }

  const bindingId = `input:${input.role}:${input.ordinal}`;
  const filename = `${input.role}-${input.ordinal}-${input.sha256}.${extension}`;
  const subfolder = `${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/${input.runId}`;
  const locator = { filename, subfolder, type: "input" as const };
  const selector = workflowPackageInputSelector(locator);
  return {
    runId: input.runId,
    role: input.role,
    ordinal: input.ordinal,
    sha256: input.sha256,
    extension,
    bindingId,
    filename,
    subfolder,
    relativePath: selector,
    locator,
    selector,
  };
}
