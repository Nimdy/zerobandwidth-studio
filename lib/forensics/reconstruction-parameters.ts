import "server-only";
/** The governed photographic reconstruction (issue #18): the Studio side of forensics-server/reconstruction_policy.py.
 *
 * ONE registry. The frozen configuration and criteria records are read from the same file the native service loads
 * (forensics-server/reconstruction-configs.json); a request names a record by id and by the SHA-256 of its canonical
 * JSON (sorted keys, no spaces, the canonical form both sides already use for specSha256; registry reals are decimal
 * strings so both sides agree byte for byte). Anything that is not a registered record is refused before a job exists. */
import registryDocument from "../../forensics-server/reconstruction-configs.json" with { type: "json" };
import { forensicHash } from "./canonical";
import { ForensicError, forensicRecord, type ForensicJsonObject } from "./contracts";
import { FORENSIC_GPU_PROFILE } from "./gpu-profile";

export const RECONSTRUCTION_ANALYZER = "gaussian-reconstruction";
export const LOCALIZE_ANALYZER = "scene-geometry-localize";
export const LOCALIZE_METHOD = "scene-geometry-localize/v1";
/** Held-back registration against a frozen DA3-BASE learned-geometry run (docs/FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md). */
export const LOCALIZE_METHOD_DA3 = "scene-geometry-localize-da3/v1";
export const LOCALIZE_METHODS = [LOCALIZE_METHOD, LOCALIZE_METHOD_DA3] as const;
export const LOCALIZATION_SCHEMA = "forensic-localization/v1";
export const RECONSTRUCTION_REPORT_SCHEMA = "forensic-reconstruction-report/v1";
export const RECONSTRUCTION_ADMISSION_SCHEMA = "forensic-reconstruction-admission/v1";
export const RECIPE_GAUSSIAN = "gaussian-reconstruction/v1";
export const RECIPE_DA3 = "learned-geometry-da3-base/v1";
/** The same Gaussian training initialized from the frozen DA3-BASE run's own dense geometry and cameras. */
export const RECIPE_GAUSSIAN_DA3INIT = "gaussian-reconstruction-da3-init/v1";
export const RECONSTRUCTION_RECIPES = [RECIPE_GAUSSIAN, RECIPE_DA3, RECIPE_GAUSSIAN_DA3INIT] as const;
/** The training recipes the reconstruction admission names (reconstruction_policy.GAUSSIAN_RECIPES), and each one's criteria record. */
export const GAUSSIAN_RECIPES = [RECIPE_GAUSSIAN, RECIPE_GAUSSIAN_DA3INIT] as const;
export const RECIPE_CRITERIA: Readonly<Record<string, string>> = Object.freeze({ [RECIPE_GAUSSIAN]: "reconstruction-evaluation/v1", [RECIPE_GAUSSIAN_DA3INIT]: "reconstruction-evaluation-da3init/v1" });
export const RECONSTRUCTION_MAX_INPUTS = 160;
/** Input roles in their canonical order (reconstruction_policy.input_roles). */
export const RECONSTRUCTION_ROLES = Object.freeze({ geometry: "reconstruction-geometry", localization: "reconstruction-localization", train: "reconstruction-train-frame", heldout: "reconstruction-heldout-frame" } as const);
export const LOCALIZE_ROLES = Object.freeze({ model: "localize-model", modelFrame: "localize-model-frame", query: "localize-query-frame" } as const);
/** The learned variant replaces the one model input with the DA3 run's record, manifest and array archive, in that order. */
export const RECONSTRUCTION_LEARNED_ROLES = Object.freeze({ document: "reconstruction-learned-geometry", manifest: "reconstruction-learned-manifest", arrays: "reconstruction-learned-arrays" } as const);
export const LOCALIZE_LEARNED_ROLES = Object.freeze({ document: "localize-learned-geometry", manifest: "localize-learned-manifest", arrays: "localize-learned-arrays" } as const);
/** Fixed output basenames and their roles (reconstruction_job.OUTPUT_ROLES). The PLY is the lossless exported state. */
export const RECONSTRUCTION_OUTPUT_ROLES = Object.freeze({ "reconstruction-report.json": "analysis-report", "gaussians.ply": "other", "heldout-renders.npz": "other", "evaluation.json": "analysis-report" } as const);
export const RECONSTRUCTION_OUTPUTS = Object.freeze(Object.keys(RECONSTRUCTION_OUTPUT_ROLES)) as readonly (keyof typeof RECONSTRUCTION_OUTPUT_ROLES)[];
export const LOCALIZE_OUTPUTS = Object.freeze(["localization.json"] as const);
/** The derived-artifact limit the exported Gaussians must fit (reconstruction_policy.DERIVED_ARTIFACT_LIMIT); shared with the browser display. */
export { RECONSTRUCTION_PLY_LIMIT } from "./reconstruction-limits";
export const RECONSTRUCTION_REPORT_LIMIT = 4 * 1024 ** 2;
export const LOCALIZATION_LIMIT = 16 * 1024 ** 2;

