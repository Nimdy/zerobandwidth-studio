import "server-only";

import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { stableJsonSha256 } from "./template-parity";
import {
  WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  type WorkflowModelDependencyArtifact,
  type WorkflowModelDependencyManifest,
  type WorkflowModelDependencyUse,
} from "./workflow-catalog-types";

const DEFAULT_MODELS_DIR = path.join(os.homedir(), "ComfyUI", "models");
const SHA256 = /^[a-f0-9]{64}$/;
const MACHINE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SINGLE_LINK_COUNT = BigInt(1);
const MODEL_FOLDERS: ReadonlySet<string> = new Set([
  "checkpoints",
  "text_encoders",
  "loras",
  "vae",
  "diffusion_models",
  "controlnet",
  // ComfyUI resolves LatentUpscaleModelLoader against its own directory. LTX 2.5's
  // two-stage topology loads a latent upscaler between the sampling passes, so it
  // is a real pinned model dependency — the first one this contract has seen that
  // is neither a checkpoint, an encoder, a VAE, a LoRA nor a ControlNet.
  "latent_upscale_models",
]);

export type WorkflowModelFolder =
  | "checkpoints"
  | "text_encoders"
  | "loras"
  | "vae"
  | "diffusion_models"
  | "controlnet"
  | "latent_upscale_models";

export interface WorkflowModelLoaderInputContract {
  /** Inputs whose literal string values resolve under one exact model folder. */
  readonly modelInputs: Readonly<Record<string, WorkflowModelFolder>>;
  /** Complete supported input surface for this loader class. */
  readonly allowedInputs: readonly string[];
}

/**
 * Closed registry for model-bearing ComfyUI loaders supported by v1 manifests.
 * New loader classes or inputs must be reviewed and registered before a graph
 * carrying an exact model manifest can use them.
 */
export const WORKFLOW_MODEL_LOADER_INPUT_REGISTRY = Object.freeze({
  CheckpointLoaderSimple: Object.freeze({
    modelInputs: Object.freeze({ ckpt_name: "checkpoints" }),
    allowedInputs: Object.freeze(["ckpt_name"]),
  }),
  UNETLoader: Object.freeze({
    modelInputs: Object.freeze({ unet_name: "diffusion_models" }),
    allowedInputs: Object.freeze(["unet_name", "weight_dtype"]),
  }),
  CLIPLoader: Object.freeze({
    modelInputs: Object.freeze({ clip_name: "text_encoders" }),
    allowedInputs: Object.freeze(["clip_name", "type", "device"]),
  }),
  DualCLIPLoader: Object.freeze({
    modelInputs: Object.freeze({
      clip_name1: "text_encoders",
      clip_name2: "text_encoders",
    }),
    allowedInputs: Object.freeze(["clip_name1", "clip_name2", "type", "device"]),
  }),
  VAELoader: Object.freeze({
    modelInputs: Object.freeze({ vae_name: "vae" }),
    allowedInputs: Object.freeze(["vae_name"]),
  }),
  LTXVAudioVAELoader: Object.freeze({
    modelInputs: Object.freeze({ ckpt_name: "checkpoints" }),
    allowedInputs: Object.freeze(["ckpt_name"]),
  }),
  LTXAVTextEncoderLoader: Object.freeze({
    modelInputs: Object.freeze({
      text_encoder: "text_encoders",
      ckpt_name: "checkpoints",
    }),
    allowedInputs: Object.freeze(["text_encoder", "ckpt_name", "device"]),
  }),
  LoraLoader: Object.freeze({
    modelInputs: Object.freeze({ lora_name: "loras" }),
    allowedInputs: Object.freeze([
      "model",
      "clip",
      "lora_name",
      "strength_model",
      "strength_clip",
    ]),
  }),
  LoraLoaderModelOnly: Object.freeze({
    modelInputs: Object.freeze({ lora_name: "loras" }),
    allowedInputs: Object.freeze(["model", "lora_name", "strength_model"]),
  }),
  LTXICLoRALoaderModelOnly: Object.freeze({
    modelInputs: Object.freeze({ lora_name: "loras" }),
    allowedInputs: Object.freeze(["model", "lora_name", "strength_model"]),
  }),
  /*
   * The MSR adapter loader. Same shape as any other model-only LoRA loader --
   * the file lives under loras/ -- but it also SPLITS the reference-slot
   * embedding tensors out of the checkpoint and emits them as a second output,
   * which is why the graph reads it rather than a plain LoraLoaderModelOnly.
   *
   * Registered because this registry is CLOSED by design: an unregistered loader
   * means a graph could carry a model the manifest never pins.
   */
  ComfyUILTX25MSRICLoRALoader: Object.freeze({
    modelInputs: Object.freeze({ lora_name: "loras" }),
    allowedInputs: Object.freeze(["model", "lora_name", "strength_model"]),
  }),
  ControlNetLoader: Object.freeze({
    modelInputs: Object.freeze({ control_net_name: "controlnet" }),
    allowedInputs: Object.freeze(["control_net_name"]),
  }),
  // Loads the spatial/temporal latent upscalers LTX 2.5's two-stage pipelines run
  // between passes. Registered because the registry is CLOSED by design: an
  // unregistered loader means a graph could carry a model the manifest never
  // pins, which is precisely what this contract exists to prevent.
  LatentUpscaleModelLoader: Object.freeze({
    modelInputs: Object.freeze({ model_name: "latent_upscale_models" }),
    allowedInputs: Object.freeze(["model_name"]),
  }),
} satisfies Readonly<Record<string, WorkflowModelLoaderInputContract>>);

