/** Browser-safe model of the immersive scene workspace. Every layer, standing,
 * chain step and tier entry is derived from fields the retained scene record
 * actually carries; where the record is silent the answer is "none recorded"
 * or UNKNOWN, never a plausible default. Nothing here renders or fetches. */
import type { ResearchCamera, ResearchCameraMeasurement, ResearchScene, ResearchSplit } from "./research-scene-types";
import { experimentShort, type CameraRecoveryView, type RecoveryArm, type RecoveryCamera } from "./camera-recovery-types";
import { researchImageUrl } from "./research-image-url";

export const LEGO_SCENE_ENDPOINT = "/api/forensics/research-scenes/lego-30k";
export const LEGO_SCENE_ROUTE = "/rnd/forensics/scene/lego-30k";
const LEGO_CHECKPOINT = "ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30";
export const SCENE_SPLITS: readonly ResearchSplit[] = ["train", "validation", "test"];

/** The retained LEGO binding, exactly. A response that differs is refused, not adapted. */
export function parseRetainedLegoScene(data: unknown): ResearchScene {
  const scene = data as ResearchScene;
  if (!scene || scene.schema !== "forensic-research-scene/v1" || scene.id !== "lego-30k" || scene.sourceRole !== "SYNTHETIC_SOURCE"
    || scene.modelRole !== "RESEARCH_RECONSTRUCTION" || scene.qualification !== "UNQUALIFIED" || scene.uncertainty !== "UNKNOWN"
    || scene.checkpoint?.count !== 286285 || scene.checkpoint.shDegree !== 3 || scene.checkpoint.sha256 !== LEGO_CHECKPOINT
    || !Array.isArray(scene.cameras) || scene.cameras.length !== 400) throw new Error("Research scene identity differs from the retained LEGO 30K binding.");
  return scene;
}

export const SCENE_MODES = ["explore", "cameras", "compare", "hypothesis"] as const;
export type SceneMode = typeof SCENE_MODES[number];
export const SCENE_MODE_COPY: Record<SceneMode, { label: string; summary: string }> = {
  explore: { label: "Scene", summary: "Step into the reconstruction and choose what is drawn over it." },
  cameras: { label: "Cameras", summary: "Each source photograph, where its camera stood, and how the reconstruction agrees with it." },
  compare: { label: "Compare", summary: "Two independently recorded states of one scene, side by side." },
  hypothesis: { label: "Hypothesis lab", summary: "Speculation kept apart from evidence." },
};
export function isSceneMode(value: unknown): value is SceneMode { return typeof value === "string" && (SCENE_MODES as readonly string[]).includes(value); }

/** The five standings, in the order evidence weakens. */
export const EVIDENCE_TIERS = [
  { id: "observed", label: "Observed", definition: "Recorded inputs: the source photographs and the camera calibration supplied with them." },
  { id: "reconstructed", label: "Reconstructed", definition: "What the model produced from those inputs. A plausible appearance, not a measured surface." },
  { id: "inferred", label: "Inferred", definition: "Statements computed or concluded from recorded material by an instrument or an investigator." },
  { id: "hypothetical", label: "Hypothetical", definition: "Proposed explanations or completions. Never evidence, and never promoted to an observation." },
  { id: "unknown", label: "Unknown", definition: "What the records do not establish." },
] as const;
export type EvidenceTier = typeof EVIDENCE_TIERS[number]["id"];

export type SceneLayerId = "reconstruction" | "positions" | "frustums" | "path" | "photo" | "recovered" | "residuals" | "sparse" | "annotations" | "groundTruth";
export interface SceneLayer { id: SceneLayerId; label: string; description: string; tier: EvidenceTier; available: boolean; reason: string | null; defaultVisible: boolean }
export type SceneLayerState = Record<SceneLayerId, boolean>;

/** The frame number a camera id carries ("test:r_17" → 17). Absent, not guessed, when the id has another shape. */
export function cameraFrameIndex(camera: Pick<ResearchCamera, "id" | "split">): number | null {
  const match = /^(train|validation|test):r_(0|[1-9]\d{0,3})$/.exec(camera.id);
  return match && match[1] === camera.split ? Number(match[2]) : null;
}

