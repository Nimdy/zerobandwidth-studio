/** Exact completed CPU observation workload; no concurrency, Stop or visual verdict. */
import { stableJsonSha256, sha256Hex } from "@/lib/comfy/template-parity";
import { LAB_PRISM_ARMS, LAB_PRISM_GATES, type LabPrismGate } from "@/lib/comfy/ltx25-lab-prism-packages";
import { parseExactPrismConfiguration, validateExactPrismVerdict, exactPrismScopeSummary, type ExactPrismConfiguration } from "@/lib/lab/prism-exact-configuration";
import { parseEarlyFaceObservationPolicy, type EarlyFaceObservationPolicy } from "@/lib/lab/lab-early-face-policy";
import { assertPrismFaceObservation, prismFaceEventKey, type PrismFaceObservation } from "@/lib/receipts/prism-face-observation";
import type { JsonValue } from "@/lib/receipts/types";

export const EARLY_FACE_PRISM_ROLES = ["twin", "tapControl", "observe", "arm", "breaktest", "repeat"] as const;
export type EarlyFacePrismRole = typeof EARLY_FACE_PRISM_ROLES[number];
export const EARLY_FACE_PRISM_SCHEMA = "prism-parity/v4";
export const EARLY_FACE_PRISM_INTAKE_PREFIX = "measurements:prism-parity:v2:";
export interface EarlyFacePrismEvent {
  eventId: string; payloadSha256: string; eventKey: string; observation: PrismFaceObservation;
}
export interface CompletedEarlyFaceWorkload {
  sourceVersion: 2; events: readonly [EarlyFacePrismEvent, EarlyFacePrismEvent];
}
export interface ExactPrismWorkloadScopeV2 {
  readonly version: 2; readonly kind: "prism-early-face-measure-only";
  readonly configuration: ExactPrismConfiguration;
  readonly observation: { readonly policy: EarlyFaceObservationPolicy; readonly policySha256: string };
  readonly cpuRuntime: { readonly tiny: Readonly<Record<string, JsonValue>>; readonly face: Readonly<Record<string, JsonValue>> };
  readonly sha256: string;
}
const object = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const SHA = /^[a-f0-9]{64}$/;
function need(value: unknown, reason: string): asserts value { if (!value) throw new Error(reason); }
function keys(row: Record<string, unknown> | null, names: readonly string[]): asserts row is Record<string, unknown> {
  need(row && Object.keys(row).sort().join("|") === [...names].sort().join("|"), "Unexpected completed-workload shape");
}
const same = (a: unknown, b: unknown) => stableJsonSha256(a) === stableJsonSha256(b);
const text = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 128;
const niceness = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= -20 && Number(v) <= 19;

/** Closed known CPU runtime facts. Missing observations cannot become a transferable scope. */
function parseRuntime(value: unknown): ExactPrismWorkloadScopeV2["cpuRuntime"] {
  const raw = object(value), tiny = object(raw?.tiny), face = object(raw?.face);
  keys(raw, ["tiny", "face"]);
  keys(tiny, ["device", "dtype", "python", "torch", "machine", "intraOpThreads", "interOpThreads", "cudaVisibleDevices", "requestedNiceness", "observedNiceness"]);
  keys(face, ["python", "machine", "pillow", "cudaVisibleDevices", "requestedNiceness", "observedNiceness", "insightfaceVersion", "onnxruntimeVersion", "opencvVersion", "opencvThreads", "intraOpThreads", "interOpThreads", "providers"]);
  need(tiny.device === "cpu" && tiny.dtype === "float32" && [tiny.python, tiny.torch, tiny.machine, face.python, face.machine, face.pillow, face.insightfaceVersion, face.onnxruntimeVersion, face.opencvVersion].every(text), "CPU software facts are missing");
  for (const row of [tiny, face]) need(row.intraOpThreads === 2 && row.interOpThreads === 1 && row.cudaVisibleDevices === "" && row.requestedNiceness === 10 && niceness(row.observedNiceness), "CPU scheduling facts are incomplete");
  need(face.opencvThreads === 2 && same(face.providers, ["CPUExecutionProvider"]), "CPU face provider differs");
  return Object.freeze({ tiny: Object.freeze(structuredClone(tiny) as Record<string, JsonValue>), face: Object.freeze(structuredClone(face) as Record<string, JsonValue>) });
}

