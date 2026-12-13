import "server-only";
/** The governed learned-geometry job (issue #18, DA3-BASE): the Studio side of forensics-server/learned_geometry_policy.py.
 *
 * ONE registry. The frozen configuration records are read from the same file the native service loads
 * (forensics-server/learned-geometry-configs.json); a request names a record by id and by the SHA-256 of its canonical
 * JSON. Inputs are photographs only (sealed photo-normalization PNGs): no pose, depth or calibration exists in a
 * request. Its own GPU profile and tuple carry the owner-approved caps (2026-12-11): at most 12 GiB of device memory,
 * at most ten minutes per subset, one forward pass, no retries. Confidence is model output, not physical accuracy. */
import registryDocument from "../../forensics-server/learned-geometry-configs.json" with { type: "json" };
import { canonicalForensicJson, forensicHash } from "./canonical";
import { ForensicError, forensicRecord, type ForensicJsonObject } from "./contracts";
import { DA3_GPU_PROFILE } from "./gpu-profile";

export const LEARNED_GEOMETRY_ANALYZER = "learned-geometry";
export const RECIPE_DA3_BASE = "learned-geometry-da3-base/v1";
export const LEARNED_GEOMETRY_ROLE = "learned-geometry-image";
export const LEARNED_GEOMETRY_MIN_INPUTS = 2;
export const LEARNED_GEOMETRY_MAX_INPUTS = 16;
export const LEARNED_GEOMETRY_REPORT_SCHEMA = "forensic-learned-geometry-report/v1";
export const LEARNED_GEOMETRY_ADMISSION_SCHEMA = "forensic-learned-geometry-admission/v1";
/** learned_geometry_policy.GPU_RESOURCES: its own tuple, admitted by the guardian under its own named requirement. */
export const LEARNED_GEOMETRY_RESOURCES = Object.freeze({ ramBytes: 17179869184, scratchBytes: 536870912, threads: 2, timeoutSeconds: 600, gpu: true as const, gpuProfile: DA3_GPU_PROFILE });
/** learned_geometry_policy.CAPS (owner-approved, 2026-12-11). */
export const LEARNED_GEOMETRY_CAPS = Object.freeze({ deviceMemoryBytes: 12884901888, wallSeconds: 600, forwardPasses: 1, retries: 0 });
/** Fixed output basenames and their roles (learned_geometry_job.OUTPUT_ROLES). The archive holds the provider's .npy
 * files byte for byte under the names its artifacts.json gives them. */
export const LEARNED_GEOMETRY_OUTPUT_ROLES = Object.freeze({ "learned-geometry-report.json": "analysis-report", "reconstruction.json": "analysis-report", "artifacts.json": "analysis-report", "learned-geometry-arrays.npz": "other" } as const);
export const LEARNED_GEOMETRY_OUTPUTS = Object.freeze(Object.keys(LEARNED_GEOMETRY_OUTPUT_ROLES)) as readonly (keyof typeof LEARNED_GEOMETRY_OUTPUT_ROLES)[];
export const LEARNED_GEOMETRY_ARRAYS_LIMIT = 192 * 1024 ** 2;
export const LEARNED_GEOMETRY_REPORT_LIMIT = 4 * 1024 ** 2;
/** learned_geometry_policy.LABELS: the words every reader shows. */
export const LEARNED_GEOMETRY_LABELS = Object.freeze({
  confidence: "model output, not physical accuracy",
  method: "learned estimate (DA3-BASE), not a measurement and not a solved geometry",
  scale: "relative (one arbitrary unit per run); no metric claim",
  inputs: "images only: no poses, depth or calibration reach the network",
  model: "RESEARCH_RECONSTRUCTION",
  qualification: "UNQUALIFIED",
} as const);
/** The configuration the listing shows. Admission still requires explicit parameters. */
export const DEFAULT_LEARNED_GEOMETRY_CONFIG_ID = "da3-base-images-only/v1";

export interface LearnedGeometryConfig extends ForensicJsonObject {
  id: string; schema: "forensic-learned-geometry-config/v1"; recipeId: string; condition: "images-only";
  views: { min: number; max: number }; source: { maxWidth: number; maxHeight: number };
  processRes: number; refViewStrategy: string; provider: ForensicJsonObject; caps: ForensicJsonObject; approval: string;
}
const CONFIG_KEYS = ["id", "schema", "recipeId", "condition", "views", "source", "processRes", "refViewStrategy", "provider", "caps", "approval"];
const malformed = (): never => { throw new ForensicError("Malformed learned-geometry configuration.", 503, "learned-geometry-registry"); };
const count = (v: unknown, lo: number, hi: number) => Number.isSafeInteger(v) && (v as number) >= lo && (v as number) <= hi;

