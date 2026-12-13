/**
 * THE MODELS PAGE'S READING OF WHAT IS INSTALLED (owner, 2026-11-17: "put a agent on the models page and give it a
 * overhaul as well"). The page was ComfyUI's folders dumped as file names: sixty LoRAs named by a hash, 312 source files
 * of node packs, and nothing saying what a model does, how big it is, or whether this machine's workflows need it.
 *
 * This module reads three declarations that already exist and invents none:
 *   - the names ComfyUI lists (`listModels`, GET /models/<folder>);
 *   - each catalog package's model manifest (lib/comfy/workflow-catalog-manifest.ts), with the plain name, step and
 *     machine the Templates page already reads for that package (components/workflow-catalog-browser.tsx); and
 *   - the adapter registry (lib/adapters/), which names the cast member, training run and checkpoint behind each
 *     `loras/cockpit/<sha256>.safetensors`.
 * A model's status is those three side by side: a verified package that runs on this machine names it ("used"), only a
 * package scoped to another machine names it ("elsewhere"), nothing current names it ("unused"), or a verified package
 * here names it and ComfyUI does not list it ("missing"). It decides nothing a gate decides: the catalog, the hardware
 * scope and the worker's hash check own what may run.
 *
 * Client-safe: plain data and pure functions.
 */

export const MODEL_JOBS = ["stills", "motion", "effects", "words", "decoders", "upscalers", "lab", "adapters", "other"] as const;
/** What a model does in a film: the page's sections, in the order a film is made. */
export type ModelJob = (typeof MODEL_JOBS)[number];

/** missing: a ready workflow here loads it and it is not installed. unknown: the catalog or the registry could not be read. */
export type ModelStatus = "missing" | "used" | "elsewhere" | "unused" | "unknown";

/** The Templates page's step for a package. */
export type WorkflowStep = "stills" | "motion" | "effects" | "lab" | "other";

export interface InventoryModelUse {
  readonly nodeId: string;
  readonly classType: string;
  readonly input: string;
}

/** One row of a package's model manifest. */
export interface InventoryManifestModel {
  readonly role: string;
  /** Relative to ComfyUI's models directory: `<folder>/<file>`. */
  readonly locator: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly uses: readonly InventoryModelUse[];
}

/** One catalog package, as the page reads it. */
export interface InventoryWorkflow {
  readonly id: string;
  /** Its plain name on the Templates page ("Still from words"). */
  readonly name: string;
  readonly step: WorkflowStep;
  readonly engine: string | null;
  /** lib/system/hardware/workflow-hosts.json runs it on this machine (or on every machine). */
  readonly here: boolean;
  /** The catalog's operational status; only a sovereign (verified) package runs. */
  readonly status: "sovereign" | "unverified" | "quarantined" | "retired";
  /** The machines it is scoped to ("the RTX 5090"); empty when every machine runs it. */
  readonly hostLabels: readonly string[];
  readonly models: readonly InventoryManifestModel[];
  /** It declares an adapter slot: a Run binds one registered adapter to it. */
  readonly loadsAdapters: boolean;
}

/** One registered adapter (lib/adapters/adapter-registry.ts), as the page reads it. */
export interface InventoryAdapter {
  readonly sha256: string;
  readonly subject: string;
  readonly trigger: string;
  readonly state: "candidate" | "available" | "retired" | "revoked";
  readonly stateReason: string | null;
  readonly byteLength: number;
  /** `loras/cockpit/<sha256>.safetensors`. */
  readonly locator: string;
  readonly trainingRunId: string | null;
  readonly checkpointStep: number | null;
  readonly importedAt: string;
  /** The transformer it was trained on, as a models-directory locator, when the registry knows it. */
  readonly baseLocator: string | null;
  /** Where its bytes were read from, relative to the trainers directory. */
  readonly sourcePath: string;
  readonly licence: string;
}

/** A package that names a model, with the manifest row that names it. */
export interface ModelUser {
  readonly workflow: InventoryWorkflow;
  readonly role: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly uses: readonly InventoryModelUse[];
}