export function parseExactPrismWorkloadScope(value: unknown, lane: string): ExactPrismWorkloadScopeV2 {
  const row = object(value), observation = object(row?.observation);
  keys(row, ["version", "kind", "configuration", "observation", "cpuRuntime", "sha256"]);
  keys(observation, ["policy", "policySha256"]);
  need(row.version === 2 && row.kind === "prism-early-face-measure-only", "Unknown completed workload version");
  const configuration = parseExactPrismConfiguration(row.configuration, lane);
  const policy = parseEarlyFaceObservationPolicy(observation.policy);
  need(policy.version===1&&policy.mode==="measure-only", "v4 covers only the measure-only version1 policy; Stop workload needs separate evidence");
  need(same(policy, observation.policy) && observation.policySha256 === stableJsonSha256(policy), "Workload policy SHA differs");
  const cpuRuntime = parseRuntime(row.cpuRuntime);
  const content = { version: 2 as const, kind: "prism-early-face-measure-only" as const, configuration, observation: { policy, policySha256: observation.policySha256 as string }, cpuRuntime };
  const sha256 = stableJsonSha256(content);
  need(row.sha256 === sha256, "Completed workload scope SHA differs");
  return Object.freeze({ ...content, observation: Object.freeze(content.observation), sha256 });
}

export function completedEarlyFaceWorkload(value: unknown, expected: { runId: string; packageId: string; revisionId: string; manifestSha256: string }): {
  workload: CompletedEarlyFaceWorkload; policy: EarlyFaceObservationPolicy; cpuRuntime: ExactPrismWorkloadScopeV2["cpuRuntime"];
} {
  const row = object(value); keys(row, ["sourceVersion", "events"]);
  need(row.sourceVersion === 2 && Array.isArray(row.events) && row.events.length === 2, "Both measured callbacks are required");
  const events = Array.from(row.events).map((value, i) => {
    const ref = object(value); keys(ref, ["eventId", "payloadSha256", "eventKey", "observation"]);
    need(typeof ref.eventId === "string" && SHA.test(ref.eventId) && typeof ref.payloadSha256 === "string" && SHA.test(ref.payloadSha256), "Callback event identity is missing");
    assertPrismFaceObservation(ref.observation, expected.runId);
    const report = ref.observation;
    need(report.authority.policy.version===1&&report.authority.policy.mode==="measure-only", "v4 cannot extract a Stop-policy workload");
    need(report.callbackIndex === i + 1 && report.status === "measured" && report.tiny && report.faces && report.bundle, "Both callbacks need measured facts and retained bundle identities");
    need(ref.eventKey === prismFaceEventKey(report) && ref.payloadSha256 === stableJsonSha256(report), "Callback event payload differs");
    need(report.authority.packageId === expected.packageId && report.authority.revisionId === expected.revisionId && report.authority.modelManifestSha256 === expected.manifestSha256, "Callback package scope differs");
    return { eventId: ref.eventId, payloadSha256: ref.payloadSha256, eventKey: ref.eventKey as string, observation: report };
  }) as [EarlyFacePrismEvent, EarlyFacePrismEvent];
  const [a, b] = events.map(e => e.observation);
  need(events[0].eventId !== events[1].eventId && a.attempt.token !== b.attempt.token && same(a.authority, b.authority), "Callback authority or distinct attempts differ");
  const runtime = (report: PrismFaceObservation) => parseRuntime({ tiny: report.tiny!.runtime, face: { ...report.faces!.runtime, ...report.faces!.instrument.runtime } });
  const cpuRuntime = runtime(a); need(same(cpuRuntime, runtime(b)), "Callback CPU runtimes differ");
  return { workload: { sourceVersion: 2, events }, policy: a.authority.policy, cpuRuntime };
}

export function earlyFacePrismScope(configuration: unknown, workload: ReturnType<typeof completedEarlyFaceWorkload>, lane: string): ExactPrismWorkloadScopeV2 {
  const content = { version: 2 as const, kind: "prism-early-face-measure-only" as const,
    configuration: parseExactPrismConfiguration(configuration, lane),
    observation: { policy: workload.policy, policySha256: stableJsonSha256(workload.policy) }, cpuRuntime: workload.cpuRuntime };
  return parseExactPrismWorkloadScope({ ...content, sha256: stableJsonSha256(content) }, lane);
}

