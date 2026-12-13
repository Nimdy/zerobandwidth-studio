import "server-only";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import { LAB_PRISM_ARMS, LAB_PRISM_GATES, type LabPrismGate } from "@/lib/comfy/ltx25-lab-prism-packages";
import { assertWorkflowModelManifestMatchesGraph, assertWorkflowModelDependencyVerificationMatchesManifest } from "@/lib/comfy/workflow-model-dependencies";
import { labLtxFrameCount } from "@/lib/lab/lab-modes";
import { readLabRun } from "@/lib/lab/lab-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { readPrismFaceBundle } from "@/lib/lab/prism-face-bundle-server";
import { readLabPrismTapBytes } from "@/lib/lab/lab-prism-taps-server";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { cockpitDb } from "@/lib/server/sqlite";
import type { GenerationReceiptJsonObject, JsonValue } from "@/lib/receipts/types";
import { parseExactPrismConfiguration, parseExactPrismCandidate, exactPrismScopeSummary } from "@/lib/lab/prism-exact-configuration";

export const PRISM_PARITY_INTAKE_PREFIX = "measurements:prism-parity:v1:";
export const PRISM_PARITY_MAX_BYTES = 256 * 1024;
/** HTTP work limits, not model memory requirements or render admission policy. */
export const PRISM_PARITY_TAP_LIMITS = Object.freeze({ perFileBytes: 256 * 1024 * 1024, files: 512, totalBytes: 8 * 1024 * 1024 * 1024 });
const ROLES = ["twin", "observe", "arm", "breaktest", "repeat"] as const;
const SHA = /^[a-f0-9]{64}$/;
const obj = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
export class PrismParityIntakeError extends Error {
  readonly status: number;
  constructor(message: string, status = 409) { super(message); this.status = status; }
}
function need(value: unknown, message: string): asserts value { if (!value) throw new PrismParityIntakeError(message); }
function same(a: unknown, b: unknown): boolean { return stableJsonSha256(a) === stableJsonSha256(b); }

/** All I/O stays in existing receipt, model and artifact owners. No model load, decode or GPU work. */
export interface PrismParityIntakeDependencies {
  readReceipt: typeof readGenerationReceipt;
  readRun: typeof readLabRun;
  identify: typeof identifyLocalArtifact;
  readTap: typeof readLabPrismTapBytes;
  readFaceBundle: typeof readPrismFaceBundle;
  assertModels: (manifest: unknown, graph: Record<string, unknown>, verification: unknown) => void;
  /** Synchronous writer reservation, recheck, then existing ledger append. Never holds a transaction across await. */
  commit: <T>(fn: () => T) => T;
  append: typeof appendGenerationReceiptEvidence;
}
const DEFAULTS: PrismParityIntakeDependencies = {
  readReceipt: readGenerationReceipt, readRun: readLabRun, identify: identifyLocalArtifact, readTap: readLabPrismTapBytes, readFaceBundle: readPrismFaceBundle,
  assertModels(manifest, graph, verification) {
    assertWorkflowModelManifestMatchesGraph(manifest, graph);
    assertWorkflowModelDependencyVerificationMatchesManifest(verification, manifest);
  },
  commit(fn) {
    const db = cockpitDb();
    if ((db as { isTransaction?: boolean }).isTransaction) throw new PrismParityIntakeError("Receipt writer is busy; retry this same source", 503);
    db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  },
  append: appendGenerationReceiptEvidence,
};

