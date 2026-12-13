import "server-only";
import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb, type ReadOnlySqliteDatabase } from "@/lib/server/sqlite-read-only";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { ForensicError, forensicId, forensicSha, parseForensicCase } from "./contracts";
import {
  parseAnyGeneratorCameraAdmission, parseAnyGeneratorSpatialDataset,
  validateDatasetAdmissionJoin, validateQ2DatasetAdmissionJoin,
  type AnyGeneratorCameraAdmission, type AnyGeneratorSpatialDataset,
} from "./generator-camera-contracts";
import { appendForensicAudit, withForensicWriteFence } from "./store";

type RecordTable = "forensic_camera_admissions" | "forensic_camera_datasets";
interface RecordRow { id: string; case_id: string; created_at: string; payload_json: string; payload_sha256: string }
type Reader = Pick<ReadOnlySqliteDatabase, "prepare">;
export interface GeneratorCameraCommit {
  readonly admission: AnyGeneratorCameraAdmission;
  readonly dataset: AnyGeneratorSpatialDataset;
  readonly replayed: boolean;
}

function integrity(message = "Generator-camera stored record integrity failed."): never {
  throw new ForensicError(message, 409, "camera-record-integrity");
}
function project<T extends AnyGeneratorCameraAdmission | AnyGeneratorSpatialDataset>(row: RecordRow, parse: (value: unknown) => T): T {
  try {
    const value = parse(JSON.parse(row.payload_json));
    if (forensicHash(value) !== row.payload_sha256 || canonicalForensicJson(value) !== row.payload_json
      || value.id !== row.id || value.caseId !== row.case_id || value.createdAt !== row.created_at) integrity();
    return value;
  } catch { return integrity(); }
}
function row(db: Reader, table: RecordTable, id: string): RecordRow | undefined {
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as RecordRow | undefined;
}
function pair(db: Reader, admissionRow: RecordRow): Omit<GeneratorCameraCommit, "replayed"> {
  const admission = project(admissionRow, parseAnyGeneratorCameraAdmission);
  const datasetRow = row(db, "forensic_camera_datasets", admission.datasetId);
  if (!datasetRow) integrity("Generator-camera admission has no committed dataset.");
  const dataset = project(datasetRow, parseAnyGeneratorSpatialDataset);
  try {
    if (admission.schema === "forensic-q2-generator-camera-admission/v1") validateQ2DatasetAdmissionJoin(dataset, admission);
    else validateDatasetAdmissionJoin(dataset, admission);
  } catch { integrity("Generator-camera dataset and admission differ."); }
  return { admission, dataset };
}
function read<T>(query: (db: ReadOnlySqliteDatabase) => T): T | null {
  return readExistingCockpitDb((db) => {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('forensic_camera_admissions','forensic_camera_datasets')").all();
    if (tables.length === 0) return null;
    if (tables.length !== 2) integrity("Generator-camera storage schema is incomplete.");
    return query(db);
  });
}

