/**
 * Riemann benchmark instrument (P03-T04..T08): matched arms, the honestly timed runner, trial records with provider
 * and host provenance, statistics, recomputable reports and the research-only reference transforms.
 *
 * This is an INSTRUMENT. Nothing exported here makes a performance claim; reports carry
 * `claims.performance: "none"` and promotion stays disabled until held-out qualification (P03 exit gate).
 */
export { ARTIFACT_FORMATS, ArtifactCheckError, RESEARCH_ENVELOPE_MAGIC, encodeResearchEnvelope, parseResearchEnvelope, verifyArtifact } from "./artifacts.ts";
export type { ArtifactFormat, VerifiedArtifact } from "./artifacts.ts";
export { ARM_THREADS, IO_BOUNDARY, KERNEL_ARM_BUILD_PATH, KERNEL_ARM_KERNEL_ID, createArm, createKernelArm, parseArmId, parseKernelArmId } from "./arms.ts";
export type { ArmContext, ArmDecodeResult, ArmDescriptor, ArmEncodeResult, BenchArm, CountedSampleKernel, MatchedConditions, ParsedArmId, StageStamp } from "./arms.ts";
export { BENCH_MODULE_VERSION, CONTENTION_STATES, TIMING_SCOPE, collectHostFacts, collectProviderIdentity } from "./provenance.ts";
export type { Contention, HostFacts, ProviderIdentity } from "./provenance.ts";
export {
  RECIPE_RULES,
  RECIPE_SCHEMA,
  REPORT_SCHEMA,
  ReportIntegrityError,
  UNAVAILABLE_BASELINES,
  buildReport,
  defaultRecipe,
  plannedKeys,
  recomputeReport,
  verifyReport,
} from "./report.ts";
export type { ArmDerived, BenchReport, BuildReportInput, DerivedMetrics, PairedDerived, ReportPlan, ReportProblem, ReportRecipe } from "./report.ts";
export { ORDER_POLICY, WARMUP_POLICY, runBenchmark } from "./runner.ts";
export type { BenchmarkBudget, BenchmarkConfig, BenchmarkResult } from "./runner.ts";
export { DECIMALS, geometricMean, median, nearestRank, pairedBootstrap, round6 } from "./stats.ts";
export type { BootstrapInterval, PairedObservation } from "./stats.ts";
export { TRIAL_OUTCOMES, TRIAL_SCHEMA, parseTrialsNdjson, trialKey, trialsNdjson, trialsSha256 } from "./trial.ts";
export type { TrialOutcome, TrialPhase, TrialReason, TrialRecord, TrialStage } from "./trial.ts";
export { RESEARCH_TRANSFORM_IDS, SAMPLE_STAGE_VARIANTS, researchTransform } from "./transforms.ts";
export type { ResearchTransform } from "./transforms.ts";
export { ADAPTIVE_HEADER_BYTES, ADAPTIVE_PCM_V1, SelectionBudget, SelectionBudgetError, adaptiveChoice, adaptiveTransform, chooseWithinBudget, installSelectionCompressor, selectPcm } from "./adaptive.ts";
export type { Selection } from "./adaptive.ts";
export { H_CMP_2_ARMS, H_CMP_2_RULE, evaluateHCmp2 } from "./h-cmp-2.ts";
export type { HCmp2Evaluation, HCmp2File } from "./h-cmp-2.ts";
export { H_CMP_3_ARMS, H_CMP_3_KERNEL_ID, H_CMP_3_RULE, evaluateHCmp3 } from "./h-cmp-3.ts";
export type { HCmp3Evaluation, HCmp3LatencyFile, HCmp3Verdict } from "./h-cmp-3.ts";
export { deltaForward, deltaInverse, lift53Forward, lift53Inverse, lift53Level, unlift53Level } from "./lifting.ts";
export {
  MODULAR_BLOCK_FRAMES, MODULAR_HEADER_BYTES, ModularParameterError, applyAffine, assertUnitMatrix, candidateMatrices, determinantParity,
  inverseMatrix, inverseOdd, modularForward, modularInverse, modularSideBytes, unapplyAffine, unitAffine,
} from "./modular.ts";
export type { AffineMap } from "./modular.ts";
export {
  checkSpec, forwardSamples, forwardSamplesReference, installSampleKernel, installedSampleKernel, inverseSamples, inverseSamplesReference, samplesTransform, stagesName,
} from "./sample-transforms.ts";
export type { InterStage, Layout, PipelineStages, Predictor, SampleKernel, SampleSpec } from "./sample-transforms.ts";
export { TransformStreamError, wrap } from "./words.ts";
export type { WordWidth } from "./words.ts";
