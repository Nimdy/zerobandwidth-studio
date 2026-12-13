import { stableJsonSha256, sha256Hex } from "@/lib/comfy/template-parity";
import { LAB_PRISM_ARMS, LAB_PRISM_GATES, type LabPrismGate } from "@/lib/comfy/ltx25-lab-prism-packages";

export interface ExactPrismConfiguration {
  readonly version: 1;
  readonly manifestSha256: string;
  readonly slots: Readonly<Record<string, string | number | boolean | null>>;
  readonly sha256: string;
}
const SHA = /^[a-f0-9]{64}$/;
const object = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
function need(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
const ignored = new Set<string>(["outputPrefix", ...LAB_PRISM_ARMS.map(arm => arm.slotId)]);
export const exactPrismLane = (lane: string): boolean => lane === "t2v" || lane === "t2v-adapter";

/** Exact values, including both seeds/text/encode settings; never a package-wide wildcard. */
export function parseExactPrismConfiguration(value: unknown, lane: string): ExactPrismConfiguration {
  const raw = object(value), slots = object(raw?.slots);
  need(exactPrismLane(lane) && raw && typeof raw.manifestSha256 === "string" && SHA.test(raw.manifestSha256) && slots, "Missing per-Run manifest and binding comparison scope");
  need(Object.keys(raw).every(key => ["manifestSha256", "slots", "version", "sha256"].includes(key)) && (raw.version === undefined || raw.version === 1), "This exact configuration version does not cover an early face observation workload");
  need(Object.keys(slots).length > 0 && Object.entries(slots).every(([key, v]) => !ignored.has(key) && (v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)))), "Malformed exact bindings");
  need(typeof slots.prompt === "string" && typeof slots.negativePrompt === "string", "Exact instruction bindings are missing");
  need([slots.seed, slots.stage2Seed].every(v => Number.isSafeInteger(v) && (v as number) >= 0), "Both executed seeds are required");
  need([slots.width, slots.height, slots.fps].every(v => Number.isSafeInteger(v) && (v as number) > 0) && typeof slots.durationSeconds === "number" && slots.durationSeconds > 0, "Exact geometry is missing");
  need(typeof slots.stage2Sampler === "string" && typeof slots.stage2Ladder === "string" && typeof slots.saveCrf === "number" && typeof slots.bitDepth === "number", "Exact sampler/encode bindings are missing");
  if (lane === "t2v-adapter") need(typeof slots.adapter === "string" && /^cockpit\/[a-f0-9]{64}\.safetensors$/.test(slots.adapter) && typeof slots.adapterStrength === "number" && Number.isFinite(slots.adapterStrength), "Exact adapter SHA and strength are missing");
  else need(!Object.hasOwn(slots, "adapter") && !Object.hasOwn(slots, "adapterStrength"), "Plain text-to-video scope contains an adapter");
  const content = { manifestSha256: raw.manifestSha256, slots: { ...slots } as Record<string, string | number | boolean | null> };
  return Object.freeze({ version: 1, ...content, slots: Object.freeze(content.slots), sha256: stableJsonSha256(content) });
}

