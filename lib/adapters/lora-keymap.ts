/*
 * LICENCE NOTICE. This file is derived from ComfyUI (Comfy-Org/ComfyUI, revision
 * 12d5279438bfefc058a269eae805ceab6047777f; copyright the ComfyUI authors) and is
 * distributed under ComfyUI's terms, the GNU General Public License version 3
 * (third-party-licenses/ComfyUI-GPL-3.0.txt), not under the repository's
 * AGPL-3.0-only alone; AGPL and GPL section 13 let the two be conveyed together.
 * Modified: ComfyUI's Python key mapping and LoRA-loading rules translated to
 * TypeScript and reduced to the checks below (2026-09-28). No commercial licence
 * from this repository's holder covers this file (COMMERCIAL-LICENSING.md).
 */
/**
 * WILL COMFYUI LOAD EVERY KEY OF THIS LORA? — the CPU key-map check
 * (2026-09-28, #181 Phase 3).
 *
 * THE JULY FALSE QUARANTINE was a LoRA that never loaded, read as a bad LoRA
 * (memory training-playground). ComfyUI does not refuse a LoRA whose keys it
 * cannot map: it patches what it can and logs "lora key not loaded: <key>"
 * for the rest (`comfy/lora.py:93`), so a file with renamed keys renders the
 * base model, and "no effect" looks like a training result. This module runs
 * ComfyUI's own mapping on the two headers before a file is registered, so a
 * "no effect" later can never be a silent key miss.
 *
 * It is a PORT, line for line, of ComfyUI v0.34.0 (12d5279438bf, the pin the
 * DGX Spark runs), read there on 2026-09-28:
 *
 *  - `comfy/model_detection.py:1299-1319` `unet_prefix_from_state_dict`: which
 *    prefix a diffusion-model file's keys carry ("model.diffusion_model." for
 *    every LTX 2.5 transformer on the Spark);
 *  - `comfy/sd.py:2287-2288` strips it (`filter_keys=True` drops the rest), and
 *    the loaded model's state dict names each key `diffusion_model.<key>`;
 *  - `comfy/lora.py:187-198` and the LTXV/LTXAV branch `:361-365`
 *    `model_lora_keys_unet`: for every `diffusion_model.X.weight` the aliases
 *    `lora_unet_<X with _>`, `diffusion_model.X` and `X` map to it, and every
 *    other state-dict key maps to itself (`unet_to_diffusers` returns {} for a
 *    config without `num_res_blocks`, `comfy/utils.py:372-374`, which an LTX
 *    config never has);
 *  - `comfy/lora.py:37-95` `load_lora`, with `comfy/weight_adapter/lora.py:
 *    148-214` `LoRAAdapter.load`: for every alias x, the key patterns it
 *    consumes (up/down in seven spellings, alpha, dora_scale, mid, reshape,
 *    w_norm/b_norm, diff, diff_b, set_weight); anything left is "not loaded".
 *
 * `LoraLoaderModelOnly` passes no CLIP, so only the diffusion model's keys map
 * (`comfy/sd.py:102-110`). `comfy/lora_convert.py` rewrites three key layouts
 * (BFL Flux control, Wan Fun, USO) that an LTX LoRA does not carry; not ported.
 * NOT PORTED EITHER: LoHa, LoKr, GLoRA, OFT and BOFT (`weight_adapter/
 * __init__.py`); their keys read as "not loaded" here, so such a file is
 * REFUSED by this check even though ComfyUI would load it. That errs on the
 * side of refusing: every file this pass registers is a plain LoRA (ai-toolkit
 * and Lightricks write `lora_A`/`lora_B`).
 *
 * One thing ComfyUI does NOT check at load and this does: the pair's shapes
 * against the base weight (up [out, r], down [r, in], weight [out, in]). A
 * mismatch there fails at patch time on the GPU, not here.
 *
 * Validated against real headers from the Spark (tests/fixtures/adapter-keymap,
 * tests/adapter-keymap.test.mjs): both Lightricks LoRAs ComfyUI already loads
 * on this stack map every key, and so does the G0 smoke checkpoint.
 *
 * Client-safe: pure.
 */

export const COMFY_LORA_KEYMAP_SOURCE =
  "ComfyUI v0.34.0 (12d52794): model_detection.unet_prefix_from_state_dict, sd.load_diffusion_model_state_dict prefix strip, lora.model_lora_keys_unet (LTXV/LTXAV branch), lora.load_lora with weight_adapter LoRAAdapter.load";

/** The tensor facts the check reads: a name's dtype and shape. */
export interface KeyMapTensor {
  readonly dtype: string;
  readonly shape: readonly number[];
}

export type KeyMapTensors = ReadonlyMap<string, KeyMapTensor>;