/** Read exact immutable facts. No caller-supplied seed, prompt, manifest, output or PASS is authoritative. */
export function readPrismParityGenerationAuthority(runId: string, packageId: string, gate: LabPrismGate, d: Pick<PrismParityIntakeDependencies, "readReceipt" | "readRun" | "assertModels">, sourceVersion: 1 | 2) {
  const receipt = d.readReceipt(runId), run = d.readRun(runId);
  need(receipt.status === "available" && receipt.runId === runId && receipt.run?.id === runId && receipt.run.status === "succeeded" && run?.runId === runId && run.status === "succeeded" && !run.purgedAt && run.output, "Every parity take needs its own completed Lab Run and receipt");
  need(run.packageId === packageId, "Run package differs from the gate role");
  const used: { eventId: string; payloadSha256: string }[] = [];
  const event = (link: string, key?: string) => {
    const rows = receipt.history.filter(e => e.link === link && e.state === "present" && (!key || e.eventKey === key));
    need(rows.length === 1, `Missing or ambiguous ${key ?? link} authority`);
    const e = rows[0], payload = obj(e.payload); need(payload, `Missing ${link} payload`);
    used.push({ eventId: e.eventId, payloadSha256: e.payloadSha256 }); return payload;
  };
  const pkg = event("workflow-package"), bindings = event("declared-bindings"), submitted = event("submitted-graph"), executed = event("executed-graph"), output = event("output-artifact");
  const resource = obj(pkg.resource), source = obj(resource?.sourceSnapshot), graph = obj(executed.graph), manifest = obj(pkg.modelManifest);
  need(pkg.packageId === packageId && typeof pkg.rawSourceSha256 === "string" && SHA.test(pkg.rawSourceSha256) && pkg.revisionId === `${packageId}@sha256:${pkg.rawSourceSha256}` && resource?.type === "lab-run" && resource.id === runId && source?.runId === runId, "Receipt does not bind this Lab package and revision");
  need(source.packageId === packageId && source.expectedRevision === pkg.revisionId && typeof resource.sourceSha256 === "string" && resource.sourceSha256 === run.sourceSha256 && stableJsonSha256(source) === resource.sourceSha256, "Run source identity differs");
  need(source.version === sourceVersion && (sourceVersion === 1 ? !Object.hasOwn(source, "earlyFaceObservation") : Object.hasOwn(source, "earlyFaceObservation")), "This parity intake version does not cover an early face observation workload");
  // Source snapshot is immutable receipt evidence; lineage never comes from the supplied verdict.
  need(typeof receipt.run.promptId === "string" && submitted.promptId === receipt.run.promptId && executed.promptId === receipt.run.promptId && graph && same(submitted.graph, graph) && stableJsonSha256(graph) === submitted.graphSha256 && submitted.graphSha256 === executed.graphSha256, "Accepted and executed graphs/prompt identity differ");
  need(manifest && Array.isArray(bindings.slots), "Manifest or declared bindings missing");
  d.assertModels(manifest, graph, submitted.modelVerification);
  const all: Record<string, unknown> = {};
  for (const entry of bindings.slots) {
    const slot = obj(entry); need(slot && typeof slot.name === "string" && !Object.hasOwn(all, slot.name) && Array.isArray(slot.path) && slot.path.length > 0, "Malformed or duplicate declared slot");
    let actual: unknown = graph;
    for (const key of slot.path) { need((typeof key === "string" || typeof key === "number") && actual !== null && typeof actual === "object" && Object.hasOwn(actual, key), "Executed slot path is missing"); actual = (actual as Record<string | number, unknown>)[key]; }
    need(same(actual, slot.expected), "Executed slot differs from its declared binding"); all[slot.name] = slot.expected;
  }
  const ignored = new Set<string>(["outputPrefix", ...LAB_PRISM_ARMS.map(a => a.slotId)]);
  const slots = Object.fromEntries(Object.entries(all).filter(([name]) => !ignored.has(name)));
  const configuration = parseExactPrismConfiguration({ manifestSha256: manifest.manifestSha256, slots }, gate.lane);
  const adapters = Array.isArray(manifest.artifacts) ? manifest.artifacts.map(obj).filter(a => a?.role === "subject-adapter") : [];
  if (gate.lane === "t2v-adapter") need(adapters.length === 1 && slots.adapter === `cockpit/${adapters[0]!.sha256}.safetensors` && adapters[0]!.locator === `loras/${slots.adapter}`, "Composed manifest adapter differs from executed binding");
  else need(adapters.length === 0, "Plain text-to-video receipt carries a subject adapter");
  need(output.sha256 === run.output.sha256 && output.byteLength === run.output.byteLength && same(output.locator, run.output.ref) && output.mediaKind === "video", "Run output differs from its receipt");
  const bench = event("measurements", "measurements:lab-bench:v1");
  need(bench.artifactSha256 === output.sha256 && Array.isArray(bench.measurements), "Decoded measurement is not bound to this output");
  const measure = (name: string) => { const matches = (bench.measurements as unknown[]).map(obj).filter(m => m?.name === name); need(matches.length === 1, `Missing or ambiguous ${name}`); return matches[0]!.value; };
  const video = obj(measure("decodedPlanesSha256")), audioValue = measure("decodedAudioSha256"), audio = obj(audioValue);
  need(video && typeof video.sha256 === "string" && SHA.test(video.sha256) && typeof video.decoder === "string" && Number.isSafeInteger(video.frames) && (video.frames as number) > 0 && typeof video.pixelFormat === "string" && video.pixelFormat.length > 0, "Invalid decoded video facts");
  need(video.width === slots.width && video.height === slots.height, "Decoded output geometry differs from executed bindings");
  const length = obj(graph["1013"]), lengthInputs = obj(length?.inputs);
  need(length?.class_type === "ComfyMathExpression" && lengthInputs?.expression === "1 + floor(a*b/8)*8" && same(lengthInputs["values.a"], ["1011", 0]) && same(lengthInputs["values.b"], ["1012", 0]) && same(obj(graph["1011"])?.inputs, { value: ["1014", 0] }) && same(obj(graph["1012"])?.inputs, { value: ["1015", 0] }) && obj(obj(graph["1014"])?.inputs)?.value === slots.fps && obj(obj(graph["1015"])?.inputs)?.value === slots.durationSeconds, "Unsupported executed frame-count expression");
  need(video.frames === labLtxFrameCount(slots.durationSeconds as number, slots.fps as number), "Decoded frame count differs from the bound package expression");
  need(audioValue === null || audio && typeof audio.sha256 === "string" && SHA.test(audio.sha256) && audio.decoder === video.decoder, "Invalid decoded audio facts");
  let tapValue: GenerationReceiptJsonObject | null = null;
  let taps: Record<string, unknown> | null = null;
  if (packageId !== gate.twin) {
    const measurement = event("measurements", "measurements:cockpit-taps:v1");
    const entries = Array.isArray(measurement.measurements) ? measurement.measurements.map(obj).filter(m => m?.name === "tapManifest") : [];
    const value = entries.length === 1 ? obj(entries[0]!.value) : null;
    need(measurement.artifactSha256 === output.sha256 && value && value.session === runId && Array.isArray(value.files) && value.files.length > 0 && Array.isArray(value.streams), "Tap measurement is not bound to this Run/output");
    tapValue = value as GenerationReceiptJsonObject;
    const streams = value.streams.map(obj).filter((s): s is Record<string, unknown> => s !== null);
    taps = { verified: value.cockpitVerified === true, problems: value.cockpitProblems, arms: value.arms, files: value.files.length,
      breakTestBatches: streams.filter(s=>Object.hasOwn(s,"breakTestForwardBatchSizes")).map(s=>s.breakTestForwardBatchSizes),
      pack: obj(value.pack)?.sha256, packVerified: value.packVerified === true, comfyuiSourcesMatch: obj(value.comfyuiSources)?.match === true,
      comfyuiSourcesMismatched: obj(value.comfyuiSources)?.mismatched, stages: [...new Set(streams.map(s=>s.label).filter(s=>s === "stage1" || s === "stage2"))].sort() };
  }
  const observations = (receipt.memoryObservations ?? []).filter(m => m.promptId === receipt.run!.promptId && m.submittedGraphSha256 === submitted.graphSha256 && m.executedGraphSha256 === executed.graphSha256);
  const policies = [...new Set(observations.map(m=>m.rig.memoryPolicy).filter((p): p is string => typeof p === "string" && p.length > 0))];
  need(policies.length === 1, "Exact executed memory policy is unavailable or conflicting in the receipt");
  for (const observation of observations) {
    const matching = receipt.history.filter(e=>e.link === "measurements" && e.state === "present" && e.eventKey.startsWith("measurements:execution-memory:v1:") && same(e.payload, observation));
    need(matching.length === 1, "Memory policy observation has no unique immutable event");
    used.push({ eventId: matching[0].eventId, payloadSha256: matching[0].payloadSha256 });
  }
  const facts = { runId, packageId, expectedRevision: pkg.revisionId, seeds: [slots.seed, slots.stage2Seed],
    configuration: { manifestSha256: configuration.manifestSha256, slots: configuration.slots },
    video: video.sha256, audio: audio?.sha256 ?? null, frames: video.frames, pixelFormat: video.pixelFormat, decoder: video.decoder,
    memoryPolicy: policies[0],
    lineage: { packageId, parentRunId: source.parentRunId ?? null, relation: source.relation ?? null },
    arms: Object.fromEntries(LAB_PRISM_ARMS.filter(a=>Object.hasOwn(all,a.slotId)).map(a=>[a.slotId,all[a.slotId]])), taps };
  return { facts, used, sourceSnapshot: source, receiptEpoch: receipt.evidenceEpoch!, output: run.output, tapValue, fence: stableJsonSha256({ facts, used, output: run.output }) };
}

