import { isPrismAttentionMeasurementEvent } from "@/lib/receipts/prism-attention";
import { foldPrismAttentionObservations } from "@/lib/receipts/prism-attention-fold";
import {foldPrismFaceStops,isPrismFaceStopEvent} from "@/lib/receipts/prism-face-stop";
import { foldPrismFaceObservations, isPrismFaceMeasurementEvent } from "@/lib/receipts/prism-face-observation";
import "server-only";

import { createHash } from "node:crypto";

import type { JsonValue } from "@/lib/receipts/types";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { foldExecutionMemoryObservations, isExecutionMemoryMeasurementEvent } from "@/lib/receipts/execution-memory";
import {
  parseStoredRecipeQualificationRecord,
  parseStoredRecipeQualificationRecordJson,
  type RecipeQualificationInputRole,
  type RecipeQualificationRecord,
  type RecipeQualificationRunEvidence,
} from "@/lib/qualification/recipe-qualification-record";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";

interface SqliteStatement {
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
  run(...values: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface RecipeQualificationReadableDatabase {
  prepare(sql: string): Pick<SqliteStatement, "get" | "all">;
}

export interface RecipeQualificationWritableDatabase
  extends RecipeQualificationReadableDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}

export interface RecipeQualificationAppendResult {
  readonly record: RecipeQualificationRecord;
  readonly inserted: boolean;
}

interface QualificationRow {
  schema_version: number;
  qualification_id: string;
  qualification_sha256: string;
  policy_id: string;
  policy_version: string;
  scope_id: string;
  scope_constraints_sha256: string;
  evidence_epoch: string;
  recipe_id: string;
  recipe_version: string;
  workflow_package_revision: string;
  model_manifest_sha256: string;
  declared_settings_sha256: string;
  prompt_authorship: string;
  issued_by: string;
  issued_at: string;
  record_json: string;
}

interface ReceiptRow {
  event_id: string;
  event_key: string;
  run_id: string;
  evidence_epoch: string;
  link: string;
  state: string;
  payload_sha256: string;
  payload_json: string;
}

interface RunRow {
  id: string;
  kind: string;
  status: string;
}

type JsonObject = Record<string, unknown>;

export class RecipeQualificationStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RecipeQualificationStoreError";
  }
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function jsonObject(value: string, subject: string): JsonObject {
  try {
    const parsed = object(JSON.parse(value) as unknown);
    if (parsed) return parsed;
  } catch {
    // The precise store error below is intentionally stable for callers/tests.
  }
  throw new RecipeQualificationStoreError(`${subject} payload is not a JSON object.`);
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

function parseRow(row: QualificationRow): RecipeQualificationRecord {
  const qualification = parseStoredRecipeQualificationRecordJson(row.record_json);
  if (
    !qualification
    || row.schema_version !== qualification.version
    || row.qualification_id !== qualification.qualificationId
    || row.qualification_sha256 !== qualification.qualificationSha256
    || row.policy_id !== qualification.policy.id
    || row.policy_version !== qualification.policy.version
    || row.scope_id !== qualification.scope.id
    || row.scope_constraints_sha256 !== qualification.scope.constraintsSha256
    || row.evidence_epoch !== qualification.evidenceEpoch
    || row.recipe_id !== qualification.recipe.id
    || row.recipe_version !== qualification.recipe.version
    || row.workflow_package_revision !== qualification.workflowPackage.revisionId
    || row.model_manifest_sha256 !== qualification.modelManifest.manifestSha256
    || row.declared_settings_sha256
      !== qualification.declaredSettings.snapshotSha256
    || row.prompt_authorship !== qualification.promptAuthorship
    || row.issued_by !== qualification.issuedBy
    || row.issued_at !== qualification.issuedAt
  ) {
    throw new RecipeQualificationStoreError(
      "Stored Recipe Qualification Record is malformed or cross-linked incorrectly.",
    );
  }
  return qualification;
}

const SELECT_RECORD = `
  SELECT schema_version, qualification_id, qualification_sha256,
         policy_id, policy_version, scope_id, scope_constraints_sha256,
         evidence_epoch, recipe_id, recipe_version,
         workflow_package_revision, model_manifest_sha256,
         declared_settings_sha256, prompt_authorship, issued_by, issued_at,
         record_json
    FROM recipe_qualification_records
`;

export function readRecipeQualificationRecordFromDb(
  db: RecipeQualificationReadableDatabase,
  qualificationId: string,
): RecipeQualificationRecord | null {
  const row = db.prepare(
    `${SELECT_RECORD} WHERE qualification_id = ?`,
  ).get(qualificationId) as QualificationRow | undefined;
  return row ? parseRow(row) : null;
}

export function listRecipeQualificationRecordsFromDb(
  db: RecipeQualificationReadableDatabase,
  recipeId: string,
  recipeVersion: string,
): readonly RecipeQualificationRecord[] {
  const rows = db.prepare(
    `${SELECT_RECORD}
      WHERE recipe_id = ? AND recipe_version = ?
      ORDER BY sequence ASC`,
  ).all(recipeId, recipeVersion) as QualificationRow[];
  return Object.freeze(rows.map(parseRow));
}

function listOverlappingRecipeQualificationRecordsFromDb(
  db: RecipeQualificationReadableDatabase,
  qualification: RecipeQualificationRecord,
): readonly RecipeQualificationRecord[] {
  const runIds = qualification.qualifyingRuns.map(({ runId }) => runId);
  const placeholders = runIds.map(() => "?").join(", ");
  const rows = db.prepare(
    `${SELECT_RECORD}
      WHERE EXISTS (
        SELECT 1
          FROM json_each(
            recipe_qualification_records.record_json,
            '$.qualifyingRuns'
          ) AS qualifying_run
         WHERE json_extract(qualifying_run.value, '$.runId')
           IN (${placeholders})
      )
      ORDER BY sequence ASC`,
  ).all(...runIds) as QualificationRow[];
  return Object.freeze(rows.map(parseRow));
}

function semanticAppendSha256(
  qualification: RecipeQualificationRecord,
): string {
  const {
    qualificationId: _qualificationId,
    qualificationSha256: _qualificationSha256,
    issuedAt: _issuedAt,
    ...semanticRecord
  } = qualification;
  return stableJsonSha256(semanticRecord);
}

/** Pure read: missing database/schema is ordinary no-qualification state. */
export function readRecipeQualificationRecord(
  qualificationId: string,
): RecipeQualificationRecord | null {
  try {
    return readExistingCockpitDb((db) =>
      readRecipeQualificationRecordFromDb(db, qualificationId)) ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Pure read: this function never creates the database or applies schema. */
export function listRecipeQualificationRecords(
  recipeId: string,
  recipeVersion: string,
): readonly RecipeQualificationRecord[] {
  try {
    return readExistingCockpitDb((db) =>
      listRecipeQualificationRecordsFromDb(db, recipeId, recipeVersion))
      ?? Object.freeze([]);
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

function receipt(
  db: RecipeQualificationReadableDatabase,
  runId: string,
  eventId: string,
  link: ReceiptRow["link"],
): ReceiptRow {
  const row = db.prepare(
    `SELECT event_id, event_key, run_id, evidence_epoch, link, state,
            payload_sha256, payload_json
       FROM generation_receipt_events
      WHERE event_id = ? AND run_id = ?`,
  ).get(eventId, runId) as ReceiptRow | undefined;
  if (!row || row.link !== link || row.state !== "present") {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${runId} lacks present ${link} evidence ${eventId}.`,
    );
  }
  return row;
}

function canonicalRequiredInputs(
  value: unknown,
): readonly RecipeQualificationInputRole[] | null {
  if (!Array.isArray(value)) return null;
  const inputs: RecipeQualificationInputRole[] = [];
  for (const raw of value) {
    const artifact = object(raw);
    if (
      !artifact
      || artifact.direction !== "input"
      || typeof artifact.id !== "string"
      || typeof artifact.mediaKind !== "string"
      || artifact.cardinality !== "one"
      || typeof artifact.slotId !== "string"
    ) continue;
    inputs.push({
      role: artifact.id,
      mediaKind: artifact.mediaKind,
      cardinality: "one",
      slotId: artifact.slotId,
    });
  }
  return Object.freeze(inputs.sort((left, right) => left.role.localeCompare(right.role)));
}

function bindingValue(
  bindings: JsonObject,
  name: string,
): unknown {
  const slots = bindings.slots;
  if (!Array.isArray(slots)) return undefined;
  const slot = slots.map(object).find((entry) => entry?.name === name);
  return slot?.expected;
}

function nestedCandidate(packagePayload: JsonObject): JsonObject | null {
  const resource = object(packagePayload.resource);
  const snapshot = object(resource?.sourceSnapshot);
  return object(snapshot?.candidate);
}

function assertRunEvidence(
  db: RecipeQualificationReadableDatabase,
  qualification: RecipeQualificationRecord,
  evidence: RecipeQualificationRunEvidence,
): void {
  const run = db.prepare(
    "SELECT id, kind, status FROM cockpit_jobs WHERE id = ?",
  ).get(evidence.runId) as RunRow | undefined;
  if (!run || run.kind !== "workflow-package" || run.status !== "succeeded") {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} is not a succeeded Workflow Package Run.`,
    );
  }

  const intentRow = receipt(
    db,
    evidence.runId,
    evidence.intentEventId,
    "intent",
  );
  const packageRow = receipt(
    db,
    evidence.runId,
    evidence.workflowPackageEventId,
    "workflow-package",
  );
  const bindingsRow = receipt(
    db,
    evidence.runId,
    evidence.declaredBindingsEventId,
    "declared-bindings",
  );
  const submittedRow = receipt(
    db,
    evidence.runId,
    evidence.submittedGraphEventId,
    "submitted-graph",
  );
  const executedRow = receipt(
    db,
    evidence.runId,
    evidence.executedGraphEventId,
    "executed-graph",
  );
  const outputRow = receipt(
    db,
    evidence.runId,
    evidence.outputArtifactEventId,
    "output-artifact",
  );
  const verdictRow = receipt(
    db,
    evidence.runId,
    evidence.humanVerdictEventId,
    "human-verdict",
  );
  const rows = [
    intentRow,
    packageRow,
    bindingsRow,
    submittedRow,
    executedRow,
    outputRow,
    verdictRow,
  ];
  if (rows.some((row) => row.evidence_epoch !== qualification.evidenceEpoch)) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} crosses an Evidence Epoch.`,
    );
  }
  if (verdictRow.payload_sha256 !== evidence.humanVerdictPayloadSha256) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} Human Verdict payload identity drifted.`,
    );
  }

  const intent = jsonObject(intentRow.payload_json, "Intent");
  const rawIntent = object(intent.rawIntent);
  if (rawIntent?.runDiscipline !== "experiment") {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} is not an Experiment.`,
    );
  }

  const packagePayload = jsonObject(packageRow.payload_json, "Workflow Package");
  if (
    packagePayload.packageId !== qualification.workflowPackage.artifactId
    || packagePayload.revisionId !== qualification.workflowPackage.revisionId
    || packagePayload.rawSourceSha256
      !== qualification.workflowPackage.rawSourceSha256
    || packagePayload.sourceGraphSha256
      !== qualification.workflowPackage.sourceGraphSha256
    || object(packagePayload.modelManifest)?.manifestSha256
      !== qualification.modelManifest.manifestSha256
  ) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} Workflow Package or model identity drifted.`,
    );
  }
  const candidate = nestedCandidate(packagePayload);
  const candidateRecipe = object(candidate?.recipe);
  if (
    candidateRecipe
    && (
      candidateRecipe.id !== qualification.recipe.id
      || candidateRecipe.version !== qualification.recipe.version
    )
  ) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} Recipe identity drifted.`,
    );
  }
  const packageInputs = canonicalRequiredInputs(packagePayload.declaredArtifacts);
  if (
    !packageInputs
    || stableJsonSha256(packageInputs) !== stableJsonSha256(qualification.requiredInputs)
  ) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} required input contract drifted.`,
    );
  }

  const bindings = jsonObject(bindingsRow.payload_json, "Declared Bindings");
  const submitted = jsonObject(submittedRow.payload_json, "Submitted Graph");
  const executed = jsonObject(executedRow.payload_json, "Executed Graph");
  if (
    typeof submitted.graphSha256 !== "string"
    || submitted.graphSha256 !== executed.graphSha256
  ) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} lacks submitted/executed graph parity.`,
    );
  }

  const output = jsonObject(outputRow.payload_json, "Output Artifact");
  if (
    output.sha256 !== evidence.outputArtifactSha256
    || output.role !== qualification.declaredSettings.snapshot.outputRole
  ) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} output artifact identity drifted.`,
    );
  }
  const verdict = jsonObject(verdictRow.payload_json, "Human Verdict");
  if (
    verdict.verdict !== "pass"
    || verdict.disposition !== "approved"
    || verdict.artifactSha256 !== evidence.outputArtifactSha256
  ) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} lacks an artifact-bound pass/approved Human Verdict.`,
    );
  }

  // Reserved attention history must be valid even when another output
  // measurement is explicitly selected. Selection never hides corrupt facts.
  const attentionRows = db.prepare(`SELECT event_id,event_key,run_id,evidence_epoch,link,state,payload_sha256,payload_json FROM generation_receipt_events WHERE run_id = ? AND link = 'measurements' AND event_key LIKE 'measurements:prism-attention:%' ORDER BY sequence`).all(evidence.runId) as (ReceiptRow & {event_id:string;event_key:string})[];
  if (attentionRows.length > 0) {
    try {
      for (const row of attentionRows) {
        const payload = JSON.parse(row.payload_json);
        if (row.evidence_epoch !== qualification.evidenceEpoch || stableJsonSha256(payload) !== row.payload_sha256 || !isPrismAttentionMeasurementEvent({link:row.link,state:row.state,eventKey:row.event_key,runId:row.run_id,payload})) throw new Error("Attention identity differs.");
      }
      const history = db.prepare(`SELECT event_id,event_key,run_id,link,state,payload_sha256,payload_json FROM generation_receipt_events WHERE run_id = ? ORDER BY sequence`).all(evidence.runId) as {event_id:string;event_key:string;run_id:string;link:string;state:string;payload_sha256:string;payload_json:string}[];
      const verified = foldPrismAttentionObservations(history.map(entry=>({eventId:entry.event_id,eventKey:entry.event_key,runId:entry.run_id,link:entry.link,state:entry.state,payloadSha256:entry.payload_sha256,payload:JSON.parse(entry.payload_json)})), {id:evidence.runId,promptId:typeof submitted.promptId === "string" ? submitted.promptId : null});
      if (verified.length !== attentionRows.length) throw new Error("Attention history differs.");
    } catch { throw new RecipeQualificationStoreError("Attention observation lacks exact receipt authority."); }
  }

  if (evidence.measurementsEventId === null) {
    const measurements = db.prepare(
      `SELECT event_key, run_id, evidence_epoch, link, state, payload_sha256, payload_json
         FROM generation_receipt_events
        WHERE run_id = ? AND link = 'measurements'
          AND (state IN ('present', 'failed') OR event_key LIKE 'measurements:prism-attention:%')`,
    ).all(evidence.runId) as (ReceiptRow & { event_key: string })[];
    const measured = measurements.some((row) => {
      const payload = jsonObject(row.payload_json, "Measurements");
      const event = { link: row.link, state: row.state, eventKey: row.event_key, runId: row.run_id, payload };
      if (isPrismAttentionMeasurementEvent(event)) return false; // Already validated above; never output readiness.
      if (isPrismFaceMeasurementEvent(event)||isPrismFaceStopEvent(event)) {
        if (row.evidence_epoch !== qualification.evidenceEpoch || stableJsonSha256(payload) !== row.payload_sha256) throw new RecipeQualificationStoreError("Early face measurement identity drifted.");
        const history = db.prepare(`SELECT event_id,event_key,run_id,link,state,payload_sha256,payload_json FROM generation_receipt_events WHERE run_id = ? ORDER BY sequence`).all(evidence.runId) as {event_id:string;event_key:string;run_id:string;link:string;state:string;payload_sha256:string;payload_json:string}[];
        try { (isPrismFaceStopEvent(event)?foldPrismFaceStops:foldPrismFaceObservations)(history.map(entry=>({eventId:entry.event_id,eventKey:entry.event_key,runId:entry.run_id,link:entry.link,state:entry.state,payloadSha256:entry.payload_sha256,payload:JSON.parse(entry.payload_json)})), {id:evidence.runId,promptId:typeof submitted.promptId === "string" ? submitted.promptId : null}); }
        catch { throw new RecipeQualificationStoreError("Early face measurement lacks exact opted-in receipt authority."); }
        return false;
      }
      if (!isExecutionMemoryMeasurementEvent(event)) return true;
      if (row.evidence_epoch !== qualification.evidenceEpoch || stableJsonSha256(payload) !== row.payload_sha256) {
        throw new RecipeQualificationStoreError(`Qualifying Run ${evidence.runId} execution memory identity drifted.`);
      }
      try {
        foldExecutionMemoryObservations([
          { ...event, link: "measurements", state: "present", payload: payload as JsonValue },
          { link: "submitted-graph", state: "present", eventKey: "qualification:submitted", runId: evidence.runId, payload: submitted as JsonValue },
          { link: "executed-graph", state: "present", eventKey: "qualification:executed", runId: evidence.runId, payload: executed as JsonValue },
          { link: "workflow-package", state: "present", eventKey: "qualification:package", runId: evidence.runId, payload: packagePayload as JsonValue },
          { link: "declared-bindings", state: "present", eventKey: "qualification:bindings", runId: evidence.runId, payload: bindings as JsonValue },
        ], { id: evidence.runId, promptId: typeof submitted.promptId === "string" ? submitted.promptId : null });
      } catch {
        throw new RecipeQualificationStoreError(`Qualifying Run ${evidence.runId} execution memory identity or bound geometry drifted.`);
      }
      return false; // Box/process observations do not replace output measurement authority.
    });
    if (measured) {
      throw new RecipeQualificationStoreError(
        `Qualifying Run ${evidence.runId} omits available Measurement evidence.`,
      );
    }
  } else {
    const measurement = receipt(
      db,
      evidence.runId,
      evidence.measurementsEventId,
      "measurements",
    );
    const payload = jsonObject(measurement.payload_json, "Measurements");
    if (isPrismAttentionMeasurementEvent({link:"measurements",state:measurement.state,eventKey:measurement.event_key,runId:evidence.runId,payload})) {
      throw new RecipeQualificationStoreError("Attention observations cannot satisfy output measurement readiness.");
    }
    if (measurement.event_key.startsWith("measurements:prism-parity:v2:")) throw new RecipeQualificationStoreError("Completed-workload parity cannot replace output measurement readiness.");
    if(isPrismFaceStopEvent({link:"measurements",state:measurement.state,eventKey:measurement.event_key,runId:evidence.runId,payload}))throw new RecipeQualificationStoreError("Stop decisions cannot satisfy output measurement readiness.");
    if (isPrismFaceMeasurementEvent({link:"measurements",state:measurement.state,eventKey:measurement.event_key,runId:evidence.runId,payload})) throw new RecipeQualificationStoreError("Advisory early face facts cannot satisfy output measurement readiness.");
    if (
      payload.measurementSetSha256 !== evidence.measurementSetSha256
      || payload.instrumentManifestSha256 !== evidence.instrumentManifestSha256
    ) {
      throw new RecipeQualificationStoreError(
        `Qualifying Run ${evidence.runId} Measurement evidence drifted.`,
      );
    }
  }

  const snapshot = qualification.declaredSettings.snapshot;
  if (
    Object.hasOwn(snapshot, "seed")
    && bindingValue(bindings, "seed") !== snapshot.seed
  ) {
    throw new RecipeQualificationStoreError(
      `Qualifying Run ${evidence.runId} seed drifted from declared settings.`,
    );
  }
  if (Object.hasOwn(snapshot, "exactPromptSha256")) {
    const prompt = bindingValue(bindings, "prompt");
    if (
      typeof prompt !== "string"
      || sha256Text(prompt) !== snapshot.exactPromptSha256
    ) {
      throw new RecipeQualificationStoreError(
        `Qualifying Run ${evidence.runId} prompt drifted from declared settings.`,
      );
    }
  }
  for (const dimension of ["width", "height"] as const) {
    if (
      Object.hasOwn(snapshot, dimension)
      && bindingValue(bindings, dimension) !== snapshot[dimension]
    ) {
      throw new RecipeQualificationStoreError(
        `Qualifying Run ${evidence.runId} ${dimension} drifted from declared settings.`,
      );
    }
  }

  for (const required of qualification.requiredInputs) {
    const inputRows = db.prepare(
      `SELECT payload_json FROM generation_receipt_events
        WHERE run_id = ? AND link = 'input-artifact' AND state = 'present'`,
    ).all(evidence.runId) as Array<{ payload_json: string }>;
    const matches = inputRows.map(({ payload_json }) =>
      jsonObject(payload_json, "Input Artifact")).filter((payload) =>
      payload.role === required.role && payload.ordinal === 0);
    if (matches.length !== 1) {
      throw new RecipeQualificationStoreError(
        `Qualifying Run ${evidence.runId} lacks exactly one ${required.role} input.`,
      );
    }
    if (
      required.role === "source-image"
      && qualification.scope.constraints.sourceArtifactSha256 !== undefined
      && matches[0].sha256
        !== qualification.scope.constraints.sourceArtifactSha256
    ) {
      throw new RecipeQualificationStoreError(
        `Qualifying Run ${evidence.runId} Source Artifact is outside qualification scope.`,
      );
    }
  }
}

export function assertRecipeQualificationEvidenceFromDb(
  db: RecipeQualificationReadableDatabase,
  value: unknown,
): RecipeQualificationRecord {
  const qualification = parseStoredRecipeQualificationRecord(value);
  if (!qualification) {
    throw new RecipeQualificationStoreError(
      "Refusing malformed Recipe Qualification Record evidence.",
    );
  }
  for (const run of qualification.qualifyingRuns) {
    assertRunEvidence(db, qualification, run);
  }
  return qualification;
}

/** Append one receipt-authoritative record on the caller-owned transaction. */
export function insertRecipeQualificationRecordWithinTransaction(
  db: RecipeQualificationWritableDatabase,
  value: RecipeQualificationRecord,
): RecipeQualificationRecord {
  const qualification = assertRecipeQualificationEvidenceFromDb(db, value);
  const existing = readRecipeQualificationRecordFromDb(
    db,
    qualification.qualificationId,
  );
  if (existing) {
    if (existing.qualificationSha256 === qualification.qualificationSha256) {
      return existing;
    }
    throw new RecipeQualificationStoreError(
      "Recipe Qualification Record identity already belongs to different evidence.",
    );
  }
  db.prepare(
    `INSERT INTO recipe_qualification_records (
       schema_version, qualification_id, qualification_sha256,
       policy_id, policy_version, scope_id, scope_constraints_sha256,
       evidence_epoch, recipe_id, recipe_version,
       workflow_package_revision, model_manifest_sha256,
       declared_settings_sha256, prompt_authorship, issued_by, issued_at,
       record_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    qualification.version,
    qualification.qualificationId,
    qualification.qualificationSha256,
    qualification.policy.id,
    qualification.policy.version,
    qualification.scope.id,
    qualification.scope.constraintsSha256,
    qualification.evidenceEpoch,
    qualification.recipe.id,
    qualification.recipe.version,
    qualification.workflowPackage.revisionId,
    qualification.modelManifest.manifestSha256,
    qualification.declaredSettings.snapshotSha256,
    qualification.promptAuthorship,
    qualification.issuedBy,
    qualification.issuedAt,
    JSON.stringify(qualification),
  );
  const persisted = readRecipeQualificationRecordFromDb(
    db,
    qualification.qualificationId,
  );
  if (
    !persisted
    || persisted.qualificationSha256 !== qualification.qualificationSha256
  ) {
    throw new RecipeQualificationStoreError(
      "Recipe Qualification Record was not persisted exactly.",
    );
  }
  return persisted;
}

