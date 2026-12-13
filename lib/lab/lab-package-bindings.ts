import "server-only";

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import type {
  WorkflowAdapterSlot,
  WorkflowCatalogManifestEntry,
  WorkflowDeclaredSlot,
  WorkflowModelDependencyManifest,
} from "@/lib/comfy/workflow-catalog-types";
import type { WorkflowPackageEngine } from "@/lib/projects/workflow-package-job-contract";
import { workflowPackageRunsOn, workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { RESEARCH_LAB_MODE } from "@/lib/lab/lab-research-runs";
import {
  LAB_MODES,
  LAB_MODE_IDS,
  labDerivedSlotIds,
  labEngineForPackage,
  labEngineInputMediaKind,
  labSlotRules,
  type LabEngineDefinition,
  type LabModeId,
  type LabSlotRule,
  type LabSlotValue,
} from "@/lib/lab/lab-modes";

/**
 * A LAB PACKAGE, AS THE CATALOG PINS IT.
 *
 * `lib/lab/lab-modes.ts` says which package ids a mode may run and how its
 * inputs bind. Everything about the package itself comes from here, read from
 * the workflow catalog so the Lab never restates a hash: the revision
 * (`<id>@sha256:<raw template sha>`), the byte-pinned model manifest, the
 * Declared Slots every binding is checked against, the one output artifact,
 * the guardian's engine family, and the package's HOUSE values (the literal
 * its pinned template carries at each knob's slot path, read from the bytes
 * whose SHA the catalog pins).
 *
 * A package the catalog does not hold as a sovereign execution artifact is not
 * bindable, and the reason says so by name; nothing substitutes another
 * package, another revision or another precision.
 */

export interface LabPackageBinding {
  readonly mode: LabModeId;
  readonly engine: LabEngineDefinition;
  readonly packageId: string;
  readonly displayName: string;
  readonly revisionId: string;
  /** The catalog's manifest. A package with adapter slots composes each Run's own on top of it (lib/lab/lab-run-contract.ts). */
  readonly modelManifest: WorkflowModelDependencyManifest;
  /** The package's declared adapters (the adapter-capable forks); empty everywhere else. */
  readonly adapterSlots: readonly WorkflowAdapterSlot[];
  readonly declaredSlots: readonly WorkflowDeclaredSlot[];
  readonly inputCount: number;
  readonly inputs: readonly { readonly slotId: string; readonly role: string; readonly mediaKind: string }[];
  readonly output: { readonly role: string; readonly mediaKind: string };
  /** The guardian's family: every LTX package is a clip; the still engines are the z-image family. */
  readonly guardianEngine: WorkflowPackageEngine;
  readonly hasNegativeSlot: boolean;
}

export function catalogRevisionId(entry: WorkflowCatalogManifestEntry): string {
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
}

export function labPackageBinding(
  mode: LabModeId,
  packageId: string,
  manifest: readonly WorkflowCatalogManifestEntry[] = WORKFLOW_CATALOG_MANIFEST,
): { readonly binding: LabPackageBinding } | { readonly refusal: string } {
  const placed = labEngineForPackage(mode, packageId);
  if (!placed) {
    return { refusal: `The Lab's ${LAB_MODES[mode].label} mode does not offer the package ${packageId}.` };
  }
  const entry = manifest.find((candidate) => candidate.id === packageId);
  if (!entry) return { refusal: `The workflow catalog holds no package ${packageId}.` };
  if (entry.artifactRole !== "execution" || entry.operationalStatus !== "sovereign") {
    return { refusal: `The package ${packageId} is ${entry.operationalStatus}, not a sovereign execution package; it cannot run.` };
  }
  if (!entry.modelManifest) {
    return { refusal: `The package ${packageId} carries no byte-pinned model manifest, so a Lab Run could not prove what it loaded.` };
  }
  const outputs = entry.declaredArtifacts.filter((artifact) => artifact.direction === "output");
  if (outputs.length !== 1) {
    return { refusal: `The package ${packageId} declares ${outputs.length} outputs; a Lab Run keeps exactly one.` };
  }
  const slotIds = new Set(entry.declaredSlots.map((slot) => slot.id));
  const declaredInputs = entry.declaredArtifacts.filter((artifact) => artifact.direction === "input");
  const inputs = Array.from({ length: placed.inputCount }, (_, index) => ({
    slotId: placed.engine.inputSlots[index],
    role: placed.engine.inputRoles[index],
    mediaKind: labEngineInputMediaKind(placed.engine, index) as string,
  }));
  if (
    declaredInputs.length !== inputs.length
    || inputs.some((input) => !slotIds.has(input.slotId)
      || !declaredInputs.some((artifact) => artifact.id === input.role && artifact.mediaKind === input.mediaKind))
  ) {
    return { refusal: `The Lab's input wiring for ${packageId} does not match the package's declared inputs.` };
  }
  return {
    binding: Object.freeze({
      mode,
      engine: placed.engine,
      packageId,
      displayName: entry.displayName,
      revisionId: catalogRevisionId(entry),
      modelManifest: entry.modelManifest,
      adapterSlots: entry.adapterSlots ?? Object.freeze([]),
      declaredSlots: entry.declaredSlots,
      inputCount: placed.inputCount,
      inputs: Object.freeze(inputs),
      output: Object.freeze({ role: outputs[0].id, mediaKind: outputs[0].mediaKind }),
      guardianEngine: packageId.startsWith("ltx") ? "ltx" : "z-image",
      hasNegativeSlot: slotIds.has("negativePrompt"),
    }),
  };
}

const TEMPLATES_ROOT = path.resolve(process.cwd(), "templates");
const LITERAL_CACHE = new Map<string, Readonly<Record<string, unknown>> | null>();

/**
 * The literal the package's pinned template carries at each Declared Slot
 * path, read from the file whose raw SHA-256 the catalog pins. Null when the
 * file is missing or is not the pinned bytes (the compiler would refuse it
 * too). Cached per revision: a revision's bytes never change.
 */
export function labPackageTemplateLiterals(
  entry: WorkflowCatalogManifestEntry,
  templatesRoot: string = TEMPLATES_ROOT,
): Readonly<Record<string, unknown>> | null {
  const key = `${templatesRoot}\0${catalogRevisionId(entry)}`;
  if (LITERAL_CACHE.has(key)) return LITERAL_CACHE.get(key) ?? null;
  let literals: Readonly<Record<string, unknown>> | null = null;
  try {
    const raw = readFileSync(path.join(templatesRoot, entry.relativePath));
    if (createHash("sha256").update(raw).digest("hex") === entry.expectedRawSha256) {
      const graph = JSON.parse(raw.toString("utf8")) as unknown;
      const found: Record<string, unknown> = {};
      for (const slot of entry.declaredSlots) {
        let cursor: unknown = graph;
        for (const segment of slot.path) {
          cursor = cursor !== null && typeof cursor === "object" ? (cursor as Record<string | number, unknown>)[segment] : undefined;
        }
        if (cursor !== undefined) found[slot.id] = cursor;
      }
      literals = Object.freeze(found);
    }
  } catch {
    literals = null;
  }
  LITERAL_CACHE.set(key, literals);
  return literals;
}

/**
 * A package's HOUSE values: its own template literal at every knob the mode
 * lets the artist set and the package declares. Geometry is the artist's and
 * is not included (the two-stage template's own 960x512 is not a House size).
 */
export function labPackageHouseValues(
  mode: LabModeId,
  packageId: string,
  manifest: readonly WorkflowCatalogManifestEntry[] = WORKFLOW_CATALOG_MANIFEST,
): Readonly<Record<string, LabSlotValue>> {
  const entry = manifest.find((candidate) => candidate.id === packageId);
  if (!entry) return Object.freeze({});
  const literals = labPackageTemplateLiterals(entry) ?? {};
  const house: Record<string, LabSlotValue> = {};
  for (const rule of labSlotRules(mode, { declaredSlotIds: entry.declaredSlots.map((slot) => slot.id) })) {
    const literal = literals[rule.id];
    if (rule.group === "knob" && (typeof literal === "number" || typeof literal === "string")) house[rule.id] = literal;
  }
  return Object.freeze(house);
}

/** One slot an offered package lets the artist set: its rule, the package's own words for it, and its House value. */
export interface LabOfferedSlot {
  readonly id: string;
  readonly rule: LabSlotRule;
  /** The package's Declared Slot description (what node it reaches). */
  readonly description: string;
  /** The package's own template literal (a knob), or the rule's default (geometry). */
  readonly house: LabSlotValue;
}

export interface LabOfferedPackage {
  readonly packageId: string;
  readonly revisionId: string;
  readonly displayName: string;
  readonly slots: readonly LabOfferedSlot[];
  readonly derivedSlotIds: readonly string[];
  readonly hasNegativeSlot: boolean;
}

/** What the Image tab (and later tabs) may offer on this machine, with the exact revisions to send back. */
export interface LabEngineOffer {
  readonly id: string;
  readonly label: string;
  readonly note: string;
  readonly encoderDisclosure: string;
  /** What the negative box does here ("inert" when the registry says nothing); the page reads it with the scales it sends. */
  readonly negativeGuidance: "inert" | "stage-1-cfg";
  /** The vendors' negatives, shown as a hint and never inserted; null where there is none. */
  readonly negativeHint: string | null;
  /** The preset family the video page offers ("distilled" unless the registry says otherwise). */
  readonly presetFamily: "distilled" | "dev";
  readonly offeredHere: boolean;
  /** Why this machine cannot run it, when it cannot. */
  readonly refusal: string | null;
  /** Index = ordered input count; null where the engine has no graph for that count. */
  readonly packages: readonly (LabOfferedPackage | null)[];
}

export interface LabModeOffer {
  readonly mode: LabModeId;
  readonly label: string;
  readonly outputMediaKind: string;
  readonly engines: readonly LabEngineOffer[];
}

function offeredPackage(
  mode: LabModeId,
  engine: LabEngineDefinition,
  binding: LabPackageBinding,
  manifest: readonly WorkflowCatalogManifestEntry[],
): LabOfferedPackage {
  const declaredIds = binding.declaredSlots.map((slot) => slot.id);
  const house = labPackageHouseValues(mode, binding.packageId, manifest);
  const slots = labSlotRules(mode, { declaredSlotIds: declaredIds, engineId: engine.id }).map((rule) => ({
    id: rule.id,
    rule,
    description: binding.declaredSlots.find((slot) => slot.id === rule.id)?.description ?? "",
    house: house[rule.id] ?? rule.default,
  }));
  return Object.freeze({
    packageId: binding.packageId,
    revisionId: binding.revisionId,
    displayName: binding.displayName,
    slots: Object.freeze(slots),
    derivedSlotIds: Object.freeze(labDerivedSlotIds(mode).filter((id) => declaredIds.includes(id))),
    hasNegativeSlot: binding.hasNegativeSlot,
  });
}

export function labModeOffers(
  hardwareProfileId: string,
  manifest: readonly WorkflowCatalogManifestEntry[] = WORKFLOW_CATALOG_MANIFEST,
): readonly LabModeOffer[] {
  /* The research mode is never offered: not on the page, not to the Director, not to any tool (lib/lab/lab-research-runs.ts). */
  return LAB_MODE_IDS.filter((mode) => mode !== RESEARCH_LAB_MODE).map((mode) => ({
    mode,
    label: LAB_MODES[mode].label,
    outputMediaKind: LAB_MODES[mode].outputMediaKind,
    engines: LAB_MODES[mode].engines.map((engine) => {
      const ids = engine.packagesByInputCount.filter((id): id is string => id !== null);
      const hostRefusal = workflowPackagesHostRefusal(engine.label, ids, hardwareProfileId);
      const packages = engine.packagesByInputCount.map((packageId) => {
        if (!packageId) return null;
        const resolved = labPackageBinding(mode, packageId, manifest);
        return "binding" in resolved ? offeredPackage(mode, engine, resolved.binding, manifest) : null;
      });
      const unbindable = engine.packagesByInputCount.find((packageId, index) => packageId && packages[index] === null);
      return {
        id: engine.id,
        label: engine.label,
        note: engine.note,
        encoderDisclosure: engine.encoderDisclosure,
        negativeGuidance: engine.negativeGuidance ?? "inert",
        negativeHint: engine.negativeHint ?? null,
        presetFamily: engine.presetFamily ?? "distilled",
        offeredHere: hostRefusal === null && !unbindable && ids.every((id) => workflowPackageRunsOn(id, hardwareProfileId)),
        refusal: hostRefusal ?? (unbindable ? `The package ${unbindable} cannot be bound.` : null),
        packages,
      };
    }),
  }));
}
