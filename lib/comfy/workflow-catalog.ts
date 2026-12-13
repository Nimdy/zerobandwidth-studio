import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import {
  assertTemplateParity,
  sha256Hex,
  stableJsonSha256,
  type TemplateSlot,
} from "./template-parity";
import { WORKFLOW_CATALOG_MANIFEST } from "./workflow-catalog-manifest";
import {
  assertWorkflowModelManifestMatchesGraph,
  parseWorkflowModelDependencyManifest,
  snapshotWorkflowModelDependencyManifest,
} from "./workflow-model-dependencies";
import { adapterSlotsProblem, graphWithoutAdapterNodes } from "./workflow-adapter-overlay";
import { RESEARCH_TEMPLATE_PATHS } from "@/lib/research/lab-extensions";
import type {
  WorkflowArtifactFormat,
  WorkflowArtifactRole,
  WorkflowCatalogArtifact,
  WorkflowCatalogIssue,
  WorkflowCatalogIssueCode,
  WorkflowCatalogManifestEntry,
  WorkflowCatalogSnapshot,
  WorkflowCatalogSource,
  WorkflowCatalogSummary,
  WorkflowDeclaredArtifact,
  WorkflowDeclaredSlot,
  WorkflowOperationalStatus,
  WorkflowProvenanceClass,
} from "./workflow-catalog-types";

export type {
  WorkflowArtifactFormat,
  WorkflowArtifactRole,
  WorkflowCatalogArtifact,
  WorkflowCatalogIssue,
  WorkflowCatalogIssueCode,
  WorkflowCatalogManifestEntry,
  WorkflowCatalogSnapshot,
  WorkflowCatalogSource,
  WorkflowDeclaredArtifact,
  WorkflowDeclaredSlot,
  WorkflowModelDependencyManifest,
  WorkflowOperationalStatus,
  WorkflowProvenanceClass,
} from "./workflow-catalog-types";

const DEFAULT_TEMPLATES_ROOT = path.resolve(process.cwd(), "templates");
const DECLARED_ARTIFACT_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export interface WorkflowCatalogReadOptions {
  /** Test/recovery override. Production callers should use the repository root. */
  readonly templatesRoot?: string;
  /** Test/recovery override. Production callers should use the pinned manifest. */
  readonly manifest?: readonly WorkflowCatalogManifestEntry[];
}

export class WorkflowCatalogReadError extends Error {
  readonly code: WorkflowCatalogIssueCode;
  readonly artifactId: string | null;
  readonly relativePath: string;

  constructor(
    code: WorkflowCatalogIssueCode,
    message: string,
    artifactId: string | null,
    relativePath: string,
  ) {
    super(message);
    this.name = "WorkflowCatalogReadError";
    this.code = code;
    this.artifactId = artifactId;
    this.relativePath = relativePath;
  }
}

interface ManifestIndex {
  byId: Map<string, WorkflowCatalogManifestEntry>;
  byPath: Map<string, WorkflowCatalogManifestEntry>;
  accepted: WorkflowCatalogManifestEntry[];
  issues: WorkflowCatalogIssue[];
}

interface InspectedFile {
  artifact: WorkflowCatalogArtifact;
  issues: WorkflowCatalogIssue[];
}

interface ParsedSource {
  rawBytes: Uint8Array;
  rawText: string;
  parsed: unknown;
  rawSha256: string;
  structuralSha256: string | null;
  format: WorkflowArtifactFormat;
  nodeCount: number | null;
  byteLength: number;
  updatedAt: string;
  parseError: string | null;
}

/** Recursively inventory every JSON artifact without changing the filesystem. */
export async function scanWorkflowCatalog(
  options: WorkflowCatalogReadOptions = {},
): Promise<WorkflowCatalogSnapshot> {
  const templatesRoot = path.resolve(options.templatesRoot ?? DEFAULT_TEMPLATES_ROOT);
  const manifest = options.manifest ?? WORKFLOW_CATALOG_MANIFEST;
  const index = indexManifest(manifest);
  const issues: WorkflowCatalogIssue[] = [...index.issues];
  const artifacts: WorkflowCatalogArtifact[] = [];

  let discovered: string[] = [];
  try {
    discovered = await discoverJsonPaths(templatesRoot);
  } catch (error) {
    issues.push(
      issue(
        "unreadable-artifact",
        `Could not scan templates root: ${errorMessage(error)}`,
        null,
        ".",
      ),
    );
  }

  const discoveredSet = new Set(discovered);
  for (const entry of index.accepted) {
    if (!discoveredSet.has(entry.relativePath)) {
      issues.push(
        issue(
          "missing-registered-artifact",
          `Registered workflow artifact is missing: ${entry.relativePath}`,
          entry.id,
          entry.relativePath,
        ),
      );
      artifacts.push(missingArtifact(entry));
      continue;
    }

    const inspected = await inspectArtifact(templatesRoot, entry.relativePath, entry);
    artifacts.push(inspected.artifact);
    issues.push(...inspected.issues);
  }

  for (const relativePath of discovered) {
    if (index.byPath.has(relativePath)) continue;
    // A switched-off research template (lib/research/lab-extensions.ts) is on disk but deliberately not offered.
    if (RESEARCH_TEMPLATE_PATHS.includes(relativePath)) continue;
    const artifactId = unregisteredId(relativePath);
    issues.push(
      issue(
        "unregistered-artifact",
        `JSON workflow artifact is not registered in the immutable catalog: ${relativePath}`,
        artifactId,
        relativePath,
      ),
    );
    const inspected = await inspectArtifact(templatesRoot, relativePath, null);
    artifacts.push(inspected.artifact);
    issues.push(...inspected.issues);
  }

  artifacts.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  issues.sort(
    (a, b) =>
      a.relativePath.localeCompare(b.relativePath) ||
      a.code.localeCompare(b.code) ||
      (a.artifactId ?? "").localeCompare(b.artifactId ?? ""),
  );

  return {
    templatesRoot,
    artifacts,
    issues,
    summary: summarize(artifacts),
  };
}