/** Historical entry point stays explicitly source-v1-only. */
export function readPrismParityTakeAuthority(runId: string, packageId: string, gate: LabPrismGate, d: Pick<PrismParityIntakeDependencies, "readReceipt" | "readRun" | "assertModels">) {
  return readPrismParityGenerationAuthority(runId, packageId, gate, d, 1);
}

/**
 * Original UTF-8 bytes live in a content-addressed measurement, inside the private receipt DB.
 * No public media copy, second registry, historical rewrite or supplied PASS authority.
 */
let activeIntake: { key: string; promise: Promise<Awaited<ReturnType<typeof performPrismParityIntake>>> } | null = null;

/** One bounded CPU intake at a time; identical concurrent retries share the original work. No queue/claim loop. */
export function ingestPrismParityVerdict(observeRunId: string, sourceBytes: Uint8Array, overrides: Partial<PrismParityIntakeDependencies> = {}) {
  if (sourceBytes.byteLength === 0 || sourceBytes.byteLength > PRISM_PARITY_MAX_BYTES) return Promise.reject(new PrismParityIntakeError("Verdict must be 1..262144 UTF-8 bytes"));
  const bytes = sourceBytes.slice(), key = `${observeRunId}:${sha256Hex(bytes)}`;
  if (activeIntake) {
    if (activeIntake.key === key) return activeIntake.promise;
    return Promise.reject(new PrismParityIntakeError("Another private parity intake is reading artifacts; retry this same source later", 503));
  }
  const promise = performPrismParityIntake(observeRunId, bytes, overrides);
  const active = { key, promise }; activeIntake = active;
  void promise.then(() => { if (activeIntake === active) activeIntake = null; }, () => { if (activeIntake === active) activeIntake = null; });
  return promise;
}