let cached: Readonly<Record<string, LearnedGeometryConfig>> | null = null;
/** The installed registry, structurally checked once (the native service also checks the provider lock). */
export function learnedGeometryRegistry(): Readonly<Record<string, LearnedGeometryConfig>> {
  if (cached) return cached;
  const r = forensicRecord(registryDocument, ["schema", "configs"], "Learned-geometry registry");
  if (r.schema !== "forensic-learned-geometry-registry/v1") throw new ForensicError("Unknown learned-geometry registry.", 503, "learned-geometry-registry");
  const configs = forensicRecord(r.configs, Object.keys(r.configs as object), "Learned-geometry configurations") as Record<string, LearnedGeometryConfig>;
  for (const [key, value] of Object.entries(configs)) {
    let entry: Record<string, unknown>;
    try { entry = forensicRecord(value, CONFIG_KEYS, "Learned-geometry configuration"); } catch { return malformed(); }
    const views = entry.views as Record<string, unknown> | undefined, source = entry.source as Record<string, unknown> | undefined;
    if (entry.id !== key || entry.schema !== "forensic-learned-geometry-config/v1" || entry.recipeId !== RECIPE_DA3_BASE || entry.condition !== "images-only"
      || !views || !count(views.min, LEARNED_GEOMETRY_MIN_INPUTS, LEARNED_GEOMETRY_MAX_INPUTS) || !count(views.max, views.min as number, LEARNED_GEOMETRY_MAX_INPUTS)
      || !source || !count(source.maxWidth, 14, 4096) || !count(source.maxHeight, 14, 4096)
      || entry.processRes !== 504 || entry.refViewStrategy !== "first" || canonicalForensicJson(entry.caps) !== canonicalForensicJson(LEARNED_GEOMETRY_CAPS)
      || typeof entry.approval !== "string" || !entry.approval) malformed();
    forensicHash(entry);
  }
  cached = Object.freeze(configs);
  return cached;
}
/** The frozen identity of one configuration: SHA-256 of its canonical JSON (learned_geometry_policy.entry_sha). */
export function learnedGeometryEntrySha256(entry: unknown): string { return forensicHash(entry); }

export function registeredLearnedGeometryParameters(configId: string): ForensicJsonObject {
  const config = learnedGeometryRegistry()[configId];
  if (!config) throw new ForensicError("Learned-geometry configuration is not a registered record.", 409, "config-undeclared");
  return { recipeId: RECIPE_DA3_BASE, configId, configSha256: learnedGeometryEntrySha256(config) };
}
/** Closed request validation, the same refusals as learned_geometry_policy.parameters, in the same order. */
export function parseLearnedGeometryParameters(value: unknown): ForensicJsonObject {
  const keys = ["recipeId", "configId", "configSha256"];
  let r: Record<string, unknown>;
  try { r = forensicRecord(value, keys, "Learned-geometry parameters"); } catch { throw new ForensicError("Learned-geometry parameters have missing or unknown keys.", 400, "invalid-request"); }
  if (!keys.every(key => typeof r[key] === "string")) throw new ForensicError("Learned-geometry parameters have missing or unknown keys.", 400, "invalid-request");
  if (r.recipeId !== RECIPE_DA3_BASE) throw new ForensicError("Unknown learned-geometry recipe.", 400, "invalid-request");
  const registry = learnedGeometryRegistry();
  const config = Object.hasOwn(registry, r.configId as string) ? registry[r.configId as string] : undefined;
  if (!config || learnedGeometryEntrySha256(config) !== r.configSha256) throw new ForensicError("Learned-geometry configuration is not the frozen registered record.", 409, "config-undeclared");
  return { recipeId: RECIPE_DA3_BASE, configId: r.configId as string, configSha256: r.configSha256 as string };
}
/** The registered configuration a validated parameter set names. */
export function learnedGeometryConfig(parameters: ForensicJsonObject): LearnedGeometryConfig {
  parseLearnedGeometryParameters(parameters);
  return learnedGeometryRegistry()[parameters.configId as string];
}