interface HashCacheEntry {
  readonly signature: string;
  readonly sha256: string;
}

interface VerifiedArtifactPathIdentity {
  readonly artifact: WorkflowModelDependencyArtifact;
  readonly lexicalCandidate: string;
  readonly realCandidate: string;
  readonly signature: string;
}

const HASH_CACHE_KEY = "__zerobandwidthWorkflowModelArtifactHashCacheV1";

function hashCache(): Map<string, HashCacheEntry> {
  const root = globalThis as typeof globalThis & {
    [HASH_CACHE_KEY]?: Map<string, HashCacheEntry>;
  };
  root[HASH_CACHE_KEY] ??= new Map();
  return root[HASH_CACHE_KEY];
}

export type WorkflowModelDependencyErrorCode =
  | "invalid-manifest"
  | "invalid-verification"
  | "graph-mismatch"
  | "unsafe-locator"
  | "missing-artifact"
  | "path-escape"
  | "not-regular-file"
  | "changed-during-verification"
  | "byte-length-mismatch"
  | "sha256-mismatch";

export class WorkflowModelDependencyError extends Error {
  readonly code: WorkflowModelDependencyErrorCode;
  readonly locator: string | null;

  constructor(
    code: WorkflowModelDependencyErrorCode,
    message: string,
    locator: string | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "WorkflowModelDependencyError";
    this.code = code;
    this.locator = locator;
  }
}

export interface WorkflowModelDependencyVerification {
  readonly manifestSha256: string;
  readonly verifiedAt: string;
  /** Exact expected identities observed as current local files at verification time. */
  readonly artifacts: readonly Pick<
    WorkflowModelDependencyArtifact,
    "role" | "locator" | "byteLength" | "sha256"
  >[];
}