/** Full five-take facts remain in the original verdict. A forged PASS boolean is insufficient. */
export function validateExactPrismVerdict(root: Record<string, unknown>, gate: LabPrismGate): ExactPrismConfiguration {
  const runs = object(root.runs), request = object(root.request), gated = object(root.gated), revisions = object(gated?.expectedRevisions);
  need(exactPrismLane(gate.lane) && root.schema === "prism-parity/v3" && runs && request && revisions, "Missing exact five-take scope");
  need(gated?.lane === gate.lane && request.lane === gate.lane && gated.prism === gate.prism && gated.twin === gate.twin && gated.breakTest === gate.breakTest && gated.clipAudioFromSampler === gate.clipAudioFromSampler, "Verdict gate differs");
  need(["PASS", "FAIL", "INCONCLUSIVE", "ERROR", "GATE-BLIND"].includes(String(root.verdict)), "Unknown verdict");
  const roles = ["twin", "observe", "arm", "breaktest", "repeat"] as const;
  const rows = roles.map(role => { const row = object(runs[role]); need(row, `Missing ${role} take`); return row; });
  const configs = rows.map(row => parseExactPrismConfiguration(row.configuration, gate.lane));
  need(configs.every(c => c.sha256 === configs[0].sha256), "Five takes have different exact configurations");
  const scope = configs[0], s = scope.slots;
  need(request.seed === s.seed && stableJsonSha256(request.geometry) === stableJsonSha256([s.width, s.height, s.durationSeconds, s.fps]), "Requested seed/geometry differs from exact bindings");
  if (gate.lane === "t2v-adapter") need(s.adapter === `cockpit/${request.adapterSha256}.safetensors` && request.adapterStrength === s.adapterStrength, "Requested adapter differs from exact bindings");
  need(rows.every((row, i) => { const id = roles[i] === "breaktest" ? gate.breakTest : roles[i] === "twin" || roles[i] === "repeat" ? gate.twin : gate.prism; return row.packageId === id && typeof row.expectedRevision === "string" && row.expectedRevision.startsWith(`${id}@sha256:`) && SHA.test(row.expectedRevision.split("@sha256:")[1]) && revisions[roles[i]] === row.expectedRevision; }), "Five-take package/revision facts differ");
  if (root.verdict !== "PASS") return scope;
  need(Array.isArray(root.certifies) && root.certifies.length === 1 && root.certifies[0] === gate.prism, "PASS does not certify exactly this gate");
  const [twin, observe, arm, broken, repeat] = rows;
  need(twin.expectedRevision === repeat.expectedRevision && observe.expectedRevision === arm.expectedRevision, "Reproduce/arm template revision differs");
  need(new Set(rows.map(row => row.runId)).size === 5 && rows.every(row => typeof row.runId === "string" && row.runId.length > 0), "Five distinct measured Runs are required");
  need(rows.every(row => stableJsonSha256(row.seeds) === stableJsonSha256([s.seed, s.stage2Seed]) && row.memoryPolicy === twin.memoryPolicy && row.decoder === twin.decoder) && typeof twin.memoryPolicy === "string" && typeof twin.decoder === "string", "Executed seeds/policy/decoder differ");
  need(stableJsonSha256(repeat.lineage) === stableJsonSha256({ packageId: gate.twin, parentRunId: twin.runId, relation: "retry-of" }), "Repeat is not the twin's Reproduce");
  need(typeof twin.video === "string" && SHA.test(twin.video) && [observe, arm, repeat].every(row => row.video === twin.video) && typeof broken.video === "string" && SHA.test(broken.video) && broken.video !== twin.video, "Decoded video facts do not establish parity and a sensitive break-test");
  need(rows.every(row => (row.audio === null || typeof row.audio === "string" && SHA.test(row.audio)) && Number.isSafeInteger(row.frames) && (row.frames as number) > 0 && row.frames === twin.frames && typeof row.pixelFormat === "string" && row.pixelFormat.length > 0 && row.pixelFormat === twin.pixelFormat), "Malformed audio digest or decoded frame/pixel-format scope");
  const knownArms = new Set(LAB_PRISM_ARMS.map(a => a.slotId));
  for (const [index, row] of rows.entries()) {
    const bindings = object(row.arms);
    need(bindings && Object.entries(bindings).every(([key, value]) => knownArms.has(key) && (value === 0 || value === 1)), "Unknown or non-binary arm binding");
    if ([1, 2, 3].includes(index)) need(LAB_PRISM_ARMS.every(a => Object.hasOwn(bindings, a.slotId)), "Missing declared arm binding");
    else need(Object.keys(bindings).length === 0, "Untapped twin/repeat contains arms");
  }
  need(LAB_PRISM_ARMS.every(a => object(broken.arms)?.[a.slotId] === (a.arm === "negative" ? 1 : 0)) && stableJsonSha256(object(broken.taps)?.arms) === stableJsonSha256(["negative"]), "Break-test must use exactly its intended NEGATIVE arm");
  const pack = object(gated?.cockpitTaps)?.expected;
  need(typeof pack === "string" && SHA.test(pack), "Missing exact tap-pack identity");
  for (const row of [observe, arm, broken]) {
    const taps = object(row.taps);
    need(taps && taps.pack === pack && taps.verified === true && taps.packVerified === true && taps.comfyuiSourcesMatch === true && stableJsonSha256(taps.stages) === stableJsonSha256(["stage1", "stage2"]), "Tap pack/source/stage authority is incomplete");
  }
  const armId = LAB_PRISM_ARMS.find(a => a.arm === request.arm)?.slotId;
  need(armId && object(arm.arms)?.[armId] === 1 && Array.isArray(object(arm.taps)?.arms) && (object(arm.taps)!.arms as unknown[]).includes(request.arm), "Requested arm was not switched on and recorded");
  need(Array.isArray(object(observe.taps)?.arms) && (object(observe.taps)!.arms as unknown[]).length === 0, "Observe take has active arms");
  need(LAB_PRISM_ARMS.every(a => object(observe.arms)?.[a.slotId] === 0), "Observe bindings have active or missing arms");
  const enabled = LAB_PRISM_ARMS.filter(a => object(arm.arms)?.[a.slotId] === 1).map(a => a.arm);
  need(stableJsonSha256(enabled.slice().sort()) === stableJsonSha256((object(arm.taps)!.arms as string[]).slice().sort()) && enabled.length === 1 && enabled[0] === request.arm, "Arm bindings and recorded arm differ");
  const batches = object(broken.taps)?.breakTestBatches;
  need(Array.isArray(batches) && batches.length > 0 && batches.every(evals => Array.isArray(evals) && evals.length > 0 && evals.every(sizes => Array.isArray(sizes) && sizes.length > 0 && sizes.some(n => typeof n === "number" && n >= 2))), "Break-test did not batch real and arm passes");
  need(root.scope === "video" || root.scope === "video+audio", "PASS has no stream scope");
  // The harness fails when reproducible audio leaks, even if the claimed scope is video.
  const audioCompared = gate.clipAudioFromSampler && typeof twin.audio === "string" && repeat.audio === twin.audio;
  if (audioCompared) need([observe, arm].every(row => row.audio === twin.audio), "Reproducible audio differs under taps");
  if (root.scope === "video+audio") need(gate.clipAudioFromSampler && typeof twin.audio === "string" && SHA.test(twin.audio) && [observe, arm, repeat].every(row => row.audio === twin.audio) && typeof broken.audio === "string" && SHA.test(broken.audio) && broken.audio !== twin.audio, "Audio facts do not support video+audio scope");
  return scope;
}