/** Default production catalog read. Kept as a semantic alias for route code. */
export async function getWorkflowCatalog(): Promise<WorkflowCatalogSnapshot> {
  return scanWorkflowCatalog();
}

/**
 * Read exact bytes only for a registered artifact whose path, observed format,
 * and raw content hash still match its immutable manifest identity.
 */
export async function readWorkflowCatalogSource(
  artifactId: string,
  options: WorkflowCatalogReadOptions = {},
): Promise<WorkflowCatalogSource> {
  const templatesRoot = path.resolve(options.templatesRoot ?? DEFAULT_TEMPLATES_ROOT);
  const manifest = options.manifest ?? WORKFLOW_CATALOG_MANIFEST;
  const index = indexManifest(manifest);
  if (index.issues.length > 0) {
    const first = index.issues[0];
    throw new WorkflowCatalogReadError(
      first.code,
      `Cannot read from an invalid workflow catalog: ${first.message}`,
      first.artifactId,
      first.relativePath,
    );
  }

  const entry = index.byId.get(artifactId);
  if (!entry) {
    throw new WorkflowCatalogReadError(
      "invalid-manifest-entry",
      `Unknown workflow catalog id: ${artifactId}`,
      artifactId,
      "",
    );
  }

  const parsed = await readContainedSource(templatesRoot, entry.relativePath, entry.id);
  if (parsed.rawSha256 !== entry.expectedRawSha256) {
    throw new WorkflowCatalogReadError(
      "raw-sha256-mismatch",
      `Workflow ${entry.id} no longer matches its pinned raw SHA-256: expected ${entry.expectedRawSha256}, received ${parsed.rawSha256}`,
      entry.id,
      entry.relativePath,
    );
  }
  if (parsed.parseError) {
    throw new WorkflowCatalogReadError(
      "invalid-json",
      `Workflow artifact is not valid JSON: ${entry.relativePath}: ${parsed.parseError}`,
      entry.id,
      entry.relativePath,
    );
  }
  if (parsed.format !== entry.format) {
    throw new WorkflowCatalogReadError(
      "format-mismatch",
      `Workflow ${entry.id} has format ${parsed.format}; its manifest requires ${entry.format}`,
      entry.id,
      entry.relativePath,
    );
  }
  const slotProblem = declaredSlotProblem(entry, parsed.parsed, parsed.format);
  if (slotProblem) {
    throw new WorkflowCatalogReadError(
      "declared-slot-invalid",
      `Workflow ${entry.id} has an invalid Declared Slot contract: ${slotProblem}`,
      entry.id,
      entry.relativePath,
    );
  }
  const modelManifestProblem = declaredModelManifestProblem(
    entry,
    parsed.parsed,
    parsed.format,
  );
  if (modelManifestProblem) {
    throw new WorkflowCatalogReadError(
      "model-manifest-invalid",
      `Workflow ${entry.id} has an invalid model dependency manifest: ${modelManifestProblem}`,
      entry.id,
      entry.relativePath,
    );
  }
  if (parsed.nodeCount == null) {
    throw new WorkflowCatalogReadError(
      "format-mismatch",
      `Workflow ${entry.id} has no countable workflow nodes`,
      entry.id,
      entry.relativePath,
    );
  }
  if (parsed.structuralSha256 == null) {
    throw new WorkflowCatalogReadError(
      "invalid-json",
      `Workflow ${entry.id} has no structural JSON SHA-256`,
      entry.id,
      entry.relativePath,
    );
  }

  return {
    manifest: entry,
    declaredArtifacts: cloneDeclaredArtifacts(entry.declaredArtifacts),
    ...(entry.modelManifest
      ? { modelManifest: snapshotWorkflowModelDependencyManifest(entry.modelManifest) }
      : {}),
    rawBytes: parsed.rawBytes,
    rawText: parsed.rawText,
    parsed: parsed.parsed,
    rawSha256: parsed.rawSha256,
    structuralSha256: parsed.structuralSha256,
    format: parsed.format,
    nodeCount: parsed.nodeCount,
  };
}