/** Cameras of each split in recorded frame-index order, or null when any id lacks an index. */
export function cameraPaths(scene: Pick<ResearchScene, "cameras">): Record<ResearchSplit, string[]> | null {
  if (scene.cameras.some(camera => cameraFrameIndex(camera) === null)) return null;
  const paths = { train: [], validation: [], test: [] } as Record<ResearchSplit, string[]>;
  for (const split of SCENE_SPLITS) paths[split] = scene.cameras.filter(c => c.split === split)
    .sort((a, b) => cameraFrameIndex(a)! - cameraFrameIndex(b)!).map(c => c.id);
  return paths;
}

const calibrated = (camera: ResearchCamera) => Array.isArray(camera.K) && camera.K.length === 9 && Array.isArray(camera.w2c) && camera.w2c.length === 16
  && [...camera.K, ...camera.w2c].every(Number.isFinite) && camera.width > 0 && camera.height > 0;

/** Where the selected synthetic camera-recovery record (SYN-1 or SYN-1b) stands in this browser. */
export type RecoveryState = { status: "loading" } | { status: "unavailable"; reason: string } | { status: "ready"; view: CameraRecoveryView; arm: RecoveryArm | null };

/** Why a camera-recovery layer cannot be drawn, or null when it can. Failure is stated, never replaced by the oracle. */
export function recoveryUnavailable(recovery: RecoveryState | undefined): string | null {
  if (!recovery || recovery.status === "loading") return "Verifying the synthetic camera-recovery records.";
  if (recovery.status === "unavailable") return recovery.reason;
  const arm = recovery.arm;
  if (!arm) return "No recovery arm is selected.";
  if (arm.completion !== "complete") return `F4 did not complete this arm (${arm.completion}); no camera was recovered.`;
  if (!arm.aligned) return `F4 recovered ${arm.registered} of ${arm.selected} cameras: too few to place them in scene coordinates, so no comparison with the oracle exists.`;
  return null;
}

export function sceneLayers(scene: ResearchScene, selected?: ResearchCamera | null, recovery?: RecoveryState): SceneLayer[] {
  const posed = scene.cameras.length > 0 && scene.cameras.every(calibrated), paths = cameraPaths(scene);
  const noPose = posed ? null : "Some cameras carry no complete calibration, so positions are not drawn.";
  const noRecovery = recoveryUnavailable(recovery), arm = recovery?.status === "ready" ? recovery.arm : null;
  const points = arm?.points?.count ?? 0;
  return [
    { id: "reconstruction", label: "Reconstructed scene", tier: "reconstructed", available: true, reason: null, defaultVisible: true,
      description: `${scene.checkpoint.count.toLocaleString("en-US")} Gaussians at SH degree ${scene.checkpoint.shDegree}, drawn in this browser. An approximate display of the retained model.` },
    { id: "positions", label: "Camera positions", tier: "observed", available: posed, reason: noPose, defaultVisible: false,
      description: "Where each supplied camera stood, coloured by split. Select one to inspect it." },
    { id: "frustums", label: "Camera frustums", tier: "observed", available: posed, reason: noPose, defaultVisible: false,
      description: "Each supplied camera's field of view. Dense; the selected camera is always outlined." },
    { id: "path", label: "Frame-index path", tier: "observed", available: posed && paths !== null,
      reason: !posed ? noPose : paths ? null : "Camera ids carry no frame index, so no order can be drawn.", defaultVisible: false,
      description: "Cameras joined in recorded frame-number order within each split. Frame order is not a recorded capture time or sequence." },
    { id: "photo", label: "Source photograph", tier: "observed", available: !!selected && researchImageUrl(selected.source) !== null,
      reason: !selected ? "Select a camera to place its photograph in its frustum." : researchImageUrl(selected.source) ? null : "This camera's photograph is not available.", defaultVisible: true,
      description: "The selected camera's own photograph, placed in its field of view." },
    { id: "recovered", label: "Image-only recovered cameras", tier: "inferred", available: noRecovery === null, reason: noRecovery, defaultVisible: false,
      description: arm && recovery?.status === "ready" ? `${experimentShort(recovery.view.experimentId)}: where F4 placed ${arm.registered} of the ${arm.selected} supplied photographs from their pixels alone, carried into scene coordinates by one similarity fitted to ${arm.alignmentCameras} cameras. An estimate, not the supplied calibration.` : "" },
    { id: "residuals", label: "Recovery residuals", tier: "inferred", available: noRecovery === null, reason: noRecovery, defaultVisible: false,
      description: "A line from each supplied camera's generator position, used only afterwards as the oracle, to F4's aligned estimate. Supplied photographs F4 did not register are ringed and have no line." },
    { id: "sparse", label: "F4 sparse points", tier: "reconstructed", available: noRecovery === null && points > 0,
      reason: noRecovery ?? (points > 0 ? null : "F4 triangulated no points in this arm."), defaultVisible: false,
      description: `${points.toLocaleString("en-US")} points F4 triangulated from matched features, aligned the same way. Where there are none, the supplied photographs gave F4 no matched support.` },
    { id: "annotations", label: "Recorded annotations", tier: "inferred", available: false, defaultVisible: false,
      reason: "No annotation is recorded for this scene. It is a retained research archive, not part of an investigation case.",
      description: "Investigator marks bound to the scene." },
    { id: "groundTruth", label: "Ground-truth references", tier: "observed", available: false, defaultVisible: false,
      reason: "No independently measured ground truth is recorded. The synthetic source photographs are the only reference: there is no surveyed geometry, scale or camera position.",
      description: "Independently measured geometry or positions." },
  ];
}

