import "server-only";
import { canonicalForensicJson, forensicByteHash, forensicHash, type ForensicJsonObject } from "./canonical";
import { ForensicError, parseExperimentSpec, parseExperimentAttempt, parseForensicReceipt, type ArtifactRef, type ExperimentSpec } from "./contracts";
import { parseForensicResultManifest } from "./execution-server";
import { parseOracleInitRegistry, validateOracleInitExecutionAuthority } from "./oracle-init-admission-server";
import { validateOracleInitOutputs } from "./oracle-init-results";
import { oracleInitWireInputs, oracleInitPreflightEvidence, parseOracleInitBinding, type OracleInitDependencies } from "./oracle-init-inputs";
import { parseOracleControlPlaneSupplement, parseOracleReconciliationProofRef, type OracleProofRef, type OracleSourceRef, ORACLE_RECONCILIATION_SCOPE } from "./oracle-reconciliation-contracts";
import { assessOracleFailureEvidence, classifyOracleReconciliationChecks, inspectOracleReconciliationConflicts, verifyOracleReconciliationOutputSet,
  type OracleAssessmentCheck, type OracleConflictHistory, type OracleFailureAssessmentInput, type OracleOutputEvidence, type OracleOutputReaders } from "./oracle-reconciliation-assessment";

type Manifest = ReturnType<typeof parseForensicResultManifest>;
export interface OracleReadOnlyAssessmentEvidence extends OracleOutputEvidence {
  readonly attempt: unknown;
  readonly manifest: Manifest;
  readonly rawService: { readonly status: string; readonly attemptId: string; readonly specSha256: string;
    readonly manifest: unknown; readonly request: { readonly attemptId: string; readonly specSha256: string;
      readonly analyzer: unknown; readonly parameters: unknown; readonly inputs: unknown; readonly resources: unknown } };
  readonly registry: unknown; readonly freezeBytes: Uint8Array;
  readonly supplement: unknown; readonly expectedSupplementSha256: string;
  readonly scientificSources: readonly OracleSourceRef[];
  readonly failure: OracleFailureAssessmentInput;
  readonly history: OracleConflictHistory;
  readonly historyCapture: OracleProofRef;
}
/** All dependencies are server-owned byte readers or existing validators. The
 * HTTP publication boundary never accepts this dependency or evidence object. */
export interface OracleReadOnlyAssessmentDependencies extends OracleOutputReaders {
  readonly oracleInputs: OracleInitDependencies;
  readonly readSource: (source: OracleSourceRef) => Promise<Uint8Array>;
  readonly readProof: (proof: OracleProofRef) => Promise<Uint8Array>;
  readonly validateCandidateRuntime: (execution: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: Manifest, spec: ExperimentSpec) => Promise<void>;
  /** Recompute already-due B0/C0 gates with the unchanged frozen scientific reader.
   * Return its byte-bound report; O1 repeatability stays deferred, never waived. */
  readonly validateApplicablePriorGates: (spec: ExperimentSpec, registry: ReturnType<typeof parseOracleInitRegistry>) => Promise<OracleProofRef>;
  /** Captured by the trusted reader, never selected from a request body. */
  readonly captureCatalog: () => Promise<{ readonly originalReceiptSha256: string; readonly originalSpecSha256: string;
    readonly originalAttemptId: string; readonly caseSnapshot: OracleProofRef; readonly history: OracleProofRef;
    readonly failure: OracleProofRef; readonly rawService: OracleProofRef; readonly historicalSourceMapping: OracleProofRef | null }>;
}
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function need(ok: unknown, reason: string): asserts ok { if (!ok) throw new ForensicError(reason, 409, "oracle-reconciliation-proof"); }
function checked(bytes: Uint8Array, ref: { readonly sha256: string; readonly byteLength: number }) {
  need(bytes instanceof Uint8Array && bytes.byteLength === ref.byteLength && forensicByteHash(bytes) === ref.sha256, "Referenced proof/source bytes changed.");
}
export class OracleEvidenceUnavailable extends Error { constructor(message: string) { super(message); this.name = "OracleEvidenceUnavailable"; } }
function available<T>(value: T, reason: string): asserts value is NonNullable<T> { if (value === null || value === undefined) throw new OracleEvidenceUnavailable(reason); }