/** Checks internal consistency only. Private receipt intake is the authority, never a PASS string. */
export function validateEarlyFacePrismVerdict(value: unknown, gate: LabPrismGate): ExactPrismWorkloadScopeV2 {
  const root = object(value), runs = object(root?.runs), gated = object(root?.gated), revisions = object(gated?.expectedRevisions);
  need(root && root.schema === EARLY_FACE_PRISM_SCHEMA && runs && gated && revisions, "Missing completed-workload v4 verdict");
  keys(root, ["audio", "certifies", "checks", "cockpit", "finishedAt", "gated", "note", "reason", "request", "runs", "schema", "scope", "startedAt", "verdict", "workloadScope"]);
  keys(gated, ["breakTest", "clipAudioFromSampler", "cockpitTaps", "expectedRevisions", "lane", "prism", "twin"]);
  keys(runs, EARLY_FACE_PRISM_ROLES); keys(revisions, EARLY_FACE_PRISM_ROLES);
  const facts = EARLY_FACE_PRISM_ROLES.map(role => {
    const row = object(runs[role]);
    keys(row, ["arms", "audio", "configuration", "decoder", "expectedRevision", "frames", "lineage", "memoryPolicy", "packageId", "pixelFormat", "runId", "seeds", "taps", "video", "workload"]);
    return row;
  });
  need(new Set(facts.map(row => row.runId)).size === 6, "Six distinct completed Runs are required");
  const scopes = facts.map(row => parseExactPrismConfiguration(row.configuration, gate.lane));
  need(scopes.every(scope => scope.sha256 === scopes[0].sha256), "Six takes have different exact configurations");
  // Failed candidates can supersede a PASS only after the same role authority
  // checks. The historical comparator's non-PASS early return is insufficient.
  const slots = scopes[0].slots, twin = object(runs.twin)!, arm = object(runs.arm)!, broken = object(runs.breaktest)!;
  need(facts.every(row => typeof row.runId === "string" && row.runId.length > 0 && same(row.seeds, [slots.seed, slots.stage2Seed]) && row.memoryPolicy === twin.memoryPolicy && row.decoder === twin.decoder), "Six-take seed/policy/decoder facts differ");
  need(text(twin.memoryPolicy) && text(twin.decoder), "Missing executed policy/decoder");
  need(facts.every(row => typeof row.video === "string" && SHA.test(row.video) && (row.audio === null || typeof row.audio === "string" && SHA.test(row.audio)) && Number.isSafeInteger(row.frames) && Number(row.frames) > 0 && row.frames === twin.frames && text(row.pixelFormat) && row.pixelFormat === twin.pixelFormat), "Invalid six-take decoded stream facts");
  need(same(object(runs.repeat)?.lineage, { packageId: gate.twin, parentRunId: twin.runId, relation: "retry-of" }) && object(runs.repeat)?.expectedRevision === twin.expectedRevision && arm.expectedRevision === object(runs.observe)?.expectedRevision, "Reproduce/arm lineage or revision differs");
  const pack = object(gated.cockpitTaps)?.expected, requestedArm = object(root.request)?.arm;
  need(typeof pack === "string" && SHA.test(pack) && LAB_PRISM_ARMS.some(a => a.arm === requestedArm), "Missing tap pack or requested arm");
  for (const [i, role] of EARLY_FACE_PRISM_ROLES.entries()) {
    const row = facts[i], arms = object(row.arms), taps = object(row.taps);
    const untapped = role === "twin" || role === "repeat";
    const packageId = untapped ? gate.twin : role === "breaktest" ? gate.breakTest : gate.prism;
    need(row.packageId === packageId && typeof row.expectedRevision === "string" && row.expectedRevision.startsWith(`${packageId}@sha256:`) && SHA.test(row.expectedRevision.split("@sha256:")[1]) && revisions[role] === row.expectedRevision, "Six-take package/revision differs");
    need(arms && same(Object.keys(arms).sort(), untapped ? [] : LAB_PRISM_ARMS.map(a => a.slotId).sort()), "Missing or foreign role arm binding");
    for (const a of LAB_PRISM_ARMS) if (!untapped) need(arms[a.slotId] === ((role === "arm" && a.arm === requestedArm || role === "breaktest" && a.arm === "negative") ? 1 : 0), "Role has an unintended or nonbinary arm");
    if (untapped) need(row.taps === null, "Untapped baseline has tap evidence");
    else need(taps && taps.pack === pack && taps.verified === true && taps.packVerified === true && taps.comfyuiSourcesMatch === true && same(taps.stages, ["stage1", "stage2"]) && same(taps.arms, role === "arm" ? [requestedArm] : role === "breaktest" ? ["negative"] : []), "Role tap provenance differs");
  }
  const batches = object(broken.taps)?.breakTestBatches;
  need(Array.isArray(batches) && batches.length > 0 && batches.every(evals => Array.isArray(evals) && evals.length > 0 && evals.every(sizes => Array.isArray(sizes) && sizes.length > 0 && sizes.some(n => typeof n === "number" && n >= 2))), "Breaktest did not execute a batched real and negative pass");
  const policies = ["observe", "arm"].map(role => {
    const row = object(runs[role])!;
    return completedEarlyFaceWorkload(row.workload, { runId: row.runId as string, packageId: row.packageId as string, revisionId: row.expectedRevision as string, manifestSha256: scopes[0].manifestSha256 });
  });
  need(same(policies[0].policy, policies[1].policy) && same(policies[0].cpuRuntime, policies[1].cpuRuntime), "Measured takes have different policy or CPU runtime");
  for (const role of ["twin", "tapControl", "breaktest", "repeat"]) {
    need(same(object(runs[role])?.workload, { sourceVersion: 1, events: [] }), "Baseline or batched breaktest must remain unopted");
  }
  const control = object(runs.tapControl)!, observe = object(runs.observe)!;
  need(control.packageId === gate.prism && control.expectedRevision === observe.expectedRevision && revisions.tapControl === control.expectedRevision, "Tapped baseline package/revision differs");
  // This in-memory projection shares the unchanged generation comparison only.
  // It is never serialized, adopted, or presented as a historical v3 verdict.
  const oldRoles = ["twin", "observe", "arm", "breaktest", "repeat"];
  const generation = { ...root, schema: "prism-parity/v3", runs: Object.fromEntries(oldRoles.map(role => [role, runs[role]])), gated: { ...gated, expectedRevisions: Object.fromEntries(oldRoles.map(role => [role, revisions[role]])) } };
  validateExactPrismVerdict(generation, gate);
  const scope = earlyFacePrismScope(scopes[0], policies[0], gate.lane);
  need(same(parseExactPrismWorkloadScope(root.workloadScope, gate.lane), scope), "Declared completed-workload scope differs from measured facts");
  if (root.verdict === "PASS") {
    // The sixth CPU-off control must independently pass the same original
    // generation comparison as observe; no special looser baseline rules.
    validateExactPrismVerdict({ ...generation, runs: { ...generation.runs, observe: control }, gated: { ...generation.gated, expectedRevisions: { ...generation.gated.expectedRevisions, observe: control.expectedRevision } } }, gate);
    need(LAB_PRISM_ARMS.every(a => object(control.arms)?.[a.slotId] === 0), "Tapped baseline has active arms");
  }
  return scope;
}