export interface WorkflowModelDependencyVerificationOptions {
  readonly modelsDir?: string;
  /** @internal Deterministic path-replacement test seam; production callers must omit it. */
  readonly afterResolveBeforeOpen?: (absolutePath: string) => void | Promise<void>;
  /** @internal Deterministic opened-file race seam; production callers must omit it. */
  readonly afterPreStatBeforeHash?: (absolutePath: string) => void | Promise<void>;
  /** @internal Deterministic race-test seam; production callers must omit it. */
  readonly afterHashBeforePostStat?: (absolutePath: string) => void | Promise<void>;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length
    && actual.every((key, index) => key === wanted[index]);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

function isSafeLocator(locator: string): boolean {
  if (
    locator.length === 0
    || locator !== locator.trim()
    || locator.includes("\\")
    || path.posix.isAbsolute(locator)
    || path.posix.normalize(locator) !== locator
  ) return false;
  const segments = locator.split("/");
  return (
    segments.length >= 2
    && MODEL_FOLDERS.has(segments[0])
    && segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..")
  );
}

/** Parse and clone the exact v1 manifest shape, including its content hash. */
export function parseWorkflowModelDependencyManifest(
  value: unknown,
): WorkflowModelDependencyManifest | null {
  const candidate = record(value);
  if (
    !candidate
    || !exactKeys(candidate, ["version", "artifacts", "manifestSha256"])
    || candidate.version !== WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION
    || !Array.isArray(candidate.artifacts)
    || candidate.artifacts.length === 0
    || typeof candidate.manifestSha256 !== "string"
    || !SHA256.test(candidate.manifestSha256)
  ) return null;

  const artifacts: WorkflowModelDependencyArtifact[] = [];
  const locators = new Set<string>();
  const roles = new Set<string>();
  const graphUses = new Set<string>();
  for (const rawArtifact of candidate.artifacts) {
    const artifact = record(rawArtifact);
    if (
      !artifact
      || !exactKeys(artifact, ["role", "locator", "byteLength", "sha256", "uses"])
      || typeof artifact.role !== "string"
      || !MACHINE_ID.test(artifact.role)
      || roles.has(artifact.role)
      || typeof artifact.locator !== "string"
      || !isSafeLocator(artifact.locator)
      || locators.has(artifact.locator)
      || !Number.isSafeInteger(artifact.byteLength)
      || (artifact.byteLength as number) <= 0
      || typeof artifact.sha256 !== "string"
      || !SHA256.test(artifact.sha256)
      || !Array.isArray(artifact.uses)
      || artifact.uses.length === 0
    ) return null;

    const uses: WorkflowModelDependencyUse[] = [];
    for (const rawUse of artifact.uses) {
      const use = record(rawUse);
      if (
        !use
        || !exactKeys(use, ["nodeId", "classType", "input"])
        || typeof use.nodeId !== "string"
        || use.nodeId.length === 0
        || typeof use.classType !== "string"
        || use.classType.length === 0
        || typeof use.input !== "string"
        || use.input.length === 0
      ) return null;
      const useKey = `${use.nodeId}\u0000${use.input}`;
      if (graphUses.has(useKey)) return null;
      graphUses.add(useKey);
      uses.push({
        nodeId: use.nodeId,
        classType: use.classType,
        input: use.input,
      });
    }
    roles.add(artifact.role);
    locators.add(artifact.locator);
    artifacts.push({
      role: artifact.role,
      locator: artifact.locator,
      byteLength: artifact.byteLength as number,
      sha256: artifact.sha256,
      uses,
    });
  }

  const content = {
    version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
    artifacts,
  };
  if (stableJsonSha256(content) !== candidate.manifestSha256) return null;
  return deepFreeze({ ...content, manifestSha256: candidate.manifestSha256 });
}

export function snapshotWorkflowModelDependencyManifest(
  value: unknown,
): WorkflowModelDependencyManifest {
  const parsed = parseWorkflowModelDependencyManifest(value);
  if (!parsed) {
    throw new WorkflowModelDependencyError(
      "invalid-manifest",
      "Workflow model dependency manifest is malformed or its content SHA-256 does not match.",
    );
  }
  return parsed;
}

function isCanonicalIsoTimestamp(value: string): boolean {
  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}

/** Parse and clone one exact verifier result without trusting its producer. */
export function parseWorkflowModelDependencyVerification(
  value: unknown,
): WorkflowModelDependencyVerification | null {
  const candidate = record(value);
  if (
    !candidate
    || !exactKeys(candidate, ["manifestSha256", "verifiedAt", "artifacts"])
    || typeof candidate.manifestSha256 !== "string"
    || !SHA256.test(candidate.manifestSha256)
    || typeof candidate.verifiedAt !== "string"
    || !isCanonicalIsoTimestamp(candidate.verifiedAt)
    || !Array.isArray(candidate.artifacts)
    || candidate.artifacts.length === 0
  ) return null;

  const locators = new Set<string>();
  const roles = new Set<string>();
  const artifacts: Array<Pick<
    WorkflowModelDependencyArtifact,
    "role" | "locator" | "byteLength" | "sha256"
  >> = [];
  for (const rawArtifact of candidate.artifacts) {
    const artifact = record(rawArtifact);
    if (
      !artifact
      || !exactKeys(artifact, ["role", "locator", "byteLength", "sha256"])
      || typeof artifact.role !== "string"
      || !MACHINE_ID.test(artifact.role)
      || roles.has(artifact.role)
      || typeof artifact.locator !== "string"
      || !isSafeLocator(artifact.locator)
      || locators.has(artifact.locator)
      || !Number.isSafeInteger(artifact.byteLength)
      || (artifact.byteLength as number) <= 0
      || typeof artifact.sha256 !== "string"
      || !SHA256.test(artifact.sha256)
    ) return null;
    roles.add(artifact.role);
    locators.add(artifact.locator);
    artifacts.push({
      role: artifact.role,
      locator: artifact.locator,
      byteLength: artifact.byteLength as number,
      sha256: artifact.sha256,
    });
  }

  return deepFreeze({
    manifestSha256: candidate.manifestSha256,
    verifiedAt: candidate.verifiedAt,
    artifacts,
  });
}

/** Require a verifier result to cover every manifest artifact, in exact order. */
export function assertWorkflowModelDependencyVerificationMatchesManifest(
  verificationValue: unknown,
  manifestValue: unknown,
): WorkflowModelDependencyVerification {
  const manifest = snapshotWorkflowModelDependencyManifest(manifestValue);
  const verification = parseWorkflowModelDependencyVerification(verificationValue);
  const expectedArtifacts = manifest.artifacts.map(
    ({ role, locator, byteLength, sha256 }) => ({
      role,
      locator,
      byteLength,
      sha256,
    }),
  );
  if (
    !verification
    || verification.manifestSha256 !== manifest.manifestSha256
    || stableJsonSha256(verification.artifacts) !== stableJsonSha256(expectedArtifacts)
  ) {
    throw new WorkflowModelDependencyError(
      "invalid-verification",
      "Workflow model dependency verification does not exactly match its manifest identities.",
    );
  }
  return verification;
}

function locatorForGraphValue(folder: WorkflowModelFolder, value: string): string {
  if (
    !value
    || value !== value.trim()
    || value.includes("\\")
    || path.posix.isAbsolute(value)
    || path.posix.normalize(value) !== value
    || value.split("/").some((segment) => !segment || segment === "." || segment === "..")
  ) {
    throw new WorkflowModelDependencyError(
      "graph-mismatch",
      `Workflow graph uses unsafe model value ${JSON.stringify(value)}.`,
    );
  }
  return `${folder}/${value}`;
}

interface ExactGraphUse {
  readonly locator: string;
  readonly nodeId: string;
  readonly classType: string;
  readonly input: string;
}

function compareGraphUses(left: ExactGraphUse, right: ExactGraphUse): number {
  return left.locator.localeCompare(right.locator)
    || left.nodeId.localeCompare(right.nodeId)
    || left.classType.localeCompare(right.classType)
    || left.input.localeCompare(right.input);
}

function loaderContract(
  classType: string,
): WorkflowModelLoaderInputContract | null {
  return Object.hasOwn(WORKFLOW_MODEL_LOADER_INPUT_REGISTRY, classType)
    ? WORKFLOW_MODEL_LOADER_INPUT_REGISTRY[
      classType as keyof typeof WORKFLOW_MODEL_LOADER_INPUT_REGISTRY
    ]
    : null;
}

function looksLikeModelLoader(classType: string): boolean {
  // Every currently supported Comfy model loader uses Loader in its class
  // name. Unknown classes in that namespace require registry review.
  return /loader/i.test(classType);
}

function exactRegisteredGraphModelUses(
  workflow: Record<string, unknown>,
): ExactGraphUse[] {
  const observed: ExactGraphUse[] = [];
  for (const [nodeId, rawNode] of Object.entries(workflow)) {
    const node = record(rawNode);
    if (!node || typeof node.class_type !== "string") continue;
    const contract = loaderContract(node.class_type);
    if (!contract) {
      if (looksLikeModelLoader(node.class_type)) {
        throw new WorkflowModelDependencyError(
          "graph-mismatch",
          `Workflow graph uses unregistered model loader class ${JSON.stringify(node.class_type)} at node ${nodeId}.`,
        );
      }
      continue;
    }

    const inputs = record(node.inputs);
    if (!inputs) {
      throw new WorkflowModelDependencyError(
        "graph-mismatch",
        `Registered model loader ${node.class_type} at node ${nodeId} has no input object.`,
      );
    }
    const allowed = new Set(contract.allowedInputs);
    const unsupported = Object.keys(inputs).filter((input) => !allowed.has(input));
    if (unsupported.length > 0) {
      throw new WorkflowModelDependencyError(
        "graph-mismatch",
        `Registered model loader ${node.class_type} at node ${nodeId} uses unsupported input ${JSON.stringify(unsupported[0])}.`,
      );
    }

    for (const [input, folder] of Object.entries(contract.modelInputs)) {
      const value = inputs[input];
      if (typeof value !== "string") {
        throw new WorkflowModelDependencyError(
          "graph-mismatch",
          `Registered model loader ${node.class_type} at node ${nodeId} requires a literal string at input ${input}.`,
        );
      }
      observed.push({
        locator: locatorForGraphValue(folder, value),
        nodeId,
        classType: node.class_type,
        input,
      });
    }
  }
  return observed;
}

/** Require the manifest to cover every graph model locator, and no others. */
export function assertWorkflowModelManifestMatchesGraph(
  manifestValue: unknown,
  workflow: Record<string, unknown>,
): WorkflowModelDependencyManifest {
  const manifest = snapshotWorkflowModelDependencyManifest(manifestValue);
  const expected: ExactGraphUse[] = [];
  for (const artifact of manifest.artifacts) {
    for (const use of artifact.uses) {
      const node = record(workflow[use.nodeId]);
      const inputs = record(node?.inputs);
      if (!node || node.class_type !== use.classType || !inputs) {
        throw new WorkflowModelDependencyError(
          "graph-mismatch",
          `Model dependency ${artifact.locator} does not match node ${use.nodeId} class ${use.classType}.`,
          artifact.locator,
        );
      }
      const value = inputs[use.input];
      if (typeof value !== "string") {
        throw new WorkflowModelDependencyError(
          "graph-mismatch",
          `Model dependency ${artifact.locator} does not target a string at node ${use.nodeId} input ${use.input}.`,
          artifact.locator,
        );
      }
      const contract = loaderContract(use.classType);
      const folder = contract?.modelInputs[use.input];
      if (!folder) {
        throw new WorkflowModelDependencyError(
          "graph-mismatch",
          `Model dependency ${artifact.locator} targets unsupported loader input ${use.classType}.${use.input}.`,
          artifact.locator,
        );
      }
      if (locatorForGraphValue(folder, value) !== artifact.locator) {
        throw new WorkflowModelDependencyError(
          "graph-mismatch",
          `Model dependency ${artifact.locator} does not match node ${use.nodeId} input ${use.input}.`,
          artifact.locator,
        );
      }
      expected.push({ locator: artifact.locator, ...use });
    }
  }

  const observed = exactRegisteredGraphModelUses(workflow);
  expected.sort(compareGraphUses);
  observed.sort(compareGraphUses);
  if (stableJsonSha256(expected) !== stableJsonSha256(observed)) {
    throw new WorkflowModelDependencyError(
      "graph-mismatch",
      "Workflow graph model uses do not exactly match its content-addressed dependency manifest.",
    );
  }
  return manifest;
}

function statSignature(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}

function sameOpenedFile(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative);
}