function indexManifest(manifest: readonly WorkflowCatalogManifestEntry[]): ManifestIndex {
  const byId = new Map<string, WorkflowCatalogManifestEntry>();
  const byPath = new Map<string, WorkflowCatalogManifestEntry>();
  const byPublicationTarget = new Map<string, WorkflowCatalogManifestEntry>();
  const accepted: WorkflowCatalogManifestEntry[] = [];
  const issues: WorkflowCatalogIssue[] = [];

  for (const entry of manifest) {
    const problem = manifestEntryProblem(entry);
    if (problem) {
      issues.push(
        issue(
          "invalid-manifest-entry",
          problem,
          typeof entry?.id === "string" ? entry.id : null,
          typeof entry?.relativePath === "string" ? entry.relativePath : "",
        ),
      );
      continue;
    }

    if (byId.has(entry.id)) {
      issues.push(
        issue(
          "duplicate-manifest-id",
          `Duplicate workflow catalog id: ${entry.id}`,
          entry.id,
          entry.relativePath,
        ),
      );
      continue;
    }
    if (byPath.has(entry.relativePath)) {
      issues.push(
        issue(
          "duplicate-manifest-path",
          `Multiple workflow catalog ids register ${entry.relativePath}`,
          entry.id,
          entry.relativePath,
        ),
      );
      continue;
    }
    if (
      entry.publicationTarget !== null &&
      byPublicationTarget.has(entry.publicationTarget)
    ) {
      issues.push(
        issue(
          "duplicate-manifest-publication-target",
          `Multiple workflow catalog ids claim ComfyUI publication target ${entry.publicationTarget}`,
          entry.id,
          entry.relativePath,
        ),
      );
      continue;
    }

    byId.set(entry.id, entry);
    byPath.set(entry.relativePath, entry);
    if (entry.publicationTarget !== null) {
      byPublicationTarget.set(entry.publicationTarget, entry);
    }
    accepted.push(entry);
  }

  return { byId, byPath, accepted, issues };
}

function manifestEntryProblem(entry: WorkflowCatalogManifestEntry): string | null {
  if (!entry || typeof entry !== "object") return "A manifest entry must be an object";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(entry.id)) {
    return `Invalid workflow catalog id: ${JSON.stringify(entry.id)}`;
  }
  if (typeof entry.displayName !== "string" || entry.displayName.trim().length === 0) {
    return `Workflow ${entry.id} needs a display name`;
  }
  if (!isSafeRelativeJsonPath(entry.relativePath)) {
    return `Workflow ${entry.id} has an unsafe catalog path: ${JSON.stringify(entry.relativePath)}`;
  }
  if (!/^[a-f0-9]{64}$/.test(entry.expectedRawSha256)) {
    return `Workflow ${entry.id} has an invalid expected raw SHA-256`;
  }
  if (!(["canonical", "fork", "reference"] as const).includes(entry.provenanceClass)) {
    return `Workflow ${entry.id} has an invalid provenance class`;
  }
  if (!(["api", "ui", "wrapper"] as const).includes(entry.format)) {
    return `Workflow ${entry.id} has an invalid format`;
  }
  if (
    !( ["sovereign", "unverified", "quarantined", "retired"] as const).includes(
      entry.operationalStatus,
    )
  ) {
    return `Workflow ${entry.id} has an invalid operational status`;
  }
  if (
    !( ["execution", "visual-editor", "training-wrapper", "supporting-evidence"] as const).includes(
      entry.artifactRole,
    )
  ) {
    return `Workflow ${entry.id} has an invalid artifact role`;
  }
  if (!Array.isArray(entry.declaredSlots)) {
    return `Workflow ${entry.id} must declare a slots array`;
  }
  if (!Array.isArray(entry.declaredArtifacts)) {
    return `Workflow ${entry.id} must declare an artifacts array`;
  }
  const artifactProblem = declaredArtifactsProblem(
    entry.declaredArtifacts,
    entry.declaredSlots,
  );
  if (artifactProblem) return `Workflow ${entry.id}: ${artifactProblem}`;
  if (entry.modelManifest !== undefined) {
    if (!parseWorkflowModelDependencyManifest(entry.modelManifest)) {
      return `Workflow ${entry.id} has a malformed or content-SHA-mismatched model manifest`;
    }
    if (entry.format !== "api" || entry.artifactRole !== "execution") {
      return `Workflow ${entry.id} may bind model dependencies only to an API execution artifact`;
    }
  }
  if (entry.adapterSlots !== undefined) {
    if (!Array.isArray(entry.adapterSlots) || entry.adapterSlots.length === 0) {
      return `Workflow ${entry.id} declares adapter slots without any`;
    }
    const problem = adapterSlotsProblem({
      adapterSlots: entry.adapterSlots,
      declaredSlots: entry.declaredSlots,
      modelManifest: entry.modelManifest,
    });
    if (problem) return `Workflow ${entry.id}: ${problem}`;
  }
  if (!validSourceProvenance(entry.sourceProvenance)) {
    return `Workflow ${entry.id} has invalid source provenance`;
  }
  if (
    entry.artifactRole === "visual-editor" &&
    entry.format === "ui" &&
    entry.publicationTarget !== null &&
    !isSafeRelativeJsonPath(entry.publicationTarget)
  ) {
    return `Workflow ${entry.id} has an unsafe Visual publication target`;
  }
  if (
    !(entry.artifactRole === "visual-editor" && entry.format === "ui") &&
    entry.publicationTarget !== null
  ) {
    return `Workflow ${entry.id} cannot publish a non-Visual artifact`;
  }
  return null;
}