/** One three-hour execution. A separate tuple: the guardian admits it only under its own named requirement. */
export const RECONSTRUCTION_RESOURCES = Object.freeze({ ramBytes: 17179869184, scratchBytes: 1073741824, threads: 2, timeoutSeconds: 10800, gpu: true as const, gpuProfile: FORENSIC_GPU_PROFILE });
export const LOCALIZE_RESOURCES = Object.freeze({ ramBytes: 2147483648, scratchBytes: 268435456, threads: 4, timeoutSeconds: 1800, gpu: false as const });

/** The words every reader shows. Appearance is never camera accuracy; scale is never metric. */
export const RECONSTRUCTION_LABELS = Object.freeze({
  model: "RESEARCH_RECONSTRUCTION", qualification: "UNQUALIFIED", scale: "relative",
  appearance: "appearance at estimated poses — not camera accuracy",
} as const);

export interface ReconstructionConfig extends ForensicJsonObject {
  id: string; schema: "forensic-reconstruction-config/v1"; recipeId: string; steps: number;
  resolution: { mode: string; width: number; height: number };
}
interface Registry { readonly configs: Readonly<Record<string, ReconstructionConfig>>; readonly criteria: Readonly<Record<string, ForensicJsonObject>> }

let cached: Registry | null = null;
/** The installed registry, structurally checked once. Malformed means nothing is admitted. */
export function reconstructionRegistry(): Registry {
  if (cached) return cached;
  const r = forensicRecord(registryDocument, ["schema", "configs", "criteria"], "Reconstruction registry");
  if (r.schema !== "forensic-reconstruction-registry/v1") throw new ForensicError("Unknown reconstruction registry.", 503, "reconstruction-registry");
  const configs = forensicRecord(r.configs, Object.keys(r.configs as object), "Reconstruction configurations") as Record<string, ReconstructionConfig>;
  const criteria = forensicRecord(r.criteria, Object.keys(r.criteria as object), "Reconstruction criteria") as Record<string, ForensicJsonObject>;
  for (const [key, entry] of Object.entries(configs)) {
    if (!entry || entry.id !== key || entry.schema !== "forensic-reconstruction-config/v1" || !(RECONSTRUCTION_RECIPES as readonly string[]).includes(entry.recipeId)
      || !Number.isSafeInteger(entry.steps) || entry.steps < 1 || !Number.isSafeInteger(entry.resolution?.width) || !Number.isSafeInteger(entry.resolution?.height)) throw new ForensicError("Malformed reconstruction configuration.", 503, "reconstruction-registry");
    forensicHash(entry);
  }
  for (const [key, entry] of Object.entries(criteria)) {
    if (!entry || entry.id !== key || entry.schema !== "forensic-reconstruction-criteria/v1") throw new ForensicError("Malformed reconstruction criteria record.", 503, "reconstruction-registry");
    forensicHash(entry);
  }
  cached = Object.freeze({ configs: Object.freeze(configs), criteria: Object.freeze(criteria) });
  return cached;
}
/** The frozen identity of one registry entry: SHA-256 of its canonical JSON (reconstruction_policy.entry_sha). */
export function reconstructionEntrySha256(entry: unknown): string { return forensicHash(entry); }

/** The exact parameters that name a registered (configuration, criteria) pair, for an operator or a default; with `seed`
 * for a configuration that declares the seeds a request names (reconstruction_policy.SEED_PARAMETER). */
export function registeredReconstructionParameters(configId: string, criteriaId: string, seed?: number): ForensicJsonObject {
  const registry = reconstructionRegistry(), config = registry.configs[configId], criteria = registry.criteria[criteriaId];
  if (!config) throw new ForensicError("Training configuration is not a registered record.", 409, "config-undeclared");
  if (!criteria) throw new ForensicError("Evaluation criteria are not a registered record.", 409, "criteria-undeclared");
  return { recipeId: config.recipeId, configId, configSha256: reconstructionEntrySha256(config), criteriaId, criteriaSha256: reconstructionEntrySha256(criteria), ...(seed === undefined ? {} : { seed }) };
}
/** The seeds a configuration declares for a request to name, or null when it fixes its own (every v1 record). */
export function reconstructionDeclaredSeeds(config: ForensicJsonObject): readonly number[] | null {
  return Object.hasOwn(config, "seeds") ? config.seeds as number[] : null;
}
/** A configuration's paired step schedule (reconstruction_policy.step_schedule), or null. */
export function reconstructionStepSchedule(config: ForensicJsonObject): ForensicJsonObject | null {
  return Object.hasOwn(config, "stepSchedule") ? config.stepSchedule as ForensicJsonObject : null;
}
/** What a completed run's report records about a paired schedule (reconstruction_policy.schedule_record): the frozen block,
 * every primary step and as many extra steps. */
export function completedStepScheduleRecord(config: ReconstructionConfig): ForensicJsonObject | null {
  const schedule = reconstructionStepSchedule(config);
  if (!schedule) return null;
  const primary = schedule.primarySteps as number;
  return { ...schedule, primaryStepsDone: primary, extraStepsDone: config.steps - primary };
}
/** The seed refusals of reconstruction_policy.parameters, in its order: a fixed-seed configuration refuses a seed; a seeded
 * one requires one of its declared seeds. */
