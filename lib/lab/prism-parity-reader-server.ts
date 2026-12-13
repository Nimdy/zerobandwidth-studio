import "server-only";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { readLabRun } from "@/lib/lab/lab-store";
import { assertWorkflowModelManifestMatchesGraph, assertWorkflowModelDependencyVerificationMatchesManifest } from "@/lib/comfy/workflow-model-dependencies";
import { parseLabPrismParityVerdict, type LabPrismParityRecord } from "@/lib/lab/prism-parity-verdicts";
import { parseExactPrismCandidate } from "@/lib/lab/prism-exact-configuration";
import { currentExactPrismTake, readPrismParityTakeAuthority, PRISM_PARITY_INTAKE_PREFIX, type PrismParityIntakeDependencies } from "@/lib/lab/prism-parity-intake-server";
const obj = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
function need(v: unknown, message: string): asserts v { if (!v) throw new Error(message); }
interface AdoptedPrismRow { run_id: string; event_id: string; sequence: number }
export interface PrismParityReaderDependencies extends Pick<PrismParityIntakeDependencies, "readReceipt" | "readRun" | "assertModels"> {
  currentTake: typeof currentExactPrismTake;
  list: (configurationSha: string) => readonly AdoptedPrismRow[] | null;
}
const dependencies: PrismParityReaderDependencies = {
  currentTake: currentExactPrismTake,
  list(configurationSha) {
    return readExistingCockpitDb(db => db.prepare(`SELECT run_id, event_id, sequence FROM generation_receipt_events
      WHERE link = 'measurements' AND state = 'present' AND event_key LIKE ?
      AND json_extract(payload_json, '$.measurements[0].value.scope.sha256') = ?
      ORDER BY sequence DESC LIMIT 101`).all(PRISM_PARITY_INTAKE_PREFIX + '%', configurationSha)) as AdoptedPrismRow[] | null;
  },
  readReceipt: readGenerationReceipt, readRun: readLabRun,
  assertModels(manifest: unknown, graph: Record<string, unknown>, verification: unknown) {
    assertWorkflowModelManifestMatchesGraph(manifest, graph); assertWorkflowModelDependencyVerificationMatchesManifest(verification, manifest);
  },
};

/** A scoped read of the existing measurement ledger; no registry, intake, backfill, or hashing of model/media bytes. */
export function readExactPrismRuntimeRecords(runId: string, overrides: Partial<PrismParityReaderDependencies> = {}): readonly LabPrismParityRecord[] {
  const d = { ...dependencies, ...overrides };
  const target = d.currentTake(runId);
  if (!target) return [];
  const configurationSha = stableJsonSha256(target.facts.configuration);
  const rows = d.list(configurationSha);
  need(!rows || rows.length <= 100, "Exact Prism evidence exceeds the bounded reader limit");
  return (rows ?? []).map(row => {
    const receipt = d.readReceipt(row.run_id);
    need(receipt.status === "available", "Adopted Prism receipt is unavailable");
    const event = receipt.history.find(e=>e.eventId === row.event_id && e.sequence === row.sequence);
    need(event?.link === "measurements" && event.state === "present" && event.eventKey.startsWith(PRISM_PARITY_INTAKE_PREFIX), "Adopted Prism event identity differs");
    const payload = obj(event.payload), measurements = payload?.measurements;
    const measurement = Array.isArray(measurements) && measurements.length === 1 ? obj(measurements[0]) : null;
    const value = obj(measurement?.value), source = obj(value?.source);
    need(measurement?.name === "exactPrismParity" && obj(measurement.instrument)?.id === "prism-parity-receipt-verifier" && obj(measurement.instrument)?.version === "1" && value?.version === 1 && source?.encoding === "utf8" && typeof source.content === "string", "Malformed adopted Prism payload");
    const bytes = new TextEncoder().encode(source.content);
    need(bytes.byteLength === source.byteLength && sha256Hex(bytes) === source.sha256 && event.eventKey === PRISM_PARITY_INTAKE_PREFIX + source.sha256, "Original private verdict bytes differ from their content address");
    const original = obj(JSON.parse(source.content)); need(original, "Original verdict is not an object");
    const candidate = parseExactPrismCandidate(original, target.gate);
    need(candidate.state !== "invalid" && candidate.configuration?.sha256 === configurationSha && obj(value.scope)?.sha256 === configurationSha, "Adopted verdict scope differs");
    const runs = obj(original.runs); need(runs && obj(runs.observe)?.runId === row.run_id && Array.isArray(value.receipts) && value.receipts.length === 5, "Adopted five-take binding differs");
    const roles = ["twin", "observe", "arm", "breaktest", "repeat"] as const;
    for (const [index, role] of roles.entries()) {
      const supplied = obj(runs[role]), saved = obj(value.receipts[index]);
      need(supplied && typeof supplied.runId === "string" && saved?.role === role && saved.runId === supplied.runId, "Adopted role/Run binding differs");
      const packageId = role === "breaktest" ? target.gate.breakTest : role === "twin" || role === "repeat" ? target.gate.twin : target.gate.prism;
      const authority = readPrismParityTakeAuthority(supplied.runId, packageId, target.gate, d);
      need(stableJsonSha256(saved.events) === stableJsonSha256(authority.used) && stableJsonSha256(saved.output) === stableJsonSha256({ sha256: authority.output.sha256, byteLength: authority.output.byteLength }), "Adopted receipt/artifact references differ");
      for (const [key, val] of Object.entries(authority.facts)) need(stableJsonSha256(val) === stableJsonSha256(supplied[key]), "Adopted verdict differs from immutable receipt facts");
      if (role === "observe") need(payload!.artifactSha256 === authority.output.sha256, "Adopted measurement names another original output");
    }
    return parseLabPrismParityVerdict({ lane: target.gate.lane, path: `receipt:${row.run_id}/${event.eventId}`, sha256: source.sha256 as string, bytes: source.byteLength as number, sparkPath: "private receipt ledger", json: original,
      receiptEvidence: { eventId: event.eventId, sequence: event.sequence } });
  });
}

// Explicit v4 server projection; existing v1 records and product certification are unchanged.
export { readCompletedEarlyFacePrismRuntimeRecords } from "@/lib/lab/prism-early-face-parity-reader";