export type ModelKind =
  | "image-model"
  | "video-model"
  | "text-encoder"
  | "image-decoder"
  | "video-decoder"
  | "sound-decoder"
  | "spatial-upscaler"
  | "temporal-upscaler"
  | "effect-adapter"
  | "adapter"
  | "trained-adapter"
  | "patch"
  | "file";

export interface ModelEntry {
  /** `<folder>/<file>`, relative to ComfyUI's models directory: the entry's identity. */
  readonly locator: string;
  readonly folder: string;
  /** As ComfyUI lists it inside its folder (may hold a subfolder, `cockpit/<sha>.safetensors`). */
  readonly file: string;
  readonly installed: boolean;
  readonly kind: ModelKind;
  readonly job: ModelJob;
  readonly status: ModelStatus;
  /** Every package whose manifest names it, in catalog order. */
  readonly users: readonly ModelUser[];
  /** On disk when read, else what a manifest or the registry pins; null when nothing says. */
  readonly bytes: number | null;
  /** The bytes came from a stat of the installed file. */
  readonly bytesMeasured: boolean;
  /** For `loras/cockpit/<sha256>.safetensors`: the SHA-256 its name carries. */
  readonly adapterSha: string | null;
  /** Its registry record, when the registry holds one. */
  readonly adapter: InventoryAdapter | null;
  /** How many registered adapters the registry says were trained on this file. */
  readonly trainedOn: number;
}

export interface NodePack {
  /** The top-level folder under custom_nodes. */
  readonly name: string;
  readonly files: readonly string[];
  /** One of the studio's own packs (comfy-nodes/ in this repository). */
  readonly own: boolean;
}

export interface ModelInventory {
  readonly entries: readonly ModelEntry[];
  readonly packs: readonly NodePack[];
  /** Files directly in custom_nodes, and caches, that belong to no pack. */
  readonly looseNodeFiles: readonly string[];
  /** Files ComfyUI lists that are not model weights (configs, fonts), by folder. */
  readonly otherFiles: readonly { readonly folder: string; readonly files: readonly string[] }[];
  /** The verified packages that run on this machine. */
  readonly readyHere: number;
  readonly catalogKnown: boolean;
  readonly registryKnown: boolean;
}

const WEIGHTS = /\.(safetensors|sft|ckpt|pt|pth|bin|gguf|onnx)$/i;
const ADAPTER_FILE = /^cockpit\/([a-f0-9]{64})\.safetensors$/;
const NODE_FOLDER = "custom_nodes";

/** A file whose bytes are model weights, by its extension. */
export function isModelFile(name: string): boolean {
  return WEIGHTS.test(name);
}

function splitLocator(locator: string): { folder: string; file: string } {
  const at = locator.indexOf("/");
  return at < 0 ? { folder: "", file: locator } : { folder: locator.slice(0, at), file: locator.slice(at + 1) };
}

const baseName = (file: string) => file.split("/").at(-1)!.replace(WEIGHTS, "");
const normalised = (file: string) => baseName(file).toLowerCase().replace(/_/g, "-");
const LTX = /^ltx/;

function kindOf(folder: string, file: string, role: string | null): ModelKind {
  const name = normalised(file);
  if (folder === "loras" && ADAPTER_FILE.test(file)) return "trained-adapter";
  switch (role) {
    case "ltx-transformer":
      return "video-model";
    case "diffusion-model":
      return LTX.test(name) ? "video-model" : "image-model";
    case "text-encoder":
      return "text-encoder";
    case "video-vae":
      return "video-decoder";
    case "audio-vae":
      return "sound-decoder";
    case "vae":
      return /audio/.test(name) ? "sound-decoder" : /video|^ltx/.test(name) ? "video-decoder" : "image-decoder";
    case "latent-spatial-upscaler":
    case "latent-upscaler":
      return "spatial-upscaler";
    case "latent-temporal-upscaler":
      return "temporal-upscaler";
    case "ic-lora":
      return "effect-adapter";
    case "lora":
    case "distilled-lora":
      return "adapter";
    case "subject-adapter":
      return "trained-adapter";
    default:
      break;
  }
  if (["diffusion_models", "unet", "checkpoints"].includes(folder)) return /^(ltx|wan|hunyuan)|video/.test(name) ? "video-model" : "image-model";
  if (["text_encoders", "clip"].includes(folder)) return "text-encoder";
  if (folder === "vae") return /audio/.test(name) ? "sound-decoder" : /video|^ltx/.test(name) ? "video-decoder" : "image-decoder";
  if (["latent_upscale_models", "upscale_models"].includes(folder)) return /temporal/.test(name) ? "temporal-upscaler" : "spatial-upscaler";
  if (folder === "loras") return /ic-lora/.test(name) ? "effect-adapter" : "adapter";
  if (folder === "model_patches") return "patch";
  return "file";
}