export function earlyFacePrismScopeSummary(scope: ExactPrismWorkloadScopeV2) {
  return Object.freeze({ version: 2 as const, kind: scope.kind, sha256: scope.sha256,
    configuration: exactPrismScopeSummary(scope.configuration), policySha256: scope.observation.policySha256,
    cpuRuntime: scope.cpuRuntime, callbacks: [1, 2] as const, claim: "completed-observation-workload" as const,
    concurrency: "not-established" as const });
}


export function parseEarlyFacePrismCandidate(value: unknown, gate: LabPrismGate) {
  const root = object(value), problems: string[] = [];
  let candidateSha256: string | null = null, scope: ExactPrismWorkloadScopeV2 | null = null;
  try { candidateSha256 = stableJsonSha256(value); } catch { problems.push("Candidate is not finite JSON content"); }
  try { scope = parseExactPrismWorkloadScope(root?.workloadScope, gate.lane); }
  catch (error) { problems.push(error instanceof Error ? error.message : "Missing workload scope"); }
  try { validateEarlyFacePrismVerdict(value, gate); }
  catch (error) { problems.push(error instanceof Error ? error.message : "Invalid six-take verdict"); }
  if (typeof root?.finishedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(root.finishedAt) || !Number.isFinite(Date.parse(root.finishedAt))) problems.push("Missing candidate completion time");
  return Object.freeze({ state: problems.length ? "invalid" as const : root?.verdict === "PASS" ? "pass" as const : "not-pass" as const,
    verdict: typeof root?.verdict === "string" ? root.verdict : null, scope, candidateSha256, problems: Object.freeze(problems) });
}

