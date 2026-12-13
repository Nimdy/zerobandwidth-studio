/**
 * THE ADAPTER REGISTRY'S WORDS AND RULES (2026-09-28, #181 Phase 3).
 *
 * An ADAPTER is a LoRA file the cockpit has registered: its bytes, copied once
 * to a content-addressed locator under ComfyUI's models directory
 * (`loras/cockpit/<sha256>.safetensors`), so nothing can overwrite it in place
 * and its name IS its identity; plus what it is for (the subject, the engine
 * family, the base transformer it was trained on), where it came from (the
 * training run and checkpoint, the dataset and recipe digests), the trigger
 * its training captions carried, its licence, and its state.
 *
 * WHAT AN ADAPTER NEVER DOES. It is never "activated": nothing splices it into
 * every render of a subject (the deleted Playground's `activeWeightFor`). A
 * Lab Run names it in its own Declared Slot, compile appends ONE row for its
 * bytes to that Run's model manifest, the worker re-hashes it with every
 * other model file, and the receipt records it. And its trigger is never
 * added to anyone's words: a Run whose words lack it is REFUSED
 * (`adapterTriggerRefusal`), and the artist types it (the Cinemagraph
 * precedent, docs/FEATURE_MATRIX.md).
 *
 * STATES. `candidate` (just imported: the Lab may evaluate it), `available`
 * (the owner kept it), `retired` (no new Runs; old Runs still read and their
 * receipts still verify), `revoked` (never renders again; terminal; refused
 * while a Run that names it is still active, so an adapter is retired first
 * and revoked once its Runs settle, lib/adapters/adapter-state-server.ts).
 *
 * Client-safe: plain data and pure functions.
 */

import { LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES } from "@/lib/comfy/ltx25-i2v-two-stage-package";
import { LTX25_I2V_TWO_STAGE_BF16_MODEL_DEPENDENCIES } from "@/lib/comfy/ltx25-i2v-two-stage-bf16-package";
import { LTX25_LAB_DEV_MODEL_DEPENDENCIES } from "@/lib/comfy/ltx25-lab-packages";

export const ADAPTER_STATES = Object.freeze(["candidate", "available", "retired", "revoked"] as const);
export type AdapterState = (typeof ADAPTER_STATES)[number];

export function isAdapterState(value: unknown): value is AdapterState {
  return typeof value === "string" && (ADAPTER_STATES as readonly string[]).includes(value);
}

/** Which transitions the state route allows. Revoked is terminal. */
export const ADAPTER_STATE_TRANSITIONS: Readonly<Record<AdapterState, readonly AdapterState[]>> = Object.freeze({
  candidate: Object.freeze(["available", "retired", "revoked"] as const),
  available: Object.freeze(["retired", "revoked"] as const),
  retired: Object.freeze(["available", "revoked"] as const),
  revoked: Object.freeze([] as const),
});

/** A new Lab Run may name only these. */
export const ADAPTER_STATES_FOR_NEW_RUNS: readonly AdapterState[] = Object.freeze(["candidate", "available"]);

/**
 * The engine families an adapter can belong to. One today: the LTX 2.5 22B
 * transformer (its distilled, dev, INT8 and BF16 files share one key set,
 * read from all four headers on the Spark 2026-09-28).
 */
export const ADAPTER_ENGINE_FAMILIES = Object.freeze(["ltx25-22b"] as const);
export type AdapterEngineFamily = (typeof ADAPTER_ENGINE_FAMILIES)[number];

export function isAdapterEngineFamily(value: unknown): value is AdapterEngineFamily {
  return typeof value === "string" && (ADAPTER_ENGINE_FAMILIES as readonly string[]).includes(value);
}

/**
 * The dev BF16 transformer is in no package's manifest (no Lab package loads
 * it yet), so its pin is copied from `scripts/spark/models.tsv` row 22, the
 * row `fetch-models.sh` verified it against on 2026-09-27
 * (tests/adapter-registry.test.mjs reads that file and holds the two equal).
 */
export const LTX25_DEV_BF16_TRANSFORMER = Object.freeze({
  locator: "diffusion_models/ltx-2.5-22b-dev-transformer-bf16.safetensors",
  sha256: "792a2bad501ca03262c0bc2ce7a2949e85b142ce18e30894aad5bc849c8e7584",
});

/**
 * The LTX 2.5 22B transformers an adapter may say it was trained on, keyed
 * by SHA-256: the three the packages' manifests pin (distilled INT8 and BF16,
 * dev INT8) and the dev BF16 above. Anything else is refused at import:
 * "trained on" is evidence, so it names bytes the cockpit knows.
 */
export const LTX25_22B_TRANSFORMERS: Readonly<Record<string, string>> = Object.freeze(Object.fromEntries([
  LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES[0],
  LTX25_I2V_TWO_STAGE_BF16_MODEL_DEPENDENCIES[0],
  LTX25_LAB_DEV_MODEL_DEPENDENCIES[0],
  LTX25_DEV_BF16_TRANSFORMER,
].map((artifact) => [artifact.sha256, artifact.locator])));

/**
 * The licence an adapter carries. Anything trained on LTX is a Derivative of
 * LTX-2.x and carries the LTX-2.x Community License Agreement (§1.5, §3.5).
 */
export const ADAPTER_LICENCES = Object.freeze({
  "ltx-2.x-community": "LTX-2.x Community License Agreement",
} as const);
export type AdapterLicence = keyof typeof ADAPTER_LICENCES;

export function isAdapterLicence(value: unknown): value is AdapterLicence {
  return typeof value === "string" && Object.hasOwn(ADAPTER_LICENCES, value);
}