function declaredArtifactsProblem(
  declaredArtifacts: readonly WorkflowDeclaredArtifact[],
  declaredSlots: readonly WorkflowDeclaredSlot[],
): string | null {
  const seen = new Set<string>();
  const inputSlots = new Set<string>();
  const slotsById = new Map(declaredSlots.map((slot) => [slot.id, slot]));
  for (const artifact of declaredArtifacts) {
    if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) {
      return "Every declared artifact must be an object";
    }
    if (typeof artifact.id !== "string" || !DECLARED_ARTIFACT_ID.test(artifact.id)) {
      return "Every declared artifact id must be a lowercase hyphenated machine id";
    }
    if (!(artifact.direction === "input" || artifact.direction === "output")) {
      return `Declared artifact ${artifact.id} has invalid direction ${String(artifact.direction)}`;
    }
    if (typeof artifact.mediaKind !== "string" || artifact.mediaKind.trim().length === 0) {
      return `Declared artifact ${artifact.id} needs a non-empty media kind`;
    }
    if (!(artifact.cardinality === "one" || artifact.cardinality === "many")) {
      return `Declared artifact ${artifact.id} has invalid cardinality ${String(artifact.cardinality)}`;
    }
    if (
      typeof artifact.description !== "string" ||
      artifact.description.trim().length === 0
    ) {
      return `Declared artifact ${artifact.id} needs a non-empty description`;
    }
    if (artifact.direction === "input") {
      if (artifact.cardinality !== "one") {
        return `Declared input artifact ${artifact.id} cannot use unsupported many cardinality`;
      }
      if (typeof artifact.slotId !== "string" || artifact.slotId.trim().length === 0) {
        return `Declared input artifact ${artifact.id} must map to one exact Declared Slot`;
      }
      const slot = slotsById.get(artifact.slotId);
      if (!slot) {
        return `Declared input artifact ${artifact.id} maps to unknown slot ${artifact.slotId}`;
      }
      if (slot.valueKind !== "text") {
        return `Declared input artifact ${artifact.id} must map to a text Declared Slot`;
      }
      if (inputSlots.has(artifact.slotId)) {
        return `Declared input slot ${artifact.slotId} is mapped by more than one artifact role`;
      }
      inputSlots.add(artifact.slotId);
    } else if (artifact.slotId !== undefined) {
      return `Declared output artifact ${artifact.id} cannot map to an input slot`;
    }
    const key = `${artifact.direction}\u0000${artifact.id}`;
    if (seen.has(key)) {
      return `Duplicate declared artifact (${String(artifact.direction)}, ${String(artifact.id)})`;
    }
    seen.add(key);
  }
  return null;
}

function validSourceProvenance(
  value: WorkflowCatalogManifestEntry["sourceProvenance"],
): boolean {
  if (!value || typeof value !== "object" || typeof value.label !== "string") return false;
  if (value.label.trim().length === 0) return false;
  if (
    !(
      ["repository-pinned", "upstream-exact", "local-only", "unregistered"] as const
    ).includes(value.verification)
  ) {
    return false;
  }
  if (value.upstreamUrl !== null && typeof value.upstreamUrl !== "string") return false;
  if (value.upstreamRevision !== null && typeof value.upstreamRevision !== "string") return false;
  if (value.verification === "upstream-exact") {
    return (
      typeof value.upstreamUrl === "string" &&
      value.upstreamUrl.startsWith("https://github.com/") &&
      typeof value.upstreamRevision === "string" &&
      /^[a-f0-9]{40}$/.test(value.upstreamRevision)
    );
  }
  return true;
}