/** New namespace; historical v1 payloads retain their own unchanged validator. */
export function assertEarlyFacePrismMeasurement(value: unknown, runId: string, eventKey: string): void {
  const payload=object(value); keys(payload,["contractVersion","artifactSha256","measurements"]);
  need(payload.contractVersion===1 && typeof payload.artifactSha256==="string" && SHA.test(payload.artifactSha256) && Array.isArray(payload.measurements) && payload.measurements.length===1,"Malformed completed-workload measurement");
  const measurement=object(payload.measurements[0]); keys(measurement,["instrument","name","value","visibilityLimits"]);
  need(same(measurement.instrument,{id:"prism-parity-receipt-verifier",version:"2"}) && measurement.name==="exactPrismCompletedWorkloadParity","Unknown completed-workload instrument");
  const intake=object(measurement.value); keys(intake,["version","source","lane","scope","receipts"]);
  const source=object(intake.source);keys(source,["sha256","byteLength","encoding","content"]);
  need(intake.version===2 && source.encoding==="utf8" && typeof source.content==="string","Unknown completed-workload intake");
  const bytes=new TextEncoder().encode(source.content);
  need(bytes.byteLength>0 && bytes.byteLength<=256*1024 && bytes.byteLength===source.byteLength && sha256Hex(bytes)===source.sha256 && eventKey===EARLY_FACE_PRISM_INTAKE_PREFIX+source.sha256,"Completed-workload original content address differs");
  const gate=LAB_PRISM_GATES.find(g=>g.lane===intake.lane && ["t2v","t2v-adapter"].includes(g.lane));need(gate,"Missing completed-workload gate");
  const original=object(JSON.parse(source.content)),candidate=parseEarlyFacePrismCandidate(original,gate);
  need(candidate.state!=="invalid" && candidate.scope && same(intake.scope,earlyFacePrismScopeSummary(candidate.scope)),"Completed-workload measurement scope differs");
  const runs=object(original?.runs);need(runs && object(runs.observe)?.runId===runId && Array.isArray(intake.receipts) && intake.receipts.length===6,"Completed-workload observed Run or roles differ");
  for(const [i,role]of EARLY_FACE_PRISM_ROLES.entries()){
    const ref=object(intake.receipts[i]);keys(ref,["role","runId","events","output"]);
    const output=object(ref.output);keys(output,["sha256","byteLength"]);
    need(ref.role===role && ref.runId===object(runs[role])?.runId && Array.isArray(ref.events) && ref.events.length>0 && ref.events.length<=32 && ref.events.every(e=>{const r=object(e);return r && Object.keys(r).sort().join() === "eventId,payloadSha256" && typeof r.eventId==="string"&&SHA.test(r.eventId)&&typeof r.payloadSha256==="string"&&SHA.test(r.payloadSha256);}),"Malformed completed-workload event references");
    need(new Set(ref.events.map(e=>object(e)!.eventId)).size===ref.events.length && typeof output.sha256==="string"&&SHA.test(output.sha256)&&Number.isSafeInteger(output.byteLength)&&Number(output.byteLength)>0,"Malformed completed-workload output references");
    if(role==="observe")need(output.sha256===payload.artifactSha256,"Completed-workload measurement names another output");
  }
  need(same(measurement.visibilityLimits,{claim:"completed-observation-workload",concurrency:"not-established",privacy:"Original verdict remains private receipt evidence",retention:"Bytes verified at intake; later pruning retains this historical fact"}),"Unknown completed-workload claim");
}