function jobOf(kind: ModelKind, file: string, users: readonly ModelUser[]): ModelJob {
  if (kind === "trained-adapter") return "adapters";
  if (users.length > 0 && users.every((user) => user.workflow.step === "lab")) return "lab";
  const steps = new Set(users.map((user) => user.workflow.step));
  switch (kind) {
    case "image-model":
      return "stills";
    case "video-model":
      return "motion";
    case "text-encoder":
      return "words";
    case "image-decoder":
    case "video-decoder":
    case "sound-decoder":
      return "decoders";
    case "spatial-upscaler":
    case "temporal-upscaler":
      return "upscalers";
    case "effect-adapter":
    case "adapter":
      if (steps.has("effects")) return "effects";
      if (steps.has("motion")) return "motion";
      if (steps.has("stills")) return "stills";
      return kind === "effect-adapter" ? "effects" : LTX.test(normalised(file)) ? "motion" : "other";
    case "patch":
      return LTX.test(normalised(file)) ? "motion" : "other";
    default:
      return "other";
  }
}

const STATUS_RANK: Readonly<Record<ModelStatus, number>> = { missing: 0, used: 1, elsewhere: 2, unknown: 3, unused: 4 };

/** The verified packages here that name the entry. */
export function usersHere(entry: Pick<ModelEntry, "users">): readonly ModelUser[] {
  return entry.users.filter((user) => user.workflow.status === "sovereign" && user.workflow.here);
}

/** The verified packages elsewhere that name the entry. */
export function usersElsewhere(entry: Pick<ModelEntry, "users">): readonly ModelUser[] {
  return entry.users.filter((user) => user.workflow.status === "sovereign" && !user.workflow.here);
}

/**
 * Every installed file ComfyUI lists, read against the catalog's manifests and the adapter registry, plus each model a
 * verified package on this machine needs that ComfyUI does not list. `workflows` or `adapters` null means that
 * declaration could not be read: no status is claimed from it. Offline (nothing listed), nothing is called missing.
 */