function declaredSlotProblem(
  entry: WorkflowCatalogManifestEntry,
  parsed: unknown,
  format: WorkflowArtifactFormat,
): string | null {
  if (entry.declaredSlots.length === 0) return null;
  if (format !== "api") return "Declared Slots are allowed only on API-format artifacts";

  const paritySlots: TemplateSlot[] = [];
  for (const slot of entry.declaredSlots) {
    if (!slot || typeof slot !== "object") return "Every Declared Slot must be an object";
    if (typeof slot.id !== "string" || slot.id.trim().length === 0) {
      return "Every Declared Slot needs a non-empty id";
    }
    if (typeof slot.label !== "string" || slot.label.trim().length === 0) {
      return `Declared Slot ${slot.id} needs a label`;
    }
    if (typeof slot.description !== "string" || slot.description.trim().length === 0) {
      return `Declared Slot ${slot.id} needs a description`;
    }
    if (
      !(
        slot.valueKind === "text" ||
        slot.valueKind === "integer" ||
        slot.valueKind === "number" ||
        slot.valueKind === "boolean"
      )
    ) {
      return `Declared Slot ${slot.id} has unsupported value kind ${String(slot.valueKind)}`;
    }
    if (!Array.isArray(slot.path) || slot.path.length === 0) {
      return `Declared Slot ${slot.id} needs a non-empty exact path`;
    }

    let current: unknown;
    try {
      current = resolveDeclaredSlotValue(parsed, slot.path);
    } catch (error) {
      return `Declared Slot ${slot.id}: ${errorMessage(error)}`;
    }
    if (slot.valueKind === "text" && typeof current !== "string") {
      return `Declared Slot ${slot.id} targets ${typeof current}, not text`;
    }
    if (slot.valueKind === "integer" && !Number.isSafeInteger(current)) {
      return `Declared Slot ${slot.id} does not target a safe integer`;
    }
    if (
      slot.valueKind === "number" &&
      !(typeof current === "number" && Number.isFinite(current))
    ) {
      return `Declared Slot ${slot.id} does not target a finite number`;
    }
    if (slot.valueKind === "boolean" && typeof current !== "boolean") {
      return `Declared Slot ${slot.id} does not target a boolean`;
    }
    paritySlots.push({ name: slot.id, path: slot.path, expected: current });
  }

  try {
    assertTemplateParity(parsed, parsed, paritySlots);
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}

function declaredModelManifestProblem(
  entry: WorkflowCatalogManifestEntry,
  parsed: unknown,
  format: WorkflowArtifactFormat,
): string | null {
  if (entry.modelManifest === undefined) return null;
  if (format !== "api" || !isJsonObject(parsed)) {
    return "model dependencies require an API-format graph";
  }
  /*
   * A declared adapter node names no pinned file (its lora_name is bound per
   * Run and composed into that Run's manifest at compile); the source check
   * leaves out that node and only that node.
   */
  const adapterSlots = entry.adapterSlots ?? [];
  if (adapterSlots.length > 0) {
    const problem = adapterSlotsProblem({
      adapterSlots,
      declaredSlots: entry.declaredSlots,
      modelManifest: entry.modelManifest,
      graph: parsed,
    });
    if (problem) return problem;
  }
  try {
    assertWorkflowModelManifestMatchesGraph(
      entry.modelManifest,
      adapterSlots.length > 0 ? graphWithoutAdapterNodes(parsed, adapterSlots) : parsed,
    );
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}

function resolveDeclaredSlotValue(
  root: unknown,
  exactPath: readonly (string | number)[],
): unknown {
  let current = root;
  for (const segment of exactPath) {
    if (Array.isArray(current)) {
      if (typeof segment !== "number" || !Number.isInteger(segment) || segment < 0) {
        throw new Error("array paths require non-negative integer segments");
      }
      if (!Object.hasOwn(current, segment)) throw new Error("exact path does not exist");
      current = current[segment];
      continue;
    }
    if (current !== null && typeof current === "object" && !Array.isArray(current)) {
      if (typeof segment !== "string" || !Object.hasOwn(current, segment)) {
        throw new Error("exact path does not exist");
      }
      current = (current as Record<string, unknown>)[segment];
      continue;
    }
    throw new Error("exact path traverses a non-container value");
  }
  return current;
}

function isSafeRelativeJsonPath(relativePath: string): boolean {
  if (typeof relativePath !== "string" || relativePath.length === 0) return false;
  if (relativePath.includes("\\") || path.posix.isAbsolute(relativePath)) return false;
  if (!relativePath.endsWith(".json")) return false;
  if (path.posix.normalize(relativePath) !== relativePath) return false;
  const segments = relativePath.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

async function discoverJsonPaths(templatesRoot: string): Promise<string[]> {
  const discovered: string[] = [];

  async function visit(absoluteDirectory: string, relativeDirectory: string): Promise<void> {
    const entries = await fs.readdir(absoluteDirectory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === ".versions") continue;
      const relativePath = relativeDirectory
        ? path.posix.join(relativeDirectory, entry.name)
        : entry.name;
      const absolutePath = path.join(absoluteDirectory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolutePath, relativePath);
      } else if (
        entry.name.endsWith(".json") &&
        (entry.isFile() || entry.isSymbolicLink())
      ) {
        discovered.push(relativePath);
      }
    }
  }

  await visit(templatesRoot, "");
  return discovered.sort();
}

async function inspectArtifact(
  templatesRoot: string,
  relativePath: string,
  entry: WorkflowCatalogManifestEntry | null,
): Promise<InspectedFile> {
  const artifactId = entry?.id ?? unregisteredId(relativePath);
  const issues: WorkflowCatalogIssue[] = [];
  let parsed: ParsedSource;
  try {
    parsed = await readContainedSource(templatesRoot, relativePath, artifactId);
  } catch (error) {
    const readError = asReadError(error, artifactId, relativePath);
    issues.push(issue(readError.code, readError.message, artifactId, relativePath));
    return {
      artifact: unreadableArtifact(entry, artifactId, relativePath),
      issues,
    };
  }

  if (parsed.parseError) {
    issues.push(
      issue(
        "invalid-json",
        `Workflow artifact is not valid JSON: ${relativePath}: ${parsed.parseError}`,
        artifactId,
        relativePath,
      ),
    );
  } else if (parsed.format === "invalid") {
    issues.push(
      issue(
        "format-mismatch",
        `Workflow artifact has no recognized API, UI, or wrapper shape: ${relativePath}`,
        artifactId,
        relativePath,
      ),
    );
  }

  if (entry && parsed.rawSha256 !== entry.expectedRawSha256) {
    issues.push(
      issue(
        "raw-sha256-mismatch",
        `Pinned raw SHA-256 mismatch: expected ${entry.expectedRawSha256}, received ${parsed.rawSha256}`,
        entry.id,
        relativePath,
      ),
    );
  }
  if (entry && parsed.format !== entry.format) {
    issues.push(
      issue(
        "format-mismatch",
        `Manifest format ${entry.format} does not match observed format ${parsed.format}`,
        entry.id,
        relativePath,
      ),
    );
  }

  const slotProblem = entry
    ? declaredSlotProblem(entry, parsed.parsed, parsed.format)
    : null;
  if (entry && slotProblem) {
    issues.push(
      issue(
        "declared-slot-invalid",
        `Invalid Declared Slot contract: ${slotProblem}`,
        entry.id,
        relativePath,
      ),
    );
  }
  const modelManifestProblem = entry
    ? declaredModelManifestProblem(entry, parsed.parsed, parsed.format)
    : null;
  if (entry && modelManifestProblem) {
    issues.push(
      issue(
        "model-manifest-invalid",
        `Invalid model dependency manifest: ${modelManifestProblem}`,
        entry.id,
        relativePath,
      ),
    );
  }

  const axes = entry ?? unregisteredAxes(relativePath, parsed.format);
  const revisionVerified =
    entry != null &&
    parsed.rawSha256 === entry.expectedRawSha256 &&
    parsed.format === entry.format &&
    parsed.parseError == null &&
    slotProblem == null &&
    modelManifestProblem == null;
  const operationalStatus =
    axes.operationalStatus === "sovereign" && !revisionVerified
      ? "quarantined"
      : axes.operationalStatus;
  return {
    artifact: {
      id: artifactId,
      revisionId: revisionId(artifactId, parsed.rawSha256),
      displayName: entry?.displayName ?? path.posix.basename(relativePath, ".json"),
      relativePath,
      registered: entry != null,
      provenanceClass: axes.provenanceClass,
      format: parsed.format,
      operationalStatus,
      artifactRole: axes.artifactRole,
      expectedRawSha256: entry?.expectedRawSha256 ?? null,
      rawSha256: parsed.rawSha256,
      structuralSha256: parsed.structuralSha256,
      revisionVerified,
      byteLength: parsed.byteLength,
      nodeCount: parsed.nodeCount,
      updatedAt: parsed.updatedAt,
      declaredSlots: entry?.declaredSlots ?? [],
      declaredArtifacts: cloneDeclaredArtifacts(entry?.declaredArtifacts ?? []),
      ...(entry?.modelManifest
        ? { modelManifest: snapshotWorkflowModelDependencyManifest(entry.modelManifest) }
        : {}),
      ...(entry?.adapterSlots ? { adapterSlots: entry.adapterSlots } : {}),
      sourceProvenance: axes.sourceProvenance,
      publicationTarget: entry?.publicationTarget ?? null,
    },
    issues,
  };
}

async function readContainedSource(
  templatesRoot: string,
  relativePath: string,
  artifactId: string,
): Promise<ParsedSource> {
  if (!isSafeRelativeJsonPath(relativePath)) {
    throw new WorkflowCatalogReadError(
      "path-escape",
      `Unsafe workflow catalog path: ${JSON.stringify(relativePath)}`,
      artifactId,
      relativePath,
    );
  }

  const lexicalRoot = path.resolve(templatesRoot);
  const lexicalCandidate = path.resolve(lexicalRoot, ...relativePath.split("/"));
  if (!isPathInside(lexicalRoot, lexicalCandidate)) {
    throw new WorkflowCatalogReadError(
      "path-escape",
      `Workflow path leaves the templates root: ${relativePath}`,
      artifactId,
      relativePath,
    );
  }

  let realRoot: string;
  let realCandidate: string;
  try {
    [realRoot, realCandidate] = await Promise.all([
      fs.realpath(lexicalRoot),
      fs.realpath(lexicalCandidate),
    ]);
  } catch (error) {
    throw new WorkflowCatalogReadError(
      "unreadable-artifact",
      `Could not resolve workflow artifact ${relativePath}: ${errorMessage(error)}`,
      artifactId,
      relativePath,
    );
  }

  if (!isPathInside(realRoot, realCandidate)) {
    throw new WorkflowCatalogReadError(
      "path-escape",
      `Workflow symlink leaves the templates root: ${relativePath}`,
      artifactId,
      relativePath,
    );
  }

  let raw: Uint8Array;
  let stat: Awaited<ReturnType<typeof fs.stat>>;
  try {
    [raw, stat] = await Promise.all([fs.readFile(realCandidate), fs.stat(realCandidate)]);
  } catch (error) {
    throw new WorkflowCatalogReadError(
      "unreadable-artifact",
      `Could not read workflow artifact ${relativePath}: ${errorMessage(error)}`,
      artifactId,
      relativePath,
    );
  }
  if (!stat.isFile()) {
    throw new WorkflowCatalogReadError(
      "unreadable-artifact",
      `Workflow artifact is not a regular file: ${relativePath}`,
      artifactId,
      relativePath,
    );
  }

  const rawBytes = Uint8Array.from(raw);
  const rawText = Buffer.from(rawBytes).toString("utf8");
  const jsonText = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  let parsed: unknown = null;
  let parseError: string | null = null;
  try {
    parsed = JSON.parse(jsonText) as unknown;
  } catch (error) {
    parseError = errorMessage(error);
  }

  const format = detectFormat(parsed);
  return {
    rawBytes,
    rawText,
    parsed,
    rawSha256: sha256Hex(rawBytes),
    structuralSha256: parseError == null ? stableJsonSha256(parsed) : null,
    format,
    nodeCount: countNodes(parsed, format),
    byteLength: rawBytes.byteLength,
    updatedAt: stat.mtime.toISOString(),
    parseError,
  };
}

function detectFormat(value: unknown): WorkflowArtifactFormat {
  if (isJsonObject(value) && isApiGraph(value.workflow)) return "wrapper";
  if (isApiGraph(value)) return "api";
  if (isJsonObject(value) && Array.isArray(value.nodes) && Array.isArray(value.links)) {
    return "ui";
  }
  return "invalid";
}

function isApiGraph(value: unknown): value is Record<string, unknown> {
  if (!isJsonObject(value)) return false;
  const nodes = Object.values(value);
  return (
    nodes.length > 0 &&
    nodes.every(
      (node) => isJsonObject(node) && typeof node.class_type === "string",
    )
  );
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function countNodes(value: unknown, format: WorkflowArtifactFormat): number | null {
  if (format === "api" && isJsonObject(value)) return Object.keys(value).length;
  if (format === "ui" && isJsonObject(value) && Array.isArray(value.nodes)) {
    return value.nodes.length;
  }
  if (format === "wrapper" && isJsonObject(value) && isJsonObject(value.workflow)) {
    return Object.keys(value.workflow).length;
  }
  return null;
}

function missingArtifact(entry: WorkflowCatalogManifestEntry): WorkflowCatalogArtifact {
  return {
    id: entry.id,
    revisionId: null,
    displayName: entry.displayName,
    relativePath: entry.relativePath,
    registered: true,
    provenanceClass: entry.provenanceClass,
    format: "invalid",
    operationalStatus: entry.operationalStatus,
    artifactRole: entry.artifactRole,
    expectedRawSha256: entry.expectedRawSha256,
    rawSha256: null,
    structuralSha256: null,
    revisionVerified: false,
    byteLength: null,
    nodeCount: null,
    updatedAt: null,
    declaredSlots: entry.declaredSlots,
    declaredArtifacts: cloneDeclaredArtifacts(entry.declaredArtifacts),
    ...(entry.modelManifest
      ? { modelManifest: snapshotWorkflowModelDependencyManifest(entry.modelManifest) }
      : {}),
    ...(entry.adapterSlots ? { adapterSlots: entry.adapterSlots } : {}),
    sourceProvenance: entry.sourceProvenance,
    publicationTarget: entry.publicationTarget,
  };
}

function unreadableArtifact(
  entry: WorkflowCatalogManifestEntry | null,
  artifactId: string,
  relativePath: string,
): WorkflowCatalogArtifact {
  const axes = entry ?? unregisteredAxes(relativePath, "invalid");
  return {
    id: artifactId,
    revisionId: null,
    displayName: entry?.displayName ?? path.posix.basename(relativePath, ".json"),
    relativePath,
    registered: entry != null,
    provenanceClass: axes.provenanceClass,
    format: "invalid",
    operationalStatus: axes.operationalStatus,
    artifactRole: axes.artifactRole,
    expectedRawSha256: entry?.expectedRawSha256 ?? null,
    rawSha256: null,
    structuralSha256: null,
    revisionVerified: false,
    byteLength: null,
    nodeCount: null,
    updatedAt: null,
    declaredSlots: entry?.declaredSlots ?? [],
    declaredArtifacts: cloneDeclaredArtifacts(entry?.declaredArtifacts ?? []),
    ...(entry?.modelManifest
      ? { modelManifest: snapshotWorkflowModelDependencyManifest(entry.modelManifest) }
      : {}),
    ...(entry?.adapterSlots ? { adapterSlots: entry.adapterSlots } : {}),
    sourceProvenance: axes.sourceProvenance,
    publicationTarget: entry?.publicationTarget ?? null,
  };
}

function cloneDeclaredArtifacts(
  declaredArtifacts: readonly WorkflowDeclaredArtifact[],
): readonly WorkflowDeclaredArtifact[] {
  return Object.freeze(
    declaredArtifacts.map((artifact) => Object.freeze({ ...artifact })),
  );
}

function unregisteredAxes(
  _relativePath: string,
  _format: WorkflowArtifactFormat,
): Pick<
  WorkflowCatalogArtifact,
  "provenanceClass" | "operationalStatus" | "artifactRole" | "sourceProvenance"
> {
  // Fail-safe policy only. This does not assert lineage or API/UI equivalence.
  return {
    provenanceClass: "reference",
    operationalStatus: "quarantined",
    artifactRole: "supporting-evidence",
    sourceProvenance: {
      label: "Unregistered local artifact; provenance not established",
      verification: "unregistered",
      upstreamUrl: null,
      upstreamRevision: null,
    },
  };
}

function revisionId(artifactId: string, rawSha256: string): string {
  return `${artifactId}@sha256:${rawSha256}`;
}

function unregisteredId(relativePath: string): string {
  const stem = relativePath
    .replace(/\.json$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "artifact";
  return `unregistered-${stem}-${sha256Hex(relativePath).slice(0, 10)}`;
}

function summarize(artifacts: readonly WorkflowCatalogArtifact[]): WorkflowCatalogSummary {
  const byFormat: Record<WorkflowArtifactFormat, number> = {
    api: 0,
    ui: 0,
    wrapper: 0,
    invalid: 0,
  };
  const byProvenanceClass: Record<WorkflowProvenanceClass, number> = {
    canonical: 0,
    fork: 0,
    reference: 0,
  };
  const byOperationalStatus: Record<WorkflowOperationalStatus, number> = {
    sovereign: 0,
    unverified: 0,
    quarantined: 0,
    retired: 0,
  };
  const byArtifactRole: Record<WorkflowArtifactRole, number> = {
    execution: 0,
    "visual-editor": 0,
    "training-wrapper": 0,
    "supporting-evidence": 0,
  };

  let registered = 0;
  for (const artifact of artifacts) {
    if (artifact.registered) registered += 1;
    byFormat[artifact.format] += 1;
    byProvenanceClass[artifact.provenanceClass] += 1;
    byOperationalStatus[artifact.operationalStatus] += 1;
    byArtifactRole[artifact.artifactRole] += 1;
  }

  return {
    total: artifacts.length,
    registered,
    unregistered: artifacts.length - registered,
    byFormat,
    byProvenanceClass,
    byOperationalStatus,
    byArtifactRole,
  };
}

function issue(
  code: WorkflowCatalogIssueCode,
  message: string,
  artifactId: string | null,
  relativePath: string,
): WorkflowCatalogIssue {
  return { code, message, artifactId, relativePath };
}

function isPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function asReadError(
  error: unknown,
  artifactId: string,
  relativePath: string,
): WorkflowCatalogReadError {
  if (error instanceof WorkflowCatalogReadError) return error;
  return new WorkflowCatalogReadError(
    "unreadable-artifact",
    `Could not read workflow artifact ${relativePath}: ${errorMessage(error)}`,
    artifactId,
    relativePath,
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