/** `unet_prefix_from_state_dict`, v0.34.0. */
export function comfyUnetPrefix(keys: Iterable<string>): string {
  const all = [...keys];
  if (all.some((key) => key.startsWith("detector.")) && all.some((key) => key.startsWith("tracker."))) return "";
  const candidates = ["model.diffusion_model.", "model.model.", "net."];
  const counts = new Map(candidates.map((candidate) => [candidate, 0]));
  for (const key of all) {
    for (const candidate of candidates) {
      if (key.startsWith(candidate)) {
        counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
        break;
      }
    }
  }
  /* Python's max() returns the FIRST maximal key, in the candidates' order. */
  let top = candidates[0];
  for (const candidate of candidates) if ((counts.get(candidate) ?? 0) > (counts.get(top) ?? 0)) top = candidate;
  return (counts.get(top) ?? 0) > 5 ? top : "model.";
}

/**
 * The loaded diffusion model's state-dict keys, from its file's keys: the
 * detected prefix stripped (keys without it dropped) and `diffusion_model.`
 * prepended, as `BaseModel.state_dict()` names them.
 */
export function comfyDiffusionModelStateDict(fileTensors: KeyMapTensors): KeyMapTensors {
  const prefix = comfyUnetPrefix(fileTensors.keys());
  const out = new Map<string, KeyMapTensor>();
  for (const [key, tensor] of fileTensors) {
    if (!key.startsWith(prefix)) continue;
    out.set(`diffusion_model.${key.slice(prefix.length)}`, tensor);
  }
  return out;
}

/** `model_lora_keys_unet` for an LTXV/LTXAV model, v0.34.0: alias -> state-dict key. */
export function comfyLtxLoraKeyMap(stateDictKeys: Iterable<string>): ReadonlyMap<string, string> {
  const keyMap = new Map<string, string>();
  const keys = [...stateDictKeys];
  for (const key of keys) {
    if (!key.startsWith("diffusion_model.")) continue;
    if (key.endsWith(".weight")) {
      const module = key.slice("diffusion_model.".length, -".weight".length);
      keyMap.set(`lora_unet_${module.replaceAll(".", "_")}`, key);
      keyMap.set(key.slice(0, -".weight".length), key);
    } else {
      keyMap.set(key, key);
    }
  }
  /* The LTXV/LTXAV branch (lora.py:361-365): the bare module name, too. */
  for (const key of keys) {
    if (key.startsWith("diffusion_model.") && key.endsWith(".weight")) {
      keyMap.set(key.slice("diffusion_model.".length, -".weight".length), key);
    }
  }
  return keyMap;
}

/** LoRAAdapter.load's seven up/down spellings, in its order: [up, down, mid]. */
const LORA_PAIRS: readonly ((x: string) => readonly [string, string, string | null])[] = Object.freeze([
  (x: string) => [`${x}.lora_up.weight`, `${x}.lora_down.weight`, `${x}.lora_mid.weight`] as const,
  (x: string) => [`${x}_lora.up.weight`, `${x}_lora.down.weight`, null] as const,
  (x: string) => [`${x}.lora_B.weight`, `${x}.lora_A.weight`, null] as const,
  (x: string) => [`${x}.lora.up.weight`, `${x}.lora.down.weight`, null] as const,
  (x: string) => [`${x}.lora_B`, `${x}.lora_A`, null] as const,
  (x: string) => [`${x}.lora_linear_layer.up.weight`, `${x}.lora_linear_layer.down.weight`, null] as const,
  (x: string) => [`${x}.lora_B.default.weight`, `${x}.lora_A.default.weight`, null] as const,
]);

/** One LoRA pair ComfyUI would patch onto a base weight. */
export interface KeyMapPatch {
  /** The base state-dict key patched. */
  readonly target: string;
  /** The alias the LoRA's keys were found under. */
  readonly alias: string;
  readonly up: string;
  readonly down: string;
}

export interface KeyMapSimulation {
  /** LoRA keys ComfyUI would consume. */
  readonly loaded: ReadonlySet<string>;
  /** LoRA keys it would log as "lora key not loaded", in name order. */
  readonly notLoaded: readonly string[];
  /** Pairs whose up key was found without its down key (ComfyUI raises a KeyError at load). */
  readonly brokenPairs: readonly string[];
  readonly patches: readonly KeyMapPatch[];
}