/** The licence every LTX-family adapter carries. */
export const ADAPTER_FAMILY_LICENCE: Readonly<Record<AdapterEngineFamily, AdapterLicence>> = Object.freeze({
  "ltx25-22b": "ltx-2.x-community",
});

const SHA256 = /^[a-f0-9]{64}$/;
/** The only value an adapter slot binds: ComfyUI's `lora_name`, relative to its loras folder. */
const LORA_NAME = /^cockpit\/([a-f0-9]{64})\.safetensors$/;

export const ADAPTER_LORAS_SUBFOLDER = "cockpit";

/** `lora_name` for an adapter: what its Declared Slot binds. */
export function adapterLoraName(sha256: string): string {
  if (!SHA256.test(sha256)) throw new Error("An adapter is named by its SHA-256.");
  return `${ADAPTER_LORAS_SUBFOLDER}/${sha256}.safetensors`;
}

/** Its model-manifest locator, relative to ComfyUI's models directory. */
export function adapterLocator(sha256: string): string {
  return `loras/${adapterLoraName(sha256)}`;
}

/** The SHA-256 a bound `lora_name` names, or null when it is not an adapter's exact locator. */
export function adapterShaFromLoraName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return LORA_NAME.exec(value)?.[1] ?? null;
}

/** A trigger as the registry accepts it: one short run of visible characters, no surrounding space. */
export function adapterTriggerProblem(trigger: unknown): string | null {
  if (typeof trigger !== "string" || trigger.length === 0) return "The trigger is the word the training captions carried; it cannot be empty.";
  if (trigger !== trigger.trim()) return "The trigger has leading or trailing space.";
  if (trigger.length > 64) return "The trigger is longer than 64 characters.";
  if (/[\r\n\t]/.test(trigger)) return "The trigger is one line.";
  if (!/[\p{L}\p{N}]/u.test(trigger)) return "The trigger needs at least one letter or digit.";
  return null;
}

const WORD = /[\p{L}\p{N}_]/u;

/**
 * Do the typed words carry the trigger, as the model will read it? Exact
 * case, and standing as its own token: "bndwdth" is in "bndwdth walks" and
 * "bndwdth's coat", not in "bndwdthx". A trigger the artist typed inside
 * another word is not the token the captions taught.
 */
export function promptCarriesTrigger(prompt: string, trigger: string): boolean {
  if (trigger.length === 0) return false;
  let from = 0;
  for (;;) {
    const at = prompt.indexOf(trigger, from);
    if (at < 0) return false;
    const before = at > 0 ? prompt[at - 1] : "";
    const after = prompt[at + trigger.length] ?? "";
    if (!WORD.test(before) && !WORD.test(after)) return true;
    from = at + 1;
  }
}

/**
 * THE TRIGGER REFUSAL. The Lab binds exactly the typed words, so a Run with
 * an adapter whose trigger is absent would render an adapter taught to answer
 * a word it never hears. Refused, never appended: the artist types it (the
 * page offers to insert it at the cursor of the visible box).
 */
export function adapterTriggerRefusal(prompt: string, adapter: { readonly subject: string; readonly trigger: string; readonly sha256: string }): string | null {
  if (promptCarriesTrigger(prompt, adapter.trigger)) return null;
  return `The adapter for ${adapter.subject} (${adapter.sha256.slice(0, 12)}) answers to "${adapter.trigger}", and your words do not contain it as a word of its own. Type it where it belongs; the Lab never adds it.`;
}

/** The facts the import read from the file's own header. */
export interface AdapterHeaderFacts {
  readonly headerLength: number;
  readonly tensors: number;
  readonly ranks: readonly number[];
  readonly dtypes: readonly string[];
  /** Distinct base weights it patches, and how many sit in the audio branch. */
  readonly targets: number;
  readonly audioTargets: number;
  /** The file's own `__metadata__`, each value cut at 400 characters (a licence text is long). */
  readonly metadata: Readonly<Record<string, string>>;
}

/**
 * One base the key-map check ran against: the header of the file at
 * `locator` under the models directory, whose size matched the byte length
 * the forks' manifest pins there. Its bytes were NOT re-hashed at import (21
 * and 42 GB); `pinnedSha256` is what that manifest pins, and the worker
 * verifies it before any render.
 */
export interface AdapterKeyMapBase {
  readonly pinnedSha256: string;
  readonly locator: string;
  readonly byteLength: number;
  readonly headerLength: number;
  readonly loraKeys: number;
  readonly loadedKeys: number;
  readonly notLoaded: number;
  readonly targets: number;
}

export interface AdapterProvenance {
  /** Where the bytes were read from, relative to the trainers directory. */
  readonly path: string;
  readonly trainingRunId: string | null;
  readonly checkpointStep: number | null;
  readonly datasetSha256: string | null;
  readonly recipeSha256: string | null;
}

export interface AdapterRecord {
  /** The file's SHA-256: its registry id and its name. */
  readonly sha256: string;
  readonly byteLength: number;
  /** Relative to ComfyUI's models directory: `loras/cockpit/<sha256>.safetensors`. */
  readonly locator: string;
  readonly subject: string;
  readonly engineFamily: AdapterEngineFamily;
  /** The transformer it was trained on (one of `LTX25_22B_TRANSFORMERS`). */
  readonly baseSha256: string;
  readonly trigger: string;
  readonly licence: AdapterLicence;
  readonly state: AdapterState;
  readonly stateReason: string | null;
  readonly stateChangedAt: string;
  readonly provenance: AdapterProvenance;
  readonly header: AdapterHeaderFacts;
  /** ComfyUI's key mapping, run at import against each base present (lib/adapters/lora-keymap.ts). */
  readonly keyMap: { readonly source: string; readonly bases: readonly AdapterKeyMapBase[] };
  readonly importedAt: string;
}
