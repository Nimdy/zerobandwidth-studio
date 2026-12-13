import { stableJsonSha256, type TemplateSlot } from "@/lib/comfy/template-parity";
import type {
  WorkflowDeclaredArtifact,
  WorkflowDeclaredArtifactCardinality,
} from "@/lib/comfy/workflow-catalog-types";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";

export const WORKFLOW_PACKAGE_RUN_INPUT_BUNDLE_MANIFEST_VERSION = 1 as const;

const ROLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MEDIA_KIND = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLOT_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;

export interface WorkflowPackageRunInputBundleMemberInput {
  readonly role: string;
  readonly ordinal: number;
  readonly mediaKind: string;
  readonly cardinality: WorkflowDeclaredArtifactCardinality;
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
}

export interface WorkflowPackageRunInputBundleManifestMember {
  readonly bindingId: string;
  readonly role: string;
  readonly ordinal: 0;
  readonly mediaKind: string;
  readonly cardinality: "one";
  readonly slotId: string;
  readonly selector: string;
  readonly artifact: {
    readonly sha256: string;
    readonly byteLength: number;
    readonly extension: string;
    readonly locator: {
      readonly filename: string;
      readonly subfolder: string;
      readonly type: "input";
    };
  };
}

export interface WorkflowPackageRunInputBundleManifest {
  readonly version: typeof WORKFLOW_PACKAGE_RUN_INPUT_BUNDLE_MANIFEST_VERSION;
  readonly runId: string;
  readonly members: readonly WorkflowPackageRunInputBundleManifestMember[];
}

export interface WorkflowPackageRunInputBundlePlan {
  readonly manifest: WorkflowPackageRunInputBundleManifest;
  readonly manifestSha256: string;
}

export interface PlanWorkflowPackageRunInputBundleInput {
  readonly runId: string;
  /** Full package declaration; output roles are intentionally not bundle members. */
  readonly declaredArtifacts: readonly WorkflowDeclaredArtifact[];
  /** Compiler-issued slots whose exact text values must consume the planned locators. */
  readonly declaredSlots: readonly TemplateSlot[];
  readonly members: readonly WorkflowPackageRunInputBundleMemberInput[];
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

function requiredInputDeclarations(
  artifacts: readonly WorkflowDeclaredArtifact[],
): Map<string, WorkflowDeclaredArtifact & {
  readonly direction: "input";
  readonly cardinality: "one";
  readonly slotId: string;
}> {
  if (!Array.isArray(artifacts)) {
    throw new Error("Workflow Package Run input bundle declaredArtifacts must be an array.");
  }
  const declarations = new Map<string, WorkflowDeclaredArtifact & {
    readonly direction: "input";
    readonly cardinality: "one";
    readonly slotId: string;
  }>();
  const inputSlots = new Set<string>();
  for (const artifact of artifacts) {
    if (!artifact || typeof artifact !== "object" || artifact.direction !== "input") continue;
    if (typeof artifact.id !== "string" || !ROLE.test(artifact.id)) {
      throw new Error(
        "Workflow Package Run input bundle declared role must be a lowercase kebab-case id.",
      );
    }
    if (declarations.has(artifact.id)) {
      throw new Error(
        `Workflow Package Run input bundle has duplicate declared input role ${artifact.id}.`,
      );
    }
    if (typeof artifact.mediaKind !== "string" || !MEDIA_KIND.test(artifact.mediaKind)) {
      throw new Error(
        `Workflow Package Run input bundle declared role ${artifact.id} media kind must be a lowercase kebab-case id.`,
      );
    }
    if (artifact.cardinality !== "one") {
      throw new Error(
        `Workflow Package Run input bundle declared role ${artifact.id} must use cardinality one; cardinality many is unsupported.`,
      );
    }
    if (typeof artifact.slotId !== "string" || !SLOT_ID.test(artifact.slotId)) {
      throw new Error(
        `Workflow Package Run input bundle declared role ${artifact.id} must map to one exact Declared Slot.`,
      );
    }
    if (inputSlots.has(artifact.slotId)) {
      throw new Error(
        `Declared input slot ${artifact.slotId} is mapped by more than one bundle role.`,
      );
    }
    inputSlots.add(artifact.slotId);
    declarations.set(artifact.id, artifact as WorkflowDeclaredArtifact & {
      readonly direction: "input";
      readonly cardinality: "one";
      readonly slotId: string;
    });
  }
  if (declarations.size === 0) {
    throw new Error(
      "Workflow Package Run input bundle requires at least one declared input role.",
    );
  }
  return declarations;
}

function exactDeclaredSlot(
  slots: readonly TemplateSlot[],
  declaration: WorkflowDeclaredArtifact & { readonly slotId: string },
): TemplateSlot {
  if (!Array.isArray(slots)) {
    throw new Error("Workflow Package Run input bundle declaredSlots must be an array.");
  }
  const matches = slots.filter((slot) => slot?.name === declaration.slotId);
  if (matches.length !== 1) {
    throw new Error(
      `Workflow Package Run input role ${declaration.id} must resolve slot ${declaration.slotId} exactly one time.`,
    );
  }
  if (typeof matches[0].expected !== "string") {
    throw new Error(
      `Workflow Package Run input role ${declaration.id} requires a text selector in slot ${declaration.slotId}.`,
    );
  }
  return matches[0];
}

function requiredByteLength(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(
      "Workflow Package Run input bundle byte length must be a positive safe integer.",
    );
  }
  return value;
}

