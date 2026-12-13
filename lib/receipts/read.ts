import {foldPrismAttentionObservations} from "./prism-attention-fold";
import type {AttentionObservation} from "./prism-attention";
import {foldPrismFaceStops,type PrismFaceStopDecision} from "./prism-face-stop";
import { foldPrismFaceObservations, type PrismFaceObservation } from "./prism-face-observation";
import "server-only";
import fs from "node:fs";
import { createRequire } from "node:module";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { foldExecutionMemoryObservations, type ExecutionMemoryPayload } from "@/lib/receipts/execution-memory";
import { cockpitDbPath } from "@/lib/server/sqlite";
import {
  verifyGenerationReceiptEventRecord,
  type GenerationReceiptEventRecord,
} from "@/lib/receipts/integrity";
import {
  GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
  GENERATION_RECEIPT_LINKS,
  type GenerationReceiptArtifactBindingProjection,
  type GenerationReceiptArtifactDerivationEvidence,
  type GenerationReceiptArtifactIdentityProjection,
  type GenerationReceiptArtifactProducerEvidence,
  type GenerationReceiptArtifactsProjection,
  type GenerationReceiptEvent,
  type GenerationReceiptJsonObject,
  type GenerationReceiptLinksProjection,
  type GenerationReceiptProjection,
  type GenerationReceiptRun,
  type GenerationReceiptUnavailableReason,
  type GenerationReceiptWorkflowPackageResource,
} from "@/lib/receipts/types";

interface ReadonlyStatement {
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
}

interface ReadonlyDatabase {
  exec(sql: string): void;
  prepare(sql: string): ReadonlyStatement;
  close(): void;
}

interface DatabaseSyncOptions {
  readOnly?: boolean;
}

interface RunRow {
  id: string;
  kind: string;
  status: string;
  project_id: string;
  shot_id: string | null;
  stage: string | null;
  parent_id: string | null;
  prompt_id: string | null;
  last_error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  payload_json: string;
}

export interface ReadGenerationReceiptOptions {
  /** Test/maintenance override. Normal callers read the configured Cockpit DB. */
  dbPath?: string;
}

/** Minimal immutable parent-Run facts needed by domain-specific receipt readers. */
export interface GenerationReceiptRunAuthority {
  id: string;
  kind: string;
  projectId: string;
  shotId: string | null;
  stage: string | null;
  lane: string | null;
  referenceSnapshot: GenerationReceiptJsonObject | null;
  /** Immutable generic Workflow Package resource source, when this Run has one. */
  workflowPackageResource: GenerationReceiptWorkflowPackageResource | null;
}

const require = createRequire(import.meta.url);
function databaseSyncCtor(): new (
  path: string,
  options: DatabaseSyncOptions,
) => ReadonlyDatabase {
  const mod = require("node:sqlite") as {
    DatabaseSync?: new (path: string, options: DatabaseSyncOptions) => ReadonlyDatabase;
  };
  if (!mod.DatabaseSync) throw new Error("node:sqlite did not expose DatabaseSync.");
  return mod.DatabaseSync;
}

function missingLinks(): GenerationReceiptLinksProjection {
  return Object.fromEntries(
    GENERATION_RECEIPT_LINKS.map((link) => [
      link,
      { link, state: "missing" as const, explicit: false, latestEvent: null },
    ]),
  ) as unknown as GenerationReceiptLinksProjection;
}

function emptyArtifacts(): GenerationReceiptArtifactsProjection {
  return { inputs: [], outputs: [] };
}

function jsonObject(value: unknown): GenerationReceiptJsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as GenerationReceiptJsonObject)
    : null;
}

function exactWorkflowPackageResource(
  value: unknown,
): GenerationReceiptWorkflowPackageResource | null {
  const resource = jsonObject(value);
  if (!resource) return null;
  const expectedKeys = ["id", "sourceSha256", "sourceSnapshot", "type"];
  const keys = Object.keys(resource).sort();
  const sourceSnapshot = jsonObject(resource.sourceSnapshot);
  if (
    keys.length !== expectedKeys.length
    || keys.some((key, index) => key !== expectedKeys[index])
    || typeof resource.type !== "string"
    || resource.type.trim().length === 0
    || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(resource.type)
    || typeof resource.id !== "string"
    || resource.id.trim().length === 0
    || resource.id !== resource.id.trim()
    || typeof resource.sourceSha256 !== "string"
    || !/^[a-f0-9]{64}$/.test(resource.sourceSha256)
    || !sourceSnapshot
  ) return null;
  return resource as GenerationReceiptWorkflowPackageResource;
}