/** GET readers never create a database, run migrations, or repair incomplete records. */
export function readGeneratorCameraAdmission(id: string): AnyGeneratorCameraAdmission | null {
  forensicId(id);
  return read((db) => { const found = row(db, "forensic_camera_admissions", id); return found ? pair(db, found).admission : null; });
}
export function readGeneratorSpatialDataset(id: string): AnyGeneratorSpatialDataset | null {
  forensicId(id);
  return read((db) => {
    const found = row(db, "forensic_camera_datasets", id);
    if (!found) return null;
    const dataset = project(found, parseAnyGeneratorSpatialDataset);
    const admissionRow = row(db, "forensic_camera_admissions", dataset.cameraAuthority.admissionId);
    if (!admissionRow) integrity("Generator-camera dataset has no committed admission.");
    const joined = pair(db, admissionRow);
    if (canonicalForensicJson(joined.dataset) !== canonicalForensicJson(dataset)) integrity();
    return dataset;
  });
}
export function findGeneratorCameraAdmission(caseId: string, requestSha256: string): AnyGeneratorCameraAdmission | null {
  forensicId(caseId); forensicSha(requestSha256);
  return read((db) => {
    const found = db.prepare("SELECT * FROM forensic_camera_admissions WHERE case_id = ? AND json_extract(payload_json, '$.requestSha256') = ?")
      .get(caseId, requestSha256) as RecordRow | undefined;
    return found ? pair(db, found).admission : null;
  });
}
function requestMaterial(admission: AnyGeneratorCameraAdmission): string {
  const { id: _id, datasetId: _datasetId, createdAt: _createdAt, admissionSha256: _seal, ...material } = admission;
  return canonicalForensicJson(material);
}
function insert(table: RecordTable, value: AnyGeneratorCameraAdmission | AnyGeneratorSpatialDataset): void {
  cockpitDb().prepare(`INSERT INTO ${table}(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)`)
    .run(value.id, value.caseId, value.createdAt, canonicalForensicJson(value), forensicHash(value));
}

/** One durable metadata commit; this does not create an experiment or a GPU admission. */
export function commitGeneratorCameraAdmission(
  admissionInput: AnyGeneratorCameraAdmission,
  datasetInput: AnyGeneratorSpatialDataset,
  assertLive?: () => void,
): GeneratorCameraCommit {
  const admission = parseAnyGeneratorCameraAdmission(admissionInput), dataset = parseAnyGeneratorSpatialDataset(datasetInput);
  if (admission.schema === "forensic-q2-generator-camera-admission/v1") validateQ2DatasetAdmissionJoin(dataset, admission);
  else validateDatasetAdmissionJoin(dataset, admission);
  return withForensicWriteFence(assertLive, () => {
    const db = cockpitDb();
    const caseRow = db.prepare("SELECT * FROM forensic_cases WHERE id = ?").get(admission.caseId) as RecordRow | undefined;
    if (!caseRow) throw new ForensicError("Forensic case not found.", 404, "case-missing");
    const forensicCase = parseForensicCase(JSON.parse(caseRow.payload_json));
    if (forensicHash(forensicCase) !== caseRow.payload_sha256 || forensicCase.id !== caseRow.id || caseRow.case_id !== forensicCase.id) integrity("Generator-camera case integrity failed.");
    const byId = row(db, "forensic_camera_admissions", admission.id);
    const byRequest = db.prepare("SELECT * FROM forensic_camera_admissions WHERE case_id = ? AND json_extract(payload_json, '$.requestSha256') = ?")
      .get(admission.caseId, admission.requestSha256) as RecordRow | undefined;
    if (byId || byRequest) {
      const existing = pair(db, byId ?? byRequest!);
      if ((byId && (canonicalForensicJson(existing.admission) !== canonicalForensicJson(admission)
          || canonicalForensicJson(existing.dataset) !== canonicalForensicJson(dataset)))
        || requestMaterial(existing.admission) !== requestMaterial(admission)
        || (byId && byRequest && byId.id !== byRequest.id)) {
        throw new ForensicError("The camera admission identity already names different content.", 409, "immutable-conflict");
      }
      return { ...existing, replayed: true };
    }
    if (row(db, "forensic_camera_datasets", dataset.id)) {
      throw new ForensicError("The camera dataset identity already names different content.", 409, "immutable-conflict");
    }
    insert("forensic_camera_admissions", admission);
    insert("forensic_camera_datasets", dataset);
    appendForensicAudit({ id: randomUUID(), caseId: admission.caseId, kind: "camera-admitted", actor: "cockpit",
      at: admission.createdAt, subjectId: admission.id,
      details: { authorityType: "GENERATOR_GROUND_TRUTH", admissionSha256: admission.admissionSha256,
        datasetId: dataset.id, datasetSha256: dataset.datasetSha256, requestSha256: admission.requestSha256 } });
    return { admission, dataset, replayed: false };
  });
}