async function performPrismParityIntake(observeRunId: string, sourceBytes: Uint8Array, overrides: Partial<PrismParityIntakeDependencies>) {
  const d = { ...DEFAULTS, ...overrides };
  need(sourceBytes.byteLength > 0 && sourceBytes.byteLength <= PRISM_PARITY_MAX_BYTES, "Verdict must be 1..262144 UTF-8 bytes");
  const sourceText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(sourceBytes);
  need(sha256Hex(new TextEncoder().encode(sourceText)) === sha256Hex(sourceBytes), "Verdict bytes are not exact UTF-8");
  const original = obj(JSON.parse(sourceText));
  const lane = obj(original?.gated)?.lane, gate = LAB_PRISM_GATES.find(g => g.lane === lane && (lane === "t2v" || lane === "t2v-adapter"));
  need(original && gate, "Only exact text-to-video Prism verdict intake is supported");
  if (original.schema === "prism-parity/v4") {
    const { performEarlyFacePrismIntake } = await import("@/lib/lab/prism-early-face-parity-intake");
    return performEarlyFacePrismIntake(observeRunId, sourceBytes, sourceText, original, gate, d);
  }
  const candidate = parseExactPrismCandidate(original, gate);
  need(candidate.state !== "invalid" && candidate.configuration, "Malformed exact five-take candidate");
  const suppliedRuns = obj(original.runs)!;
  need(obj(suppliedRuns.observe)?.runId === observeRunId, "Route Run is not the verdict's observed take");
  const authorities: (ReturnType<typeof readPrismParityTakeAuthority> & { role: typeof ROLES[number]; packageId: string })[] = [];
  for (const role of ROLES) {
    const supplied = obj(suppliedRuns[role]); need(supplied && typeof supplied.runId === "string", "Missing role Run");
    const packageId = role === "breaktest" ? gate.breakTest : role === "twin" || role === "repeat" ? gate.twin : gate.prism;
    const authority = readPrismParityTakeAuthority(supplied.runId, packageId, gate, d);
    for (const [key,value] of Object.entries(authority.facts)) need(same(value, supplied[key]), `Supplied ${role}/${key} differs from its receipt`);
    authorities.push({ role, packageId, ...authority });
  }
  // Validate the complete declared budget before any artifact reader allocates a buffer.
  let files = 0, totalBytes = 0;
  for (const authority of authorities) if (authority.tapValue) {
    const entries = authority.tapValue.files as JsonValue[];
    files += entries.length;
    need(files <= PRISM_PARITY_TAP_LIMITS.files, "Tap file count exceeds the bounded intake limit");
    const paths = new Set<string>();
    for (const entry of entries) {
      const file = obj(entry), path = file?.path, size = file?.bytes;
      need(typeof path === "string" && !paths.has(path), "Duplicate or malformed tap file"); paths.add(path);
      need(Number.isSafeInteger(size) && (size as number) >= 0 && (size as number) <= PRISM_PARITY_TAP_LIMITS.perFileBytes, "Declared tap byte length exceeds the bounded intake limit");
      totalBytes += size as number;
      need(totalBytes <= PRISM_PARITY_TAP_LIMITS.totalBytes, "Aggregate tap bytes exceed the bounded intake limit");
    }
  }
  // Sequential reads retain no buffers between files or takes.
  for (const authority of authorities) {
    const actual = await d.identify(authority.output.ref);
    need(actual.sha256 === authority.output.sha256 && actual.byteLength === authority.output.byteLength, `The ${authority.role} output artifact changed`);
    if (authority.tapValue) for (const entry of authority.tapValue.files as JsonValue[]) {
      const file = obj(entry)!;
      const bytes = await d.readTap(authority.tapValue, authority.facts.runId, file.path as string, undefined, { maxBytes: PRISM_PARITY_TAP_LIMITS.perFileBytes });
      need(bytes.ok && bytes.bytes.byteLength === file.bytes, `The ${authority.role} tap artifact is unavailable or changed`);
    }
  }
  const derived = { ...original, runs: Object.fromEntries(authorities.map(a=>[a.role,a.facts])) };
  const verified = parseExactPrismCandidate(derived, gate);
  need(verified.state !== "invalid" && verified.configuration?.sha256 === candidate.configuration.sha256, "Receipt-derived five-take facts do not support the supplied candidate");
  const sourceSha256 = sha256Hex(sourceBytes), eventKey = PRISM_PARITY_INTAKE_PREFIX + sourceSha256;
  const observe = authorities.find(a=>a.role === "observe")!;
  const payload = { contractVersion: 1, artifactSha256: observe.output.sha256, measurements: [{
    instrument: { id: "prism-parity-receipt-verifier", version: "1" }, name: "exactPrismParity", value: {
      version: 1, source: { sha256: sourceSha256, byteLength: sourceBytes.byteLength, encoding: "utf8", content: sourceText },
      lane: gate.lane, scope: exactPrismScopeSummary(candidate.configuration),
      receipts: authorities.map(a=>({ role: a.role, runId: a.facts.runId, events: a.used, output: { sha256: a.output.sha256, byteLength: a.output.byteLength } })),
    }, visibilityLimits: { scope: "Only this exact composed manifest and non-observer bindings; no craft or other-configuration claim", privacy: "Original verdict contains private bound instructions and stays in the local receipt database", retention: "Artifact bytes were verified at intake; later pruning does not remove the recorded fact" },
  }] };
  return d.commit(() => {
    // The ledger owns idempotency; every immutable authority is checked again under its writer reservation.
    for (const authority of authorities) need(readPrismParityTakeAuthority(authority.facts.runId, authority.packageId, gate, d).fence === authority.fence, "Receipt authority changed before append");
    const result = d.append({ runId: observeRunId, evidenceEpoch: observe.receiptEpoch, eventKey, link: "measurements", state: "present", payload: payload as unknown as JsonValue });
    return { inserted: result.inserted, eventId: result.event.eventId, sequence: result.event.sequence, sourceSha256,
      candidateState: verified.state, scope: exactPrismScopeSummary(candidate.configuration!) };
  });
}

/** No file/model byte reads here: the intake's immutable event witnesses those reads. */
export function currentExactPrismTake(runId: string) {
  const run = readLabRun(runId), gate = LAB_PRISM_GATES.find(g=>g.prism === run?.packageId && (g.lane === "t2v" || g.lane === "t2v-adapter"));
  if (!run || !gate) return null;
  try { return { gate, ...readPrismParityTakeAuthority(runId, run.packageId, gate, DEFAULTS) }; }
  catch { return null; }
}