function workflowPackageResourceFromRow(
  row: Pick<RunRow, "kind" | "payload_json">,
): GenerationReceiptWorkflowPackageResource | null {
  if (row.kind !== "workflow-package") return null;
  try {
    const payload = jsonObject(JSON.parse(row.payload_json));
    return exactWorkflowPackageResource(payload?.resource);
  } catch {
    return null;
  }
}

function workflowPackageResourceCrossLinkError(
  row: RunRow,
  history: GenerationReceiptEvent[],
): string | null {
  const packageEvent = history.find(
    (event) => event.eventKey === "initial:workflow-package",
  );
  const packagePayload = jsonObject(packageEvent?.payload);
  if (!packagePayload || !Object.hasOwn(packagePayload, "resource")) return null;
  const receiptResource = exactWorkflowPackageResource(packagePayload.resource);
  const runResource = workflowPackageResourceFromRow(row);
  if (!receiptResource || !runResource) {
    return "Generation Receipt resource source is not backed by an exact immutable Workflow Package Run payload.";
  }
  if (stableJsonSha256(receiptResource) !== stableJsonSha256(runResource)) {
    return "Generation Receipt resource source disagrees with the immutable Workflow Package Run payload.";
  }
  return null;
}

function artifactIdentity(
  event: GenerationReceiptEvent,
): GenerationReceiptArtifactIdentityProjection | null {
  if (event.state !== "present") return null;
  const payload = jsonObject(event.payload);
  const locator = jsonObject(payload?.locator);
  if (
    !payload
    || !locator
    || typeof payload.artifactId !== "string"
    || typeof payload.sha256 !== "string"
    || typeof payload.byteLength !== "number"
    || typeof payload.mediaKind !== "string"
  ) return null;
  return {
    artifactId: payload.artifactId,
    sha256: payload.sha256,
    byteLength: payload.byteLength,
    mediaKind: payload.mediaKind,
    locator,
  };
}

function unknownProducer(): GenerationReceiptArtifactProducerEvidence {
  return {
    state: "missing",
    reason: "Artifact payload contract v1 did not record producer evidence.",
  };
}

function unknownDerivation(): GenerationReceiptArtifactDerivationEvidence {
  return {
    state: "missing",
    reason: "Artifact payload contract v1 did not record derived-from evidence.",
  };
}

function legacyArtifactBinding(
  event: GenerationReceiptEvent,
): GenerationReceiptArtifactBindingProjection | null {
  if (event.state !== "present") return null;
  const payload = jsonObject(event.payload);
  const identity = artifactIdentity(event);
  if (!payload || payload.contractVersion !== 1 || !identity) return null;
  return {
    direction: event.link === "input-artifact" ? "input" : "output",
    bindingId: `legacy:${event.link}:${event.eventId}`,
    contractVersion: 1,
    role: null,
    ordinal: null,
    mediaKind: identity.mediaKind,
    state: event.state,
    identity,
    producer: unknownProducer(),
    derivedFrom: unknownDerivation(),
    latestEvent: event,
  };
}

function v2ArtifactBinding(
  event: GenerationReceiptEvent,
): GenerationReceiptArtifactBindingProjection | null {
  const payload = jsonObject(event.payload);
  const producer = jsonObject(payload?.producer);
  const derivedFrom = jsonObject(payload?.derivedFrom);
  if (
    !payload
    || payload.contractVersion !== GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION
    || typeof payload.bindingId !== "string"
    || typeof payload.role !== "string"
    || typeof payload.ordinal !== "number"
    || typeof payload.mediaKind !== "string"
    || !producer
    || !derivedFrom
  ) return null;
  return {
    direction: event.link === "input-artifact" ? "input" : "output",
    bindingId: payload.bindingId,
    contractVersion: GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
    role: payload.role,
    ordinal: payload.ordinal,
    mediaKind: payload.mediaKind,
    state: event.state,
    identity: artifactIdentity(event),
    producer: producer as GenerationReceiptArtifactProducerEvidence,
    derivedFrom: derivedFrom as GenerationReceiptArtifactDerivationEvidence,
    latestEvent: event,
  };
}