async function hashOpenedFile(
  handle: Awaited<ReturnType<typeof fs.open>>,
  byteLength: number,
  locator: string,
): Promise<string> {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
  let position = 0;
  while (position < byteLength) {
    const length = Math.min(buffer.byteLength, byteLength - position);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (bytesRead === 0) {
      throw new WorkflowModelDependencyError(
        "changed-during-verification",
        `Workflow model dependency reached EOF before its accepted byte length: ${locator}.`,
        locator,
      );
    }
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return hash.digest("hex");
}

async function verifyOneArtifact(
  root: string,
  artifact: WorkflowModelDependencyArtifact,
  options: WorkflowModelDependencyVerificationOptions,
): Promise<VerifiedArtifactPathIdentity> {
  if (!isSafeLocator(artifact.locator)) {
    throw new WorkflowModelDependencyError(
      "unsafe-locator",
      `Unsafe workflow model dependency locator ${JSON.stringify(artifact.locator)}.`,
      artifact.locator,
    );
  }
  const lexicalCandidate = path.resolve(root, ...artifact.locator.split("/"));
  if (!isInside(root, lexicalCandidate)) {
    throw new WorkflowModelDependencyError(
      "path-escape",
      `Workflow model dependency escaped the configured models directory: ${artifact.locator}.`,
      artifact.locator,
    );
  }

  let pathStat: BigIntStats;
  let realCandidate: string;
  try {
    pathStat = await fs.lstat(lexicalCandidate, { bigint: true });
    if (
      pathStat.isSymbolicLink()
      || !pathStat.isFile()
      || pathStat.nlink !== SINGLE_LINK_COUNT
    ) {
      throw new WorkflowModelDependencyError(
        "not-regular-file",
        `Workflow model dependency is not a single-link regular non-symlink file: ${artifact.locator}.`,
        artifact.locator,
      );
    }
    realCandidate = await fs.realpath(lexicalCandidate);
  } catch (error) {
    if (error instanceof WorkflowModelDependencyError) throw error;
    throw new WorkflowModelDependencyError(
      "missing-artifact",
      `Workflow model dependency is unavailable: ${artifact.locator}.`,
      artifact.locator,
      { cause: error },
    );
  }
  if (!isInside(root, realCandidate)) {
    throw new WorkflowModelDependencyError(
      "path-escape",
      `Workflow model dependency resolves outside the configured models directory: ${artifact.locator}.`,
      artifact.locator,
    );
  }

  await options.afterResolveBeforeOpen?.(realCandidate);

  let handle: Awaited<ReturnType<typeof fs.open>>;
  try {
    handle = await fs.open(
      realCandidate,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
    );
  } catch (error) {
    throw new WorkflowModelDependencyError(
      "missing-artifact",
      `Workflow model dependency could not be opened safely: ${artifact.locator}.`,
      artifact.locator,
      { cause: error },
    );
  }
  try {
    const pre = await handle.stat({ bigint: true });
    if (!pre.isFile() || pre.nlink !== SINGLE_LINK_COUNT) {
      throw new WorkflowModelDependencyError(
        "not-regular-file",
        `Workflow model dependency is not a single-link regular non-symlink file: ${artifact.locator}.`,
        artifact.locator,
      );
    }
    if (!sameOpenedFile(pathStat, pre)) {
      throw new WorkflowModelDependencyError(
        "changed-during-verification",
        `Workflow model dependency changed before verification: ${artifact.locator}.`,
        artifact.locator,
      );
    }
    const preByteLength = Number(pre.size);
    if (
      !Number.isSafeInteger(preByteLength)
      || preByteLength !== artifact.byteLength
    ) {
      throw new WorkflowModelDependencyError(
        "byte-length-mismatch",
        `Workflow model dependency byte length drifted for ${artifact.locator}: expected ${artifact.byteLength}, observed ${String(pre.size)}.`,
        artifact.locator,
      );
    }
    const signature = statSignature(pre);
    await options.afterPreStatBeforeHash?.(realCandidate);
    const prior = hashCache().get(realCandidate);
    const sha256 = prior?.signature === signature
      ? prior.sha256
      : await hashOpenedFile(handle, preByteLength, artifact.locator);

    await options.afterHashBeforePostStat?.(realCandidate);

    const post = await handle.stat({ bigint: true });
    let finalPathStat: BigIntStats;
    let finalRealCandidate: string;
    try {
      finalPathStat = await fs.lstat(lexicalCandidate, { bigint: true });
      finalRealCandidate = await fs.realpath(lexicalCandidate);
    } catch (error) {
      throw new WorkflowModelDependencyError(
        "changed-during-verification",
        `Workflow model dependency disappeared during verification: ${artifact.locator}.`,
        artifact.locator,
        { cause: error },
      );
    }
    if (
      finalPathStat.isSymbolicLink()
      || !finalPathStat.isFile()
      || finalPathStat.nlink !== SINGLE_LINK_COUNT
      || post.nlink !== SINGLE_LINK_COUNT
      || finalRealCandidate !== realCandidate
      || !isInside(root, finalRealCandidate)
      || !sameOpenedFile(pre, post)
      || !sameOpenedFile(post, finalPathStat)
      || statSignature(pre) !== statSignature(post)
      || statSignature(post) !== statSignature(finalPathStat)
    ) {
      throw new WorkflowModelDependencyError(
        "changed-during-verification",
        `Workflow model dependency changed while it was being verified: ${artifact.locator}.`,
        artifact.locator,
      );
    }

    const byteLength = Number(post.size);
    if (!Number.isSafeInteger(byteLength) || byteLength !== artifact.byteLength) {
      throw new WorkflowModelDependencyError(
        "byte-length-mismatch",
        `Workflow model dependency byte length drifted for ${artifact.locator}: expected ${artifact.byteLength}, observed ${String(post.size)}.`,
        artifact.locator,
      );
    }
    if (sha256 !== artifact.sha256) {
      throw new WorkflowModelDependencyError(
        "sha256-mismatch",
        `Workflow model dependency SHA-256 drifted for ${artifact.locator}: expected ${artifact.sha256}, observed ${sha256}.`,
        artifact.locator,
      );
    }
    if (prior?.signature !== signature) {
      hashCache().set(realCandidate, { signature, sha256 });
    }
    return { artifact, lexicalCandidate, realCandidate, signature };
  } finally {
    await handle.close();
  }
}

async function revalidateArtifactPathIdentity(
  root: string,
  identity: VerifiedArtifactPathIdentity,
): Promise<void> {
  const { artifact, lexicalCandidate, realCandidate, signature } = identity;
  let pathStat: BigIntStats;
  let observedRealCandidate: string;
  try {
    pathStat = await fs.lstat(lexicalCandidate, { bigint: true });
    observedRealCandidate = await fs.realpath(lexicalCandidate);
  } catch (error) {
    throw new WorkflowModelDependencyError(
      "changed-during-verification",
      `Workflow model dependency disappeared before aggregate verification completed: ${artifact.locator}.`,
      artifact.locator,
      { cause: error },
    );
  }
  if (
    pathStat.isSymbolicLink()
    || !pathStat.isFile()
    || pathStat.nlink !== SINGLE_LINK_COUNT
    || observedRealCandidate !== realCandidate
    || !isInside(root, observedRealCandidate)
    || statSignature(pathStat) !== signature
  ) {
    throw new WorkflowModelDependencyError(
      "changed-during-verification",
      `Workflow model dependency changed before aggregate verification completed: ${artifact.locator}.`,
      artifact.locator,
    );
  }

  let handle: Awaited<ReturnType<typeof fs.open>>;
  try {
    handle = await fs.open(
      realCandidate,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
    );
  } catch (error) {
    throw new WorkflowModelDependencyError(
      "changed-during-verification",
      `Workflow model dependency could not be reopened for aggregate verification: ${artifact.locator}.`,
      artifact.locator,
      { cause: error },
    );
  }
  try {
    const openedStat = await handle.stat({ bigint: true });
    let finalPathStat: BigIntStats;
    let finalRealCandidate: string;
    try {
      finalPathStat = await fs.lstat(lexicalCandidate, { bigint: true });
      finalRealCandidate = await fs.realpath(lexicalCandidate);
    } catch (error) {
      throw new WorkflowModelDependencyError(
        "changed-during-verification",
        `Workflow model dependency disappeared during aggregate verification: ${artifact.locator}.`,
        artifact.locator,
        { cause: error },
      );
    }
    if (
      !openedStat.isFile()
      || openedStat.nlink !== SINGLE_LINK_COUNT
      || finalPathStat.isSymbolicLink()
      || !finalPathStat.isFile()
      || finalPathStat.nlink !== SINGLE_LINK_COUNT
      || finalRealCandidate !== realCandidate
      || !isInside(root, finalRealCandidate)
      || !sameOpenedFile(openedStat, finalPathStat)
      || statSignature(openedStat) !== signature
      || statSignature(finalPathStat) !== signature
    ) {
      throw new WorkflowModelDependencyError(
        "changed-during-verification",
        `Workflow model dependency changed during aggregate verification: ${artifact.locator}.`,
        artifact.locator,
      );
    }
  } finally {
    await handle.close();
  }
}

/**
 * Verify that every required dependency is a current exact local file before
 * submission. This is intentionally not a claim about external consumption.
 */
export async function assertWorkflowModelDependenciesCurrent(
  manifestValue: unknown,
  options: WorkflowModelDependencyVerificationOptions = {},
): Promise<WorkflowModelDependencyVerification> {
  const manifest = snapshotWorkflowModelDependencyManifest(manifestValue);
  const configuredRoot = path.resolve(
    options.modelsDir ?? process.env.COMFY_MODELS_DIR ?? DEFAULT_MODELS_DIR,
  );
  let root: string;
  try {
    root = await fs.realpath(configuredRoot);
    const rootStat = await fs.stat(root);
    if (!rootStat.isDirectory()) throw new Error("models root is not a directory");
  } catch (error) {
    throw new WorkflowModelDependencyError(
      "missing-artifact",
      "Configured ComfyUI models directory is unavailable.",
      null,
      { cause: error },
    );
  }

  const identities: VerifiedArtifactPathIdentity[] = [];
  for (const artifact of manifest.artifacts) {
    identities.push(await verifyOneArtifact(root, artifact, options));
  }
  for (const identity of identities) {
    await revalidateArtifactPathIdentity(root, identity);
  }
  return deepFreeze({
    manifestSha256: manifest.manifestSha256,
    verifiedAt: new Date().toISOString(),
    artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({
      role,
      locator,
      byteLength,
      sha256,
    })),
  });
}