/** Candidate parsing checks consistency, not provenance. Only the receipt intake establishes authority. */
export interface ExactPrismCandidate {
  readonly lane: string;
  readonly state: "pass" | "not-pass" | "invalid";
  readonly verdict: string | null;
  /** Retained for invalid/failed candidates so they cannot expose an older matching PASS. */
  readonly configuration: ExactPrismConfiguration | null;
  readonly revisionId: string | null;
  readonly tapsPackSha256: string | null;
  readonly memoryPolicy: string | null;
  readonly finishedAtMs: number | null;
  readonly candidateSha256: string | null;
  readonly problems: readonly string[];
}

export function parseExactPrismCandidate(value: unknown, gate: LabPrismGate): ExactPrismCandidate {
  const root = object(value), runs = object(root?.runs), observe = object(runs?.observe), gated = object(root?.gated);
  const problems: string[] = [];
  let candidateSha256: string | null = null;
  try { candidateSha256 = stableJsonSha256(value); }
  catch { problems.push("Candidate is not finite JSON content"); }
  let configuration: ExactPrismConfiguration | null = null;
  try { configuration = parseExactPrismConfiguration(observe?.configuration, gate.lane); }
  catch (error) { problems.push(error instanceof Error ? error.message : "Missing observed configuration"); }
  try { need(root, "Missing verdict"); validateExactPrismVerdict(root, gate); }
  catch (error) { problems.push(error instanceof Error ? error.message : "Invalid five-take verdict"); }
  const finishedAtMs = typeof root?.finishedAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(root.finishedAt) && Number.isFinite(Date.parse(root.finishedAt)) ? Date.parse(root.finishedAt) : null;
  if (finishedAtMs === null) problems.push("Missing or invalid finishedAt; candidate cannot be ordered");
  return Object.freeze({
    lane: gate.lane, state: problems.length ? "invalid" : root?.verdict === "PASS" ? "pass" : "not-pass",
    verdict: typeof root?.verdict === "string" ? root.verdict : null,
    configuration, revisionId: typeof observe?.expectedRevision === "string" ? observe.expectedRevision : null,
    tapsPackSha256: typeof object(gated?.cockpitTaps)?.expected === "string" ? object(gated!.cockpitTaps)!.expected as string : null,
    memoryPolicy: typeof observe?.memoryPolicy === "string" ? observe.memoryPolicy : null,
    finishedAtMs, candidateSha256, problems: Object.freeze(problems),
  });
}

