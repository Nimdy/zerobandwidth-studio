import "server-only";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import path from "node:path";
import binding from "./research-scenes/lego-30k.json" with { type: "json" };
import { forensicsArchivePath } from "./archive-paths";
import { ForensicError } from "./contracts";
import type { ResearchAssetKind, ResearchCamera, ResearchScene, ResearchScenePresence, ResearchSplit } from "./research-scene-types";
import { researchPerCameraMeasurements } from "./research-scene-measurements";

export const LEGO_RESEARCH_ARCHIVE = forensicsArchivePath("FORENSICS_RESEARCH_SCENE_ARCHIVE", "forensics-f5-reference-reconstruction-20261004");
export const LEGO_CHECKPOINT_SHA256 = "ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30";
export const researchScenesEnabled = () => process.env.FORENSICS_RESEARCH_SCENES === "lego-30k/v1";
type BoundAsset = { path: string; sha256: string; byteLength: number; role: string };
/** A research archive that is simply not on this host (a fresh install never has it) is reported as unavailable,
 * never as a server error and never substituted; any other failure stays a refusal. Same rule as camera-recovery. */
export function absentResearchArchive(error: unknown, what: string): { available: false; reason: string } | null {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR" ? { available: false, reason: `The ${what} is not present on this host.` } : null;
}
/**
 * Whether the LEGO 30K archive's folder is on this host: one lstat, no byte is read or hashed. It decides only whether
 * Analyze offers the scene; opening the scene still verifies every registered byte first (getResearchScene). A fresh
 * install never has the archive (UI review, 2026-12-12: the tool read as available and the panel listed the scene's
 * figures until the workspace opened and said it was absent).
 */
export async function legoResearchArchivePresence(root: string = LEGO_RESEARCH_ARCHIVE): Promise<ResearchScenePresence> {
  try {
    if ((await lstat(root)).isDirectory()) return { available: true, reason: null };
    return { available: false, reason: "The LEGO 30K research archive is not present on this host." };
  } catch (error) {
    const absent = absentResearchArchive(error, "LEGO 30K research archive");
    if (absent) return absent;
    return { available: false, reason: `The LEGO 30K research archive could not be read on this host (${(error as NodeJS.ErrnoException | null)?.code ?? "unknown error"}).` };
  }
}
const fail = (message: string): never => { throw new ForensicError(message, 409, "research-scene-integrity"); };
const bindingSha256 = createHash("sha256").update(JSON.stringify(binding)).digest("hex");

/** Exact registered file only; reject links at every level and hash through the
 * opened descriptor. No caller-supplied filesystem path reaches this function. */
export async function verifyResearchAsset(root: string, asset: BoundAsset, retain = false): Promise<Buffer> {
  const parts = asset.path.split("/");
  if (!parts.length || parts.some(p => !p || p === "." || p === "..") || path.isAbsolute(asset.path)
      || !/^[a-f0-9]{64}$/.test(asset.sha256) || !Number.isSafeInteger(asset.byteLength) || asset.byteLength < 1 || asset.byteLength > 128 * 1024 ** 2
      || retain && asset.byteLength > 16 * 1024 ** 2) return fail("Research asset exceeds its registered format or size bound.");
  let current = path.resolve(root);
  for (const part of ["", ...parts]) {
    if (part) current = path.join(current, part);
    const st = await lstat(current);
    if (st.isSymbolicLink() || (current !== path.join(root, asset.path) && !st.isDirectory())) return fail("Research archive links are not admitted.");
  }
  const handle = await open(current, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size !== asset.byteLength) return fail("Research asset size differs from its registered identity.");
    const hash = createHash("sha256"), chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false, highWaterMark: 256 * 1024 })) {
      total += chunk.length;
      if (total > asset.byteLength) return fail("Research asset changed while reading.");
      hash.update(chunk); if (retain) chunks.push(chunk);
    }
    const after = await handle.stat();
    if (total !== asset.byteLength || hash.digest("hex") !== asset.sha256 || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs)
      return fail("Research asset digest differs from its registered identity.");
    return retain ? Buffer.concat(chunks) : Buffer.alloc(0);
  } finally { await handle.close(); }
}

function registeredAssets(): BoundAsset[] {
  return [binding.checkpoint, binding.configuration, binding.evaluation, binding.report,
    ...Object.values(binding.cameraMetadata), ...Object.values(binding.producerFiles),
    ...binding.cameras.flatMap(c => [c.source, ...Object.values(c.retained ?? {})])];
}

/** Called only for explicit metadata/admission reads. Source media remains outside Git. */
export async function verifyLegoResearchArchive(): Promise<void> {
  if (binding.schema !== "forensic-research-archive-binding/v1" || binding.checkpoint.sha256 !== LEGO_CHECKPOINT_SHA256 || binding.cameras.length !== 400)
    fail("Research binding identity differs from the registered LEGO scene.");
  for (const [split, count] of [["train", 100], ["validation", 100], ["test", 200]] as const)
    if (binding.cameras.filter(c => c.split === split).length !== count) fail("Research split membership differs.");
  // Bounded concurrency; never read the checkpoint into a JavaScript buffer.
  const assets = registeredAssets(); let cursor = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (cursor < assets.length) await verifyResearchAsset(LEGO_RESEARCH_ARCHIVE, assets[cursor++]);
  }));
}

