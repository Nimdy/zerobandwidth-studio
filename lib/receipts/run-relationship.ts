import { stableJsonSha256 } from "@/lib/comfy/template-parity";

/**
 * Immutable, content-addressed lineage between two real Runs.
 *
 * This is deliberately separate from the legacy `cockpit_jobs.parent_id`
 * field. That field may name protocol or experiment records; it is not safe
 * evidence that one Run is the parent of another Run.
 */
export const RUN_RELATIONSHIP_VERSION = 1 as const;

export const RUN_RELATIONSHIP_KINDS = Object.freeze([
  "member-of",
  "retry-of",
  "variant-of",
] as const);

export type RunRelationshipKind = (typeof RUN_RELATIONSHIP_KINDS)[number];

export interface RunRelationshipMaterial {
  readonly version: typeof RUN_RELATIONSHIP_VERSION;
  readonly parentRunId: string;
  readonly childRunId: string;
  readonly relation: RunRelationshipKind;
}

export interface RunRelationship extends RunRelationshipMaterial {
  readonly relationshipSha256: string;
}

export interface RunRelationshipSetManifest {
  readonly version: typeof RUN_RELATIONSHIP_VERSION;
  readonly relationships: readonly RunRelationshipMaterial[];
}

export interface RunRelationshipSet {
  readonly manifest: RunRelationshipSetManifest;
  readonly manifestSha256: string;
}

export class RunRelationshipIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RunRelationshipIntegrityError";
  }
}

const CANONICAL_UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

export function isRunRelationshipKind(
  value: unknown,
): value is RunRelationshipKind {
  return typeof value === "string"
    && RUN_RELATIONSHIP_KINDS.includes(value as RunRelationshipKind);
}

function cloneMaterial(value: RunRelationshipMaterial): RunRelationshipMaterial {
  return Object.freeze({
    version: RUN_RELATIONSHIP_VERSION,
    parentRunId: value.parentRunId,
    childRunId: value.childRunId,
    relation: value.relation,
  });
}

function assertMaterial(value: unknown): RunRelationshipMaterial {
  const relationship = record(value);
  if (
    !relationship
    || !exactKeys(relationship, [
      "childRunId",
      "parentRunId",
      "relation",
      "version",
    ])
    || relationship.version !== RUN_RELATIONSHIP_VERSION
    || typeof relationship.parentRunId !== "string"
    || !CANONICAL_UUID_V4.test(relationship.parentRunId)
    || typeof relationship.childRunId !== "string"
    || !CANONICAL_UUID_V4.test(relationship.childRunId)
    || !isRunRelationshipKind(relationship.relation)
  ) {
    throw new RunRelationshipIntegrityError(
      "Run relationship evidence must name two canonical Run UUIDs and one supported relation.",
    );
  }
  if (relationship.parentRunId === relationship.childRunId) {
    throw new RunRelationshipIntegrityError(
      "A Run cannot be its own lineage parent.",
    );
  }
  return cloneMaterial({
    version: RUN_RELATIONSHIP_VERSION,
    parentRunId: relationship.parentRunId,
    childRunId: relationship.childRunId,
    relation: relationship.relation,
  });
}

export function createRunRelationship(input: {
  readonly parentRunId: string;
  readonly childRunId: string;
  readonly relation: RunRelationshipKind;
}): RunRelationship {
  const material = assertMaterial({
    version: RUN_RELATIONSHIP_VERSION,
    parentRunId: input.parentRunId,
    childRunId: input.childRunId,
    relation: input.relation,
  });
  return Object.freeze({
    ...material,
    relationshipSha256: stableJsonSha256(material),
  });
}

export function parseStoredRunRelationship(value: unknown): RunRelationship | null {
  const relationship = record(value);
  if (
    !relationship
    || !exactKeys(relationship, [
      "childRunId",
      "parentRunId",
      "relation",
      "relationshipSha256",
      "version",
    ])
    || typeof relationship.relationshipSha256 !== "string"
    || !SHA256.test(relationship.relationshipSha256)
  ) return null;

  try {
    const material = assertMaterial({
      version: relationship.version,
      parentRunId: relationship.parentRunId,
      childRunId: relationship.childRunId,
      relation: relationship.relation,
    });
    if (stableJsonSha256(material) !== relationship.relationshipSha256) {
      return null;
    }
    return Object.freeze({
      ...material,
      relationshipSha256: relationship.relationshipSha256,
    });
  } catch {
    return null;
  }
}

export function parseStoredRunRelationshipJson(
  value: string,
): RunRelationship | null {
  if (typeof value !== "string") return null;
  try {
    return parseStoredRunRelationship(JSON.parse(value) as unknown);
  } catch {
    return null;
  }
}

function compareRelationships(
  left: RunRelationshipMaterial,
  right: RunRelationshipMaterial,
): number {
  return left.childRunId.localeCompare(right.childRunId)
    || left.relation.localeCompare(right.relation)
    || left.parentRunId.localeCompare(right.parentRunId);
}

/**
 * Canonicalize and validate a complete proposed lineage set before storage.
 * The graph is checked across relation kinds because a mixed-kind cycle is
 * still false ancestry. A child may have at most one parent per relation.
 */
export function planRunRelationshipSet(
  input: readonly RunRelationship[],
): RunRelationshipSet {
  if (!Array.isArray(input)) {
    throw new RunRelationshipIntegrityError(
      "Run relationship set must be an array.",
    );
  }

  const materials = input.map((relationship) => {
    const parsed = parseStoredRunRelationship(relationship);
    if (!parsed) {
      throw new RunRelationshipIntegrityError(
        "Run relationship set contains malformed or hash-invalid evidence.",
      );
    }
    return cloneMaterial(parsed);
  }).sort(compareRelationships);

  const childRelationOwners = new Set<string>();
  const adjacency = new Map<string, Set<string>>();
  for (const relationship of materials) {
    const ownershipKey = `${relationship.childRunId}\u0000${relationship.relation}`;
    if (childRelationOwners.has(ownershipKey)) {
      throw new RunRelationshipIntegrityError(
        `Run ${relationship.childRunId} has more than one ${relationship.relation} parent.`,
      );
    }
    childRelationOwners.add(ownershipKey);

    const children = adjacency.get(relationship.parentRunId) ?? new Set<string>();
    children.add(relationship.childRunId);
    adjacency.set(relationship.parentRunId, children);
    if (!adjacency.has(relationship.childRunId)) {
      adjacency.set(relationship.childRunId, new Set<string>());
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (runId: string): void => {
    if (visiting.has(runId)) {
      throw new RunRelationshipIntegrityError(
        "Run relationship set contains a lineage cycle.",
      );
    }
    if (visited.has(runId)) return;
    visiting.add(runId);
    for (const childRunId of adjacency.get(runId) ?? []) visit(childRunId);
    visiting.delete(runId);
    visited.add(runId);
  };
  for (const runId of [...adjacency.keys()].sort()) visit(runId);

  const manifest = Object.freeze({
    version: RUN_RELATIONSHIP_VERSION,
    relationships: Object.freeze(materials),
  });
  return Object.freeze({
    manifest,
    manifestSha256: stableJsonSha256(manifest),
  });
}