/** `load_lora(lora, key_map)` with LoRAAdapter only, v0.34.0: which keys load. */
export function simulateComfyLoraLoad(loraKeys: Iterable<string>, keyMap: ReadonlyMap<string, string>): KeyMapSimulation {
  const lora = new Set(loraKeys);
  const loaded = new Set<string>();
  const brokenPairs: string[] = [];
  const patches: KeyMapPatch[] = [];
  const take = (name: string): boolean => {
    if (!lora.has(name)) return false;
    loaded.add(name);
    return true;
  };
  for (const [alias, target] of keyMap) {
    take(`${alias}.alpha`);
    take(`${alias}.dora_scale`);
    for (const pair of LORA_PAIRS) {
      const [up, down, mid] = pair(alias);
      if (!lora.has(up)) continue;
      if (!lora.has(down)) {
        brokenPairs.push(up);
        break;
      }
      if (mid) take(mid);
      take(`${alias}.reshape_weight`);
      loaded.add(up);
      loaded.add(down);
      patches.push(Object.freeze({ target, alias, up, down }));
      break;
    }
    take(`${alias}.w_norm`);
    take(`${alias}.b_norm`);
    take(`${alias}.diff`);
    take(`${alias}.diff_b`);
    take(`${alias}.set_weight`);
  }
  return Object.freeze({
    loaded,
    notLoaded: Object.freeze([...lora].filter((name) => !loaded.has(name)).sort()),
    brokenPairs: Object.freeze(brokenPairs.sort()),
    patches: Object.freeze(patches),
  });
}

export interface AdapterKeyMapReport {
  readonly source: string;
  readonly loraKeys: number;
  readonly loadedKeys: number;
  readonly notLoaded: readonly string[];
  readonly brokenPairs: readonly string[];
  /** Distinct base weights the LoRA patches. */
  readonly targets: number;
  /** Of those, how many sit in the audio branch (any module path naming audio). */
  readonly audioTargets: number;
  /** Every rank the pairs carry (a trained LoRA has one). */
  readonly ranks: readonly number[];
  readonly dtypes: readonly string[];
  /** Pairs whose shapes do not fit the weight they patch: "<target>: up [..] down [..] weight [..]". */
  readonly shapeMismatches: readonly string[];
  /** Why this LoRA must not be registered against this base, or null when every key loads and fits. */
  readonly refusal: string | null;
}

const LIST = 6;
const listed = (names: readonly string[]): string =>
  `${names.slice(0, LIST).join(", ")}${names.length > LIST ? ` and ${names.length - LIST} more` : ""}`;

/** Run ComfyUI's mapping of `lora` against `baseFile`'s header, and say whether every key loads and fits. */
export function adapterKeyMapCheck(lora: KeyMapTensors, baseFile: KeyMapTensors): AdapterKeyMapReport {
  const stateDict = comfyDiffusionModelStateDict(baseFile);
  const simulation = simulateComfyLoraLoad(lora.keys(), comfyLtxLoraKeyMap(stateDict.keys()));
  const ranks = new Set<number>();
  const dtypes = new Set<string>();
  const shapeMismatches: string[] = [];
  const targets = new Set<string>();
  for (const patch of simulation.patches) {
    targets.add(patch.target);
    const up = lora.get(patch.up);
    const down = lora.get(patch.down);
    const weight = stateDict.get(patch.target);
    if (up) dtypes.add(up.dtype);
    if (down) dtypes.add(down.dtype);
    if (!up || !down || !weight || up.shape.length !== 2 || down.shape.length !== 2) continue;
    ranks.add(down.shape[0]);
    const fits = weight.shape.length === 2
      && up.shape[0] === weight.shape[0]
      && down.shape[1] === weight.shape[1]
      && up.shape[1] === down.shape[0];
    if (!fits) {
      shapeMismatches.push(`${patch.target}: up ${JSON.stringify(up.shape)} down ${JSON.stringify(down.shape)} weight ${JSON.stringify(weight.shape)}`);
    }
  }
  const audioTargets = [...targets].filter((target) => /audio/.test(target)).length;
  let refusal: string | null = null;
  if (simulation.patches.length === 0) {
    refusal = `ComfyUI would patch nothing: none of the ${lora.size} keys maps onto this base (for example ${listed([...lora.keys()].sort())}). Every key would be logged "lora key not loaded" and the render would be the base model's.`;
  } else if (simulation.brokenPairs.length > 0) {
    refusal = `${simulation.brokenPairs.length} up key(s) have no matching down key (${listed(simulation.brokenPairs)}); ComfyUI raises at load.`;
  } else if (simulation.notLoaded.length > 0) {
    refusal = `${simulation.notLoaded.length} of ${lora.size} keys would not load (ComfyUI logs "lora key not loaded" and renders without them): ${listed(simulation.notLoaded)}.`;
  } else if (shapeMismatches.length > 0) {
    refusal = `${shapeMismatches.length} pair(s) do not fit the weight they patch: ${listed(shapeMismatches)}.`;
  }
  return Object.freeze({
    source: COMFY_LORA_KEYMAP_SOURCE,
    loraKeys: lora.size,
    loadedKeys: simulation.loaded.size,
    notLoaded: simulation.notLoaded,
    brokenPairs: simulation.brokenPairs,
    targets: targets.size,
    audioTargets,
    ranks: Object.freeze([...ranks].sort((a, b) => a - b)),
    dtypes: Object.freeze([...dtypes].sort()),
    shapeMismatches: Object.freeze(shapeMismatches),
    refusal,
  });
}
