import "server-only";
import { AUDIO_INSPECTION_POLICY, AUDIO_INSPECTION_LIMITS, parseAudioInspectionParameters } from "./audio-types";
import { AUDIO_NAVIGATION_POLICY, AUDIO_NAVIGATION_LIMITS, parseAudioNavigationParameters } from "./audio-navigation-types";
import { AUDIO_WINDOW_LIMITS, AUDIO_WINDOW_POLICY, parseAudioWindowParameters } from "./audio-window-types";
import { VIDEO_WINDOW_LIMITS, VIDEO_WINDOW_POLICY, parseVideoWindowParameters } from "./video-window-types";
import { CAPTURE_RESIDUAL_POLICY, CAPTURE_RESIDUAL_LIMITS, parseCaptureResidualPolicy } from "./capture-residual-types";
import { VISUAL_CONTINUITY_POLICY, VISUAL_CONTINUITY_LIMITS, parseVisualContinuityPolicy } from "./visual-continuity-types";
import { VIDEO_INSPECTION_LIMITS, VIDEO_INSPECTION_POLICY, parseVideoInspectionParameters } from "./video-inspection-types";
import { VIDEO_NAVIGATION_LIMITS, parseVideoNavigationParameters } from "./video-navigation-types";
import { VIDEO_TIMING_LIMITS, VIDEO_TIMING_POLICY, parseVideoTimingParameters } from "./video-timing-types";
import { PIXEL_DOMAIN_LIMITS, PIXEL_DOMAIN_POLICY, parsePixelDomainParameters } from "./pixel-types";
import { callForensicService } from "./service-client";
import { ForensicError, forensicRecord, parseAnalyzerRevision, type AnalyzerRevision, type ForensicJsonObject, type ForensicResourceLimits } from "./contracts";
import { canonicalForensicJson } from "./canonical";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { GEOMETRY_ANALYZERS, INCREMENTAL_THREADS, isGeometryAnalyzer, parseGeometryParameters } from "./geometry-parameters";
import { PHOTO_NORMALIZATION_LIMITS, PHOTO_NORMALIZATION_POLICY, PhotoPolicyError, parsePhotoNormalizationParameters } from "./photo-normalization-types";
import { SPATIAL_ANALYZERS, isSpatialAnalyzer, parseSpatialParameters, spatialDefaultParameters } from "./spatial-parameters";
import { FORENSIC_GPU_PROFILE, isForensicGpuAnalyzer } from "./gpu-profile";
import { parseD1cRegistry, type D1cRegistry } from "./d1c-admission-server";
import { parseD3Registry, type D3Registry } from "./d3-admission-server";
import { parseCapacityRegistry, type CapacityRegistry } from "./capacity-admission-server";
import { parseTopologyRegistry, type TopologyRegistry } from "./topology-admission-server";
import { parseOracleInitRegistry, type OracleInitRegistry } from "./oracle-init-admission-server";
import { oracleInitTrainingPolicy } from "./oracle-init-inputs";
import { parseOracleScaleRegistry, type OracleScaleRegistry } from "./oracle-scale-admission-server";
import { oracleScaleTrainingPolicy } from "./oracle-scale-inputs";
import { parseOracleOrientRegistry, type OracleOrientRegistry } from "./oracle-orient-admission-server";
import { oracleOrientTrainingPolicy } from "./oracle-orient-inputs";
import { DEFAULT_RECONSTRUCTION_CONFIG_ID, DEFAULT_RECONSTRUCTION_CRITERIA_ID, LOCALIZE_METHOD, LOCALIZE_RESOURCES, RECONSTRUCTION_RESOURCES, parseLocalizeParameters, parseReconstructionParameters, registeredReconstructionParameters } from "./reconstruction-parameters";
import { DEFAULT_LEARNED_GEOMETRY_CONFIG_ID, LEARNED_GEOMETRY_RESOURCES, parseLearnedGeometryParameters, registeredLearnedGeometryParameters } from "./learned-geometry-parameters";