/** Public scope metadata never contains the instruction, negative text, or arbitrary slot values. */
export function exactPrismScopeSummary(configuration: ExactPrismConfiguration) {
  const { slots } = configuration;
  return Object.freeze({
    sha256: configuration.sha256, manifestSha256: configuration.manifestSha256,
    adapterSha256: typeof slots.adapter === "string" ? slots.adapter.slice("cockpit/".length, -".safetensors".length) : null,
    adapterStrength: typeof slots.adapterStrength === "number" ? slots.adapterStrength : null,
    seeds: Object.freeze([slots.seed, slots.stage2Seed]),
    geometry: Object.freeze({ width: slots.width, height: slots.height, durationSeconds: slots.durationSeconds, fps: slots.fps }),
  });
}

/**
 * Pure candidate comparison only. No candidate here has been adopted through a receipt owner,
 * so even a match returns certifies:false. Existing production readers/gates are unchanged.
 * Order is the global sequence allocated by the receipt ledger, never supplied finishedAt.
 * Parse originals again: a caller-supplied sha256 must never select a different configuration.
 */
export function projectExactPrismCandidates(input: {
  readonly gate: LabPrismGate;
  readonly configuration: unknown;
  readonly revisionId: string | null;
  readonly tapsPackSha256: string | null;
  readonly memoryPolicy: string | null;
}, originals: readonly { readonly value: unknown; readonly sequence: number }[]) {
  const configuration = parseExactPrismConfiguration(input.configuration, input.gate.lane);
  const candidates = originals.map(({ value, sequence }) => ({ ...parseExactPrismCandidate(value, input.gate), sequence }));
  const matching = candidates.filter(candidate => candidate.configuration?.sha256 === configuration.sha256);
  const pending = (reason: string, candidate: ExactPrismCandidate | null = null) => Object.freeze({
    state: "unresolved" as const, certifies: false as const, authority: "unverified-candidate" as const,
    reason, scope: exactPrismScopeSummary(configuration), candidateSha256: candidate?.candidateSha256 ?? null,
  });
  if (!matching.length) return pending("No candidate has this exact manifest and bindings");
  if (matching.some(candidate => !Number.isSafeInteger(candidate.sequence) || candidate.sequence < 1)) return pending("A matching candidate has no server receipt sequence");
  matching.sort((a, b) => b.sequence - a.sequence);
  const selected = matching[0];
  if (new Set(matching.filter(c => c.sequence === selected.sequence).map(c => c.candidateSha256)).size > 1) return pending("Conflicting latest candidates for this exact configuration");
  if (selected.state !== "pass") return pending(`Latest matching candidate is ${selected.state}: ${selected.verdict ?? "missing verdict"}`, selected);
  if (!input.revisionId || input.revisionId !== selected.revisionId) return pending("Latest candidate has a different template revision", selected);
  if (!input.tapsPackSha256 || input.tapsPackSha256 !== selected.tapsPackSha256) return pending("Latest candidate has a different tap pack", selected);
  if (!input.memoryPolicy || input.memoryPolicy !== selected.memoryPolicy) return pending("Latest candidate has a different memory policy", selected);
  return Object.freeze({ state: "matching-pass-candidate" as const, certifies: false as const, authority: "unverified-candidate" as const,
    reason: "Five-take candidate matches; runtime receipt/artifact intake is still required", scope: exactPrismScopeSummary(configuration), candidateSha256: selected.candidateSha256 });
}