export function modelInventory(input: {
  readonly installed: Readonly<Record<string, readonly string[]>>;
  readonly online: boolean;
  readonly workflows: readonly InventoryWorkflow[] | null;
  readonly adapters: readonly InventoryAdapter[] | null;
  /** Bytes on disk by locator, from a read-only stat; absent where none was read. */
  readonly sizes?: Readonly<Record<string, number>>;
}): ModelInventory {
  const sizes = input.sizes ?? {};
  const usersByLocator = new Map<string, ModelUser[]>();
  for (const workflow of input.workflows ?? []) {
    for (const model of workflow.models) {
      const list = usersByLocator.get(model.locator) ?? [];
      list.push({ workflow, role: model.role, sha256: model.sha256, byteLength: model.byteLength, uses: model.uses });
      usersByLocator.set(model.locator, list);
    }
  }
  const adapterBySha = new Map((input.adapters ?? []).map((adapter) => [adapter.sha256, adapter]));
  const trainedOn = new Map<string, number>();
  for (const adapter of input.adapters ?? []) if (adapter.baseLocator) trainedOn.set(adapter.baseLocator, (trainedOn.get(adapter.baseLocator) ?? 0) + 1);
  const adaptersLoadable = (input.workflows ?? []).some((workflow) => workflow.loadsAdapters && workflow.status === "sovereign" && workflow.here);

  const entries: ModelEntry[] = [];
  const packs = new Map<string, string[]>();
  const looseNodeFiles: string[] = [];
  const otherFiles: { folder: string; files: string[] }[] = [];
  const seen = new Set<string>();

  for (const folder of Object.keys(input.installed).sort()) {
    const files = input.installed[folder];
    if (folder === NODE_FOLDER) {
      for (const file of files) {
        const at = file.indexOf("/");
        const pack = at > 0 ? file.slice(0, at) : null;
        if (pack && pack !== "__pycache__") packs.set(pack, [...(packs.get(pack) ?? []), file]);
        else looseNodeFiles.push(file);
      }
      continue;
    }
    const nonModels = files.filter((file) => !isModelFile(file));
    if (nonModels.length > 0) otherFiles.push({ folder, files: nonModels });
    for (const file of files) {
      if (!isModelFile(file)) continue;
      const locator = `${folder}/${file}`;
      if (seen.has(locator)) continue;
      seen.add(locator);
      const users = usersByLocator.get(locator) ?? [];
      const adapterSha = folder === "loras" ? ADAPTER_FILE.exec(file)?.[1] ?? null : null;
      const adapter = adapterSha ? adapterBySha.get(adapterSha) ?? null : null;
      const kind = kindOf(folder, file, dominantRole(users));
      let status: ModelStatus;
      if (kind === "trained-adapter") {
        status = input.adapters === null || input.workflows === null
          ? "unknown"
          : adapter && (adapter.state === "candidate" || adapter.state === "available") && adaptersLoadable ? "used" : "unused";
      } else if (input.workflows === null) {
        status = "unknown";
      } else {
        status = usersHere({ users }).length > 0 ? "used" : usersElsewhere({ users }).length > 0 ? "elsewhere" : "unused";
      }
      const measured = Object.hasOwn(sizes, locator) ? sizes[locator] : null;
      entries.push({
        locator,
        folder,
        file,
        installed: true,
        kind,
        job: jobOf(kind, file, users),
        status,
        users,
        bytes: measured ?? users[0]?.byteLength ?? adapter?.byteLength ?? null,
        bytesMeasured: measured !== null,
        adapterSha,
        adapter,
        trainedOn: trainedOn.get(locator) ?? 0,
      });
    }
  }

  /* What a verified package here names and ComfyUI does not list. Offline, ComfyUI listed nothing, so nothing is missing. */
  if (input.online) {
    for (const [locator, users] of usersByLocator) {
      if (seen.has(locator) || usersHere({ users }).length === 0) continue;
      seen.add(locator);
      const { folder, file } = splitLocator(locator);
      const kind = kindOf(folder, file, dominantRole(users));
      entries.push({
        locator,
        folder,
        file,
        installed: false,
        kind,
        job: jobOf(kind, file, users),
        status: "missing",
        users,
        bytes: users[0]?.byteLength ?? null,
        bytesMeasured: false,
        adapterSha: null,
        adapter: null,
        trainedOn: trainedOn.get(locator) ?? 0,
      });
    }
  }

  entries.sort((a, b) =>
    MODEL_JOBS.indexOf(a.job) - MODEL_JOBS.indexOf(b.job)
    || STATUS_RANK[a.status] - STATUS_RANK[b.status]
    || usersHere(b).length - usersHere(a).length
    || (b.bytes ?? 0) - (a.bytes ?? 0)
    || a.locator.localeCompare(b.locator));

  return {
    entries,
    packs: [...packs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, files]) => ({ name, files, own: /^cockpit-/.test(name) })),
    looseNodeFiles,
    otherFiles,
    readyHere: (input.workflows ?? []).filter((workflow) => workflow.status === "sovereign" && workflow.here).length,
    catalogKnown: input.workflows !== null,
    registryKnown: input.adapters !== null,
  };
}

/** The role most of a model's manifests give it (two packages can name one file in different roles). */
function dominantRole(users: readonly ModelUser[]): string | null {
  const counts = new Map<string, number>();
  for (const user of users) counts.set(user.role, (counts.get(user.role) ?? 0) + 1);
  let best: string | null = null;
  for (const [role, count] of counts) if (best === null || count > counts.get(best)!) best = role;
  return best;
}