export function verifyOracleCapturedValue(bytes: Uint8Array, ref: OracleProofRef, value: unknown) {
  checked(bytes, ref);
  need(same(JSON.parse(Buffer.from(bytes).toString("utf8")), value), "Assessment input differs from its independently selected capture.");
}

/** The runtime manifest is itself pinned by the original freeze. A caller may
 * not replace its complete membership with a convenient scientific subset. */
export function verifyOracleScientificInventory(freeze: ForensicJsonObject, inventory: unknown, sources: readonly OracleSourceRef[], capsuleSources: readonly OracleSourceRef[] = []) {
  const data = inventory as { files?: Record<string, { sha256: string; byteLength: number }>; implementationSha256?: string };
  need(data && data.files && data.implementationSha256 === ORACLE_RECONCILIATION_SCOPE.implementationSha256, "Original runtime inventory is missing or changed.");
  const expected = Object.entries(data.files).map(([name, f]) => ({ path: `original-runtime/${name}`, sha256: f.sha256, byteLength: f.byteLength }));
  const sourcePins = freeze.sourcePins as Record<string, string>;
  for (const [name, sha256] of Object.entries(sourcePins)) {
    const matches = sources.filter(s => s.path === `frozen-science/${name}`);
    need(matches.length === 1 && matches[0].sha256 === sha256, "A frozen scientific/design/repeatability/native source pin is missing or changed.");
    expected.push(matches[0]);
  }
  expected.push(...capsuleSources);
  need(same([...sources].sort((a, b) => a.path.localeCompare(b.path)), expected.sort((a, b) => a.path.localeCompare(b.path))), "Scientific source inventory membership differs from the full frozen runtime and science pins.");
}

export function verifyOracleOriginalControlPlanePins(frozenSources: readonly OracleSourceRef[], originalSources: readonly OracleSourceRef[]) {
  need(frozenSources.length > 0 && new Set(originalSources.map(s => s.path)).size === originalSources.length, "Original control-plane source closure is missing or ambiguous.");
  for (const source of frozenSources) need(originalSources.some(s => same(s, source)), "Supplement silently replaced an original frozen Cockpit source identity.");
}

/** The supported boundary observation uses the retained process-exit observation
 * as its completion witness, normalized to UTC milliseconds. Timestamps alone
 * are not external attestation; they must join the already verified records. */