export function defaultLayerState(layers: readonly SceneLayer[]): SceneLayerState {
  return Object.fromEntries(layers.map(layer => [layer.id, layer.available && layer.defaultVisible])) as SceneLayerState;
}

export type CameraRole = "included" | "withheld" | "unknown";
export interface CameraStanding {
  role: CameraRole; roleLabel: string; roleDetail: string;
  poseLabel: string; poseDetail: string;
  measurement: ResearchCameraMeasurement | null; retained: string[];
}

/** Whether a photograph fed the reconstruction is read from its split and the
 * archive's held-out declaration. Without that declaration it is UNKNOWN. */
export function cameraStanding(scene: ResearchScene, camera: ResearchCamera): CameraStanding {
  const declared = scene.provenance.heldOutExcludedFromTraining === true;
  const role: CameraRole = camera.split === "train" ? "included" : declared ? "withheld" : "unknown";
  const retained = Object.keys(camera.retained ?? {}).filter(kind => researchImageUrl(camera.retained?.[kind as keyof typeof camera.retained]) !== null).sort();
  return {
    role,
    roleLabel: role === "included" ? "Contributed to the reconstruction" : role === "withheld" ? "Withheld from the reconstruction" : "Contribution UNKNOWN",
    roleDetail: role === "included" ? "A TRAIN view: one of the photographs the model was fitted to."
      : role === "withheld" ? `A ${camera.split.toUpperCase()} view, recorded as excluded from training (${scene.provenance.heldOutPolicy}).`
      : "The archive does not declare whether held-out views were excluded from training.",
    poseLabel: "Supplied calibration",
    poseDetail: "The camera pose came with the synthetic dataset. It was not estimated from the photographs and not physically measured.",
    measurement: camera.measurement ?? null, retained,
  };
}

export type ChainStatus = "recorded" | "none" | "unknown";
export interface ChainStep { id: "photograph" | "camera" | "process" | "result" | "observation" | "finding" | "report"; label: string; status: ChainStatus; tier: EvidenceTier; summary: string; identities: { label: string; value: string }[] }