function assertSeed(config: ReconstructionConfig, r: Record<string, unknown>): void {
  const seeds = reconstructionDeclaredSeeds(config), named = Object.hasOwn(r, "seed");
  if (!seeds && named) throw new ForensicError("This configuration fixes its seed; a request names none.", 409, "seed-refused");
  if (seeds && !named) throw new ForensicError("This configuration trains only with a seed the request names from its declared set.", 409, "seed-required");
  if (seeds && !seeds.includes(r.seed as number)) throw new ForensicError("The seed is not one this configuration declares.", 409, "seed-undeclared");
}
/** The owner-authorized TUM run's pair: what the registry listing shows. Admission still requires explicit parameters. */
export const DEFAULT_RECONSTRUCTION_CONFIG_ID = "3dgs-tum-640x480-30k/v1";
export const DEFAULT_RECONSTRUCTION_CRITERIA_ID = "reconstruction-evaluation/v1";

/** Closed request validation, the same refusals as reconstruction_policy.parameters, in the same order, except that a
 * synthetic-view bundle (research only, machine-generated, never evidence) is refused outright: the Cockpit
 * has no governed staging for one, so a request naming a bundle, or a configuration that needs one, is never queued. */
export function parseReconstructionParameters(value: unknown): ForensicJsonObject {
  const keys = ["recipeId", "configId", "configSha256", "criteriaId", "criteriaSha256"];
  if (value !== null && typeof value === "object" && Object.hasOwn(value, "syntheticBundleSha256")) throw new ForensicError("Synthetic views have no governed staging in the Cockpit; nothing was queued.", 409, "synthetic-staging-unavailable");
  const seeded = value !== null && typeof value === "object" && Object.hasOwn(value, "seed");
  let r: Record<string, unknown>;
  try { r = forensicRecord(value, seeded ? [...keys, "seed"] : keys, "Reconstruction parameters"); } catch { throw new ForensicError("Reconstruction parameters have missing or unknown keys.", 400, "invalid-request"); }
  if (!keys.every(key => typeof r[key] === "string")) throw new ForensicError("Reconstruction parameters have missing or unknown keys.", 400, "invalid-request");
  // The native rule: an integer (Python int, never a bool or a float), at most a 32-bit seed in any declared set.
  if (seeded && !Number.isSafeInteger(r.seed)) throw new ForensicError("A seed is named as an integer.", 400, "invalid-request");
  if (r.recipeId === RECIPE_DA3) throw new ForensicError("DA3-BASE runs through the learned-geometry analyzer, not gaussian-reconstruction; nothing was queued.", 409, "recipe-analyzer-mismatch");
  if (!(GAUSSIAN_RECIPES as readonly unknown[]).includes(r.recipeId)) throw new ForensicError("Unknown reconstruction recipe.", 400, "invalid-request");
  const registry = reconstructionRegistry();
  const config = Object.hasOwn(registry.configs, r.configId as string) ? registry.configs[r.configId as string] : undefined;
  if (!config || config.recipeId !== r.recipeId || reconstructionEntrySha256(config) !== r.configSha256) throw new ForensicError("Training configuration is not the frozen registered record.", 409, "config-undeclared");
  const criteria = Object.hasOwn(registry.criteria, r.criteriaId as string) ? registry.criteria[r.criteriaId as string] : undefined;
  if (!criteria || reconstructionEntrySha256(criteria) !== r.criteriaSha256 || RECIPE_CRITERIA[r.recipeId as string] !== r.criteriaId) throw new ForensicError("Evaluation criteria are not the frozen registered record of this recipe.", 409, "criteria-undeclared");
  if (Object.hasOwn(config, "syntheticViews")) throw new ForensicError("This research configuration runs only with its bound synthetic bundle; nothing was queued.", 409, "synthetic-bundle-required");
  assertSeed(config, r);
  return { recipeId: r.recipeId, configId: r.configId as string, configSha256: r.configSha256 as string, criteriaId: r.criteriaId as string, criteriaSha256: r.criteriaSha256 as string,
    ...(seeded ? { seed: r.seed as number } : {}) };
}
/** The registered configuration a validated parameter set names. */
export function reconstructionConfig(parameters: ForensicJsonObject): ReconstructionConfig {
  parseReconstructionParameters(parameters);
  return reconstructionRegistry().configs[parameters.configId as string];
}
export function parseLocalizeParameters(value: unknown): ForensicJsonObject {
  let r: Record<string, unknown>;
  try { r = forensicRecord(value, ["version"], "Localization method"); } catch { throw new ForensicError("Unknown localization method version.", 400, "invalid-request"); }
  if (!(LOCALIZE_METHODS as readonly unknown[]).includes(r.version)) throw new ForensicError("Unknown localization method version.", 400, "invalid-request");
  return { version: r.version as string };
}
export const isReconstructionAnalyzer = (id: string): boolean => id === RECONSTRUCTION_ANALYZER || id === LOCALIZE_ANALYZER;