/**
 * Purely plans one exact Run-owned input bundle. It performs no staging,
 * receipt, database, queue, clock, or random work.
 */
export function planWorkflowPackageRunInputBundle(
  input: PlanWorkflowPackageRunInputBundleInput,
): WorkflowPackageRunInputBundlePlan {
  if (!input || typeof input !== "object") {
    throw new Error("Workflow Package Run input bundle input is required.");
  }
  const declarations = requiredInputDeclarations(input.declaredArtifacts);
  if (!Array.isArray(input.members)) {
    throw new Error("Workflow Package Run input bundle members must be an array.");
  }

  const seenRoles = new Set<string>();
  const members: WorkflowPackageRunInputBundleManifestMember[] = [];
  for (const member of input.members) {
    if (!member || typeof member !== "object") {
      throw new Error("Every Workflow Package Run input bundle member must be an object.");
    }
    const locator = planWorkflowPackageRunInputLocator({
      runId: input.runId,
      role: member.role,
      ordinal: member.ordinal,
      sha256: member.sha256,
      extension: member.extension,
    });
    const byteLength = requiredByteLength(member.byteLength);
    if (seenRoles.has(locator.role)) {
      throw new Error(
        `Workflow Package Run input bundle has duplicate member role ${locator.role}.`,
      );
    }
    seenRoles.add(locator.role);
    const declaration = declarations.get(locator.role);
    if (!declaration) {
      throw new Error(
        `Workflow Package Run input bundle member ${locator.role} cites an undeclared input role.`,
      );
    }
    if (member.cardinality !== "one") {
      throw new Error(
        `Workflow Package Run input bundle member ${locator.role} must use cardinality one; cardinality many is unsupported.`,
      );
    }
    if (locator.ordinal !== 0) {
      throw new Error(
        `Workflow Package Run input bundle member ${locator.role} must use ordinal zero.`,
      );
    }
    if (member.mediaKind !== declaration.mediaKind) {
      throw new Error(
        `Workflow Package Run input bundle member ${locator.role} media kind differs from declared media kind ${declaration.mediaKind}.`,
      );
    }
    const slot = exactDeclaredSlot(input.declaredSlots, declaration);
    if (slot.expected !== locator.selector) {
      throw new Error(
        `Workflow Package Run input role ${locator.role} selector differs from exact slot ${declaration.slotId}.`,
      );
    }
    members.push({
      bindingId: locator.bindingId,
      role: locator.role,
      ordinal: 0,
      mediaKind: declaration.mediaKind,
      cardinality: "one",
      slotId: declaration.slotId,
      selector: locator.selector,
      artifact: {
        sha256: locator.sha256,
        byteLength,
        extension: locator.extension,
        locator: { ...locator.locator },
      },
    });
  }

  const missingRoles = [...declarations.keys()]
    .filter((role) => !seenRoles.has(role))
    .sort();
  if (missingRoles.length > 0) {
    throw new Error(
      `Workflow Package Run input bundle is missing declared role${missingRoles.length === 1 ? "" : "s"} ${missingRoles.join(", ")}.`,
    );
  }

  members.sort((left, right) => (
    left.role < right.role ? -1 : left.role > right.role ? 1 : 0
  ));
  const manifest: WorkflowPackageRunInputBundleManifest = {
    version: WORKFLOW_PACKAGE_RUN_INPUT_BUNDLE_MANIFEST_VERSION,
    runId: input.runId,
    members,
  };
  const manifestSha256 = stableJsonSha256(manifest);
  return deepFreeze({ manifest, manifestSha256 });
}