/** Closed semantic namespace used by the existing ledger; no malformed/foreign event can pose as intake. */
export function assertPrismParityMeasurementPayload(value: unknown, runId: string, eventKey: string): void {
  const payload = object(value), measurements = payload?.measurements;
  const measurement = Array.isArray(measurements) && measurements.length === 1 ? object(measurements[0]) : null;
  const intake = object(measurement?.value), source = object(intake?.source), instrument = object(measurement?.instrument);
  need(payload?.contractVersion === 1 && typeof payload.artifactSha256 === "string" && SHA.test(payload.artifactSha256) && measurement?.name === "exactPrismParity" && instrument?.id === "prism-parity-receipt-verifier" && instrument.version === "1" && intake?.version === 1 && source?.encoding === "utf8" && typeof source.content === "string", "Malformed Prism parity intake measurement");
  const bytes = new TextEncoder().encode(source.content);
  need(bytes.byteLength > 0 && bytes.byteLength <= 256 * 1024 && bytes.byteLength === source.byteLength && sha256Hex(bytes) === source.sha256 && eventKey === `measurements:prism-parity:v1:${source.sha256}`, "Prism parity source content address differs");
  const original = object(JSON.parse(source.content)), gate = LAB_PRISM_GATES.find(g=>g.lane === intake.lane && exactPrismLane(g.lane));
  need(original && gate, "Prism parity gate is missing");
  const candidate = parseExactPrismCandidate(original, gate);
  need(candidate.state !== "invalid" && candidate.configuration && stableJsonSha256(intake.scope) === stableJsonSha256(exactPrismScopeSummary(candidate.configuration)), "Prism parity exact scope differs");
  const roles = ["twin", "observe", "arm", "breaktest", "repeat"], runs = object(original.runs);
  need(runs && object(runs.observe)?.runId === runId && Array.isArray(intake.receipts) && intake.receipts.length === roles.length, "Prism parity observed Run/receipt references differ");
  for (const [index, role] of roles.entries()) {
    const ref = object(intake.receipts[index]), output = object(ref?.output);
    need(ref?.role === role && ref.runId === object(runs[role])?.runId && Array.isArray(ref.events) && ref.events.length > 0 && ref.events.every(e=>{ const row = object(e); return typeof row?.eventId === "string" && SHA.test(row.eventId) && typeof row.payloadSha256 === "string" && SHA.test(row.payloadSha256); }) && output && typeof output.sha256 === "string" && SHA.test(output.sha256) && Number.isSafeInteger(output.byteLength) && (output.byteLength as number) > 0, "Malformed Prism parity receipt/artifact references");
    if (role === "observe") need(output.sha256 === payload.artifactSha256, "Prism parity measures another output");
  }
}