/** GlassBox for one camera: original photograph → camera → reconstruction → recorded result → observation → finding → report. */
export function sceneEvidenceChain(scene: ResearchScene, camera: ResearchCamera, browserAssetSha256?: string | null): ChainStep[] {
  const standing = cameraStanding(scene, camera), prediction = camera.retained?.prediction;
  const caseless = "This retained research archive is not part of an investigation case, so nothing cites it.";
  const result: ChainStep = prediction || camera.measurement
    ? { id: "result", label: "Recorded result", status: "recorded", tier: "inferred",
        summary: [prediction ? "Retained historical prediction for this view" : null,
          camera.measurement ? `historical appearance measurement: SSIM ${camera.measurement.ssim.toFixed(4)}, PSNR ${camera.measurement.psnrDb.toFixed(2)} dB` : null].filter(Boolean).join("; ") + ".",
        identities: [...(prediction ? [{ label: "Prediction SHA-256", value: prediction.sha256 }] : []), ...(camera.measurement ? [{ label: "Evaluation SHA-256", value: camera.measurement.evaluationSha256 }] : [])] }
    : { id: "result", label: "Recorded result", status: "none", tier: "inferred", summary: "No retained prediction or per-camera measurement exists for this view.", identities: [] };
  return [
    { id: "photograph", label: "Original photograph", status: "recorded", tier: "observed", summary: `${camera.label}, a synthetic source image (${camera.width} × ${camera.height}).`,
      identities: [{ label: "Photograph SHA-256", value: camera.source.sha256 }, { label: "Bytes", value: camera.source.byteLength.toLocaleString("en-US") }] },
    { id: "camera", label: "Camera evidence", status: "recorded", tier: "observed", summary: `${standing.poseLabel}. ${standing.roleLabel}.`,
      identities: [{ label: "Calibration metadata SHA-256", value: camera.metadataSha256 }] },
    { id: "process", label: "Reconstruction process", status: "recorded", tier: "reconstructed",
      summary: `Gaussian reconstruction to iteration ${scene.checkpoint.step.toLocaleString("en-US")} from the TRAIN views; no execution receipt was recorded for it.`,
      identities: [{ label: "Checkpoint SHA-256", value: scene.checkpoint.sha256 }, { label: "Configuration SHA-256", value: scene.configuration.sha256 },
        { label: "Binding SHA-256", value: scene.provenance.bindingSha256 }, ...(browserAssetSha256 ? [{ label: "Browser asset SHA-256 (verified here)", value: browserAssetSha256 }] : [])] },
    result,
    { id: "observation", label: "Investigator observation", status: "none", tier: "inferred", summary: caseless, identities: [] },
    { id: "finding", label: "Finding", status: "none", tier: "inferred", summary: "No finding cites this view.", identities: [] },
    { id: "report", label: "Report", status: "none", tier: "inferred", summary: "No report includes this view.", identities: [] },
  ];
}

export interface TierEntry { label: string; detail: string }
/** What this scene holds at each standing. Empty tiers stay empty. */
export function sceneTierInventory(scene: ResearchScene, recovery?: RecoveryState): Record<EvidenceTier, TierEntry[]> {
  const count = (split: ResearchSplit) => scene.cameras.filter(c => c.split === split).length;
  const predictions = scene.cameras.filter(c => researchImageUrl(c.retained?.prediction)).length, measured = scene.cameras.filter(c => c.measurement).length;
  const arm = recovery?.status === "ready" ? recovery.arm : null, syn1 = arm && arm.completion === "complete", short = recovery?.status === "ready" ? experimentShort(recovery.view.experimentId) : "";
  return {
    observed: [
      { label: `${scene.cameras.length} source photographs`, detail: `Synthetic renders: ${count("train")} TRAIN, ${count("validation")} VALIDATION, ${count("test")} TEST.` },
      { label: `${scene.cameras.length} supplied camera calibrations`, detail: "Delivered with the dataset; not estimated and not surveyed." },
    ],
    reconstructed: [
      { label: "Gaussian radiance scene", detail: `${scene.checkpoint.count.toLocaleString("en-US")} Gaussians, SH degree ${scene.checkpoint.shDegree}, iteration ${scene.checkpoint.step.toLocaleString("en-US")}.` },
      { label: `${predictions} retained historical predictions`, detail: "Model images saved at the time of evaluation, one per retained view." },
      { label: "This browser display", detail: "Quantized for the GPU; approximate, and never an evidence receipt." },
    ],
    inferred: [
      { label: `${measured} historical appearance measurements`, detail: "SSIM, PSNR and nMAE of a prediction against its own photograph. They measure appearance agreement, not geometry." },
      ...(syn1 ? [{ label: `${arm.registered} image-only camera estimates (${short})`, detail: `F4 placed ${arm.registered} of ${arm.selected} supplied photographs from their pixels alone; compared afterwards with the generator cameras.` }] : []),
    ],
    hypothetical: [],
    unknown: [
      { label: "Physical scale and dimensions", detail: "Scene units are synthetic; nothing ties them to metres." },
      { label: "Geometric accuracy and uncertainty", detail: `Recorded as ${scene.uncertainty}.` },
      { label: "Real-world capture, time and authenticity", detail: "The source is synthetic, so none of these apply or can be established." },
      { label: `Per-camera agreement for ${scene.cameras.length - measured} views`, detail: "No individual measurement was retained for them." },
      ...(syn1 && arm.selected > arm.registered ? [{ label: `Image-only poses for ${arm.selected - arm.registered} ${short} photographs`, detail: "F4 registered no camera for them; nothing about their position was recovered from pixels." }] : []),
    ],
  };
}