/** Fold role-bound v2 events independently from the compatibility link fold. */
function foldArtifacts(history: GenerationReceiptEvent[]): GenerationReceiptArtifactsProjection {
  const inputs = new Map<string, GenerationReceiptArtifactBindingProjection>();
  const outputs = new Map<string, GenerationReceiptArtifactBindingProjection>();
  for (const event of history) {
    if (event.link !== "input-artifact" && event.link !== "output-artifact") continue;
    const v2 = v2ArtifactBinding(event);
    const binding = v2 ?? legacyArtifactBinding(event);
    if (!binding) continue;
    const target = binding.direction === "input" ? inputs : outputs;
    const existing = target.get(binding.bindingId);
    if (existing && existing.contractVersion === 2 && binding.contractVersion === 2) {
      if (
        existing.direction !== binding.direction
        || existing.role !== binding.role
        || existing.ordinal !== binding.ordinal
        || existing.mediaKind !== binding.mediaKind
      ) {
        throw new Error(
          `Generation Receipt artifact binding ${binding.bindingId} changed immutable metadata.`,
        );
      }
      if (existing.state === "present" || existing.state === "failed") {
        throw new Error(
          `Generation Receipt artifact binding ${binding.bindingId} appended evidence after terminal ${existing.state}.`,
        );
      }
    }
    // v2 binding ids are stable across state transitions. A v1 event has no
    // role identity, so its event-addressed compatibility id remains distinct.
    target.set(binding.bindingId, binding);
  }
  return { inputs: [...inputs.values()], outputs: [...outputs.values()] };
}

function safeFoldArtifacts(history: GenerationReceiptEvent[]): GenerationReceiptArtifactsProjection {
  try {
    return foldArtifacts(history);
  } catch {
    return emptyArtifacts();
  }
}

function unavailable(
  runId: string,
  reason: GenerationReceiptUnavailableReason,
  message: string,
  run: GenerationReceiptRun | null = null,
  history: GenerationReceiptEvent[] = [],
): GenerationReceiptProjection {
  const links = missingLinks();
  for (const event of history) {
    links[event.link] = {
      link: event.link,
      state: event.state,
      explicit: true,
      latestEvent: event,
    };
  }
  return {
    status: "unavailable",
    runId,
    run,
    evidenceEpoch: history[0]?.evidenceEpoch ?? null,
    links,
    artifacts: safeFoldArtifacts(history),
    memoryObservations: [],
    faceObservations: [], faceStopDecisions: [],
    history,
    unavailableReason: reason,
    message,
  };
}

function tableExists(db: ReadonlyDatabase, table: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { name?: string } | undefined;
  return row?.name === table;
}

function tableHasColumn(db: ReadonlyDatabase, table: string, column: string): boolean {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((value) => {
      const row = value as { name?: unknown };
      return row.name === column;
    });
}

/**
 * Read the row-owned lane/snapshot discriminator without importing the mutable
 * job store. Receipted Run identity and payload are database-immutable, so a
 * domain reader can safely cross-check this projection against receipt events.
 */