function appendRecipeQualificationRecordIdempotentWithinTransaction(
  db: RecipeQualificationWritableDatabase,
  value: RecipeQualificationRecord,
): RecipeQualificationAppendResult {
  const qualification = assertRecipeQualificationEvidenceFromDb(db, value);
  const exact = readRecipeQualificationRecordFromDb(
    db,
    qualification.qualificationId,
  );
  if (exact) {
    if (exact.qualificationSha256 !== qualification.qualificationSha256) {
      throw new RecipeQualificationStoreError(
        "Recipe Qualification Record identity already belongs to different evidence.",
      );
    }
    return Object.freeze({ record: exact, inserted: false });
  }

  const overlapping = listOverlappingRecipeQualificationRecordsFromDb(
    db,
    qualification,
  );
  if (overlapping.length > 0) {
    if (
      overlapping.length === 1
      && semanticAppendSha256(overlapping[0])
        === semanticAppendSha256(qualification)
    ) {
      return Object.freeze({ record: overlapping[0], inserted: false });
    }
    throw new RecipeQualificationStoreError(
      "A qualifying Run already belongs to a different Recipe Qualification Record.",
    );
  }

  const record = insertRecipeQualificationRecordWithinTransaction(
    db,
    qualification,
  );
  return Object.freeze({ record, inserted: true });
}

/**
 * Atomically append one Qualification Record or return the existing semantic
 * retry. BEGIN IMMEDIATE serializes independent SQLite writers before either
 * can inspect Run ownership, while the schema trigger remains the final guard.
 */
export function appendRecipeQualificationRecordIdempotent(
  value: RecipeQualificationRecord,
): RecipeQualificationAppendResult {
  const db = cockpitDb() as RecipeQualificationWritableDatabase;
  let transactionOpen = false;
  try {
    db.exec("BEGIN IMMEDIATE;");
    transactionOpen = true;
    const result = appendRecipeQualificationRecordIdempotentWithinTransaction(
      db,
      value,
    );
    db.exec("COMMIT;");
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) db.exec("ROLLBACK;");
    if (error instanceof RecipeQualificationStoreError) throw error;
    throw new RecipeQualificationStoreError(
      "Failed to append Recipe Qualification Record.",
      { cause: error },
    );
  }
}

export function appendRecipeQualificationRecord(
  value: RecipeQualificationRecord,
): RecipeQualificationRecord {
  return appendRecipeQualificationRecordIdempotent(value).record;
}