function publicImage(cameraId: string, kind: ResearchAssetKind, asset: BoundAsset) {
  return { url: `/api/forensics/research-scenes/lego-30k/assets/${encodeURIComponent(cameraId)}/${kind}`, sha256: asset.sha256, byteLength: asset.byteLength, role: asset.role };
}

export async function getResearchScene(): Promise<ResearchScene> {
  await verifyLegoResearchArchive();
  const evaluation = JSON.parse((await verifyResearchAsset(LEGO_RESEARCH_ARCHIVE, binding.evaluation, true)).toString("utf8"));
  const measurements = researchPerCameraMeasurements(evaluation, binding.cameras, binding.evaluation.sha256);
  const cameras: ResearchCamera[] = binding.cameras.map(c => ({
    id: c.id, split: c.split as ResearchSplit, label: c.label, width: c.width, height: c.height,
    K: c.K, w2c: c.w2c, metadataSha256: c.metadataSha256,
    source: publicImage(c.id, "original", c.source),
    retained: Object.fromEntries(Object.entries(c.retained ?? {}).map(([kind, a]) => [kind, publicImage(c.id, kind as ResearchAssetKind, a)])),
    ...(measurements[c.id] ? { measurement: measurements[c.id] } : {}),
  }));
  return {
    schema: "forensic-research-scene/v1", id: "lego-30k", label: "LEGO 30K research reconstruction",
    sourceRole: "SYNTHETIC_SOURCE", modelRole: "RESEARCH_RECONSTRUCTION", qualification: "UNQUALIFIED", uncertainty: "UNKNOWN",
    checkpoint: { sha256: binding.checkpoint.sha256, byteLength: binding.checkpoint.byteLength, count: 286285, shDegree: 3, step: 30000 },
    configuration: { sha256: binding.configuration.sha256, value: binding.configurationValue }, cameras,
    navigation: { enabled: researchScenesEnabled(), reason: researchScenesEnabled() ? null : "Research rendering is disabled until controlled deployment and explicit activation.",
      center: binding.configurationValue.scene.focus as [number, number, number],
      limits: { yaw: Math.PI, pitch: Math.PI / 2 - .05, roll: Math.PI, pan: 1.5, zoomMin: .5, zoomMax: 2, width: 512, height: 512, debounceMs: 400 } },
    renderer: { id: "reference_reconstruction.gaussian_model.rasterize", sourceSha256: binding.producerFiles["gaussian_model.py"].sha256, gsplatVersion: "1.6.0", shDegree: 3 },
    provenance: { archive: "forensics-f5-reference-reconstruction-20261004", bindingSha256,
      cameraConvention: "Blender OpenGL camera-to-world; flip Y/Z camera axes, invert to OpenCV world-to-camera. Row-major K and w2c. Synthetic scene units.",
      imageTreatment: "Original RGBA source; historical renderer composites onto white. Historical metrics precede PNG quantization.",
      producerFiles: Object.fromEntries(Object.entries(binding.producerFiles).map(([name, a]) => [name, a.sha256])),
      historicalApplicationReceipt: null, heldOutExcludedFromTraining: true, heldOutPolicy: binding.configurationValue.heldOutPolicy },
    evaluation: { sha256: binding.evaluation.sha256, iteration: 30000, ...binding.evaluationSummary },
    limitations: ["Synthetic-source appearance reconstruction under supplied camera poses; not verified physical geometry or real-capture reliability.",
      "Historical evaluation used 8 TRAIN, 8 VALIDATION and 200 TEST observations; only four diagnostic sets per split were retained.",
      "Residual is a per-image normalized display; depth is percentile-scaled alpha-composited expected camera-z, not calibrated first-hit depth.",
      "Alpha is a clipped display visualization. Measurement confidence and physical-geometry uncertainty are UNKNOWN.",
      "New navigation images are SYNTHESIZED_VIEW outputs, never historical predictions. F5 is EXPERIMENTAL / UNQUALIFIED; AC5 and AC6 remain open."],
  };
}

export async function readResearchSceneAsset(cameraId: string, kind: ResearchAssetKind) {
  const camera = binding.cameras.find(c => c.id === cameraId);
  if (!camera) throw new ForensicError("Unknown registered research camera.", 404, "research-camera");
  const asset = kind === "original" ? camera.source : (camera.retained as Partial<Record<ResearchAssetKind, BoundAsset>> | undefined)?.[kind];
  if (!asset) throw new ForensicError("No retained research visualization for this camera.", 404, "research-asset");
  const bytes = await verifyResearchAsset(LEGO_RESEARCH_ARCHIVE, asset, true);
  return { bytes, sha256: asset.sha256, byteLength: asset.byteLength };
}