export function readGenerationReceiptRunAuthority(
  runId: string,
  options: ReadGenerationReceiptOptions = {},
): GenerationReceiptRunAuthority | null {
  const dbFile = options.dbPath ?? cockpitDbPath();
  if (!fs.existsSync(dbFile)) return null;

  let db: ReadonlyDatabase | null = null;
  try {
    const DatabaseSync = databaseSyncCtor();
    db = new DatabaseSync(dbFile, { readOnly: true });
    db.exec("PRAGMA query_only = ON");
    if (!tableExists(db, "cockpit_jobs")) return null;
    const row = db
      .prepare(
        `SELECT id, kind, project_id, shot_id, stage, payload_json
         FROM cockpit_jobs WHERE id = ?`,
      )
      .get(runId) as (Pick<RunRow,
        "id" | "kind" | "project_id" | "shot_id" | "stage"
      > & { payload_json: string }) | undefined;
    if (!row) return null;
    const payload = jsonObject(JSON.parse(row.payload_json));
    if (!payload) return null;
    return {
      id: row.id,
      kind: row.kind,
      projectId: row.project_id,
      shotId: row.shot_id,
      stage: row.stage,
      lane: typeof payload.lane === "string" ? payload.lane : null,
      referenceSnapshot: jsonObject(payload.referenceSnapshot),
      workflowPackageResource: row.kind === "workflow-package"
        ? exactWorkflowPackageResource(payload.resource)
        : null,
    };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

function mapRun(row: RunRow): GenerationReceiptRun {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    projectId: row.project_id,
    shotId: row.shot_id,
    stage: row.stage,
    parentId: row.parent_id,
    promptId: row.prompt_id,
    lastError: row.last_error,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

function foldLinks(history: GenerationReceiptEvent[]): GenerationReceiptLinksProjection {
  const links = missingLinks();
  for (const event of history) {
    links[event.link] = {
      link: event.link,
      state: event.state,
      explicit: true,
      latestEvent: event,
    };
  }
  return links;
}

/**
 * Read one Run's Generation Receipt without opening the writer Module. The
 * SQLite connection is opened read-only and then made query-only: it cannot
 * change durable database pages, schema, jobs, or receipt evidence. SQLite may
 * create/update ephemeral WAL coordination sidecars in order to read a WAL
 * database correctly; those files are not application evidence or state.
 */
/**
 * A change mark over these Runs' receipt events (count and last sequence), from the run_id index alone: a recorded
 * verdict or output moves it. It identifies no bytes and binds nothing; a caller that sees it move reads the
 * receipts, and the bytes they bind, again.
 */
export function readGenerationReceiptWatermark(
  runIds: readonly string[],
  options: ReadGenerationReceiptOptions = {},
): string {
  const dbFile = options.dbPath ?? cockpitDbPath();
  if (!runIds.length) return "no-runs";
  if (!fs.existsSync(dbFile)) return "database-missing";
  let db: ReadonlyDatabase | null = null;
  try {
    const DatabaseSync = databaseSyncCtor();
    db = new DatabaseSync(dbFile, { readOnly: true });
    db.exec("PRAGMA query_only = ON");
    if (!tableExists(db, "generation_receipt_events")) return "schema-missing";
    const row = db.prepare(
      `SELECT COUNT(*) AS count, MAX(sequence) AS last FROM generation_receipt_events
       WHERE run_id IN (${runIds.map(() => "?").join(", ")})`,
    ).get(...runIds) as { count: number; last: number | null } | undefined;
    return `${row?.count ?? 0}:${row?.last ?? ""}`;
  } finally {
    db?.close();
  }
}

export function readGenerationReceipt(
  runId: string,
  options: ReadGenerationReceiptOptions = {},
): GenerationReceiptProjection {
  const dbFile = options.dbPath ?? cockpitDbPath();
  if (!fs.existsSync(dbFile)) {
    return unavailable(
      runId,
      "database-missing",
      "The Cockpit database does not exist; no receipt evidence was created while reading.",
    );
  }

  let db: ReadonlyDatabase | null = null;
  try {
    const DatabaseSync = databaseSyncCtor();
    db = new DatabaseSync(dbFile, { readOnly: true });
    db.exec("PRAGMA query_only = ON");

    if (!tableExists(db, "cockpit_jobs") || !tableExists(db, "generation_receipt_events")) {
      return unavailable(
        runId,
        "schema-missing",
        "Generation Receipt schema is unavailable; run the explicit database initialization command.",
      );
    }

    const eventRows = db
      .prepare(
        `SELECT sequence, schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
                payload_sha256, payload_json, recorded_at
         FROM generation_receipt_events
         WHERE run_id = ? ORDER BY sequence ASC`,
      )
      .all(runId) as GenerationReceiptEventRecord[];
    const hasPayloadJson = tableHasColumn(db, "cockpit_jobs", "payload_json");
    const row = db
      .prepare(
        `SELECT id, kind, status, project_id, shot_id, stage, parent_id, prompt_id,
                last_error, created_at, started_at, finished_at,
                ${hasPayloadJson ? "payload_json" : "'{}' AS payload_json"}
         FROM cockpit_jobs WHERE id = ?`,
      )
      .get(runId) as RunRow | undefined;
    if (!row && eventRows.length === 0) {
      return unavailable(runId, "run-not-found", `Run ${runId} does not exist.`);
    }
    const run = row ? mapRun(row) : null;
    if (eventRows.length === 0) {
      return {
        status: "legacy-unreceipted",
        runId,
        run,
        evidenceEpoch: null,
        links: missingLinks(),
        artifacts: emptyArtifacts(),
        memoryObservations: [],
        faceObservations: [], faceStopDecisions: [],
        history: [],
        unavailableReason: null,
        message: "Legacy Run: no Generation Receipt events were recorded.",
      };
    }

    const history: GenerationReceiptEvent[] = [];
    for (const eventRow of eventRows) {
      try {
        history.push(verifyGenerationReceiptEventRecord(eventRow, runId));
      } catch (error) {
        return unavailable(
          runId,
          "receipt-corrupt",
          error instanceof Error ? error.message : "Generation Receipt evidence is corrupt.",
          run,
          history,
        );
      }
    }
    if (!row || !run) {
      return unavailable(
        runId,
        "receipt-corrupt",
        "Generation Receipt evidence exists, but its parent Run is missing.",
        null,
        history,
      );
    }
    const resourceCrossLinkError = workflowPackageResourceCrossLinkError(row, history);
    if (resourceCrossLinkError) {
      return unavailable(
        runId,
        "receipt-corrupt",
        resourceCrossLinkError,
        run,
        history,
      );
    }
    const epochs = new Set(history.map((event) => event.evidenceEpoch));
    const initialEvents = history.filter((event) => event.eventKey.startsWith("initial:"));
    const initialPairs = new Set(
      initialEvents
        .map((event) => `${event.eventKey}\u0000${event.link}`),
    );
    const completeInitialChain =
      initialEvents.length === GENERATION_RECEIPT_LINKS.length
      && history.slice(0, GENERATION_RECEIPT_LINKS.length)
        .every((event) => event.eventKey.startsWith("initial:"))
      && history.slice(GENERATION_RECEIPT_LINKS.length)
        .every((event) => !event.eventKey.startsWith("initial:"))
      && GENERATION_RECEIPT_LINKS.every((link) =>
        initialPairs.has(`initial:${link}\u0000${link}`),
      );
    if (epochs.size !== 1 || !completeInitialChain) {
      return unavailable(
        runId,
        "receipt-corrupt",
        epochs.size !== 1
          ? "Generation Receipt events disagree about their Evidence Epoch."
          : "Generation Receipt initialization is incomplete.",
        run,
        history,
      );
    }

    let artifactProjection: GenerationReceiptArtifactsProjection;
    let memoryObservations: ExecutionMemoryPayload[];
    let faceObservations: PrismFaceObservation[];
    let attentionObservations: AttentionObservation[];
    let faceStopDecisions: PrismFaceStopDecision[];
    try {
      artifactProjection = foldArtifacts(history);
      memoryObservations = foldExecutionMemoryObservations(history, run);
      faceObservations = foldPrismFaceObservations(history, run);
      attentionObservations = foldPrismAttentionObservations(history, run);
      faceStopDecisions=foldPrismFaceStops(history,run);
    } catch (error) {
      return unavailable(
        runId,
        "receipt-corrupt",
        error instanceof Error
          ? error.message
          : "Generation Receipt artifact binding history is corrupt.",
        run,
        history,
      );
    }

    return {
      status: "available",
      runId,
      run,
      evidenceEpoch: history[0].evidenceEpoch,
      links: foldLinks(history),
      artifacts: artifactProjection,
      memoryObservations,
      faceObservations,
      attentionObservations,
      faceStopDecisions,
      history,
      unavailableReason: null,
      message: null,
    };
  } catch (error) {
    return unavailable(
      runId,
      "read-failed",
      error instanceof Error ? error.message : "Generation Receipt read failed.",
    );
  } finally {
    db?.close();
  }
}