/** The roles every manifest gives a model, most common first. */
export function modelRoles(entry: Pick<ModelEntry, "users">): readonly string[] {
  const counts = new Map<string, number>();
  for (const user of entry.users) counts.set(user.role, (counts.get(user.role) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([role]) => role);
}

// ── Plain words ──────────────────────────────────────────────────────────────

const FAMILIES: readonly (readonly [RegExp, string])[] = [
  [/^ltx-?2\.5/, "LTX 2.5"],
  [/^ltx-?2\.3/, "LTX 2.3"],
  [/^ltxv?/, "LTX"],
  [/^flux-?2-klein/, "FLUX.2 klein"],
  [/^flux-?2/, "FLUX.2"],
  [/^flux/, "FLUX"],
  [/^qwen-image-edit/, "Qwen Image Edit"],
  [/^qwen-image/, "Qwen Image"],
  [/^z-image-turbo/, "Z-Image Turbo"],
  [/^z-image/, "Z-Image"],
  [/^gemma-?4/, "Gemma 4"],
  [/^gemma/, "Gemma"],
  [/^qwen-2\.5-vl/, "Qwen 2.5 VL"],
  [/^qwen-?3/, "Qwen 3"],
  [/^qwen/, "Qwen"],
];

const PRECISION: readonly (readonly [RegExp, string])[] = [
  [/^bf16$/, "BF16"],
  [/^fp16$/, "FP16"],
  [/^fp32$/, "FP32"],
  [/^fp8/, "FP8"],
  [/^int8$/, "INT8"],
  [/^int4$/, "INT4"],
];
const DROP = new Set(["comfy", "convrot", "scaled", "e4m3fn", "mixed", "transformer", "vae", "lora", "ic", "latent", "with", "proj", "model"]);
const UPPER = new Set(["msr", "vl", "ae"]);
const WORDS: Readonly<Record<string, string>> = { it: "instruct", x2: "×2" };

/** A file name read as words: its family, the words left, its precision and version. */
export function readModelName(file: string): { readonly family: string | null; readonly words: readonly string[]; readonly precision: string | null; readonly version: string | null; readonly forFamily: string | null } {
  let rest = normalised(file);
  let family: string | null = null;
  for (const [pattern, label] of FAMILIES) {
    const match = pattern.exec(rest);
    if (match) {
      family = label;
      rest = rest.slice(match[0].length);
      break;
    }
  }
  /* "gemma4-12b-with-proj-ltx-2.5": the text encoder made for an engine. */
  let forFamily: string | null = null;
  const made = /-with-proj-(ltx-?2\.\d)/.exec(rest);
  if (made) {
    forFamily = FAMILIES.find(([pattern]) => pattern.test(made[1]))?.[1] ?? null;
    rest = rest.replace(made[0], "");
  }
  const tokens = rest.split("-").filter(Boolean);
  let precision: string | null = null;
  let version: string | null = null;
  const words: string[] = [];
  for (const [index, token] of tokens.entries()) {
    const last = index === tokens.length - 1;
    const exact = PRECISION.find(([pattern]) => pattern.test(token));
    if (exact || /fp8|bf16|int8/.test(token)) {
      precision ??= exact ? exact[1] : token.includes("fp8") ? "FP8" : token.includes("int8") ? "INT8" : "BF16";
    } else if (DROP.has(token) || /^ref\d/.test(token)) {
      /* Packaging words, never the model's name. */
    } else if (last && /^v?\d+\.\d+$/.test(token)) {
      version = token.replace(/^v/, "");
    } else if (last && /^v\d+$/.test(token)) {
      version = token.slice(1);
    } else if (/^(\d+(\.\d+)?|e\d+)b$/.test(token) || UPPER.has(token)) {
      words.push(token.toUpperCase());
    } else {
      words.push(WORDS[token] ?? token);
    }
  }
  return { family, words, precision, version, forFamily };
}

const capitalise = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
const VARIANT = new Set(["dev", "distilled", "base", "turbo", "instruct"]);

/** The engines a model serves: its users' engines, or the family its name carries. */
export function modelEngines(entry: Pick<ModelEntry, "users" | "file" | "kind" | "adapter">): readonly string[] {
  const engines = [...new Set(entry.users.map((user) => user.workflow.engine).filter((engine): engine is string => engine !== null))];
  if (engines.length > 0) return engines;
  /* A trained adapter's engine is the transformer the registry says it was trained on. */
  if (entry.kind === "trained-adapter") {
    const base = entry.adapter?.baseLocator ? readModelName(entry.adapter.baseLocator).family : null;
    return base ? [base] : [];
  }
  const { family, forFamily } = readModelName(entry.file);
  return forFamily ? [forFamily] : family ? [family.replace(/ (Turbo|Edit)$/, "")] : [];
}

/** A model's plain name: what it is called, never its file name. */
export function modelTitle(entry: Pick<ModelEntry, "file" | "kind" | "users" | "adapter">): string {
  if (entry.kind === "trained-adapter") return entry.adapter ? `${entry.adapter.subject} adapter` : "Trained adapter";
  const { family, words } = readModelName(entry.file);
  const owner = family ?? modelEngines({ ...entry, file: "", adapter: null })[0] ?? null;
  const named = (list: readonly string[]) => list.map((word, index) => (index === 0 && !family ? capitalise(word) : VARIANT.has(word) ? capitalise(word) : word)).join(" ");
  switch (entry.kind) {
    case "image-decoder":
    case "video-decoder":
    case "sound-decoder": {
      const noun = entry.kind === "video-decoder" ? "video decoder" : entry.kind === "sound-decoder" ? "sound decoder" : "decoder";
      const extra = words.filter((word) => !/^(video|audio|image)$/.test(word));
      const head = owner ? `${owner.replace(/ (klein|Turbo|Edit)$/, "")} ${noun}` : capitalise(noun === "decoder" ? "image decoder" : noun);
      return extra.length > 0 && !owner ? `${head} (${extra.join(" ")})` : head;
    }
    case "spatial-upscaler":
    case "temporal-upscaler": {
      const what = entry.kind === "temporal-upscaler" ? "temporal upscaler" : "spatial upscaler";
      const times = words.includes("×2") ? " ×2" : "";
      return `${owner ? `${owner} ` : ""}${owner ? what : capitalise(what)}${times}`;
    }
    case "effect-adapter":
    case "adapter": {
      /* "distilled lora 450" reads "Distilled adapter 450": the words name it, a bare number follows. */
      const named = words.filter((word) => word !== "22B");
      const text = named.filter((word) => !/^\d+$/.test(word)).join(" ");
      const numbers = named.filter((word) => /^\d+$/.test(word));
      return `${capitalise(text || "unnamed")} adapter${numbers.length > 0 ? ` ${numbers.join(" ")}` : ""}`;
    }
    case "patch": {
      const text = words.join(" ");
      return family ? `${family} ${text}` : capitalise(text || "model patch");
    }
    default: {
      const text = named(words);
      return family ? `${family}${text ? ` ${text}` : ""}` : capitalise(text || baseName(entry.file));
    }
  }
}

/** Small facts its name carries: precision, version, the engine an encoder was made for. */
export function modelTags(entry: Pick<ModelEntry, "file" | "kind">): readonly string[] {
  if (entry.kind === "trained-adapter") return [];
  const { precision, version, forFamily, words } = readModelName(entry.file);
  const tags: string[] = [];
  if (forFamily) tags.push(`Made for ${forFamily}`);
  if ((entry.kind === "video-decoder" || entry.kind === "image-decoder") && words.includes("conv")) tags.push("Conv");
  if (precision) tags.push(precision);
  if (version) tags.push(`v${version}`);
  return tags;
}

/** One line of what the model does in a film. */
export function modelLine(entry: Pick<ModelEntry, "kind" | "file" | "users" | "adapter" | "job">): string {
  const engines = modelEngines({ ...entry });
  const forEngine = engines.length > 0 ? ` for ${engines.join(" and ")}` : "";
  switch (entry.kind) {
    case "image-model":
      return "The image model: it draws each picture from your words and references.";
    case "video-model":
      return "The video model: it draws each take, its pictures and its sound together.";
    case "text-encoder":
      return `Reads your words${forEngine}, so the engine knows what to draw.`;
    case "image-decoder":
      return `Turns the image model's work into pixels${forEngine}.`;
    case "video-decoder":
      return `Turns the video model's work into frames${forEngine}.`;
    case "sound-decoder":
      return `Turns the video model's work into sound${forEngine}.`;
    case "spatial-upscaler":
      return "Doubles a take's size between its two passes.";
    case "temporal-upscaler":
      return "Doubles a take's frames, for smoother motion.";
    case "effect-adapter":
      return entry.job === "effects" ? "An effect adapter: a clip effect loads it to rework a take." : `A guide adapter the video model loads${entry.job === "lab" ? " in the R&D Lab" : ""}.`;
    case "adapter":
      return entry.job === "lab" ? "An adapter only R&D Lab experiments load." : `An adapter the video model loads to change how a take moves.`;
    case "trained-adapter":
      return entry.adapter
        ? `Trained to hold ${entry.adapter.subject}'s look in a take. A Lab run that names it loads it, and its words must carry "${entry.adapter.trigger}".`
        : "An adapter the studio trained. The adapter registry holds no record of it.";
    case "patch":
      return "A patch for a model's weights.";
    default:
      return "A model file ComfyUI can load.";
  }
}

/** Distinct plain names of the packages, in the order given (a CRF 12 master shares its parent's name). */
export function workflowNames(users: readonly ModelUser[]): readonly string[] {
  return [...new Set(users.map((user) => user.workflow.name))];
}

/** "a", "a and b", "a, b and c" (or "a or b", for machines: a package runs on any one of them). */
export function listWords(items: readonly string[], conjunction: "and" | "or" = "and"): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${conjunction} ${items.at(-1)}`;
}

/** The card's "used by" sentence: at most `limit` names, then how many more. */
export function usedBySentence(entry: Pick<ModelEntry, "status" | "users" | "kind" | "adapter"> & { readonly trainedOn?: number }, limit = 3): string {
  if (entry.kind === "trained-adapter") {
    if (!entry.adapter) return "Not in the adapter registry.";
    return entry.status === "used" ? "A Lab run with an adapter slot can load it." : `${capitalise(entry.adapter.state)}: no new run can load it.`;
  }
  const here = workflowNames(usersHere(entry));
  if (entry.status === "unknown") return "Which workflows load it is not known.";
  if (entry.status === "elsewhere") {
    const where = [...new Set(usersElsewhere(entry).flatMap((user) => user.workflow.hostLabels))];
    return `Its workflows run on ${where.length > 0 ? listWords(where, "or") : "another machine"}, not here.`;
  }
  if (here.length === 0) {
    const base = entry.trainedOn ? ` ${entry.trainedOn === 1 ? "One trained adapter was" : `${entry.trainedOn} trained adapters were`} trained on it.` : "";
    return `${entry.users.length > 0 ? "No current workflow loads it; only retired or unverified templates name it." : "No workflow loads it."}${base}`;
  }
  const lead = entry.status === "missing" ? "Needed by" : "Used by";
  /* "Animate a still, one pass" is one name: when a name holds a comma, every name is quoted so the list still reads. */
  const names = here.some((name) => name.includes(",")) ? here.map((name) => `“${name}”`) : here;
  if (names.length <= limit) return `${lead} ${listWords(names)}.`;
  return `${lead} ${names.slice(0, limit - 1).join(", ")} and ${names.length - (limit - 1)} more.`;
}

// ── Trained adapters, by training run ────────────────────────────────────────

export interface AdapterRun {
  /** The training run id, or "none" (a registered adapter with no run), or "unregistered". */
  readonly key: string;
  readonly runId: string | null;
  readonly subject: string | null;
  readonly triggers: readonly string[];
  /** Its checkpoints, earliest step first. */
  readonly entries: readonly ModelEntry[];
  readonly bytes: number;
  readonly latest: string | null;
}

/** The trained adapters grouped by the training run each came from; the newest run first, unregistered files last. */
export function adapterRuns(entries: readonly ModelEntry[]): readonly AdapterRun[] {
  const groups = new Map<string, ModelEntry[]>();
  for (const entry of entries) {
    if (entry.kind !== "trained-adapter") continue;
    const key = entry.adapter ? entry.adapter.trainingRunId ?? "none" : "unregistered";
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const runs = [...groups.entries()].map(([key, list]): AdapterRun => {
    const sorted = [...list].sort((a, b) => (a.adapter?.checkpointStep ?? 0) - (b.adapter?.checkpointStep ?? 0) || a.locator.localeCompare(b.locator));
    const imports = sorted.map((entry) => entry.adapter?.importedAt).filter((at): at is string => typeof at === "string").sort();
    const subjects = [...new Set(sorted.map((entry) => entry.adapter?.subject).filter((subject): subject is string => !!subject))];
    return {
      key,
      runId: key === "none" || key === "unregistered" ? null : key,
      subject: subjects.length > 0 ? subjects.join(" and ") : null,
      triggers: [...new Set(sorted.map((entry) => entry.adapter?.trigger).filter((trigger): trigger is string => !!trigger))],
      entries: sorted,
      bytes: sorted.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0),
      latest: imports.at(-1) ?? null,
    };
  });
  return runs.sort((a, b) =>
    Number(a.key === "unregistered") - Number(b.key === "unregistered")
    || (b.latest ?? "").localeCompare(a.latest ?? "")
    || a.key.localeCompare(b.key));
}

// ── Sizes and the answer ─────────────────────────────────────────────────────

/** "21.5 GB", "334 MB", "12 KB". Decimal units, as the catalog's own byte counts read on the Templates page. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(2)} TB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}

export interface InventoryAnswer {
  readonly tone: "good" | "warm" | "danger" | "neutral";
  /** The sentence in two parts, so its last words can carry the tone. */
  readonly lead: string;
  readonly emphasis: string;
  readonly detail: string;
}

/** The page's one answer, in plain words. */
export function inventoryAnswer(inventory: ModelInventory, context: { readonly online: boolean; readonly machine: string | null }): InventoryAnswer {
  const here = context.machine ? `this ${context.machine}` : "this machine";
  const models = inventory.entries.filter((entry) => entry.installed && entry.kind !== "trained-adapter");
  if (!context.online) {
    return { tone: "danger", lead: "ComfyUI is", emphasis: "not answering", detail: "No model inventory is available. Check the ComfyUI connection, then refresh." };
  }
  if (!inventory.catalogKnown) {
    return {
      tone: "neutral",
      lead: `${models.length} model${models.length === 1 ? "" : "s"}`,
      emphasis: "installed",
      detail: "The workflow catalog could not be read, so which workflows load each model is not known.",
    };
  }
  const missing = inventory.entries.filter((entry) => entry.status === "missing");
  if (missing.length > 0) {
    const one = missing.length === 1;
    return {
      tone: "warm",
      lead: `${missing.length} model${one ? "" : "s"} ${here} needs`,
      emphasis: one ? "is missing" : "are missing",
      detail: `A ready workflow here loads ${one ? "it" : "them"}, and ComfyUI does not list ${one ? "it" : "them"}: ${listWords(missing.map((entry) => modelTitle(entry)))}.`,
    };
  }
  /* Every installed file no workflow loads, a retired adapter included: the same count the page's "not used" filter holds. */
  const unused = inventory.entries.filter((entry) => entry.installed && entry.status === "unused").length;
  return {
    tone: "good",
    lead: `Everything ${here} needs`,
    emphasis: "is installed",
    detail: `Every model the ${inventory.readyHere} ready workflow${inventory.readyHere === 1 ? "" : "s"} here load${inventory.readyHere === 1 ? "s" : ""} is on disk.${unused > 0 ? ` ${unused} more ${unused === 1 ? "sits" : "sit"} installed with no workflow loading ${unused === 1 ? "it" : "them"}.` : ""}`,
  };
}