export function verifyOracleFailureInterval(observation: Record<string, unknown>, terminalExitSeconds: unknown,
  derivations: readonly unknown[], attemptId: string, sealedAt: string) {
  available(terminalExitSeconds, "Original terminal completion time is unavailable.");
  need(typeof terminalExitSeconds === "number" && Number.isFinite(terminalExitSeconds) && terminalExitSeconds > 0, "Original terminal completion time is invalid.");
  const owned = derivations.map(d => d as { attemptId: string; createdAt: string }).filter(d => d.attemptId === attemptId);
  need(owned.length === 46, "Failure interval requires all original adoptions.");
  const exactTime = (value: unknown) => {
    need(typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Failure interval timestamp is invalid.");
    return Date.parse(value);
  };
  const adopted = owned.map(d => exactTime(d.createdAt)), exit = Math.floor(terminalExitSeconds * 1000);
  need(observation.computeCompletedAt === new Date(exit).toISOString() && exactTime(observation.lastAdoptionAt) === Math.max(...adopted), "Failure observation does not join original terminal/adoption times.");
  need(exit <= Math.min(...adopted) && Math.max(...adopted) <= exactTime(observation.recordedAt) && exactTime(observation.recordedAt) <= exactTime(sealedAt), "Failure observation is outside the original post-compute/pre-seal interval.");
}

export function verifyOracleOriginalCampaignPrefix(captured: { experiments: unknown[]; attempts: unknown[]; receipts: unknown[] }, history: OracleConflictHistory, freezeSha256: string) {
  const experiments = captured.experiments.map(parseExperimentSpec), attempts = captured.attempts.map(parseExperimentAttempt), receipts = captured.receipts.map(parseForensicReceipt);
  for (const rows of [experiments, attempts, receipts]) need(new Set(rows.map(r => r.id)).size === rows.length, "Duplicate original campaign identity.");
  const key = (parameters: Record<string, unknown>) => {
    if (!Object.prototype.hasOwnProperty.call(parameters, "oracleInit")) return null;
    const binding = parseOracleInitBinding(parameters.oracleInit);
    if (binding.experimentId !== ORACLE_RECONCILIATION_SCOPE.scientificExperimentId || binding.freezeSha256 !== freezeSha256) return null;
    const policy = parameters.policy as Record<string, unknown> | undefined;
    if (binding.stage === "evaluate") need(Array.isArray(parameters.targets) && [1, 4].includes(parameters.targets.length), "Original evaluation has no exact held-out/validation membership.");
    const mode = binding.stage === "render" ? policy?.mode : binding.stage === "evaluate" ? ((parameters.targets as unknown[]).length === 4 ? "held-out" : "validation") : binding.stage === "consistency" ? "held-out" : "";
    return `${binding.stage}/${binding.arm}/${binding.repeatIndex}/${mode}`;
  };
  const expected = ["preflight/oracle/0/", "preflight/oracle/1/", "train/baseline/0/", "render/baseline/0/held-out", "evaluate/baseline/0/held-out", "render/baseline/0/validation", "evaluate/baseline/0/validation", "consistency/baseline/0/held-out", "train/oracle/0/"];
  const selected = experiments.filter(s => key(s.parameters) !== null);
  need(selected.length === 9 && same(selected.map(s => key(s.parameters)).sort(), [...expected].sort()), "Publication assessment requires the exact original nine-stage prefix; downstream/unknown/missing stages reject.");
  const raw = history.serviceRows.filter(r => key(r.request.parameters) !== null);
  need(raw.length === 9 && new Set(raw.map(r => r.attemptId)).size === 9, "Original raw campaign prefix is incomplete or ambiguous.");
  const recorded: { stage: string; createdAt: number; launchedAt: number; sealedAt: number }[] = [];
  for (const s of selected) {
    const ownedAttempts = attempts.filter(a => a.experimentId === s.id);
    need(ownedAttempts.length === 1, "Original prefix contains an ambiguous retry.");
    const a = ownedAttempts[0], ownReceipts = receipts.filter(r => r.attemptId === a.id), ownRaw = raw.filter(r => r.attemptId === a.id);
    need(ownReceipts.length === 1 && ownRaw.length === 1, "Original campaign prefix lacks its unique receipt or raw execution.");
    const r = ownReceipts[0], stage = key(s.parameters)!, originalO0 = stage === "train/oracle/0/";
    need(s.caseId === ORACLE_RECONCILIATION_SCOPE.caseId && a.caseId === s.caseId && r.caseId === s.caseId && r.id === a.id && r.experimentId === s.id && r.specSha256 === s.specSha256, "Original campaign case/spec/attempt/receipt identity differs.");
    need(r.completion === (originalO0 ? "failed" : "complete") && a.status === (originalO0 ? "failed" : "succeeded"), "Original completed predecessor or FAILED O0 state changed.");
    need(same(r.analyzer, s.analyzer) && r.environmentSha256 === s.analyzer.environmentSha256 && same(r.inputs, s.inputs.map(i => i.artifact)), "Original predecessor receipt computational identity differs.");
    const rawRow = ownRaw[0] as unknown as { attemptId: unknown; specSha256: unknown; status: unknown; launchedAt: unknown; request: { attemptId: unknown; specSha256: unknown; analyzer: unknown; inputs: unknown; parameters: unknown; resources: unknown }; manifest: { attemptId: unknown; specSha256: unknown; completion: unknown; analyzer: unknown; inputs: unknown; execution: unknown } };
    const request = rawRow.request, manifest = rawRow.manifest, wireInputs = oracleInitWireInputs(s.inputs);
    need(rawRow.attemptId === a.id && rawRow.specSha256 === s.specSha256 && request.attemptId === a.id && request.specSha256 === s.specSha256 && manifest.attemptId === a.id && manifest.specSha256 === s.specSha256, "Original raw request/manifest execution identity differs.");
    need(same(request.analyzer, s.analyzer) && same(request.inputs, wireInputs) && same(request.parameters, s.parameters) && same(request.resources, s.resources) && same(manifest.analyzer, s.analyzer) && same(manifest.inputs, wireInputs), "Original raw request/manifest scientific binding differs.");
    need(rawRow.status === "succeeded" && manifest.completion === "complete", "Original raw service prefix did not complete.");
    if (!originalO0) need(same(r.execution.service, manifest.execution), "Completed predecessor Service evidence differs from its receipt.");
    need(typeof rawRow.launchedAt === "number" && Number.isFinite(rawRow.launchedAt), "Original service launch timestamp is absent or malformed.");
    const createdAt = Date.parse(a.createdAt), launchedAt = rawRow.launchedAt * 1000, sealedAt = Date.parse(r.sealedAt);
    need(createdAt <= launchedAt && launchedAt <= sealedAt, "Recorded launch falls outside original attempt/seal chronology.");
    recorded.push({ stage, createdAt, launchedAt, sealedAt });
  }
  // These are joins/order checks on the retained local controller timestamps,
  // not independent clock attestation or a reconstruction of discarded events.
  const ordered = expected.map(stage => recorded.find(r => r.stage === stage)!);
  for (let i = 1; i < ordered.length; i++) need(ordered[i - 1].sealedAt <= ordered[i].createdAt && ordered[i - 1].launchedAt < ordered[i].launchedAt, "Recorded original campaign order differs from the frozen prefix.");
}

/** Read-only assessment of the original failed execution. No store mutation,
 * authority creation, receipt construction, adoption or admission is reachable. */
export async function assessOracleExecutionReconciliation(input: OracleReadOnlyAssessmentEvidence, deps: OracleReadOnlyAssessmentDependencies) {
  const checks: OracleAssessmentCheck[] = [];
  const check = async (name: string, fn: () => void | Promise<void>) => {
    try { await fn(); checks.push({ name, status: "PASS", reason: "Verified against exact retained identities and bytes." }); return true; }
    catch (error) { checks.push({ name, status: error instanceof OracleEvidenceUnavailable || (error as NodeJS.ErrnoException)?.code === "ENOENT" ? "UNKNOWN" : "FAIL", reason: error instanceof Error ? error.message : String(error) }); return false; }
  };
  // Failure evidence is deliberately assessed even when an independent numerical
  // obligation fails; the report preserves both facts instead of choosing a story.
  const failure = assessOracleFailureEvidence(input.failure);
  checks.push({ name: "failure-boundary", status: failure.status, reason: failure.rejection ?? (failure.missing.join("; ") || failure.classification) });
  const spec = parseExperimentSpec(input.spec), receipt = parseForensicReceipt(input.receipt), attempt = parseExperimentAttempt(input.attempt);
  const catalog = await deps.captureCatalog();
  const capturedJson = async (ref: OracleProofRef) => { const bytes = await deps.readProof(ref); checked(bytes, ref); return JSON.parse(Buffer.from(bytes).toString("utf8")); };
  let registry: ReturnType<typeof parseOracleInitRegistry> | null = null;
  let manifest: Manifest | null = null;
  let supplementSha256: string | null = null;
  await check("original-authority", () => {
    need(receipt.receiptSha256 === catalog.originalReceiptSha256 && spec.specSha256 === catalog.originalSpecSha256 && attempt.id === catalog.originalAttemptId, "Original subject differs from the trusted evidence catalog.");
    need(spec.caseId === ORACLE_RECONCILIATION_SCOPE.caseId && receipt.completion === "failed" && attempt.status === "failed" && receipt.attemptId === attempt.id && receipt.id === attempt.id && attempt.experimentId === spec.id && attempt.caseId === spec.caseId, "Original FAILED outcome or execution joins differ.");
    manifest = parseForensicResultManifest(input.manifest, spec, attempt.id);
    registry = validateOracleInitExecutionAuthority(manifest.execution, spec, oracleInitWireInputs(spec.inputs));
    need(registry && same(registry, parseOracleInitRegistry(input.registry)), "Original execution authority differs from captured registry.");
    need(registry.admission.executionGenerationId === ORACLE_RECONCILIATION_SCOPE.executionGenerationId && registry.admission.freezeSha256 === ORACLE_RECONCILIATION_SCOPE.freezeSha256, "Original generation/freeze is outside this reconciliation policy.");
    const b = spec.parameters.oracleInit as ForensicJsonObject;
    need(b.stage === "train" && b.arm === "oracle" && b.repeatIndex === 0 && b.experimentId === ORACLE_RECONCILIATION_SCOPE.scientificExperimentId, "Reconciliation is restricted to original O0 training.");
  });
  await check("source-closure", async () => {
    available(registry, "No verified original freeze is available.");
    need(forensicByteHash(input.freezeBytes) === ORACLE_RECONCILIATION_SCOPE.freezeSha256 && same(JSON.parse(Buffer.from(input.freezeBytes).toString("utf8")), registry.freeze), "Original scientific freeze bytes changed.");
    const supplement = parseOracleControlPlaneSupplement(input.supplement);
    need(supplement.supplementSha256 === input.expectedSupplementSha256 && supplement.freezeSha256 === registry.admission.freezeSha256, "Control-plane supplement identity differs.");
    const sourceInventory = (registry.freeze.buildManifest as ForensicJsonObject).executionBinding as ForensicJsonObject;
    verifyOracleOriginalControlPlanePins(sourceInventory.cockpitSources as unknown as OracleSourceRef[], supplement.originalSourcePins);
    const inventoryRef = sourceInventory.sourceInventory as unknown as OracleSourceRef;
    const inventoryBytes = await deps.readSource(inventoryRef); checked(inventoryBytes, inventoryRef);
    const descriptor = registry.descriptor as unknown as Record<string, OracleSourceRef | readonly OracleSourceRef[]>;
    const capsuleSources = ["oracle", "bootstrap", "freeze", "trainingProjection", "stageProjection", "geometryProjection", "diagnosticExtension"].map(k => ({ ...(descriptor[k] as OracleSourceRef), path: `capsule/${k}` }));
    (descriptor.inputs as readonly OracleSourceRef[]).forEach((s, i) => capsuleSources.push({ ...s, path: `capsule/inputs/${String(i).padStart(2, "0")}` }));
    verifyOracleScientificInventory(registry.freeze, JSON.parse(Buffer.from(inventoryBytes).toString("utf8")), input.scientificSources, capsuleSources);
    for (const ref of [...supplement.currentSources, ...supplement.verifierSources, ...supplement.harnessSources, ...input.scientificSources]) checked(await deps.readSource(ref), ref);
    for (const ref of [supplement.authorization, supplement.preservationProof, input.historyCapture]) checked(await deps.readProof(ref), ref);
    supplementSha256 = supplement.supplementSha256;
  });
  await check("computation-complete", async () => {
    verifyOracleCapturedValue(await deps.readProof(catalog.rawService), catalog.rawService, input.rawService);
    const raw = input.rawService, request = raw.request;
    need(raw.status === "succeeded" && raw.attemptId === attempt.id && raw.specSha256 === spec.specSha256 && same(raw.manifest, input.manifest) && input.manifest.completion === "complete", "Raw service does not prove completion of this exact original computation.");
    need(request.attemptId === attempt.id && request.specSha256 === spec.specSha256 && same(request.analyzer, spec.analyzer) && same(request.inputs, oracleInitWireInputs(spec.inputs)) && same(request.parameters, spec.parameters) && same(request.resources, spec.resources), "Raw executed request differs from original scientific specification.");
  });
  await check("exact-inputs", async () => {
    const captured = await capturedJson(catalog.caseSnapshot);
    need(same(captured.experiments.find((s: ExperimentSpec) => s.id === spec.id), spec) && same(captured.attempts.find((a: { id: string }) => a.id === attempt.id), attempt) && same(captured.receipts.find((r: { id: string }) => r.id === receipt.id), receipt), "Original records differ from the captured case.");
    need(same(captured.derivations, input.derivations), "Derivation membership differs from the complete case capture.");
    for (const i of spec.inputs) checked(await deps.oracleInputs.readBytes(i.artifact), i.artifact);
  });
  let outputSet: Awaited<ReturnType<typeof verifyOracleReconciliationOutputSet>> | null = null;
  await check("exact-outputs", async () => { outputSet = await verifyOracleReconciliationOutputSet(input, deps); });
  const numericalOkay = await check("finite-state", async () => {
    available(registry, "Numerical verification requires valid original authority."); available(manifest, "Numerical verification requires the original manifest."); available(outputSet, "Numerical verification requires the complete exact output set.");
    // Reuse the unchanged full initializer/history/checkpoint/Adam/RNG/1000-step
    // tensor checks. JSON is decoded from the same checksum-verified byte reader.
    const readBytes: OracleInitDependencies["readBytes"] = async (artifact, maximum) => {
      const bytes = await deps.oracleInputs.readBytes(artifact, maximum); checked(bytes, artifact); return bytes;
    };
    await validateOracleInitOutputs(spec, attempt.id, receipt.outputs, registry, { ...deps.oracleInputs, readBytes,
      readJson: async (artifact, maximum) => JSON.parse((await readBytes(artifact, maximum)).toString("utf8")) });
  });
  let priorGates: OracleProofRef | null = null;
  await check("preflight-dependencies", async () => {
    available(registry, "Original campaign authority is unavailable.");
    const captured = await capturedJson(catalog.caseSnapshot);
    verifyOracleOriginalCampaignPrefix(captured, input.history, String(registry.admission.freezeSha256));
    await oracleInitPreflightEvidence(spec.caseId, registry, deps.oracleInputs);
    need(numericalOkay, "Original numerical initializer/preflight equality did not pass.");
    available(deps.validateApplicablePriorGates, "Already-due B0/C0 comparison proof is unavailable.");
    priorGates = parseOracleReconciliationProofRef(await deps.validateApplicablePriorGates(spec, registry));
    checked(await deps.readProof(priorGates), priorGates);
  });
  const runtimeOkay = await check("candidate-runtime", async () => {
    available(manifest, "Runtime verification requires the original manifest."); available(outputSet, "Runtime verification requires the complete exact output set.");
    await deps.validateCandidateRuntime(manifest.execution, receipt.outputs, manifest, spec);
  });
  checks.push({ name: "resource-compliance", status: runtimeOkay ? "PASS" : "UNKNOWN", reason: runtimeOkay ? "Original candidate-runtime validator accepted original resource, wait, settlement and isolation evidence." : "Resource validity is not established by unavailable/failed runtime proof." });
  let conflict = { status: "UNKNOWN", conflicts: [] as string[], missing: ["history-capture-unavailable"], historySha256: forensicHash(input.history), scope: "No conflict claim without the complete captured history." };
  await check("no-conflict", async () => {
    need(same(input.historyCapture, catalog.history), "History reference differs from the independently selected capture.");
    verifyOracleCapturedValue(await deps.readProof(catalog.history), catalog.history, input.history);
    conflict = inspectOracleReconciliationConflicts({ caseId: spec.caseId, trainingSpecId: spec.id,
      scientificExperimentId: ORACLE_RECONCILIATION_SCOPE.scientificExperimentId, originalAttemptId: attempt.id }, input.history);
  });
  const conflictCheck = checks.findIndex(c => c.name === "no-conflict");
  if (checks[conflictCheck].status === "PASS") checks[conflictCheck] = { name: "no-conflict", status: conflict.status as OracleAssessmentCheck["status"], reason: [...conflict.conflicts, ...conflict.missing].join("; ") || conflict.scope };
  // A well-shaped observation is not proof of this execution. Its bytes must be
  // in the independently selected capture and its identities join the originals.
  try {
    verifyOracleCapturedValue(await deps.readProof(catalog.failure), catalog.failure, input.failure);
    need(input.failure.originalReason === receipt.execution.detail, "Failure reason differs from the original receipt.");
    const observation = (input.failure.originalException ?? input.failure.contemporaneousBoundary) as Record<string, unknown> | null;
    if (observation) {
      const verifiedOutputSet = outputSet as Awaited<ReturnType<typeof verifyOracleReconciliationOutputSet>> | null;
      const historyOutput = verifiedOutputSet?.inventory.find(o => o.basename === "training-history.json");
      need(observation.attemptId === attempt.id && observation.payloadSha256 === historyOutput?.artifact.sha256, "Failure observation belongs to another execution or payload.");
      const rawTerminal = input.rawService as unknown as { gpuScope?: { terminalExecution?: { exit?: { observedAt?: number } } } };
      verifyOracleFailureInterval(observation, rawTerminal.gpuScope?.terminalExecution?.exit?.observedAt, input.derivations, attempt.id, receipt.sealedAt);
      const sourceMap = input.failure.historicalSourceMapping as Record<string, unknown> | null;
      const application = receipt.execution.application as ForensicJsonObject | undefined;
      need(sourceMap && sourceMap.buildSha256 === application?.buildSha, "Failure source mapping differs from the recorded application build.");
      available(catalog.historicalSourceMapping, "Contemporaneous build-to-source evidence is unavailable.");
      need(sourceMap.mappingEvidenceSha256 === catalog.historicalSourceMapping.sha256, "Source mapping reference differs from the selected historical proof.");
      const mapping = await capturedJson(catalog.historicalSourceMapping);
      need(mapping.schema === "forensic-consumer-build-source-map/v1" && ["buildSha256", "writerSha256", "originalReaderSha256", "correctedReaderSha256"].every(k => mapping[k] === sourceMap[k]), "Historical source-map proof does not bind these build/reader/writer identities.");
      const originalRegistry = registry as ReturnType<typeof parseOracleInitRegistry> | null;
      available(originalRegistry, "Original source closure is unavailable.");
      const executionBinding = (originalRegistry.freeze.buildManifest as ForensicJsonObject).executionBinding as ForensicJsonObject;
      const oldSources = executionBinding.cockpitSources as unknown as OracleSourceRef[];
      const oldReader = oldSources.find(s => s.path.endsWith("/oracle-init-results.ts"));
      const supplement = parseOracleControlPlaneSupplement(input.supplement);
      need(sourceMap.originalReaderSha256 === oldReader?.sha256 && sourceMap.writerSha256 === (originalRegistry.freeze.sourcePins as ForensicJsonObject)["spatial_oracle_init.py"] && supplement.currentSources.some(s => s.path.endsWith("/oracle-init-results.ts") && s.sha256 === sourceMap.correctedReaderSha256), "Failure source versions differ from original and supplemented closures.");
    }
  } catch (error) {
    checks[0] = { name: "failure-boundary", status: error instanceof OracleEvidenceUnavailable || (error as NodeJS.ErrnoException)?.code === "ENOENT" ? "UNKNOWN" : "FAIL", reason: error instanceof Error ? error.message : String(error) };
  }
  const inputIdentity = { specSha256: spec.specSha256, receiptSha256: receipt.receiptSha256,
    manifestSha256: forensicHash(input.manifest), rawServiceSha256: forensicHash(input.rawService),
    supplementSha256: input.expectedSupplementSha256, scientificSourcesSha256: forensicHash(input.scientificSources),
    historySha256: conflict.historySha256, failureEvidenceSha256: failure.evidenceSha256,
    priorGatesSha256: (priorGates as OracleProofRef | null)?.sha256 ?? null };
  return { schema: "forensic-oracle-reconciliation-assessment/v1", assessment: classifyOracleReconciliationChecks(checks),
    candidateSha256: forensicHash({ schema: "forensic-oracle-reconciliation-assessment-candidate/v1", ...inputIdentity }),
    originalReceiptCompletion: "failed", authorityPublished: false, downstreamAuthorized: false,
    scientificVerdict: "UNRESOLVED", checks, failure, conflict, outputSet, supplementSha256, inputIdentity,
    limitations: ["Assessment only; no execution authority.", "O1 repeatability and oracle held-out science remain NOT_TESTED.", "Local retained evidence; no external attestation."] };
}