export const FORENSIC_ANALYZER_IDS = ["container", "metadata", "c2pa", "native-frames", "image-measurements", "jpeg-structure", "pixel-domain", "video-timing", "video-inspection", "video-navigation", "visual-continuity", "capture-residual", "audio-inspection", "audio-navigation", "audio-window-inspection", "video-window-inspection", "photo-normalization", ...GEOMETRY_ANALYZERS, ...SPATIAL_ANALYZERS, "spatial-runtime-probe", "scene-geometry-localize", "gaussian-reconstruction", "learned-geometry"] as const;
export type ForensicAnalyzerId = (typeof FORENSIC_ANALYZER_IDS)[number] | "oracle-init-validate" | "oracle-scale-validate" | "oracle-orient-validate";
/** Fresh execution requires the installed current revision. Historical receipt
 * readers retain their own versioned contracts independently of discovery. */
export function forensicAnalyzerVersion(id: ForensicAnalyzerId): "1" | "2" { return id === "metadata" || id === "container" || id === "audio-inspection" ? "2" : "1"; }
export const FORENSIC_ANALYZER_CAPABILITIES = Object.freeze({ maxInputBytes: 1073741824, maxPixels: 16777216, maxDecodedFrames: 256, maxDurationSeconds: 60, maxOutputs: 64, maxOutputBytes: 268435456, maxTasks: 32 });
export function forensicAnalyzerCapabilities(id: ForensicAnalyzerId): { readonly [Key in keyof typeof FORENSIC_ANALYZER_CAPABILITIES]: number } {
  if (id === "audio-navigation") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: AUDIO_NAVIGATION_LIMITS.maxInputBytes, maxDecodedFrames: AUDIO_NAVIGATION_LIMITS.maxNativeFrames, maxDurationSeconds: AUDIO_NAVIGATION_LIMITS.maxOccupiedSeconds };
  if (id === "video-navigation") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: VIDEO_NAVIGATION_LIMITS.maxInputBytes, maxPixels: VIDEO_NAVIGATION_LIMITS.maxPixels, maxDecodedFrames: VIDEO_NAVIGATION_LIMITS.maxFrames, maxDurationSeconds: VIDEO_NAVIGATION_LIMITS.maxObservedSpanSeconds };
  if (id === "audio-inspection") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: AUDIO_INSPECTION_LIMITS.maxInputBytes, maxDecodedFrames: AUDIO_INSPECTION_LIMITS.maxNativeFrameRecords };
  if (id === "audio-window-inspection") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: AUDIO_WINDOW_LIMITS.maxInputBytes, maxDecodedFrames: AUDIO_WINDOW_LIMITS.maxCensusFrames, maxDurationSeconds: AUDIO_WINDOW_LIMITS.maxDecodedSampleFrames / 48000 };
  if (id === "video-window-inspection") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: VIDEO_WINDOW_LIMITS.maxInputBytes, maxPixels: VIDEO_WINDOW_LIMITS.maxPixels, maxDecodedFrames: VIDEO_WINDOW_LIMITS.maxDecodedOrdinal + 1 };
  if (id === "capture-residual") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: CAPTURE_RESIDUAL_LIMITS.maxInputClosureBytes, maxPixels: CAPTURE_RESIDUAL_LIMITS.maxPixels, maxDecodedFrames: 2 };
  if (id === "visual-continuity") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: 268435456, maxPixels: VISUAL_CONTINUITY_LIMITS.maxPixels, maxDecodedFrames: 16 };
  if (id === "video-inspection") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: VIDEO_INSPECTION_LIMITS.maxInputBytes, maxPixels: VIDEO_INSPECTION_LIMITS.maxPixels, maxDecodedFrames: 16 };
  if (id === "video-timing") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: VIDEO_TIMING_LIMITS.maxInputBytes, maxPixels: VIDEO_TIMING_LIMITS.maxPixels, maxDecodedFrames: 32 };
  if (id === "pixel-domain") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: PIXEL_DOMAIN_LIMITS.maxInputBytes, maxPixels: PIXEL_DOMAIN_LIMITS.maxPixels };
  if (id === "jpeg-structure") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: 32 * 1024 ** 2 };
  if (id === "photo-normalization") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxInputBytes: PHOTO_NORMALIZATION_LIMITS.maxInputBytes, maxPixels: PHOTO_NORMALIZATION_LIMITS.maxPixels, maxDecodedFrames: 1 };
  // The governed reconstruction's outputs (a lossless Gaussian export of up to 512 MiB) are bounded by its 1 GiB scratch.
  if (id === "gaussian-reconstruction") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxTasks: FORENSIC_GPU_PROFILE.maxTasks, maxOutputBytes: RECONSTRUCTION_RESOURCES.scratchBytes };
  if (id === "learned-geometry") return { ...FORENSIC_ANALYZER_CAPABILITIES, maxTasks: LEARNED_GEOMETRY_RESOURCES.gpuProfile.maxTasks, maxOutputBytes: LEARNED_GEOMETRY_RESOURCES.scratchBytes };
  return isForensicGpuAnalyzer(id) ? { ...FORENSIC_ANALYZER_CAPABILITIES, maxTasks: FORENSIC_GPU_PROFILE.maxTasks } : FORENSIC_ANALYZER_CAPABILITIES;
}
const DESCRIPTIONS: Record<ForensicAnalyzerId, readonly [string, string]> = {
  "audio-navigation": ["Audio playback & navigation", "Bounded native PCM WAVE playback, channel envelope, display-only spectrogram and exact later sample-window observations. Occupied sample time, source timestamps and UNKNOWN capture time remain distinct; no editing, speaker or authenticity verdict."],
  "video-navigation": ["Video playback & navigation", "Bounded whole-selected-stream overview and governed visual playback. Display clocks and provisional frame enumeration remain separate from independently verified F7.2 native windows; no authenticity or manipulation verdict."],
  "audio-inspection": ["Audio inspection", "CPU-only bounded native PCM observations, channel-aware sample coverage and separately identified WAV playback. Digital endpoints, silence, levels, steps and media timestamps do not establish editing, speaker identity or authenticity."],
  "audio-window-inspection": ["Exact late audio window", "CPU-only exact decoder-output sample windows anywhere in a PCM RIFF/WAVE stream, beyond the 60-second audio-inspection prefix. Two decodes from source start, no seeking; codecs with decoder delay or padding are refused. No editing, speaker or authenticity verdict."],
  "video-window-inspection": ["Exact long-video window", "CPU-only exact decoder-output frame windows beyond the video-inspection reach (ordinal 8,191), to ordinal 65,535. Three decodes from source start, no seeking; each retained frame is tied to its ordinal by a reproduced census. No editing, manipulation or authenticity verdict."],
  "capture-residual": ["Capture residual comparison", "CPU-only fixed spatial-residual covariance and paired-difference energy from two sealed native JPEG components. NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING. No sensor attribution or authenticity inference."],
  "visual-continuity": ["Visual Continuity Measurements", "CPU-only exact adjacent native-component code-value differences from one sealed video-inspection receipt. Measurements do not establish editing, deleted frames, AI generation, camera reconstruction or authenticity."],
  "oracle-init-validate": ["Validate oracle initialization", "ORACLE / PRIVILEGED DIAGNOSTIC: bounded CPU validation for the exactly admitted synthetic fixture; no training or production initialization authority."],
  "oracle-scale-validate": ["Validate oracle scale compensation", "ORACLE / PRIVILEGED DIAGNOSTIC: bounded CPU validation for depth-ratio initial scale compensation on sealed oracle centers; no training or production initialization authority."],
  "oracle-orient-validate": ["Validate oracle surface-normal orientation", "ORACLE / PRIVILEGED DIAGNOSTIC: bounded CPU validation for surface-normal initial orientation on sealed oracle centers with unchanged C0 scales; no training or production initialization authority."],
  container: ["Container inspection", "Recorded container, stream and packet facts; encoder metadata does not establish provenance."],
  metadata: ["Metadata inspection", "Raw and normalized metadata. Missing metadata is not a synthetic-media finding."],
  c2pa: ["Content Credentials", "Separate offline binding, signature and trust observations; unavailable network evidence stays unknown."],
  "native-frames": ["Native frame extraction", "Bounded native decoded frames with stream, ordinal and rational timestamp provenance."],
  "image-measurements": ["Frame measurements", "Bounded image statistics with explicit native and display conversion identities."],
  "video-inspection": ["Video Timeline / Frame Inspection", "CPU-only later bounded video windows, exact native-frame identity, separate display stills and available source-relative timing. Partial inspection does not verify the whole recording or identify manipulation."],
  "video-timing": ["Video Timing / Cadence", "CPU-only exact available PTS, rational cadence and byte-identical native frame observations in one bounded stream interval. Irregular timing and repeated content do not establish manipulation."],
  "pixel-domain": ["Pixel structure / resampling", "CPU-only native-component difference energy and directional spatial autocorrelation. Descriptive measurements do not establish resampling, interpolation kernel or manipulation."],
  "jpeg-structure": ["JPEG compression / structure", "CPU-only compressed-domain JPEG syntax, quantization and coding declarations. Descriptive observations do not establish editing, tampering, device identity or AI generation."],
  "frame-selection": ["Select geometry frames", "Deterministic selection from sealed native measurements; every exclusion retains its reason."],
  "scene-geometry": ["Static scene geometry", "Reference cameras, sparse geometry and competing model tests with bounded sensitivity checks."],
  "scene-geometry-incremental": ["Incremental scene geometry", "COLMAP incremental mapping over normalized photographs or selected frames: every model kept, separate components never merged, a per-image attempt log and a wide-baseline flag. Development capability; no F5 camera authority."],
  "photo-normalization": ["Normalize photograph", "Decode one acquired still, apply its EXIF orientation and area-resize it to a declared long side. The original stays the evidence; any focal length is a declared metadata prior, not a calibration."],
  "arc-analysis": ["Does it arc?", "Compare straight and circular camera paths, separately from rotation, in relative coordinates."],
  "spatial-dataset": ["Freeze spatial dataset", "Record fixed F4 cameras and a disjoint appearance holdout before optimization."],
  "gaussian-train": ["Fit spatial appearance", "Bounded reference Gaussian fit using only the frozen training subset."],
  "spatial-render": ["Render spatial state", "Render frozen state and explicit target cameras without target pixels."],
  "spatial-evaluate": ["Evaluate spatial prediction", "Compare rendered predictions with held-out pixels; scores do not establish authenticity."],
  "scene-consistency": ["Review scene consistency", "Localized descriptive residuals and recorded limitations, without an authenticity score."],
  "spatial-runtime-probe": ["Qualify spatial GPU runtime", "Explicit qualification workload through the shared worker; no media finding."],
  "scene-geometry-localize": ["Register held-back photographs", "CPU-only registration of held-back normalized photographs against one frozen incremental model, which is never changed. Every query is reported, registered or failed with its reason; registration is not established camera accuracy."],
  "gaussian-reconstruction": ["Reconstruct the scene (research)", "RESEARCH_RECONSTRUCTION, UNQUALIFIED. One governed three-hour GPU run: a Gaussian appearance model trained on the frozen incremental model's registered photographs, then rendered at the held-back photographs' estimated poses. Relative scale; appearance at estimated poses — not camera accuracy."],
  "learned-geometry": ["Estimate cameras and depth (research)", "RESEARCH_RECONSTRUCTION, UNQUALIFIED. One governed DA3-BASE forward pass over 2 to 16 normalized photographs (images only: no pose, depth or calibration). Cameras, depth, confidence and back-projected geometry are kept exactly as the provider writes them. Relative scale; confidence is model output, not physical accuracy."],
};
export interface ForensicAnalyzerStatus {
  readonly id: ForensicAnalyzerId;
  readonly label: string;
  readonly description: string;
  readonly available: boolean;
  readonly reason: string | null;
  readonly defaultParameters: ForensicJsonObject;
  readonly resources: ForensicResourceLimits;
  readonly revision: AnalyzerRevision | null;
  readonly capabilities: ReturnType<typeof forensicAnalyzerCapabilities>;
}
export interface ForensicAnalyzerRegistry {
  readonly analyzers: readonly ForensicAnalyzerStatus[];
  readonly service: { readonly available: boolean; readonly reason: string | null };
  readonly d1c?: D1cRegistry;
  readonly d3?: D3Registry;
  readonly capacity?: CapacityRegistry;
  readonly topology?: TopologyRegistry;
  readonly oracleInit?: OracleInitRegistry;
  readonly oracleScale?: OracleScaleRegistry;
  readonly oracleOrient?: OracleOrientRegistry;
}
export function forensicAnalyzerId(value: unknown): ForensicAnalyzerId {
  if (typeof value !== "string" || value !== "oracle-init-validate" && value !== "oracle-scale-validate" && value !== "oracle-orient-validate" && !(FORENSIC_ANALYZER_IDS as readonly string[]).includes(value)) throw new ForensicError("Unknown forensic analyzer.");
  return value as ForensicAnalyzerId;
}
export function forensicAnalyzerResources(id: ForensicAnalyzerId): ForensicResourceLimits {
  // forensics-server/reconstruction_policy.py GPU_RESOURCES / LOCALIZE_RESOURCES: their own tuples, never a widened one.
  if (id === "gaussian-reconstruction") return { ...RECONSTRUCTION_RESOURCES };
  if (id === "learned-geometry") return { ...LEARNED_GEOMETRY_RESOURCES };
  if (id === "scene-geometry-localize") return { ...LOCALIZE_RESOURCES };
  if (isForensicGpuAnalyzer(id)) return { ramBytes: 17179869184, scratchBytes: 268435456, threads: 2, timeoutSeconds: id === "gaussian-train" ? 1800 : id === "spatial-render" ? 300 : 120, gpu: true, gpuProfile: FORENSIC_GPU_PROFILE };
  // The incremental method declares its own CPU budget (forensics-server/protocol.py INCREMENTAL_THREADS); the service sandbox enforces it.
  if (id === "scene-geometry-incremental") return { ramBytes: 2147483648, scratchBytes: 268435456, threads: INCREMENTAL_THREADS, timeoutSeconds: 1800, gpu: false };
  return { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: id === "scene-geometry" ? 1800 : id === "video-window-inspection" ? 900 : id === "native-frames" || id === "image-measurements" || id === "arc-analysis" || id === "photo-normalization" ? 300 : 120, gpu: false };
}
export function parseForensicAnalyzerParameters(id: ForensicAnalyzerId, value: unknown): ForensicJsonObject {
  if (id === "video-navigation") { try { return parseVideoNavigationParameters(value ?? { version: "video-navigation/v1", streamIndex: 0 }); } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid navigation policy."); } }
  if (id === "audio-navigation") { try { return { ...parseAudioNavigationParameters(value ?? AUDIO_NAVIGATION_POLICY) }; } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid audio navigation policy."); } }
  if (id === "audio-window-inspection") { try { return { ...parseAudioWindowParameters(value ?? AUDIO_WINDOW_POLICY) }; } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid audio window policy."); } }
  if (id === "video-window-inspection") { try { return { ...parseVideoWindowParameters(value ?? VIDEO_WINDOW_POLICY) }; } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid video window policy."); } }
  if (id === "audio-inspection") { try { return parseAudioInspectionParameters(value ?? AUDIO_INSPECTION_POLICY); } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid audio inspection policy."); } }
  if (id === "capture-residual") { try { return parseCaptureResidualPolicy(value ?? CAPTURE_RESIDUAL_POLICY); } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid capture residual policy."); } }
  if (id === "visual-continuity") { try { return parseVisualContinuityPolicy(value ?? VISUAL_CONTINUITY_POLICY); } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid visual continuity policy."); } }
  if (id === "video-inspection") { try { return parseVideoInspectionParameters(value ?? VIDEO_INSPECTION_POLICY); } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid video inspection policy."); } }
  if (id === "video-timing") { try { return parseVideoTimingParameters(value ?? VIDEO_TIMING_POLICY); } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid video timing policy."); } }
  if (id === "pixel-domain") { try { return parsePixelDomainParameters(value ?? PIXEL_DOMAIN_POLICY); } catch (error) { throw new ForensicError(error instanceof Error ? error.message : "Invalid pixel policy."); } }
  if (id === "jpeg-structure") {
    const policy = value === undefined ? { version: "jpeg-structure/v1" } : forensicRecord(value, ["version"], "JPEG inspection policy");
    if (policy.version !== "jpeg-structure/v1") throw new ForensicError("Unknown JPEG inspection policy.");
    return { version: "jpeg-structure/v1" };
  }
  if (id === "oracle-init-validate" || id === "oracle-scale-validate" || id === "oracle-orient-validate") {
    const expected = id === "oracle-orient-validate" ? oracleOrientTrainingPolicy() : id === "oracle-scale-validate" ? oracleScaleTrainingPolicy() : oracleInitTrainingPolicy();
    const policy = parseSpatialParameters("gaussian-train", value ?? expected);
    if (canonicalForensicJson(policy) !== canonicalForensicJson(expected)) throw new ForensicError("Oracle CPU validation requires the unchanged fixed4096 training recipe.");
    return policy;
  }
  if (isSpatialAnalyzer(id)) return parseSpatialParameters(id, value);
  // The listing shows the owner-authorized pair; admission refuses a reconstruction that does not name one explicitly.
  if (id === "gaussian-reconstruction") return parseReconstructionParameters(value ?? registeredReconstructionParameters(DEFAULT_RECONSTRUCTION_CONFIG_ID, DEFAULT_RECONSTRUCTION_CRITERIA_ID));
  // The listing shows the images-only configuration; admission refuses a learned-geometry run that does not name one explicitly.
  if (id === "learned-geometry") return parseLearnedGeometryParameters(value ?? registeredLearnedGeometryParameters(DEFAULT_LEARNED_GEOMETRY_CONFIG_ID));
  if (id === "scene-geometry-localize") return parseLocalizeParameters(value ?? { version: LOCALIZE_METHOD });
  if (id === "spatial-runtime-probe") {
    const policy = value === undefined ? { version: "spatial-runtime-probe/v1" } : forensicRecord(value, ["version"], "Runtime qualification policy");
    if (policy.version !== "spatial-runtime-probe/v1") throw new ForensicError("Unknown runtime qualification version.");
    return { version: "spatial-runtime-probe/v1" };
  }
  if (id === "photo-normalization") { try { return { ...parsePhotoNormalizationParameters(value ?? PHOTO_NORMALIZATION_POLICY) }; } catch (error) { if (error instanceof PhotoPolicyError) throw new ForensicError(`${error.message}`); throw new ForensicError("Invalid photo normalization policy."); } }
  if (isGeometryAnalyzer(id)) return parseGeometryParameters(id, value);
  const defaults: ForensicJsonObject = id === "container" ? { maxPackets: 256 } : id === "native-frames" || id === "image-measurements" ? { streamIndex: 0, frameOrdinals: [0] } : {};
  if (value === undefined) return defaults;
  const r = forensicRecord(value, Object.keys(defaults), "Analyzer parameters");
  if (id === "container") {
    if (!Number.isSafeInteger(r.maxPackets) || Object.is(r.maxPackets, -0) || (r.maxPackets as number) < 1 || (r.maxPackets as number) > 1024) throw new ForensicError("maxPackets must be an integer from 1 to 1024.");
  } else if (id === "native-frames" || id === "image-measurements") {
    if (!Number.isSafeInteger(r.streamIndex) || Object.is(r.streamIndex, -0) || (r.streamIndex as number) < 0 || (r.streamIndex as number) > 31) throw new ForensicError("streamIndex must be an integer from 0 to 31.");
    if (!Array.isArray(r.frameOrdinals) || !r.frameOrdinals.length || r.frameOrdinals.length > 16) throw new ForensicError("Select one to sixteen decoded ordinals.");
    let previous = -1;
    for (const ordinal of r.frameOrdinals) {
      if (!Number.isSafeInteger(ordinal) || Object.is(ordinal, -0) || ordinal <= previous || ordinal > 255) throw new ForensicError("Frame ordinals must be sorted distinct integers from 0 to 255.");
      previous = ordinal;
    }
  }
  return structuredClone(r) as ForensicJsonObject;
}
function base(id: ForensicAnalyzerId): Omit<ForensicAnalyzerStatus, "available" | "reason" | "revision"> {
  const experimental = isSpatialAnalyzer(id) || id === "spatial-runtime-probe" || id.startsWith("oracle-");
  const description = `${experimental ? "F5 experimental / unqualified. Runtime availability does not establish scientific qualification. " : ""}${DESCRIPTIONS[id][1]}`;
  return { id, label: DESCRIPTIONS[id][0], description, defaultParameters: isSpatialAnalyzer(id) ? spatialDefaultParameters(id) : parseForensicAnalyzerParameters(id, undefined), resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) };
}
/** Service discovery reads actual installed identities. It starts no process,
 * initializes no store and never fills absent hashes with a fabricated pin. */
export async function listForensicAnalyzers(overrides: {
  readonly service?: typeof callForensicService;
  readonly profileId?: () => string;
} = {}): Promise<ForensicAnalyzerRegistry> {
  const unavailable = (reason: string): ForensicAnalyzerRegistry => ({ service: { available: false, reason }, analyzers: FORENSIC_ANALYZER_IDS.map(id => ({ ...base(id), available: false, reason, revision: null })) });
  if ((overrides.profileId ?? (() => currentRuntimePolicy().id))() !== "dgx-spark") return unavailable("Forensic execution is currently scoped to the DGX Spark.");
  try {
    const response = await (overrides.service ?? callForensicService)({ version: 1, action: "registry" });
    const d1cPresent = response !== null && typeof response === "object" && Object.hasOwn(response, "d1c");
    const d3Present = response !== null && typeof response === "object" && Object.hasOwn(response, "d3");
    const capacityPresent = response !== null && typeof response === "object" && Object.hasOwn(response, "capacity");
    const topologyPresent = response !== null && typeof response === "object" && Object.hasOwn(response, "topology");
    const oracleInitPresent = response !== null && typeof response === "object" && Object.hasOwn(response, "oracleInit");
    const oracleScalePresent = response !== null && typeof response === "object" && Object.hasOwn(response, "oracleScale");
    const oracleOrientPresent = response !== null && typeof response === "object" && Object.hasOwn(response, "oracleOrient");
    if ([d1cPresent, d3Present, capacityPresent, topologyPresent, oracleInitPresent, oracleScalePresent, oracleOrientPresent].filter(Boolean).length > 1) throw new Error("Mutually exclusive execution registries.");
    const r = forensicRecord(response, ["protocol", "isolation", "analyzers", ...(d1cPresent ? ["d1c"] : []), ...(d3Present ? ["d3"] : []), ...(capacityPresent ? ["capacity"] : []), ...(topologyPresent ? ["topology"] : []), ...(oracleInitPresent ? ["oracleInit"] : []), ...(oracleScalePresent ? ["oracleScale"] : []), ...(oracleOrientPresent ? ["oracleOrient"] : [])], "Analyzer registry");
    const d1c = d1cPresent ? parseD1cRegistry(r.d1c) : undefined;
    const d3 = d3Present ? parseD3Registry(r.d3) : undefined;
    const capacity = capacityPresent ? parseCapacityRegistry(r.capacity) : undefined;
    const topology = topologyPresent ? parseTopologyRegistry(r.topology) : undefined;
    const oracleInit = oracleInitPresent ? parseOracleInitRegistry(r.oracleInit) : undefined;
    const oracleScale = oracleScalePresent ? parseOracleScaleRegistry(r.oracleScale) : undefined;
    const oracleOrient = oracleOrientPresent ? parseOracleOrientRegistry(r.oracleOrient) : undefined;
    const ids: readonly ForensicAnalyzerId[] = oracleOrient ? [...FORENSIC_ANALYZER_IDS, "oracle-orient-validate"] : oracleScale ? [...FORENSIC_ANALYZER_IDS, "oracle-scale-validate"] : oracleInit ? [...FORENSIC_ANALYZER_IDS, "oracle-init-validate"] : FORENSIC_ANALYZER_IDS;
    if (r.protocol !== "forensics-service/v1") throw new Error("Unsupported service.");
    const isolation = forensicRecord(r.isolation, ["available", "reason", "implementation"], "Analyzer isolation");
    if (isolation.implementation !== "landlock-seccomp-cgroup/v1") throw new Error("Unrecognized isolation owner.");
    if (isolation.available !== true) return unavailable("The forensic service has not proved its required isolation on this host.");
    if (isolation.reason !== null || !Array.isArray(r.analyzers)) throw new Error("Invalid service registry.");
    // Research replay is a separate opt-in capability, never an ordinary case
    // analyzer or a change to the F1–F4 declaration set. Validate its optional
    // declaration before excluding it from this legacy case registry.
    const research = r.analyzers.filter(entry => entry && typeof entry === "object" && (entry as Record<string, unknown>).id === "research-scene-render");
    if (research.length > 1) throw new Error("Duplicate research renderer.");
    for (const entry of research) {
      const a = forensicRecord(entry, ["id", "version", "implementationSha256", "environmentSha256", "available", "reason", "resources", "capabilities", "researchSceneAdmission"], "Research renderer declaration");
      if (a.version !== "1" || typeof a.available !== "boolean"
        || canonicalForensicJson(a.resources) !== canonicalForensicJson(forensicAnalyzerResources("spatial-render"))
        || canonicalForensicJson(a.capabilities) !== canonicalForensicJson(forensicAnalyzerCapabilities("spatial-render"))) throw new Error("Research resource contract differs.");
      if (a.available) {
        parseAnalyzerRevision({ id: a.id, version: a.version, implementationSha256: a.implementationSha256, environmentSha256: a.environmentSha256 });
        if (a.reason !== null) throw new Error("Research renderer has a contradictory refusal.");
        const q = a.researchSceneAdmission as Record<string, unknown> | null;
        if (!q || q.schema !== "forensic-research-scene-admission/v1" || q.action !== "research-scene-render" || q.sceneId !== "lego-30k" || q.implementationSha256 !== a.implementationSha256 || q.environmentSha256 !== a.environmentSha256 || q.scientificQualification !== false) throw new Error("Research admission identity differs.");
      } else if (typeof a.reason !== "string" || !a.reason.trim() || a.reason.length > 1000) throw new Error("Unavailable research renderer lacks a reason.");
    }
    const declarations = r.analyzers.filter(entry => !research.includes(entry));
    // A source-only instrument upgrade must not mark the installed service down.
    // New F6/F7 instruments may be absent on an older service. Each missing
    // declaration remains explicitly unavailable without fabricated identities.
    const introduced = ["jpeg-structure", "pixel-domain", "video-timing", "video-inspection", "visual-continuity", "video-navigation", "audio-navigation", "audio-window-inspection", "video-window-inspection", "photo-normalization", "scene-geometry-incremental", "scene-geometry-localize", "gaussian-reconstruction", "learned-geometry"] as const;
    const missing = introduced.filter(id => !declarations.some(entry => entry && typeof entry === "object" && (entry as Record<string, unknown>).id === id));
    if (declarations.length !== ids.length - missing.length) throw new Error("Invalid service registry.");
    const byId = new Map<ForensicAnalyzerId, ForensicAnalyzerStatus>();
    for (const entry of declarations) {
      const a = forensicRecord(entry, ["id", "version", "implementationSha256", "environmentSha256", "available", "reason", "resources", "capabilities"], "Analyzer declaration");
      const id = forensicAnalyzerId(a.id);
      const expectedVersion = forensicAnalyzerVersion(id), legacyContext = expectedVersion === "2" && a.version === "1";
      if (!ids.includes(id) || byId.has(id) || a.version !== expectedVersion && !legacyContext || typeof a.available !== "boolean") throw new Error("Invalid analyzer identity.");
      if (canonicalForensicJson(a.resources) !== canonicalForensicJson(forensicAnalyzerResources(id)) || canonicalForensicJson(a.capabilities) !== canonicalForensicJson(forensicAnalyzerCapabilities(id))) throw new Error("Analyzer resource contract differs.");
      let revision: AnalyzerRevision | null = null;
      if (a.available) {
        if (a.reason !== null) throw new Error("Available analyzer has a refusal reason.");
        revision = parseAnalyzerRevision({ id, version: a.version, implementationSha256: a.implementationSha256, environmentSha256: a.environmentSha256 });
      } else if (typeof a.reason !== "string" || !a.reason.trim() || a.reason.length > 1000) throw new Error("Unavailable analyzer requires a reason.");
      if (a.version !== expectedVersion) {
        byId.set(id, { ...base(id), available: false, reason: `Installed ${id} revision ${a.version} cannot provide the revision ${expectedVersion} ${id === "audio-inspection" ? "encoded-endpoint measurement" : "host-context projection"}. Historical receipts remain available.`, revision: null });
      } else byId.set(id, { ...base(id), available: a.available, reason: a.available ? null : "The analyzer tool or its pinned environment is unavailable; inspect the service qualification report.", revision });
    }
    for (const id of missing) byId.set(id, { ...base(id), available: false,
      reason: `${id === "learned-geometry" ? "Governed learned geometry (DA3-BASE)" : id === "gaussian-reconstruction" ? "Governed photographic reconstruction" : id === "scene-geometry-localize" ? "Held-back photograph registration" : id === "photo-normalization" ? "Photo normalization" : id === "scene-geometry-incremental" ? "Incremental scene geometry" : id === "video-window-inspection" ? "Exact long-video window inspection" : id === "audio-window-inspection" ? "Exact late audio window inspection" : id === "audio-navigation" ? "Audio playback and navigation" : id === "video-navigation" ? "Video playback and navigation" : id === "jpeg-structure" ? "JPEG inspection" : id === "visual-continuity" ? "Visual continuity" : id === "video-inspection" ? "Video inspection" : id === "video-timing" ? "Video timing" : "Pixel inspection"} is not declared by the installed native service. Its pinned analyzer must be installed before execution.`, revision: null });
    return { service: { available: true, reason: null }, analyzers: ids.map(id => byId.get(id)!), ...(d1c ? { d1c } : {}), ...(d3 ? { d3 } : {}), ...(capacity ? { capacity } : {}), ...(topology ? { topology } : {}), ...(oracleInit ? { oracleInit } : {}), ...(oracleScale ? { oracleScale } : {}), ...(oracleOrient ? { oracleOrient } : {}) };
  } catch { return unavailable("The private forensic service is unavailable or its registry failed validation."); }
}