export interface RecoveryStanding { supplied: boolean; label: string; detail: string; tone: "recorded" | "unknown" | "neutral"; camera: RecoveryCamera | null }
/** A photograph's part in one camera-recovery experiment, kept apart from its supplied calibration: the estimate is F4's, the comparison is the oracle's. */
export function recoveryStanding(recovery: RecoveryState | undefined, cameraId: string): RecoveryStanding | null {
  if (!recovery || recovery.status !== "ready") return null;
  const short = experimentShort(recovery.view.experimentId);
  if (!recovery.view.selection.supplied.includes(cameraId)) return { supplied: false, camera: null, tone: "neutral", label: `Not supplied to ${short}`,
    detail: `${short} gave F4 ${recovery.view.selection.supplied.length} photographs; this was not one of them, so F4 made no estimate for it.` };
  const camera = recovery.arm?.cameras.find(c => c.cameraId === cameraId) ?? null;
  if (camera?.state === "registered" && camera.alignedCenter) return { supplied: true, camera, tone: "recorded", label: "Recovered by F4 from pixels alone",
    detail: "F4 estimated this camera from the photographs without its supplied calibration. Its error is measured afterwards against the generator camera, the oracle." };
  if (camera?.state === "registered") return { supplied: true, camera, tone: "unknown", label: "Registered without a centre",
    detail: "F4 registered an orientation but no camera centre, so its position cannot be compared." };
  return { supplied: true, camera, tone: "unknown", label: "Supplied, not registered",
    detail: camera?.reasons.length ? `F4 recovered no pose: ${camera.reasons.join(" ")}` : "F4 recovered no pose for this photograph." };
}

export interface ComparisonState { available: boolean; states: { id: string; label: string }[]; reasons: string[]; requirements: string[] }
/** A comparison needs two independently recorded states and a recorded registration; neither is synthesized. */
export function sceneComparisonState(scene: Pick<ResearchScene, "id" | "label">): ComparisonState {
  return {
    available: false, states: [{ id: scene.id, label: scene.label }],
    reasons: ["Only one recorded state of this scene exists.", "No registration between two states is recorded, so no viewpoint can be synchronized.", "No change observation is recorded, so nothing is marked as moved, added or removed."],
    requirements: ["Two independent captures of the same physical scene", "A recorded registration between them, with its uncertainty", "Change observations produced by an instrument, with coverage limits"],
  };
}

/** Where the selected photograph lands in a viewport: the same uniform letterbox the calibrated browser camera uses. */
export function photoAlignmentRect(camera: Pick<ResearchCamera, "width" | "height">, width: number, height: number): { left: number; top: number; width: number; height: number } | null {
  if (![camera.width, camera.height, width, height].every(n => Number.isFinite(n) && n > 0)) return null;
  const scale = Math.min(width / camera.width, height / camera.height);
  return { left: (width - camera.width * scale) / 2, top: (height - camera.height * scale) / 2, width: camera.width * scale, height: camera.height * scale };
}

/** Neighbouring camera within the visible list, wrapping. */
export function stepCamera(ids: readonly string[], current: string | null, delta: 1 | -1): string | null {
  if (!ids.length) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at === -1) return delta === 1 ? ids[0] : ids[ids.length - 1];
  return ids[(at + delta + ids.length) % ids.length];
}

/** The experiment that supplied a photograph to F4, if any. The experiments use disjoint photographs, so there is at most one. */
export function suppliedBy(views: readonly CameraRecoveryView[], cameraId: string): CameraRecoveryView | null {
  return views.find(view => view.selection.supplied.includes(cameraId)) ?? null;
}
